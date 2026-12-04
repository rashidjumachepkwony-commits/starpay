import { authenticate } from '../_shared/auth.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'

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
      .select('id,idempotency_key,provider_request_id,status,customer_phone,amount,description')
      .eq('id', transactionId)
      .maybeSingle()
    if (txResult.error) throw txResult.error
    if (!txResult.data) return jsonResponse(request, { error: 'Transaction not found' }, 404)

    const providerRequestId = txResult.data.provider_request_id ?? fallback ?? null

    const result = {
      transactionId: txResult.data.id,
      status: txResult.data.status,
      amount: txResult.data.amount,
      customerPhone: txResult.data.customer_phone,
      description: txResult.data.description,
      providerRequestId,
    }

    return jsonResponse(request, result)
  } catch (error) {
    console.error('STK status query failed', error)
    return jsonResponse(request, { error: 'Could not query STK status' }, 500)
  }
})