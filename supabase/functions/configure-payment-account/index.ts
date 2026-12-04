import { authenticate, isSuperAdmin } from '../_shared/auth.ts'
import { encryptCredentials } from '../_shared/encryption.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const shortcodePattern = /^[0-9]{5,12}$/

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return optionsResponse(request)
  if (request.method !== 'POST') {
    return jsonResponse(request, { error: 'Method not allowed' }, 405)
  }

  const { context, error: authError } = await authenticate(request)
  if (!context) return authError

  const body = await readJson(request)
  if (!body) return jsonResponse(request, { error: 'Invalid JSON body' }, 400)

  const merchantId = body.merchant_id
  const accountType = body.account_type
  const environment = body.environment
  const shortcode = body.business_shortcode
  const consumerKey = body.consumer_key
  const consumerSecret = body.consumer_secret
  const passkey = body.passkey

  if (typeof merchantId !== 'string' || !uuidPattern.test(merchantId)) {
    return jsonResponse(request, { error: 'Valid merchant_id is required' }, 400)
  }
  if (accountType !== 'BUY_GOODS' && accountType !== 'PAYBILL') {
    return jsonResponse(request, { error: 'Invalid payment account type' }, 400)
  }
  if (environment !== 'SANDBOX' && environment !== 'PRODUCTION') {
    return jsonResponse(request, { error: 'Invalid payment environment' }, 400)
  }
  if (typeof shortcode !== 'string' || !shortcodePattern.test(shortcode)) {
    return jsonResponse(request, { error: 'Business shortcode must contain 5 to 12 digits' }, 400)
  }
  if (
    typeof consumerKey !== 'string' || consumerKey.length < 1 || consumerKey.length > 1024 ||
    typeof consumerSecret !== 'string' || consumerSecret.length < 1 || consumerSecret.length > 1024 ||
    typeof passkey !== 'string' || passkey.length < 1 || passkey.length > 2048
  ) {
    return jsonResponse(request, { error: 'Complete valid Daraja credentials are required' }, 400)
  }

  try {
    const [{ data: merchant, error: merchantError }, admin] = await Promise.all([
      context.db.from('merchants').select('id,approval_status').eq('id', merchantId).maybeSingle(),
      isSuperAdmin(context.db, context.user.id),
    ])
    if (merchantError) throw merchantError
    if (!merchant) return jsonResponse(request, { error: 'Merchant not found' }, 404)

    if (!admin) {
      const { data: membership, error: membershipError } = await context.db
        .from('merchant_users')
        .select('role,is_active')
        .eq('merchant_id', merchantId)
        .eq('user_id', context.user.id)
        .maybeSingle()
      if (membershipError) throw membershipError
      if (!membership || !membership.is_active || membership.role !== 'MERCHANT_OWNER') {
        return jsonResponse(request, { error: 'Merchant owner access required' }, 403)
      }
      if (merchant.approval_status === 'REJECTED' || merchant.approval_status === 'SUSPENDED') {
        return jsonResponse(request, { error: 'This merchant cannot configure payment accounts' }, 403)
      }
    }

    const { ciphertextBase64, nonceBase64 } = await encryptCredentials({
      consumer_key: consumerKey,
      consumer_secret: consumerSecret,
      passkey,
    })
    const transactionType = accountType === 'BUY_GOODS'
      ? 'CustomerBuyGoodsOnline'
      : 'CustomerPayBillOnline'

    const { data: account, error: saveError } = await context.db.rpc('save_merchant_payment_account', {
      p_merchant_id: merchantId,
      p_provider: 'DARAJA',
      p_account_type: accountType,
      p_business_shortcode: shortcode,
      p_environment: environment,
      p_transaction_type: transactionType,
      p_submitted_by: context.user.id,
      p_ciphertext_base64: ciphertextBase64,
      p_nonce_base64: nonceBase64,
    })
    if (saveError) throw saveError

    return jsonResponse(request, { account })
  } catch (error) {
    console.error('Payment account configuration failed', error)
    return jsonResponse(request, { error: 'Could not save payment configuration' }, 500)
  }
})
