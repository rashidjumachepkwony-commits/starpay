import { authenticate, isSuperAdmin } from '../_shared/auth.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'
import {
  assertReachableCallbackUrl,
  formatDarajaTimestamp,
  getAccessToken,
  getDarajaBaseUrl,
  isAcceptedStkPushResponse,
  initiateStkPush,
  normalizePhoneNumber,
  parseDarajaCallback,
} from '../_shared/daraja.ts'
import { decryptCredentials } from '../_shared/encryption.ts'
import { resolveAccountReference } from '../_shared/payment-method.ts'
import { checkRateLimit, createRateLimitHeaders, recordAuditEvent } from '../_shared/ratelimit.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    const parsed: unknown = JSON.parse(value)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function ensureBase64(value: unknown): string {
  if (typeof value === 'string') {
    const str = value
    // PostgREST returns bytea as a PostgreSQL hex string like "\x00e7ee..."
    if (str.startsWith('\\x')) {
      const hex = str.slice(2)
      const bytes = new Uint8Array(hex.length / 2)
      for (let i = 0; i < hex.length; i += 2) {
        bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16)
      }
      let binary = ''
      for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i])
      return btoa(binary)
    }
    return str
  }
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
    const requestedAccountReference = body.account_reference
    const idempotencyKey = body.idempotency_key
    const paymentAccountId = body.payment_account_id
    const environment = body.environment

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
    if (requestedAccountReference !== undefined && (
      typeof requestedAccountReference !== 'string' ||
      requestedAccountReference.trim().length === 0 ||
      requestedAccountReference.length > 50
    )) {
      return jsonResponse(request, { error: 'Account reference must be a non-empty string when supplied' }, 400)
    }
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return jsonResponse(request, { error: 'Valid idempotency_key is required' }, 400)
    }
    if (typeof paymentAccountId !== 'string' || !uuidPattern.test(paymentAccountId)) {
      return jsonResponse(request, { error: 'Valid payment_account_id is required' }, 400)
    }
    if (environment !== 'SANDBOX' && environment !== 'PRODUCTION') {
      return jsonResponse(request, { error: 'Valid payment environment is required' }, 400)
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
    const superAdmin = await isSuperAdmin(context.db, context.user.id)
    if (!superAdmin) {
      const membershipResult = await context.db
        .from('merchant_users')
        .select('is_active')
        .eq('merchant_id', merchantId)
        .eq('user_id', context.user.id)
        .maybeSingle()
      if (membershipResult.error) throw membershipResult.error
      if (!membershipResult.data?.is_active) {
        return jsonResponse(request, { error: 'Merchant access required' }, 403, headers)
      }
    }

    if (merchant.approval_status === 'REJECTED' || merchant.approval_status === 'SUSPENDED') {
      return jsonResponse(request, { error: 'This merchant cannot request payments' }, 403, headers)
    }

    const accountResult = await context.db
      .from('merchant_payment_accounts')
      .select('id,environment,account_type,business_shortcode,party_b_shortcode,method_code,account_reference_mode,account_reference,is_active,is_legacy_default,verification_status,credentials_configured')
      .eq('merchant_id', merchantId)
      .eq('id', paymentAccountId)
      .eq('environment', environment)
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
    if (account.is_active !== true) {
      return jsonResponse(request, { error: 'This payment method is inactive' }, 403, headers)
    }
    if (account.account_type !== 'BUY_GOODS' && account.account_type !== 'PAYBILL') {
      return jsonResponse(request, { error: 'Unsupported payment account type' }, 400, headers)
    }

    // Transaction type must match the account type (per DB constraint)
    const transactionType = account.account_type === 'BUY_GOODS'
      ? 'CustomerBuyGoodsOnline'
      : 'CustomerPayBillOnline'
    let accountReference: string
    try {
      accountReference = resolveAccountReference({
        mode: account.account_reference_mode,
        configuredReference: account.account_reference,
        submittedReference: requestedAccountReference,
        legacyAccount: account.is_legacy_default,
        idempotencyKey,
      })
    } catch (error) {
      return jsonResponse(request, { error: error instanceof Error ? error.message : 'Invalid account reference' }, 400, headers)
    }

    const existingResult = await context.db
      .from('transactions')
      .select('id,merchant_id,idempotency_key,provider_request_id,status,customer_phone,amount,description,account_reference,metadata')
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle()
    if (existingResult.error) throw existingResult.error
    if (existingResult.data) {
      const metadata = asRecord(existingResult.data.metadata)
      const sameRequest = existingResult.data.merchant_id === merchantId
        && existingResult.data.customer_phone === normalizedPhone
        && Number(existingResult.data.amount) === amount
        && existingResult.data.description === description
        && existingResult.data.account_reference === accountReference
        && metadata.payment_account_id === paymentAccountId
        && metadata.environment === environment
      if (!sameRequest) {
        return jsonResponse(request, { error: 'Idempotency key has already been used for a different payment request' }, 409, headers)
      }
      if (existingResult.data.status === 'FAILED') {
        return jsonResponse(request, {
          error: 'Safaricom rejected this payment request. A new request can be submitted.',
          code: 'PREVIOUS_REQUEST_FAILED',
        }, 409, headers)
      }
      if (!existingResult.data.provider_request_id) {
        return jsonResponse(request, {
          error: 'The previous request has no Safaricom checkout reference. Check its status before trying again.',
          code: 'PREVIOUS_REQUEST_UNCONFIRMED',
        }, 409, headers)
      }
      return jsonResponse(request, {
        transaction: existingResult.data,
        status: existingResult.data.status,
        provider_request_id: existingResult.data.provider_request_id,
        rate_limit: { remaining: rateLimit.remaining, reset_at: rateLimit.resetAt },
      }, 200, headers)
    }

    const configResult = await context.db
      .from('merchant_payment_secrets')
      .select('ciphertext,nonce')
      .eq('payment_account_id', account.id)
      .maybeSingle()
    if (configResult.error) throw configResult.error
    if (!configResult.data) {
      return jsonResponse(request, { error: 'Payment credentials are unavailable' }, 400, headers)
    }

    const ciphertextBase64 = ensureBase64(configResult.data.ciphertext)
    const nonceBase64 = ensureBase64(configResult.data.nonce)

    let creds: Awaited<ReturnType<typeof decryptCredentials>>
    try {
      creds = await decryptCredentials(ciphertextBase64, nonceBase64)
    } catch (err) {
      console.error('Payment credential decryption failed', err instanceof Error ? err.name : 'Unknown error')
      return jsonResponse(request, { error: 'Failed to decrypt payment credentials' }, 500, headers)
    }

    const { consumer_key, consumer_secret, passkey } = creds

    const envBaseUrl = getDarajaBaseUrl(environment)

    const callbackUrl = Deno.env.get('DARAJA_CALLBACK_URL')
    if (!callbackUrl) {
      return jsonResponse(request, { error: 'DARAJA_CALLBACK_URL is required' }, 503, headers)
    }
    try {
      await assertReachableCallbackUrl(callbackUrl)
    } catch (error) {
      return jsonResponse(request, { error: error instanceof Error ? error.message : 'Callback URL is unreachable' }, 503, headers)
    }
    const accessToken = await getAccessToken(consumer_key, consumer_secret, envBaseUrl)

    const now = new Date().toISOString()
    const transactionResult = await context.db.from('transactions').insert({
      merchant_id: merchantId,
      customer_phone: normalizedPhone,
      phone_normalized: normalizedPhone,
      amount,
      currency: 'KES',
      description,
      account_reference: accountReference,
      payment_method_id: account.id,
      payment_type: account.method_code,
      business_shortcode: account.business_shortcode,
      provider_request_id: null,
      idempotency_key: idempotencyKey,
      status: 'INITIATED',
      metadata: {
        environment: account.environment,
        payment_account_id: account.id,
        payment_method_id: account.id,
        payment_type: account.method_code,
        account_reference_mode: account.account_reference_mode,
        account_reference: accountReference,
        shortcode: account.business_shortcode,
        party_b_shortcode: account.party_b_shortcode,
      },
      callback_processed: false,
      created_at: now,
      updated_at: now,
    }).select('id,merchant_id,idempotency_key,provider_request_id,status,customer_phone,amount,description,account_reference,metadata').single()

    if (transactionResult.error) {
      if (transactionResult.error.code === '23505') {
        const duplicateResult = await context.db
          .from('transactions')
          .select('id,merchant_id,idempotency_key,provider_request_id,status,customer_phone,amount,description,account_reference,metadata')
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle()
        if (duplicateResult.error) throw duplicateResult.error
        const duplicate = duplicateResult.data
        const duplicateMetadata = asRecord(duplicate?.metadata)
        if (
          !duplicate ||
          duplicate.merchant_id !== merchantId ||
          duplicate.customer_phone !== normalizedPhone ||
          Number(duplicate.amount) !== amount ||
          duplicate.description !== description ||
          duplicate.account_reference !== accountReference ||
          duplicateMetadata.payment_account_id !== paymentAccountId ||
          duplicateMetadata.environment !== environment
        ) {
          return jsonResponse(request, { error: 'Idempotency key has already been used for a different payment request' }, 409, headers)
        }
        return jsonResponse(request, {
          transaction: duplicate,
          status: duplicate.status,
          provider_request_id: duplicate.provider_request_id,
          rate_limit: { remaining: rateLimit.remaining, reset_at: rateLimit.resetAt },
        }, 200, headers)
      }
      throw transactionResult.error
    }

    const transaction = transactionResult.data
    const timestamp = formatDarajaTimestamp()

    const stkResult = await initiateStkPush({
      accessToken,
      shortcode: account.business_shortcode,
      partyB: account.party_b_shortcode,
      passkey,
      amount,
      phone: normalizedPhone,
      accountReference,
      description,
      transactionType,
      callbackUrl,
      timestamp,
      baseUrl: envBaseUrl,
    })

    const checkoutRequestId = typeof stkResult.data?.CheckoutRequestID === 'string' && stkResult.data.CheckoutRequestID.trim()
      ? stkResult.data.CheckoutRequestID
      : null
    const providerRejected = !stkResult.ok
      || (stkResult.data?.ResponseCode !== undefined && String(stkResult.data.ResponseCode) !== '0')

    if (providerRejected || !isAcceptedStkPushResponse(stkResult.data)) {
      const requestStatus = providerRejected ? 'FAILED' : 'INITIATED'
      const failedUpdate = await context.db
        .from('transactions')
        .update({
          status: requestStatus,
          metadata: {
            environment: account.environment,
            payment_account_id: account.id,
            payment_method_id: account.id,
            payment_type: account.method_code,
            account_reference_mode: account.account_reference_mode,
            account_reference: accountReference,
            shortcode: account.business_shortcode,
            party_b_shortcode: account.party_b_shortcode,
            provider_response_summary: {
              responseCode: stkResult.data?.ResponseCode,
              responseDescription: stkResult.data?.ResponseDescription,
            },
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', transaction.id)
      if (failedUpdate.error) throw failedUpdate.error
      return jsonResponse(request, {
        error: providerRejected
          ? 'Safaricom did not accept the STK Push request.'
          : 'Safaricom did not confirm the STK Push request. Check the transaction status before trying again.',
        code: providerRejected ? 'DARAJA_REJECTED' : 'DARAJA_UNCONFIRMED',
        detail: stkResult.data ?? null,
      }, 502, headers)
    }

    let status = 'PENDING'
    const updatedMetadata = {
      environment: account.environment,
      payment_account_id: account.id,
      payment_method_id: account.id,
      payment_type: account.method_code,
      account_reference_mode: account.account_reference_mode,
      account_reference: accountReference,
      shortcode: account.business_shortcode,
      party_b_shortcode: account.party_b_shortcode,
      provider_response_summary: {
        resultCode: stkResult.data?.ResultCode,
        conversationId: checkoutRequestId,
      },
    }
    const updateResult = await context.db.from('transactions').update({
      provider_request_id: checkoutRequestId,
      status,
      metadata: updatedMetadata,
      updated_at: new Date().toISOString(),
    }).eq('id', transaction.id).select('id,status,idempotency_key,provider_request_id').single()
    if (updateResult.error) throw updateResult.error

    if (checkoutRequestId) {
      const callbackResult = await context.db
        .from('transaction_callbacks')
        .select('id,result,provider_conversation_id,raw_payload')
        .eq('provider_request_id', checkoutRequestId)
        .maybeSingle()
      if (callbackResult.error) throw callbackResult.error
      if (callbackResult.data) {
        status = callbackResult.data.result
        const callback = parseDarajaCallback(asRecord(callbackResult.data.raw_payload))
        const callbackAt = new Date().toISOString()
        const callbackTransactionUpdate = await context.db.from('transactions').update({
          status,
          provider_conversation_id: callbackResult.data.provider_conversation_id,
          metadata: {
            ...updatedMetadata,
            provider_result_code: callback.resultCode,
            provider_result_description: callback.resultDesc,
            mpesa_receipt_number: callback.mpesaReceiptNumber,
            mpesa_transaction_date: callback.transactionDate,
            mpesa_amount: callback.amount,
          },
          callback_processed: true,
          processed_at: callbackAt,
          updated_at: callbackAt,
        }).eq('id', transaction.id)
        if (callbackTransactionUpdate.error) throw callbackTransactionUpdate.error
        const callbackUpdate = await context.db.from('transaction_callbacks').update({
          transaction_id: transaction.id,
          processed: true,
        }).eq('id', callbackResult.data.id)
        if (callbackUpdate.error) throw callbackUpdate.error
      }
    }

    const finalTransaction = {
      ...updateResult.data,
      status,
    }

    try {
      await recordAuditEvent(
        context.user.id, merchant.approval_status || 'MERCHANT_OWNER',
        'stk_initiated', 'transaction', transaction.id,
        JSON.stringify({ merchantId, normalizedPhone, amount, transactionType, checkoutRequestId, environment: account.environment })
      )
    } catch (auditErr) {
      console.error('Audit event recording failed', auditErr)
    }

    return jsonResponse(request, {
      transaction: finalTransaction,
      status,
      provider_request_id: checkoutRequestId,
      rate_limit: { remaining: rateLimit.remaining, reset_at: rateLimit.resetAt },
    }, 200, headers)
  } catch (error) {
    console.error('STK Push initiation failed', error?.message ?? String(error))
    return jsonResponse(request, { error: 'Could not initiate the STK Push request', detail: error?.message ?? String(error) }, 500)
  }
})