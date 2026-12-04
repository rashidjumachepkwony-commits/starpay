import { authenticate, isSuperAdmin } from '../_shared/auth.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return optionsResponse(request)
  if (request.method !== 'POST') {
    return jsonResponse(request, { error: 'Method not allowed' }, 405)
  }

  const { context, error: authError } = await authenticate(request)
  if (!context) return authError

  try {
    if (!(await isSuperAdmin(context.db, context.user.id))) {
      return jsonResponse(request, { error: 'Super administrator access required' }, 403)
    }

    const body = await readJson(request)
    if (!body) return jsonResponse(request, { error: 'Invalid JSON body' }, 400)
    if (typeof body.payment_account_id !== 'string' || !uuidPattern.test(body.payment_account_id)) {
      return jsonResponse(request, { error: 'Valid payment_account_id is required' }, 400)
    }
    if (!['APPROVED', 'REJECTED', 'DISABLED'].includes(String(body.status))) {
      return jsonResponse(request, { error: 'Invalid review status' }, 400)
    }
    if (body.review_note !== undefined && typeof body.review_note !== 'string') {
      return jsonResponse(request, { error: 'review_note must be a string' }, 400)
    }

    const { data, error } = await context.db.rpc('review_merchant_payment_account', {
      p_payment_account_id: body.payment_account_id,
      p_status: body.status,
      p_reviewed_by: context.user.id,
      p_review_note: typeof body.review_note === 'string' ? body.review_note.slice(0, 500) : null,
    })
    if (error) throw error
    return jsonResponse(request, { account: data })
  } catch (error) {
    console.error('Payment account review failed', error)
    return jsonResponse(request, { error: 'Could not review payment configuration' }, 500)
  }
})
