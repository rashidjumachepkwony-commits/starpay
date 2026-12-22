export const DARAJA_BASE_URL = Deno.env.get('DARAJA_BASE_URL') ?? 'https://sandbox.safaricom.co.ke'
export const STK_PUSH_PASSKEY = Deno.env.get('DARAJA_LIPA_NA_MPESA_PASSKEY') ?? ''

export type PaymentEnvironment = 'SANDBOX' | 'PRODUCTION'

export const PENDING_DARAJA_TRANSACTION_STATUSES = ['INITIATED', 'PENDING'] as const

export function canApplyDarajaCallback(status: string): boolean {
  return PENDING_DARAJA_TRANSACTION_STATUSES.includes(status as typeof PENDING_DARAJA_TRANSACTION_STATUSES[number])
}

export function canProcessDarajaCallback(currentStatus: string, callbackStatus: string): boolean {
  return canApplyDarajaCallback(currentStatus) || currentStatus === callbackStatus
}

export function getDarajaQueryTransactionStatus(response: Record<string, unknown> | null): ReturnType<typeof getDarajaTransactionStatus> | null {
  if (!response || String(response.ResponseCode) !== '0') return null
  const resultCode = response.ResultCode
  if (
    (typeof resultCode !== 'string' && typeof resultCode !== 'number')
    || !/^\d+$/.test(String(resultCode))
  ) return null
  return getDarajaTransactionStatus(String(resultCode))
}

export function getDarajaBaseUrl(environment: PaymentEnvironment): string {
  return environment === 'SANDBOX'
    ? 'https://sandbox.safaricom.co.ke'
    : 'https://api.safaricom.co.ke'
}

export function formatDarajaTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}${values.month}${values.day}${values.hour}${values.minute}${values.second}`
}

export function validateCallbackUrl(callbackUrl: string): void {
  let url: URL
  try {
    url = new URL(callbackUrl)
  } catch {
    throw new Error('DARAJA_CALLBACK_URL must be an absolute HTTPS URL')
  }
  if (url.protocol !== 'https:' || !url.hostname) {
    throw new Error('DARAJA_CALLBACK_URL must be an absolute HTTPS URL')
  }
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>()
const TOKEN_EXPIRY_BUFFER_MS = 60_000
const tokenRefreshes = new Map<string, Promise<string>>()

export function basicAuthHeader(consumerKey: string, consumerSecret: string) {
  return `Basic ${btoa(`${consumerKey}:${consumerSecret}`)}`
}

export async function getAccessToken(consumerKey: string, consumerSecret: string, baseUrl?: string): Promise<string> {
  const url = baseUrl ?? DARAJA_BASE_URL
  const cacheKey = `${url}:${consumerKey}:${consumerSecret}`
  const cached = tokenCache.get(cacheKey)
  const now = Date.now()
  if (cached && cached.expiresAt > now + TOKEN_EXPIRY_BUFFER_MS) {
    return cached.token
  }
  const inFlight = tokenRefreshes.get(cacheKey)
  if (inFlight) return inFlight

  const refresh = (async () => {
    const response = await fetch(`${url}/oauth/v1/generate?grant_type=client_credentials`, {
      method: 'GET',
      headers: { Authorization: basicAuthHeader(consumerKey, consumerSecret) },
    })
    if (!response.ok) {
      throw new Error(`Daraja OAuth failed: ${response.status}`)
    }
    const data = await response.json() as { access_token?: string; expires_in?: string }
    if (!data.access_token) {
      throw new Error('Daraja OAuth response missing_access_token')
    }
    const expiresInSeconds = Number.parseInt(data.expires_in ?? '3599', 10)
    tokenCache.set(cacheKey, {
      token: data.access_token,
      expiresAt: Date.now() + expiresInSeconds * 1000,
    })
    return data.access_token
  })()
  tokenRefreshes.set(cacheKey, refresh)
  try {
    return await refresh
  } finally {
    tokenRefreshes.delete(cacheKey)
  }
}

export function normalizePhoneNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '')
  if (/^254[17]\d{8}$/.test(digits)) return digits
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`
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
  partyB: string
  transactionType: string
  passkey: string
  callbackUrl: string
  timestamp: string
}) {
  const { amount, phone, accountReference, description, shortcode, partyB, transactionType, passkey, callbackUrl, timestamp } = params
  return {
    BusinessShortCode: shortcode,
    Password: darajaPassword(shortcode, passkey, timestamp),
    Timestamp: timestamp,
    TransactionType: transactionType,
    Amount: Math.round(amount),
    PartyA: phone,
    PartyB: partyB,
    PhoneNumber: phone,
    CallBackURL: callbackUrl,
    AccountReference: accountReference,
    TransactionDesc: description,
  }
}

export function isAcceptedStkPushResponse(data: Record<string, unknown> | null): boolean {
  return data !== null
    && String(data.ResponseCode) === '0'
    && typeof data.CheckoutRequestID === 'string'
    && data.CheckoutRequestID.trim().length > 0
}

export async function initiateStkPush(params: {
  accessToken: string
  shortcode: string
  partyB: string
  passkey: string
  amount: number
  phone: string
  accountReference: string
  description: string
  transactionType: string
  callbackUrl: string
  timestamp: string
  baseUrl?: string
}) {
  const { accessToken, shortcode, partyB, passkey, amount, phone, accountReference, description, transactionType, callbackUrl, timestamp, baseUrl } = params
  const url = baseUrl ?? DARAJA_BASE_URL
  const payload = buildStkPushPayload({
    amount, phone, accountReference, description, shortcode, partyB, transactionType, passkey, callbackUrl, timestamp,
  })

  const response = await fetch(`${url}/mpesa/stkpush/v1/processrequest`, {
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
  baseUrl?: string
}) {
  const { accessToken, checkoutRequestId, shortcode, passkey, timestamp, baseUrl } = params
  const url = baseUrl ?? DARAJA_BASE_URL
  const body = {
    BusinessShortCode: shortcode,
    Password: darajaPassword(shortcode, passkey, timestamp),
    Timestamp: timestamp,
    CheckoutRequestID: checkoutRequestId,
  }
  const response = await fetch(`${url}/mpesa/stkpushquery/v1/query`, {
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

export function getDarajaTransactionStatus(resultCode: string): 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'TIMEOUT' {
  if (resultCode === '0') return 'SUCCESS'
  if (resultCode === '1032') return 'CANCELLED'
  if (resultCode === '1037') return 'TIMEOUT'
  return 'FAILED'
}

export function parseDarajaCallback(payload: Record<string, unknown>): DarajaCallbackResult {
  const body = payload.Body
  const bodyRecord = typeof body === 'object' && body !== null && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {}
  const callback = bodyRecord.stkCallback
  const stkCallback = typeof callback === 'object' && callback !== null && !Array.isArray(callback)
    ? callback as Record<string, unknown>
    : {}
  const callbackMetadata = stkCallback.CallbackMetadata
  const metadataRecord = typeof callbackMetadata === 'object' && callbackMetadata !== null && !Array.isArray(callbackMetadata)
    ? callbackMetadata as Record<string, unknown>
    : {}
  const itemList = Array.isArray(metadataRecord.Item)
    ? metadataRecord.Item as Array<Record<string, unknown>>
    : []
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
