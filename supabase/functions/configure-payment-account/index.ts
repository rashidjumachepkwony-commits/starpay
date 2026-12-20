import { authenticate, isSuperAdmin } from '../_shared/auth.ts'
import { encryptCredentials } from '../_shared/encryption.ts'
import { jsonResponse, optionsResponse, readJson } from '../_shared/http.ts'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const shortcodePattern = /^[0-9]{5,12}$/
type MethodCode = 'BUY_GOODS' | 'PAYBILL_FIXED' | 'PAYBILL_CUSTOMER' | 'PAYBILL_NONE'
type AccountReferenceMode = 'NONE' | 'FIXED' | 'CUSTOMER_INPUT'

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return optionsResponse(request)
  if (request.method !== 'POST') {
    return jsonResponse(request, { error: 'Method not allowed' }, 405)
  }

  const { context, error: authError } = await authenticate(request)
  if (!context) return authError

  const body = await readJson(request)
  if (!body) return jsonResponse(request, { error: 'Invalid JSON body' }, 400)

  const action = body.action ?? 'UPSERT'
  const merchantId = body.merchant_id
  const accountType = body.account_type
  const environment = body.environment
  const shortcode = body.business_shortcode
  const consumerKey = body.consumer_key
  const consumerSecret = body.consumer_secret
  const passkey = body.passkey
  const paymentAccountId = body.payment_account_id
  const partyBShortcode = body.party_b_shortcode
  let credentialRequest: { id: string; action: 'UPDATE' | 'DELETE' | 'SET_ACTIVE'; partyBShortcode?: string; active?: boolean } | null = null
  let configuration: {
    accountType: 'BUY_GOODS' | 'PAYBILL'
    methodCode?: MethodCode
    environment: 'SANDBOX' | 'PRODUCTION'
    shortcode: string
    partyBShortcode: string
    accountReferenceMode?: AccountReferenceMode
    accountReference?: string | null
    paymentMethodId?: string | null
    consumerKey: string | null
    consumerSecret: string | null
    passkey: string | null
  } | null = null

  if (typeof merchantId !== 'string' || !uuidPattern.test(merchantId)) {
    return jsonResponse(request, { error: 'Valid merchant_id is required' }, 400)
  }
  if (action !== 'UPSERT' && action !== 'UPDATE' && action !== 'DELETE' && action !== 'SET_ACTIVE') {
    return jsonResponse(request, { error: 'Invalid payment credential action' }, 400)
  }
  if (action === 'UPSERT') {
    if (accountType !== 'BUY_GOODS' && accountType !== 'PAYBILL') {
      return jsonResponse(request, { error: 'Invalid payment account type' }, 400)
    }
    if (environment !== 'SANDBOX' && environment !== 'PRODUCTION') {
      return jsonResponse(request, { error: 'Invalid payment environment' }, 400)
    }
    if (typeof shortcode !== 'string' || !shortcodePattern.test(shortcode)) {
      return jsonResponse(request, { error: 'Business shortcode must contain 5 to 12 digits' }, 400)
    }
    if (typeof partyBShortcode !== 'string' || !shortcodePattern.test(partyBShortcode)) {
      return jsonResponse(request, { error: 'Valid PartyB shortcode is required and must match the PayBill shortcode' }, 400)
    }
    const methodCode = body.method_code
    const referenceMode = body.account_reference_mode
    const accountReference = body.account_reference
    if (methodCode !== undefined) {
      if (!['BUY_GOODS', 'PAYBILL_FIXED', 'PAYBILL_CUSTOMER', 'PAYBILL_NONE'].includes(String(methodCode))) {
        return jsonResponse(request, { error: 'Invalid payment method' }, 400)
      }
      if (
        (methodCode === 'BUY_GOODS' && (accountType !== 'BUY_GOODS' || referenceMode !== 'NONE' || accountReference != null))
        || (methodCode === 'PAYBILL_FIXED' && (
          accountType !== 'PAYBILL'
          || referenceMode !== 'FIXED'
          || typeof accountReference !== 'string'
          || !/^[A-Za-z0-9]{1,12}$/.test(accountReference)
        ))
        || (methodCode === 'PAYBILL_CUSTOMER' && (accountType !== 'PAYBILL' || referenceMode !== 'CUSTOMER_INPUT' || accountReference != null))
        || (methodCode === 'PAYBILL_NONE' && (accountType !== 'PAYBILL' || referenceMode !== 'NONE' || accountReference != null))
        || (accountType === 'PAYBILL' && partyBShortcode !== shortcode)
      ) {
        return jsonResponse(request, { error: 'Payment method, account reference mode and PayBill settings do not match' }, 400)
      }
    }
    const enteredCredentialCount = [consumerKey, consumerSecret, passkey].filter((value) => typeof value === 'string' && value.length > 0).length
    const hasCredentials = enteredCredentialCount === 3
    const hasMethodId = typeof body.payment_method_id === 'string' && uuidPattern.test(body.payment_method_id)
    if (
      (enteredCredentialCount !== 3 && !(enteredCredentialCount === 0 && methodCode !== undefined && hasMethodId)) ||
      (hasCredentials && (
        typeof consumerKey !== 'string' || consumerKey.length > 1024 ||
        typeof consumerSecret !== 'string' || consumerSecret.length > 1024 ||
        typeof passkey !== 'string' || passkey.length > 2048
      ))
    ) {
      return jsonResponse(request, { error: 'Complete valid Daraja credentials are required' }, 400)
    }
    if (body.payment_method_id !== undefined && body.payment_method_id !== null && !hasMethodId) {
      return jsonResponse(request, { error: 'Valid payment_method_id is required' }, 400)
    }
    configuration = {
      accountType,
      methodCode: methodCode as MethodCode | undefined,
      environment,
      shortcode,
      partyBShortcode,
      accountReferenceMode: referenceMode as AccountReferenceMode | undefined,
      accountReference: typeof accountReference === 'string' ? accountReference : null,
      paymentMethodId: typeof body.payment_method_id === 'string' ? body.payment_method_id : null,
      consumerKey: hasCredentials ? consumerKey as string : null,
      consumerSecret: hasCredentials ? consumerSecret as string : null,
      passkey: hasCredentials ? passkey as string : null,
    }
  } else {
    if (typeof paymentAccountId !== 'string' || !uuidPattern.test(paymentAccountId)) {
      return jsonResponse(request, { error: 'Valid payment_account_id is required' }, 400)
    }
    if (action === 'UPDATE') {
      if (typeof partyBShortcode !== 'string' || !shortcodePattern.test(partyBShortcode)) {
        return jsonResponse(request, { error: 'Valid Till number is required' }, 400)
      }
      credentialRequest = { id: paymentAccountId, action, partyBShortcode }
    } else if (action === 'SET_ACTIVE') {
      if (typeof body.is_active !== 'boolean') {
        return jsonResponse(request, { error: 'is_active must be a boolean' }, 400)
      }
      credentialRequest = { id: paymentAccountId, action, active: body.is_active }
    } else {
      credentialRequest = { id: paymentAccountId, action }
    }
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

    if (action !== 'UPSERT') {
      if (!credentialRequest) {
        return jsonResponse(request, { error: 'Valid payment_account_id is required' }, 400)
      }
      const accountResult = await context.db
        .from('merchant_payment_accounts')
        .select('id,account_type')
        .eq('id', credentialRequest.id)
        .eq('merchant_id', merchantId)
        .maybeSingle()
      if (accountResult.error) throw accountResult.error
      if (!accountResult.data) return jsonResponse(request, { error: 'Payment account not found' }, 404)

      if (credentialRequest.action === 'SET_ACTIVE') {
        if (accountResult.data.account_type !== 'BUY_GOODS' && accountResult.data.account_type !== 'PAYBILL') {
          return jsonResponse(request, { error: 'Unsupported payment method' }, 400)
        }
        const { data: method, error: activeError } = await context.db.rpc(
          'set_merchant_payment_method_active',
          {
            p_payment_method_id: credentialRequest.id,
            p_active: credentialRequest.active,
            p_submitted_by: context.user.id,
          },
        )
        if (activeError) throw activeError
        return jsonResponse(request, { method })
      }

      if (credentialRequest.action === 'UPDATE') {
        if (accountResult.data.account_type !== 'BUY_GOODS' || !credentialRequest.partyBShortcode) {
          return jsonResponse(request, { error: 'A Till number update is only valid for a Buy Goods account' }, 400)
        }
        const { data: change, error: updateRequestError } = await context.db.rpc(
          'request_merchant_payment_account_update',
          {
            p_payment_account_id: credentialRequest.id,
            p_party_b_shortcode: credentialRequest.partyBShortcode,
            p_submitted_by: context.user.id,
          },
        )
        if (updateRequestError) throw updateRequestError
        return jsonResponse(request, { change })
      }

      const { data: change, error: deleteRequestError } = await context.db.rpc(
        'request_merchant_payment_credential_deletion',
        {
          p_payment_account_id: credentialRequest.id,
          p_submitted_by: context.user.id,
        },
      )
      if (deleteRequestError) throw deleteRequestError
      return jsonResponse(request, { change })
    }

    if (!configuration) {
      return jsonResponse(request, { error: 'Complete valid Daraja credentials are required' }, 400)
    }
    const encryptedCredentials = configuration.consumerKey && configuration.consumerSecret && configuration.passkey
      ? await encryptCredentials({
          consumer_key: configuration.consumerKey,
          consumer_secret: configuration.consumerSecret,
          passkey: configuration.passkey,
        })
      : null
    const ciphertextBase64 = encryptedCredentials?.ciphertextBase64 ?? null
    const nonceBase64 = encryptedCredentials?.nonceBase64 ?? null
    const transactionType = configuration.accountType === 'BUY_GOODS'
      ? 'CustomerBuyGoodsOnline'
      : 'CustomerPayBillOnline'

    const rpcName = configuration.methodCode ? 'save_merchant_payment_method' : 'save_merchant_payment_account'
    const rpcArgs = configuration.methodCode
      ? {
          p_payment_method_id: configuration.paymentMethodId ?? null,
          p_merchant_id: merchantId,
          p_method_code: configuration.methodCode,
          p_business_shortcode: configuration.shortcode,
          p_party_b_shortcode: configuration.partyBShortcode,
          p_environment: configuration.environment,
          p_account_reference_mode: configuration.accountReferenceMode,
          p_account_reference: configuration.accountReference ?? null,
          p_submitted_by: context.user.id,
          p_ciphertext_base64: ciphertextBase64,
          p_nonce_base64: nonceBase64,
        }
      : {
          p_merchant_id: merchantId,
          p_provider: 'DARAJA',
          p_account_type: configuration.accountType,
          p_business_shortcode: configuration.shortcode,
          p_party_b_shortcode: configuration.partyBShortcode,
          p_environment: configuration.environment,
          p_transaction_type: transactionType,
          p_submitted_by: context.user.id,
          p_ciphertext_base64: ciphertextBase64,
          p_nonce_base64: nonceBase64,
        }
    const { data: account, error: saveError } = await context.db.rpc(rpcName, rpcArgs)
    if (saveError) throw saveError

    return jsonResponse(request, { account, change_pending: true })
  } catch (error) {
    console.error('Payment account configuration failed', error)
    return jsonResponse(request, { error: 'Could not save payment configuration', detail: error?.message ?? String(error) }, 500)
  }
})
