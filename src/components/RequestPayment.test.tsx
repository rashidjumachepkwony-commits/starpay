import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { RequestPayment } from './RequestPayment'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  invoke: vi.fn(),
  transactionSnapshot: vi.fn(),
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
        id: 'account-1',
        method_code: 'PAYBILL_NONE',
        business_shortcode: '123456',
        party_b_shortcode: '123456',
        account_reference_mode: 'NONE',
        account_reference: null,
        is_legacy_default: false,
        environment: 'PRODUCTION',
        verification_status: 'APPROVED',
        credentials_configured: true,
        is_active: true,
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
  beforeEach(() => {
    vi.clearAllMocks()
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
})
