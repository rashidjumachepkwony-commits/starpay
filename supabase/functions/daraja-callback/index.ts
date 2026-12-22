import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  canProcessDarajaCallback,
  getDarajaTransactionStatus,
  parseDarajaCallback,
  PENDING_DARAJA_TRANSACTION_STATUSES,
} from '../_shared/daraja.ts'
import { readJson } from '../_shared/http.ts'

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (request.method === 'HEAD') return new Response(null, { status: 204 })
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  try {
    const body = await readJson(request)
    if (!body) return new Response('Invalid JSON', { status: 400 })

    const callbackResult = parseDarajaCallback(body)
    if (!callbackResult.resultCode || !callbackResult.checkoutRequestId) {
      return new Response('Malformed callback', { status: 400 })
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error('Supabase service configuration is incomplete')
    }

    const db = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
    const transactionResult = await db
      .from('transactions')
      .select('id,metadata,status')
      .eq('provider_request_id', callbackResult.checkoutRequestId)
      .maybeSingle()
    if (transactionResult.error) throw transactionResult.error

    const callbackSave = await db
      .from('transaction_callbacks')
      .upsert({
        transaction_id: transactionResult.data?.id ?? null,
        provider_request_id: callbackResult.checkoutRequestId,
        provider_conversation_id: callbackResult.merchantRequestId,
        result: getDarajaTransactionStatus(callbackResult.resultCode),
        raw_payload: body,
        processed: false,
      }, { onConflict: 'provider_request_id', ignoreDuplicates: true })
      .select('id,transaction_id,result,raw_payload,processed')
      .maybeSingle()
    if (callbackSave.error) throw callbackSave.error
    let callbackRecord = callbackSave.data
    if (!callbackRecord) {
      const existingCallback = await db
        .from('transaction_callbacks')
        .select('id,transaction_id,result,raw_payload,processed')
        .eq('provider_request_id', callbackResult.checkoutRequestId)
        .single()
      if (existingCallback.error) throw existingCallback.error
      callbackRecord = existingCallback.data
    }

    const savedCallback = parseDarajaCallback(asRecord(callbackRecord.raw_payload))
    if (callbackRecord.processed) {
      return new Response(JSON.stringify({
        status: 'processed',
        resultCode: savedCallback.resultCode,
        success: savedCallback.success,
        duplicate: true,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    }
    const result = callbackRecord.result as ReturnType<typeof getDarajaTransactionStatus>

    // Re-query after saving to cover callbacks that arrive before the initiating
    // request has stored the provider's CheckoutRequestID on its transaction.
    let linkedTransaction = transactionResult.data
    if (!linkedTransaction) {
      const linkedResult = await db
        .from('transactions')
        .select('id,metadata,status')
        .eq('provider_request_id', callbackResult.checkoutRequestId)
        .maybeSingle()
      if (linkedResult.error) throw linkedResult.error
      linkedTransaction = linkedResult.data
    }

    if (!linkedTransaction) {
      return new Response('Transaction is not available yet', { status: 503 })
    }

    if (!canProcessDarajaCallback(linkedTransaction.status, result)) {
      const callbackUpdate = await db
        .from('transaction_callbacks')
        .update({ transaction_id: linkedTransaction.id, processed: true })
        .eq('id', callbackRecord.id)
      if (callbackUpdate.error) throw callbackUpdate.error
      return new Response(JSON.stringify({
        status: 'already_final',
        transactionStatus: linkedTransaction.status,
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    }

    const now = new Date().toISOString()
    const transactionUpdate = await db
      .from('transactions')
      .update({
        status: result,
        provider_conversation_id: callbackResult.merchantRequestId,
        metadata: {
          ...asRecord(linkedTransaction.metadata),
          provider_result_code: savedCallback.resultCode,
          provider_result_description: savedCallback.resultDesc,
          mpesa_receipt_number: savedCallback.mpesaReceiptNumber,
          mpesa_transaction_date: savedCallback.transactionDate,
          mpesa_amount: savedCallback.amount,
        },
        callback_processed: true,
        processed_at: now,
        updated_at: now,
      })
      .eq('id', linkedTransaction.id)
      .in('status', [...PENDING_DARAJA_TRANSACTION_STATUSES, result])
    if (transactionUpdate.error) throw transactionUpdate.error

    const callbackUpdate = await db
      .from('transaction_callbacks')
      .update({ transaction_id: linkedTransaction.id, processed: true })
      .eq('id', callbackRecord.id)
    if (callbackUpdate.error) throw callbackUpdate.error

    return new Response(JSON.stringify({
      status: callbackResult.success ? 'processed' : 'rejected',
      resultCode: callbackResult.resultCode,
      success: callbackResult.success,
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  } catch (error) {
    console.error('Daraja callback handler error', error)
    return new Response('Internal error', { status: 500 })
  }
})
