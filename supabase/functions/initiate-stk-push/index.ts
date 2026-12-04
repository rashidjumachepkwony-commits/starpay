import { authenticate } from '../_shared/auth.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'
import { normalizePhoneNumber } from '../_shared/daraja.ts'
import { decryptCredentials } from '../_shared/encryption.ts'
import { checkRateLimit, createRateLimitHeaders, recordAuditEvent } from '../_shared/ratelimit.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function ensureBase64(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') {
    const arr = value as Uint8Array
    if (arr && arr.byteLength) {
      let binary = ''
      for (let i = 0; i < arr.byteLength; i++) binary += String.fromCharCode(arr[i])
      return btoa(binary)
    }
  }
  return String(value)
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return optionsResponse(request)
  if (request.method !== 'POST') {
    return jsonResponse(request, { error: 'Method not allowed' }, 405)
  }

  const { context, error: authError } = await authenticate(request)
  if (!context) return authError

  try {
    const body = await readJson(request)
    if (!body) return jsonResponse(request, { error: 'Invalid JSON body' }, 400)

    const merchantId = body.merchant_id
    const customerPhone = body.customer_phone
    const amount = body.amount
    const description = body.description
    const accountReference = body.account_reference
    const idempotencyKey = body.idempotency_key

    if (typeof merchantId !== 'string' || !uuidPattern.test(merchantId)) {
      return jsonResponse(request, { error: 'Valid merchant_id is required' }, 400)
    }
    if (typeof customerPhone !== 'string' || customerPhone.length === 0 || customerPhone.length > 32) {
      return jsonResponse(request, { error: 'Valid customer_phone is required' }, 400)
    }
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
      return jsonResponse(request, { error: 'Amount must be between 1 and 1000000 KES' }, 400)
    }
    if (typeof description !== 'string' || description.trim().length === 0 || description.length > 100) {
      return jsonResponse(request, { error: 'Description is required (max 100 chars)' }, 400)
    }
    if (typeof accountReference !== 'string' || accountReference.trim().length === 0 || accountReference.length > 50) {
      return jsonResponse(request, { error: 'Account reference is required (max 50 chars)' }, 400)
    }
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return jsonResponse(request, { error: 'Valid idempotency_key is required' }, 400)
    }

    const rateLimit = checkRateLimit(`stk_push:${context.user.id}`, 10, 60_000)
    const headers = createRateLimitHeaders(rateLimit)
    if (!rateLimit.allowed) {
      return jsonResponse(request, {
        error: 'Rate limit exceeded. Please try again shortly.',
        retry_after_seconds: Math.ceil((rateLimit.resetAt - Date.now()) / 1000),
      }, 429, headers)
    }

    let normalizedPhone: string
    try {
      normalizedPhone = normalizePhoneNumber(customerPhone)
    } catch (err) {
      return jsonResponse(request, { error: String(err) }, 400, headers)
    }

    const merchantResult = await context.db
      .from('merchants')
      .select('id,approval_status')
      .eq('id', merchantId)
      .maybeSingle()
    if (merchantResult.error) throw merchantResult.error
    if (!merchantResult.data) return jsonResponse(request, { error: 'Merchant not found' }, 404, headers)

    const merchant = merchantResult.data

    if (merchant.approval_status === 'REJECTED' || merchant.approval_status === 'SUSPENDED') {
      return jsonResponse(request, { error: 'This merchant cannot request payments' }, 403, headers)
    }

    const accountResult = await context.db
      .from('merchant_payment_accounts')
      .select('id,environment,account_type,business_shortcode,verification_status,credentials_configured')
      .eq('merchant_id', merchantId)
      .maybeSingle()
    if (accountResult.error) throw accountResult.error
    if (!accountResult.data) {
      return jsonResponse(request, { error: 'No payment configuration for this merchant' }, 400, headers)
    }
    const account = accountResult.data
    if (account.verification_status !== 'APPROVED') {
      return jsonResponse(request, { error: 'Payment configuration pending administrator approval' }, 403, headers)
    }
    if (!account.credentials_configured) {
      return jsonResponse(request, { error: 'Payment credentials not configured' }, 400, headers)
    }
    if (account.account_type !== 'BUY_GOODS' && account.account_type !== 'PAYBILL') {
      return jsonResponse(request, { error: 'Unsupported payment account type' }, 400, headers)
    }

    // Transaction type must match the account type (per DB constraint)
    const transactionType = account.account_type === 'BUY_GOODS'
      ? 'CustomerBuyGoodsOnline'
      : 'CustomerPayBillOnline'

    const configResult = await context.db
      .from('merchant_payment_secrets')
      .select('ciphertext,nonce')
      .eq('payment_account_id', account.id)
      .maybeSingle()
    if (configResult.error) throw configResult.error

    const ciphertextBase64 = ensureBase64(configResult.data.ciphertext)
    const nonceBase64 = ensureBase64(configResult.data.nonce)
    let creds: Record<string, string>
    try {
      creds = await decryptCredentials(ciphertextBase64, nonceBase64)
    } catch {
      return jsonResponse(request, { error: 'Failed to decrypt payment credentials' }, 500, headers)
    }

    const { consumerKey, consumerSecret, passkey } = creds

    const { getAccessToken } = await import('../_shared/daraja.ts')
    const accessToken = await getAccessToken(consumerKey, consumerSecret)

    const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '').slice(0, 15)

    const { initiateStkPush } = await import('../_shared/daraja.ts')
    const callbackUrl = Deno.env.get('DARAJA_CALLBACK_URL') ?? '/api/daraja-callback'

    const stkResult = await initiateStkPush({
      accessToken,
      shortcode: account.business_shortcode,
      passkey,
      amount,
      phone: normalizedPhone,
      accountReference,
      description,
      transactionType,
      callbackUrl,
      timestamp,
    })

    if (!stkResult.ok) {
      return jsonResponse(request, {
        error: `Daraja STK Push rejected: ${stkResult.status}`,
        detail: stkResult.data ?? null,
      }, 502, headers)
    }

    const checkoutRequestId = typeof stkResult.data?.CheckoutRequestID === 'string' ? stkResult.data.CheckoutRequestID : null

    const insertResult = await context.db.from('transactions').insert({
      merchant_id: merchantId,
      customer_phone: normalizedPhone,
      phone_normalized: normalizedPhone,
      amount,
      currency: 'KES',
      description,
      account_reference: accountReference,
      provider_request_id: checkoutRequestId ?? idempotencyKey,
      idempotency_key: idempotencyKey,
      status: checkoutRequestId ? 'PENDING' : 'INITIATED',
      metadata: JSON.stringify({
        environment: account.environment,
        shortcode: account.business_shortcode,
        provider_response_summary: {
          resultCode: stkResult.data?.ResultCode,
          conversationId: checkoutRequestId,
        },
      }),
      callback_processed: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).select('id,status,idempotency_key')

    if (insertResult.error) throw insertResult.error

    const transaction = insertResult.data?.[0]

    try {
      await recordAuditEvent(
        context.user.id, merchant.approval_status || 'MERCHANT_OWNER',
        'stk_initiated', 'transaction', transaction?.id ?? null,
        JSON.stringify({ merchantId, normalizedPhone, amount, transactionType, checkoutRequestId, environment: account.environment })
      )
    } catch (auditErr) {
      console.error('Audit event recording failed', auditErr)
    }

    return jsonResponse(request, {
      transaction,
      status: checkoutRequestId ? 'PENDING' : 'INITIATED',
      provider_request_id: checkoutRequestId ?? null,
      rate_limit: { remaining: rateLimit.remaining, reset_at: rateLimit.resetAt },
    }, headers)
  } catch (error) {
    console.error('STK Push initiation failed', error)
    return jsonResponse(request, { error: 'Could not initiate the STK Push request' }, 500)
  }
})