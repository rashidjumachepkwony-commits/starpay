import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { TransactionsPage } from './TransactionsPage'

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  invoke: vi.fn(),
}))

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: mocks.from,
    functions: { invoke: mocks.invoke },
  },
}))

const pendingTransaction = {
  id: 'transaction-1',
  merchant_id: 'merchant-1',
  customer_phone: '254700000000',
  amount: '5',
  description: 'Payment',
  account_reference: null,
  payment_type: 'BUY_GOODS',
  business_shortcode: '1234567',
  status: 'PENDING' as const,
  created_at: '2026-12-22T19:25:59.008Z',
  processed_at: null,
  metadata: {},
}

const successfulTransaction = {
  ...pendingTransaction,
  status: 'SUCCESS' as const,
  processed_at: '2026-12-22T19:26:10.000Z',
  metadata: { mpesa_receipt_number: 'QWE1234567' },
}

function makeQuery() {
  const query = {
    select: vi.fn(() => query),
    or: vi.fn(() => query),
    order: vi.fn(() => query),
    eq: vi.fn(() => query),
    gte: vi.fn(() => query),
    lte: vi.fn(() => query),
    in: vi.fn(() => query),
    range: vi.fn(async () => ({ data: [pendingTransaction], count: 1, error: null })),
    maybeSingle: vi.fn(async () => ({ data: successfulTransaction, error: null })),
  }
  return query
}

describe('TransactionsPage status reconciliation', () => {
  afterEach(() => cleanup())

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.from.mockImplementation(() => makeQuery())
    mocks.invoke.mockResolvedValue({ data: { status: 'SUCCESS' }, error: null })
  })

  it('checks a pending payment and refreshes the stored receipt', async () => {
    render(<MemoryRouter><TransactionsPage /></MemoryRouter>)

    fireEvent.click((await screen.findAllByRole('button', { name: 'Details' }))[0])
    fireEvent.click(screen.getByRole('button', { name: 'CHECK PAYMENT STATUS' }))

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith(
      'query-stk-status',
      { body: { transactionId: 'transaction-1', merchantId: 'merchant-1' } },
    ))
    expect(await screen.findAllByText('QWE1234567')).toHaveLength(2)
  })
})
