import type { TransactionStatus } from './format'

export type PaymentFailureMessage = {
  title: string
  message: string
}

export function getPaymentFailureMessage(
  status: TransactionStatus,
  resultCode: string | null,
  resultDescription: string | null,
): PaymentFailureMessage {
  if (status === 'CANCELLED' || resultCode === '1032') {
    return {
      title: 'Payment Cancelled',
      message: 'The customer cancelled the payment request.',
    }
  }
  if (status === 'TIMEOUT' || resultCode === '1037') {
    return {
      title: 'Payment Timed Out',
      message: 'The payment has not been completed within the expected time. Check the transaction status before trying again.',
    }
  }

  const description = resultDescription?.toLowerCase() ?? ''
  if (
    resultCode === '1'
    || description.includes('insufficient')
    || description.includes('not enough funds')
    || description.includes('low balance')
  ) {
    return {
      title: 'Insufficient M-PESA Balance',
      message: 'The customer does not have enough M-PESA balance to complete this payment. Ask the customer to top up and try again.',
    }
  }

  return {
    title: 'Payment Not Completed',
    message: 'Safaricom did not confirm this payment. Verify the customer details and transaction history before trying again.',
  }
}
