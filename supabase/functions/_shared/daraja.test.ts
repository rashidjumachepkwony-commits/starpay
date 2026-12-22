// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { resolveAccountReference } from './payment-method.ts'

describe('payment method account references', () => {
  it('uses the saved reference for fixed PayBill methods', () => {
    expect(resolveAccountReference({
      mode: 'FIXED',
      configuredReference: '107823',
      submittedReference: 'untrusted-input',
      legacyAccount: false,
      idempotencyKey: '0123456789abcdef',
    })).toBe('107823')
  })

  it('requires and validates a customer reference for customer PayBill methods', () => {
    expect(resolveAccountReference({
      mode: 'CUSTOMER_INPUT',
      configuredReference: null,
      submittedReference: 'CUST123',
      legacyAccount: false,
      idempotencyKey: '0123456789abcdef',
    })).toBe('CUST123')
    expect(() => resolveAccountReference({
      mode: 'CUSTOMER_INPUT',
      configuredReference: null,
      submittedReference: 'invalid ref',
      legacyAccount: false,
      idempotencyKey: '0123456789abcdef',
    })).toThrow('1 to 12')
  })

  it('generates a reference without customer input for new NONE methods', () => {
    expect(resolveAccountReference({
      mode: 'NONE',
      configuredReference: null,
      submittedReference: undefined,
      legacyAccount: false,
      idempotencyKey: '0123456789abcdef',
    })).toBe('SP0123456789')
  })

  it('preserves the prior reference value for legacy configurations', () => {
    expect(resolveAccountReference({
      mode: 'NONE',
      configuredReference: null,
      submittedReference: 'legacy-merchant-reference',
      legacyAccount: true,
      idempotencyKey: '0123456789abcdef',
    })).toBe('legacy-merchant-reference')
  })
})

