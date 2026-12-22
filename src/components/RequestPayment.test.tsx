import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { RequestPayment } from './RequestPayment'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  invoke: vi.fn(),
  transactionSnapshot: vi.fn(),
  paymentAccount: {
    id: 'account-1',
    method_code: 'PAYBILL_NONE' as string,
    account_type: 'PAYBILL' as string,
    business_shortcode: '123456',
    party_b_shortcode: '123456',
    account_reference_mode: 'NONE' as string,
    account_reference: null as string | null,
    is_legacy_default: false,
    environment: 'PRODUCTION' as string,
    verification_status: 'APPROVED' as string,
    credentials_configured: true,
    is_active: true,
  },
}))

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}))

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: mocks.from,
    functions: { invoke: mocks.invoke },
  },
}))

function makeQuery(table: string) {
  const query = {
    select: vi.fn(() => query),
    limit: vi.fn(() => query),
    eq: vi.fn(() => query),
    order: vi.fn(async () => ({
      data: table === 'merchant_payment_accounts' ? [{
        ...mocks.paymentAccount,
      }] : null,
      error: null,
    })),
    single: vi.fn(async () => ({
      data: { id: 'merchant-1', business_name: 'Test Shop', approval_status: 'APPROVED' },
      error: null,
    })),
    maybeSingle: vi.fn(async () => mocks.transactionSnapshot()),
  }
  return query
}

