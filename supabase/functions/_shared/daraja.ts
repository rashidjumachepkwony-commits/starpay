export const DARAJA_BASE_URL = Deno.env.get('DARAJA_BASE_URL') ?? 'https://sandbox.safaricom.co.ke'
export const STK_PUSH_PASSKEY = Deno.env.get('DARAJA_LIPA_NA_MPESA_PASSKEY') ?? ''

const tokenCache = new Map<string, { token: string; expiresAt: number }>()
const TOKEN_EXPIRY_BUFFER_MS = 60_000

export function basicAuthHeader(consumerKey: string, consumerSecret: string) {
  return `Basic ${btoa(`${consumerKey}:${consumerSecret}`)}`
}

export async function getAccessToken(consumerKey: string, consumerSecret: string): Promise<string> {
  const cacheKey = `${consumerKey}:${consumerSecret}`
  const cached = tokenCache.get(cacheKey)
  const now = Date.now()
  if (cached && cached.expiresAt > now + TOKEN_EXPIRY_BUFFER_MS) {
    return cached.token
  }

  const response = await fetch(`${DARAJA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: { Authorization: basicAuthHeader(consumerKey, consumerSecret) },
  })
  if (!response.ok) {
    throw new Error(`Daraja OAuth failed: ${response.status}`)
  }
  const data = await response.json() as { access_token?: string; expires_in?: string }
  if (!data.access_token) {
    throw new Error('Daraja OAuth response missing access_token')
  }
  const expiresInSeconds = Number.parseInt(data.expires_in ?? '3599', 10)
  tokenCache.set(cacheKey, {
    token: data.access_token,
    expiresAt: now + expiresInSeconds * 1000,
  })
  return data.access_token
}

export function normalizePhoneNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '')
  if (/^254\d{9}$/.test(digits)) return digits
  if (/^7\d{8}$/.test(digits)) return `254${digits}`
  if (/^0?7\d{8}$/.test(digits)) return `254${digits.replace(/^0/, '')}`
  throw new Error('Invalid phone number format')
}

function darajaPassword(shortcode: string, passkey: string, timestamp: string) {
  return btoa(`${shortcode}${passkey}${timestamp}`)
}

export function buildStkPushPayload(params: {
  amount: number
  phone: string
  accountReference: string
  description: string
  shortcode: string
  transactionType: string
  passkey: string
  callbackUrl: string
  timestamp: string
}) {
  const { amount, phone, accountReference, description, shortcode, transactionType, passkey, callbackUrl, timestamp } = params
  return {
    BusinessShortCode: shortcode,
    Password: darajaPassword(shortcode, passkey, timestamp),
    Timestamp: timestamp,
    TransactionType: transactionType,
    Amount: Math.round(amount),
    PartyA: phone,
    PartyB: shortcode,
    PhoneNumber: phone,
    CallBackURL: callbackUrl,
    AccountReference: accountReference,
    TransactionDesc: description,
  }
}

export async function initiateStkPush(params: {
  accessToken: string
  shortcode: string
  passkey: string
  amount: number
  phone: string
  accountReference: string
  description: string
  transactionType: string
  callbackUrl: string
  timestamp: string
}) {
  const { accessToken, shortcode, passkey, amount, phone, accountReference, description, transactionType, callbackUrl, timestamp } = params
  const payload = buildStkPushPayload({
    amount, phone, accountReference, description, shortcode, transactionType, passkey, callbackUrl, timestamp,
  })

  const response = await fetch(`${DARAJA_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  const data = await response.json().catch(() => null) as Record<string, unknown> | null
  return { ok: response.ok, status: response.status, data }
}

export async function queryStkStatus(params: {
  accessToken: string
  checkoutRequestId: string
  shortcode: string
  passkey: string
  timestamp: string
}) {
  const { accessToken, checkoutRequestId, shortcode, passkey, timestamp } = params
  const body = {
    BusinessShortCode: shortcode,
    Password: darajaPassword(shortcode, passkey, timestamp),
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  }
  const response = await fetch(`${DARAJA_BASE_URL}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => null) as Record<string, unknown> | null
  return { ok: response.ok, status: response.status, data }
}

export type DarajaCallbackResult = {
  resultCode: string
  resultDesc: string
  checkoutRequestId: string | null
  merchantRequestId: string | null
  amount: number | null
  phone: string | null
  mpesaReceiptNumber: string | null
  transactionDate: string | null
  success: boolean
}

export function parseDarajaCallback(payload: Record<string, unknown>): DarajaCallbackResult {
  const stkCallback = (payload?.Body?.stkCallback ?? {}) as Record<string, unknown>
  const itemList = (stkCallback?.CallbackMetadata?.Item ?? []) as Array<Record<string, unknown>>
  const items: Record<string, unknown> = {}
  for (const item of itemList) {
    if (typeof item.Name === 'string') items[item.Name] = item.Value
  }
  const resultCode = String(stkCallback.ResultCode ?? '')
  return {
    resultCode,
    resultDesc: String(stkCallback.ResultDesc ?? ''),
    checkoutRequestId: typeof stkCallback.CheckoutRequestID === 'string' ? stkCallback.CheckoutRequestID : null,
    merchantRequestId: typeof stkCallback.MerchantRequestID === 'string' ? stkCallback.MerchantRequestID : null,
    amount: items.Amount != null ? Number(items.Amount) : null,
    phone: items.PhoneNumber != null ? String(items.PhoneNumber) : null,
    mpesaReceiptNumber: items.MpesaReceiptNumber != null ? String(items.MpesaReceiptNumber) : null,
    transactionDate: items.TransactionDate != null ? String(items.TransactionDate) : null,
    success: resultCode === '0',
  }
}
