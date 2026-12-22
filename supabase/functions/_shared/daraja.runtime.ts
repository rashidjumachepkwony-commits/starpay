import {
  canApplyDarajaCallback,
  canProcessDarajaCallback,
  getDarajaQueryTransactionStatus,
  validateCallbackUrl,
} from './daraja.ts'

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) {
    throw new Error(`Expected ${String(expected)}, received ${String(actual)}`)
  }
}

function assertThrows(callback: () => void): void {
  let threw = false
  try {
    callback()
  } catch {
    threw = true
  }
  if (!threw) throw new Error('Expected callback URL validation to throw')
}

Deno.test('Deno runtime validates the HTTPS callback URL without a network request', () => {
  validateCallbackUrl('https://example.test/daraja-callback')
  assertThrows(() => validateCallbackUrl('http://example.test/daraja-callback'))
})

Deno.test('Deno runtime only reconciles completed query results for in-progress transactions', () => {
  assertEquals(getDarajaQueryTransactionStatus({ ResponseCode: '0', ResultCode: '0' }), 'SUCCESS')
  assertEquals(getDarajaQueryTransactionStatus({ ResponseCode: '0', ResultCode: '1032' }), 'CANCELLED')
  assertEquals(getDarajaQueryTransactionStatus({ ResponseCode: '0', ResultCode: '1037' }), 'TIMEOUT')
  assertEquals(getDarajaQueryTransactionStatus({ ResponseCode: '0' }), null)
  assertEquals(getDarajaQueryTransactionStatus({ ResponseCode: '1', ResultCode: '0' }), null)
  assertEquals(canApplyDarajaCallback('PENDING'), true)
  assertEquals(canApplyDarajaCallback('SUCCESS'), false)
  assertEquals(canProcessDarajaCallback('SUCCESS', 'SUCCESS'), true)
  assertEquals(canProcessDarajaCallback('FAILED', 'SUCCESS'), false)
})
