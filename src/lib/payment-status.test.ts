import { describe, expect, it } from 'vitest'
import { getPaymentFailureMessage } from './payment-status'

describe('payment failure messages', () => {
  it('maps insufficient balance without exposing the provider description', () => {
    expect(getPaymentFailureMessage('FAILED', '1', 'Insufficient balance')).toEqual({
      title: 'Insufficient M-PESA Balance',
      message: 'The customer does not have enough M-PESA balance to complete this payment. Ask the customer to top up and try again.',
    })
  })

  it('maps cancellation and timeout statuses', () => {
    expect(getPaymentFailureMessage('CANCELLED', '1032', null).title).toBe('Payment Cancelled')
    expect(getPaymentFailureMessage('TIMEOUT', '1037', null).title).toBe('Payment Timed Out')
  })

  it('uses a safe fallback for other provider failures', () => {
    expect(getPaymentFailureMessage('FAILED', '9999', 'raw provider details')).toEqual({
      title: 'Payment Not Completed',
      message: 'Safaricom did not confirm this payment. Verify the customer details and transaction history before trying again.',
    })
  })
})
