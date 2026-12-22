import { authenticate, isSuperAdmin } from '../_shared/auth.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'
import {
  canApplyDarajaCallback,
  getAccessToken,
  getDarajaBaseUrl,
  formatDarajaTimestamp,
  getDarajaQueryTransactionStatus,
  PENDING_DARAJA_TRANSACTION_STATUSES,
  queryStkStatus,
} from '../_shared/daraja.ts'
import { databaseByteaToBase64, decryptCredentials } from '../_shared/encryption.ts'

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

    const { transactionId, merchantId, fallback } = body

    if (!transactionId || typeof transactionId !== 'string') {
      return jsonResponse(request, { error: 'Valid transaction_id is required' }, 400)
    }
    if (merchantId && typeof merchantId !== 'string') {
      return jsonResponse(request, { error: 'Valid merchant_id is required' }, 400)
    }

    // Verify merchant access
    if (merchantId) {
      const merchantResult = await context.db
        .from('merchants')
        .select('id,approval_status')
        .eq('id', merchantId)
        .maybeSingle()
      if (merchantResult.error) throw merchantResult.error
      if (!merchantResult.data) return jsonResponse(request, { error: 'Merchant not found' }, 404)
    }

    // Fetch transaction to get provider_request_id
    const txResult = await context.db
      .from('transactions')
      .select('id,merchant_id,idempotency_key,provider_request_id,status,customer_phone,amount,description,metadata')
      .eq('id', transactionId)
      .maybeSingle()
    if (txResult.error) throw txResult.error
    if (!txResult.data) return jsonResponse(request, { error: 'Transaction not found' }, 404)
    if (merchantId && txResult.data.merchant_id !== merchantId) {
      return jsonResponse(request, { error: 'Transaction not found' }, 404)
    }
    if (!(await isSuperAdmin(context.db, context.user.id))) {
      const membershipResult = await context.db
        .from('merchant_users')
        .select('is_active')
        .eq('merchant_id', txResult.data.merchant_id)
        .eq('user_id', context.user.id)
        .maybeSingle()
      if (membershipResult.error) throw membershipResult.error
      if (!membershipResult.data?.is_active) {
        return jsonResponse(request, { error: 'Merchant access required' }, 403)
      }
    }

    const providerRequestId = txResult.data.provider_request_id ?? fallback ?? null
    const metadata = asRecord(txResult.data.metadata)
    let providerQuery: Record<string, unknown> | null = null

    if (txResult.data.provider_request_id && metadata.environment) {
      const environment = metadata.environment
      if (environment !== 'SANDBOX' && environment !== 'PRODUCTION') {
        return jsonResponse(request, { error: 'Transaction has an invalid payment environment' }, 409)
      }

      const accountQuery = context.db
        .from('merchant_payment_accounts')
        .select('id,environment,business_shortcode,verification_status,credentials_configured')
        .eq('merchant_id', txResult.data.merchant_id)
        .eq('environment', environment)
      if (typeof metadata.payment_account_id === 'string') {
        accountQuery.eq('id', metadata.payment_account_id)
      }
      const accountResult = await accountQuery.maybeSingle()
      if (accountResult.error) throw accountResult.error
      if (!accountResult.data || accountResult.data.verification_status !== 'APPROVED' || !accountResult.data.credentials_configured) {
        return jsonResponse(request, { error: 'The transaction payment account is unavailable' }, 409)
      }

      const secretsResult = await context.db
        .from('merchant_payment_secrets')
        .select('ciphertext,nonce')
        .eq('payment_account_id', accountResult.data.id)
        .maybeSingle()
      if (secretsResult.error) throw secretsResult.error
      if (!secretsResult.data) return jsonResponse(request, { error: 'Payment credentials are unavailable' }, 409)

      const credentials = await decryptCredentials(
        databaseByteaToBase64(secretsResult.data.ciphertext),
        databaseByteaToBase64(secretsResult.data.nonce),
      )
      const baseUrl = getDarajaBaseUrl(environment)
      const accessToken = await getAccessToken(credentials.consumer_key, credentials.consumer_secret, baseUrl)
      const queryResult = await queryStkStatus({
        accessToken,
        checkoutRequestId: txResult.data.provider_request_id,
        shortcode: accountResult.data.business_shortcode,
        passkey: credentials.passkey,
        timestamp: formatDarajaTimestamp(),
        baseUrl,
      })
      if (!queryResult.ok) {
        return jsonResponse(request, {
          error: `Daraja status query failed: ${queryResult.status}`,
          detail: queryResult.data,
        }, 502)
      }
      providerQuery = queryResult.data
      const reconciledStatus = getDarajaQueryTransactionStatus(providerQuery)
      if (reconciledStatus && canApplyDarajaCallback(txResult.data.status)) {
        const now = new Date().toISOString()
        const updateResult = await context.db
          .from('transactions')
          .update({
            status: reconciledStatus,
            metadata: {
              ...metadata,
              provider_result_code: String(providerQuery?.ResultCode),
              provider_result_description: providerQuery?.ResultDesc,
              provider_status_queried_at: now,
            },
            processed_at: now,
            updated_at: now,
          })
          .eq('id', txResult.data.id)
          .in('status', [...PENDING_DARAJA_TRANSACTION_STATUSES])
          .select('status')
          .maybeSingle()
        if (updateResult.error) throw updateResult.error

        if (updateResult.data) {
          txResult.data.status = updateResult.data.status
        } else {
          const currentTransaction = await context.db
            .from('transactions')
            .select('status')
            .eq('id', txResult.data.id)
            .single()
          if (currentTransaction.error) throw currentTransaction.error
          txResult.data.status = currentTransaction.data.status
        }
      }
    }

    const result = {
      transactionId: txResult.data.id,
      status: txResult.data.status,
      amount: txResult.data.amount,
      customerPhone: txResult.data.customer_phone,
      description: txResult.data.description,
      providerRequestId,
      providerQuery,
    }

    return jsonResponse(request, result)
  } catch (error) {
    console.error('STK status query failed', error)
    return jsonResponse(request, { error: 'Could not query STK status' }, 500)
  }
})