describe('RequestPayment live status experience', () => {
  afterEach(() => cleanup())

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.paymentAccount = {
      id: 'account-1',
      method_code: 'PAYBILL_NONE',
      account_type: 'PAYBILL',
      business_shortcode: '123456',
      party_b_shortcode: '123456',
      account_reference_mode: 'NONE',
      account_reference: null,
      is_legacy_default: false,
      environment: 'PRODUCTION',
      verification_status: 'APPROVED',
      credentials_configured: true,
      is_active: true,
    }
    mocks.from.mockImplementation((table: string) => makeQuery(table))
    mocks.invoke.mockResolvedValue({
      data: {
        transaction: { id: 'transaction-1', status: 'PENDING' },
        status: 'PENDING',
        provider_request_id: 'checkout-1',
      },
      error: null,
    })
    mocks.transactionSnapshot.mockResolvedValue({
      data: {
        id: 'transaction-1',
        status: 'SUCCESS',
        metadata: {
          provider_result_code: '0',
          mpesa_receipt_number: 'QWE1234567',
          mpesa_transaction_date: '20261220211500',
        },
        processed_at: '2026-12-20T18:15:00.000Z',
      },
      error: null,
    })
  })

  it('shows the timeline and only confirms payment after the stored transaction is successful', async () => {
    render(<MemoryRouter><RequestPayment /></MemoryRouter>)

    fireEvent.change(await screen.findByLabelText('CUSTOMER PHONE NUMBER'), { target: { value: '0712345678' } })
    fireEvent.change(screen.getByPlaceholderText('Enter amount'), { target: { value: '1500' } })
    fireEvent.click(screen.getByRole('button', { name: /request payment/i }))

    expect(await screen.findByText('STARPay — LIVE PAYMENT')).toBeInTheDocument()
    expect(await screen.findByText('PAYMENT SUCCESSFUL')).toBeInTheDocument()
    const receipt = screen.getByRole('article', { name: 'STARPay payment receipt' })
    expect(within(receipt).getByText('QWE1234567')).toBeInTheDocument()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(mocks.transactionSnapshot).toHaveBeenCalled())
  })

  it('recovers the stored transaction when the initiation request times out', async () => {
    mocks.invoke.mockRejectedValue(new Error('The payment request timed out.'))
    render(<MemoryRouter><RequestPayment /></MemoryRouter>)

    fireEvent.change(await screen.findByLabelText('CUSTOMER PHONE NUMBER'), { target: { value: '0712345678' } })
    fireEvent.change(screen.getByPlaceholderText('Enter amount'), { target: { value: '1500' } })
    fireEvent.click(screen.getByRole('button', { name: /request payment/i }))

    expect(await screen.findByText('PAYMENT SUCCESSFUL')).toBeInTheDocument()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.from).toHaveBeenCalledWith('transactions')
    await waitFor(() => expect(mocks.transactionSnapshot).toHaveBeenCalled())
  })

  it('queries Daraja when the cashier manually checks a pending payment', async () => {
    mocks.transactionSnapshot.mockResolvedValue({
      data: {
        id: 'transaction-1',
        status: 'PENDING',
        metadata: {},
        processed_at: null,
      },
      error: null,
    })
    render(<MemoryRouter><RequestPayment /></MemoryRouter>)

    fireEvent.change(await screen.findByLabelText('CUSTOMER PHONE NUMBER'), { target: { value: '0712345678' } })
    fireEvent.change(screen.getByPlaceholderText('Enter amount'), { target: { value: '1500' } })
    fireEvent.click(screen.getByRole('button', { name: /request payment/i }))
    const checkButton = await screen.findByRole('button', { name: 'CHECK PAYMENT STATUS' })
    fireEvent.click(checkButton)

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith(
      'query-stk-status',
      { body: { transactionId: 'transaction-1', merchantId: 'merchant-1' } },
    ))
  })

  it.each([
    {
      method_code: 'BUY_GOODS',
      account_type: 'BUY_GOODS',
      business_shortcode: '5433892',
      party_b_shortcode: '4776548',
      account_reference_mode: 'NONE',
      account_reference: null,
      expectedLabel: 'Buy Goods · Store 5433892 · Till 4776548',
    },
    {
      method_code: 'PAYBILL_FIXED',
      account_type: 'PAYBILL',
      business_shortcode: '420200',
      party_b_shortcode: '420200',
      account_reference_mode: 'FIXED',
      account_reference: 'FIXED123',
      expectedLabel: 'PayBill 420200. Account reference FIXED123 is already configured.',
    },
    {
      method_code: 'PAYBILL_NONE',
      account_type: 'PAYBILL',
      business_shortcode: '420200',
      party_b_shortcode: '420200',
      account_reference_mode: 'NONE',
      account_reference: null,
      expectedLabel: 'PayBill 420200 · No customer account reference is required.',
    },
  ])('supports $method_code without asking the customer for a reference', async (method) => {
    mocks.paymentAccount = {
      ...mocks.paymentAccount,
      ...method,
    }
    render(<MemoryRouter><RequestPayment /></MemoryRouter>)

    expect(await screen.findByText(method.expectedLabel)).toBeInTheDocument()
    expect(screen.queryByLabelText('CUSTOMER ACCOUNT REFERENCE')).not.toBeInTheDocument()

    fireEvent.change(await screen.findByLabelText('CUSTOMER PHONE NUMBER'), { target: { value: '0712345678' } })
    fireEvent.change(screen.getByPlaceholderText('Enter amount'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /request payment/i }))

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith(
      'initiate-stk-push',
      expect.objectContaining({
        body: expect.not.objectContaining({ account_reference: expect.anything() }),
      }),
    ))
  })

  it('requires and submits a customer reference only for customer-reference PayBill', async () => {
    mocks.paymentAccount = {
      ...mocks.paymentAccount,
      method_code: 'PAYBILL_CUSTOMER',
      account_type: 'PAYBILL',
      business_shortcode: '420200',
      party_b_shortcode: '420200',
      account_reference_mode: 'CUSTOMER_INPUT',
    }
    render(<MemoryRouter><RequestPayment /></MemoryRouter>)

    const reference = await screen.findByPlaceholderText('Enter account reference')
    fireEvent.change(reference, { target: { value: 'CUST123' } })
    fireEvent.change(await screen.findByLabelText('CUSTOMER PHONE NUMBER'), { target: { value: '0712345678' } })
    fireEvent.change(screen.getByPlaceholderText('Enter amount'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /request payment/i }))

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith(
      'initiate-stk-push',
      expect.objectContaining({
        body: expect.objectContaining({ account_reference: 'CUST123' }),
      }),
    ))
  })
})