describe('Daraja request helpers', () => {
  let daraja: typeof import('./daraja.ts')

  beforeAll(async () => {
    vi.stubGlobal('Deno', {
      env: {
        get: (name: string) => name === 'PAYMENT_CREDENTIALS_ENCRYPTION_KEY' ? 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' : undefined,
      },
    })
    daraja = await import('./daraja.ts')
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('formats the timestamp as Nairobi YYYYMMDDHHmmss', () => {
    expect(daraja.formatDarajaTimestamp(new Date('2026-12-08T05:18:08.530Z'))).toBe('20261208081808')
  })

  it.each([
    ['0712345678', '254712345678'],
    ['+254 712 345 678', '254712345678'],
    ['0112345678', '254112345678'],
    ['+254 112 345 678', '254112345678'],
  ])('normalizes Kenyan phone %s for Daraja', (input, expected) => {
    expect(daraja.normalizePhoneNumber(input)).toBe(expected)
  })

  it('maps callback cancellation and timeout results without changing success handling', () => {
    expect(daraja.getDarajaTransactionStatus('0')).toBe('SUCCESS')
    expect(daraja.getDarajaTransactionStatus('1032')).toBe('CANCELLED')
    expect(daraja.getDarajaTransactionStatus('1037')).toBe('TIMEOUT')
    expect(daraja.getDarajaTransactionStatus('1')).toBe('FAILED')
  })

  it('only allows callbacks to change a transaction that is still in progress', () => {
    expect(daraja.canApplyDarajaCallback('INITIATED')).toBe(true)
    expect(daraja.canApplyDarajaCallback('PENDING')).toBe(true)
    expect(daraja.canApplyDarajaCallback('SUCCESS')).toBe(false)
    expect(daraja.canApplyDarajaCallback('FAILED')).toBe(false)
    expect(daraja.canApplyDarajaCallback('REVERSED')).toBe(false)
  })

  it('allows matching final callbacks to enrich details without replacing a different final result', () => {
    expect(daraja.canProcessDarajaCallback('PENDING', 'SUCCESS')).toBe(true)
    expect(daraja.canProcessDarajaCallback('SUCCESS', 'SUCCESS')).toBe(true)
    expect(daraja.canProcessDarajaCallback('FAILED', 'SUCCESS')).toBe(false)
  })

  it.each([
    [{ ResponseCode: '0', ResultCode: '0' }, 'SUCCESS'],
    [{ ResponseCode: '0', ResultCode: 1032 }, 'CANCELLED'],
    [{ ResponseCode: '0', ResultCode: '1037' }, 'TIMEOUT'],
    [{ ResponseCode: '0', ResultCode: '1' }, 'FAILED'],
  ] as const)('maps a completed Daraja query response to %s', (response, expected) => {
    expect(daraja.getDarajaQueryTransactionStatus(response)).toBe(expected)
  })

  it.each([
    null,
    {},
    { ResponseCode: '1', ResultCode: '0' },
    { ResponseCode: '0' },
    { ResponseCode: '0', ResultCode: 'pending' },
  ])('does not reconcile an incomplete or rejected Daraja query response: %s', (response) => {
    expect(daraja.getDarajaQueryTransactionStatus(response)).toBeNull()
  })

  it('uses the store shortcode and the separate Buy Goods Till number in STK fields', () => {
    const payload = daraja.buildStkPushPayload({
      amount: 1,
      phone: '254700000000',
      accountReference: 'test',
      description: 'test',
      shortcode: '5433892',
      partyB: '4776548',
      transactionType: 'CustomerBuyGoodsOnline',
      passkey: 'passkey',
      callbackUrl: 'https://example.test/callback',
      timestamp: '20261208081808',
    })

    expect(payload.BusinessShortCode).toBe('5433892')
    expect(payload.PartyB).toBe('4776548')
  })

  it('uses the PayBill shortcode and customer reference for PayBill STK fields', () => {
    const payload = daraja.buildStkPushPayload({
      amount: 1,
      phone: '254700000000',
      accountReference: 'CUST123',
      description: 'test',
      shortcode: '420200',
      partyB: '420200',
      transactionType: 'CustomerPayBillOnline',
      passkey: 'passkey',
      callbackUrl: 'https://example.test/callback',
      timestamp: '20261208081808',
    })

    expect(payload.TransactionType).toBe('CustomerPayBillOnline')
    expect(payload.BusinessShortCode).toBe('420200')
    expect(payload.PartyB).toBe('420200')
    expect(payload.AccountReference).toBe('CUST123')
  })

  it('only treats an STK response with a zero response code and checkout ID as accepted', () => {
    expect(daraja.isAcceptedStkPushResponse({
      ResponseCode: '0',
      CheckoutRequestID: 'ws_CO_test',
    })).toBe(true)
    expect(daraja.isAcceptedStkPushResponse({
      ResponseCode: '1',
      CheckoutRequestID: 'ws_CO_test',
    })).toBe(false)
    expect(daraja.isAcceptedStkPushResponse({
      ResponseCode: '0',
    })).toBe(false)
    expect(daraja.isAcceptedStkPushResponse(null)).toBe(false)
  })

  it('round-trips credentials using the keys persisted by payment configuration', async () => {
    const encryption = await import('./encryption.ts')
    const credentials = {
      consumer_key: 'consumer-key',
      consumer_secret: 'consumer-secret',
      passkey: 'passkey',
    }

    const encrypted = await encryption.encryptCredentials(credentials)

    await expect(encryption.decryptCredentials(encrypted.ciphertextBase64, encrypted.nonceBase64))
      .resolves.toEqual(credentials)
  })

  it('validates callback URLs without making a network request', () => {
    expect(() => daraja.validateCallbackUrl('https://example.test/callback')).not.toThrow()
    expect(() => daraja.validateCallbackUrl('/api/daraja-callback')).toThrow('absolute HTTPS URL')
    expect(() => daraja.validateCallbackUrl('http://example.test/callback')).toThrow('absolute HTTPS URL')
  })

  it.each([
    ['SANDBOX', 'https://sandbox.safaricom.co.ke/mpesa/stkpushquery/v1/query'],
    ['PRODUCTION', 'https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query'],
  ] as const)('queries STK status against the %s environment', async (environment, expectedUrl) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await daraja.queryStkStatus({
      accessToken: 'test-token',
      checkoutRequestId: 'ws_CO_test',
      shortcode: '123456',
      passkey: 'test-passkey',
      timestamp: '20261208081808',
      baseUrl: daraja.getDarajaBaseUrl(environment),
    })

    expect(fetchMock).toHaveBeenCalledWith(expectedUrl, expect.objectContaining({ method: 'POST' }))
  })
})
