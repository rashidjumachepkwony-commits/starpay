import { useEffect, useState } from 'react'
import { ArrowLeft, Download, Search, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { formatDateTime, formatKes, statusBadgeClass, statusLabel } from '../lib/format'

type TransactionRow = {
  id: string
  merchant_id: string
  customer_phone: string
  amount: string
  description: string | null
  account_reference: string | null
  payment_type: string | null
  business_shortcode: string | null
  status: 'INITIATED' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'TIMEOUT' | 'REVERSED'
  created_at: string
  processed_at: string | null
  metadata: unknown
}

type TransactionFilter = 'ALL' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'OTHER'

const PAGE_SIZE = 10

function csvEscape(value: string): string {
  const safe = value.replace(/"/g, '""')
  return /[,"\n]/.test(safe) ? `"${safe}"` : safe
}

function getReceiptNumber(metadata: unknown): string {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return '—'
  const receipt = (metadata as Record<string, unknown>).mpesa_receipt_number
  return typeof receipt === 'string' && receipt ? receipt : '—'
}

export function TransactionsPage() {
  const [transactions, setTransactions] = useState<TransactionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [filter, setFilter] = useState<TransactionFilter>('ALL')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [page, setPage] = useState(1)
  const [selectedTx, setSelectedTx] = useState<TransactionRow | null>(null)
  const [totalCount, setTotalCount] = useState(0)
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [statusCheckMessage, setStatusCheckMessage] = useState('')

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearchQuery(search.trim())
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [search])

  useEffect(() => {
    let active = true

    async function load() {
      if (!supabase) {
        setError('Supabase is not configured.')
        setLoading(false)
        return
      }

      let query = supabase
        .from('transactions')
        .select('id,merchant_id,customer_phone,amount,description,account_reference,payment_type,business_shortcode,status,created_at,processed_at,metadata', { count: 'exact' })
        .order('created_at', { ascending: false })

      if (filter === 'PENDING') query = query.eq('status', 'PENDING').or('status.eq.INITIATED')
      else if (filter === 'SUCCESS') query = query.eq('status', 'SUCCESS')
      else if (filter === 'FAILED') query = query.in('status', ['FAILED', 'TIMEOUT'])
      else if (filter === 'OTHER') query = query.in('status', ['CANCELLED', 'REVERSED'])

      if (dateFrom) query = query.gte('created_at', new Date(`${dateFrom}T00:00:00+03:00`).toISOString())
      if (dateTo) query = query.lte('created_at', new Date(`${dateTo}T23:59:59+03:00`).toISOString())
      if (minAmount && Number.isFinite(Number(minAmount))) query = query.gte('amount', Number(minAmount))
      if (maxAmount && Number.isFinite(Number(maxAmount))) query = query.lte('amount', Number(maxAmount))
      if (searchQuery) {
        const term = searchQuery.replaceAll(',', '').replaceAll('.', '')
        query = query.or(`customer_phone.ilike.%${term}%,description.ilike.%${term}%,account_reference.ilike.%${term}%,id.ilike.%${term}%`)
      }

      const from = (page - 1) * PAGE_SIZE
      const { data, count, error: loadError } = await query.range(from, from + PAGE_SIZE - 1)
      if (!active) return
      if (loadError) {
        setError(loadError.message)
      } else {
        setTransactions((data ?? []) as TransactionRow[])
        setTotalCount(count ?? 0)
      }
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [filter, dateFrom, dateTo, minAmount, maxAmount, page, searchQuery])

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageRows = transactions

  function exportCsv() {
    const header = ['ID', 'Date (EAT)', 'Phone', 'Amount (KES)', 'Payment method', 'Business shortcode', 'Description', 'Reference', 'Status']
    const rows = transactions.map((tx) => [
      tx.id,
      formatDateTime(tx.created_at),
      tx.customer_phone,
      tx.amount,
      tx.payment_type ?? '',
      tx.business_shortcode ?? '',
      tx.description ?? '',
      tx.account_reference ?? '',
      tx.status,
    ])
    const csv = [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `starpay-transactions-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  function clearFilters() {
    setSearch('')
    setFilter('ALL')
    setDateFrom('')
    setDateTo('')
    setMinAmount('')
    setMaxAmount('')
  }

  async function checkSelectedStatus() {
    if (!selectedTx || !supabase || checkingStatus) return

    setCheckingStatus(true)
    setStatusCheckMessage('')
    try {
      const { error: queryError } = await supabase.functions.invoke('query-stk-status', {
        body: { transactionId: selectedTx.id, merchantId: selectedTx.merchant_id },
      })
      if (queryError) throw queryError

      const { data, error: refreshError } = await supabase
        .from('transactions')
        .select('id,merchant_id,customer_phone,amount,description,account_reference,payment_type,business_shortcode,status,created_at,processed_at,metadata')
        .eq('id', selectedTx.id)
        .maybeSingle()
      if (refreshError) throw refreshError
      if (!data) throw new Error('Transaction was not returned after status check')

      const refreshedTransaction = data as TransactionRow
      setSelectedTx(refreshedTransaction)
      setTransactions((current) => current.map((transaction) => (
        transaction.id === refreshedTransaction.id ? refreshedTransaction : transaction
      )))
      if (['INITIATED', 'PENDING'].includes(refreshedTransaction.status)) {
        setStatusCheckMessage('Safaricom has not returned a final result yet. Do not retry the payment.')
      } else if (refreshedTransaction.status === 'SUCCESS' && getReceiptNumber(refreshedTransaction.metadata) === '—') {
        setStatusCheckMessage('Payment is confirmed, but Safaricom has not supplied the receipt details yet. Do not resend the payment.')
      }
    } catch (statusError) {
      console.error('Unable to reconcile transaction status', statusError)
      setStatusCheckMessage('Safaricom status could not be checked. The transaction remains unchanged; try again later.')
    } finally {
      setCheckingStatus(false)
    }
  }

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <Link to="/dashboard" className="inline-flex items-center gap-2 text-sm font-bold text-[#08783e]">
          <ArrowLeft size={16} /> Back to dashboard
        </Link>
        <div className="mt-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm font-bold text-[#08783e]">Transactions</p>
            <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">Payment history</h1>
          </div>
          <button onClick={exportCsv} disabled={transactions.length === 0} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] bg-white px-4 text-sm font-bold text-[#35483c] disabled:opacity-50">
            <Download size={16} /> Export CSV
          </button>
        </div>

        <section className="mt-6 rounded-2xl border border-[#e1eae4] bg-white p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-sm font-bold text-[#35483c]">Search
              <div className="relative mt-2">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#7b887f]" />
                <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} className="h-11 w-full rounded-xl border border-[#dce6df] pl-9 pr-9 outline-none focus:border-[#08783e]" placeholder="Phone, reference, description" />
                {search && <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#7b887f]"><X size={14} /></button>}
              </div>
            </label>
            <label className="block text-sm font-bold text-[#35483c]">Status
              <select value={filter} onChange={(e) => { setFilter(e.target.value as TransactionFilter); setPage(1) }} className="mt-2 h-11 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]">
                <option value="ALL">All</option>
                <option value="PENDING">Pending / Initiated</option>
                <option value="SUCCESS">Success</option>
                <option value="FAILED">Failed / Timeout</option>
                <option value="OTHER">Cancelled / Reversed</option>
              </select>
            </label>
            <label className="block text-sm font-bold text-[#35483c]">From (EAT)
              <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1) }} className="mt-2 h-11 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
            </label>
            <label className="block text-sm font-bold text-[#35483c]">To (EAT)
              <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1) }} className="mt-2 h-11 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
            </label>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-sm font-bold text-[#35483c]">Min amount (KES)
              <input type="number" min="0" value={minAmount} onChange={(e) => { setMinAmount(e.target.value); setPage(1) }} className="mt-2 h-11 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="0" />
            </label>
            <label className="block text-sm font-bold text-[#35483c]">Max amount (KES)
              <input type="number" min="0" value={maxAmount} onChange={(e) => { setMaxAmount(e.target.value); setPage(1) }} className="mt-2 h-11 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="Any" />
            </label>
            <div className="flex items-end">
              <button onClick={clearFilters} className="h-11 w-full rounded-xl border border-[#dce6df] text-sm font-bold text-[#35483c]">Clear filters</button>
            </div>
          </div>
        </section>

        {loading ? (
          <div className="mt-6 h-72 animate-pulse rounded-2xl bg-[#edf2ef]" />
        ) : error ? (
          <p className="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>
        ) : (
          <>
            <section className="mt-6 space-y-3 md:hidden">
              {pageRows.length === 0 ? (
                <div className="rounded-2xl border border-[#e1eae4] bg-white px-4 py-10 text-center text-[#7b887f]">No transactions match your filters.</div>
              ) : pageRows.map((tx) => (
                <article key={tx.id} className="rounded-2xl border border-[#e1eae4] bg-white p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-extrabold text-[#10251a]">{formatKes(Number(tx.amount))}</p>
                      <p className="mt-1 text-xs text-[#7b887f]">{formatDateTime(tx.created_at)}</p>
                      <p className="mt-2 truncate text-sm text-[#35483c]">{tx.customer_phone}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass(tx.status)}`}>{statusLabel(tx.status)}</span>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-[#eef2ef] pt-3">
                    <p className="truncate text-xs text-[#69786f]">{tx.description ?? 'Payment'} · {getReceiptNumber(tx.metadata)}</p>
                    <button onClick={() => setSelectedTx(tx)} className="min-h-11 shrink-0 rounded-lg border border-[#dce6df] px-3 text-sm font-bold text-[#08783e]">Details</button>
                  </div>
                </article>
              ))}
            </section>
            <section className="mt-6 hidden overflow-x-auto rounded-2xl border border-[#e1eae4] bg-white md:block">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-[#f4f8f5] text-xs uppercase tracking-wider text-[#7b887f]">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Payment method</th>
                    <th className="px-4 py-3">Business shortcode</th>
                    <th className="px-4 py-3">M-PESA receipt</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.length === 0 ? (
                    <tr><td colSpan={9} className="px-4 py-10 text-center text-[#7b887f]">No transactions match your filters.</td></tr>
                  ) : pageRows.map((tx) => (
                    <tr key={tx.id} className="border-t border-[#eef2ef]">
                      <td className="px-4 py-3 text-[#35483c]">{formatDateTime(tx.created_at)}</td>
                      <td className="px-4 py-3 text-[#35483c]">{tx.customer_phone}</td>
                      <td className="px-4 py-3 font-bold text-[#10251a]">{formatKes(Number(tx.amount))}</td>
                      <td className="px-4 py-3 text-[#35483c]">{tx.payment_type?.replaceAll('_', ' ') ?? '—'}</td>
                      <td className="px-4 py-3 text-[#35483c]">{tx.business_shortcode ?? '—'}</td>
                      <td className="px-4 py-3 text-[#35483c]">{getReceiptNumber(tx.metadata)}</td>
                      <td className="px-4 py-3 text-[#35483c]">{tx.description ?? '—'}</td>
                      <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass(tx.status)}`}>{statusLabel(tx.status)}</span></td>
                      <td className="px-4 py-3 text-right"><button onClick={() => setSelectedTx(tx)} className="text-sm font-bold text-[#08783e]">Details</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <div className="mt-4 flex items-center justify-between text-sm text-[#69786f]">
              <span>Page {currentPage} of {totalPages} · {totalCount} transaction{totalCount === 1 ? '' : 's'} · current page export</span>
              <div className="flex gap-2">
                <button disabled={currentPage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="h-9 rounded-lg border border-[#dce6df] px-3 disabled:opacity-40">Previous</button>
                <button disabled={currentPage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="h-9 rounded-lg border border-[#dce6df] px-3 disabled:opacity-40">Next</button>
              </div>
            </div>
          </>
        )}
      </div>

      {selectedTx && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setSelectedTx(null)}>
          <div className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h2 className="text-xl font-extrabold text-[#10251a]">Transaction details</h2>
              <button onClick={() => setSelectedTx(null)} className="text-[#7b887f]"><X size={20} /></button>
            </div>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-[#7b887f]">Status</dt><dd><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass(selectedTx.status)}`}>{statusLabel(selectedTx.status)}</span></dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Amount</dt><dd className="font-bold">{formatKes(Number(selectedTx.amount))}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Phone</dt><dd>{selectedTx.customer_phone}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Payment method</dt><dd>{selectedTx.payment_type?.replaceAll('_', ' ') ?? '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Business shortcode</dt><dd>{selectedTx.business_shortcode ?? '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">M-PESA receipt</dt><dd>{getReceiptNumber(selectedTx.metadata)}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Reference</dt><dd>{selectedTx.account_reference ?? '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Description</dt><dd>{selectedTx.description ?? '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Created</dt><dd>{formatDateTime(selectedTx.created_at)}</dd></div>
              {selectedTx.processed_at && <div className="flex justify-between"><dt className="text-[#7b887f]">Processed</dt><dd>{formatDateTime(selectedTx.processed_at)}</dd></div>}
              <div className="pt-2 text-xs text-[#8a958e]">Transaction ID: {selectedTx.id}</div>
            </dl>
              {['INITIATED', 'PENDING'].includes(selectedTx.status) && (
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() => void checkSelectedStatus()}
                    disabled={checkingStatus}
                    className="h-11 w-full rounded-xl border-2 border-[#008a45] text-sm font-bold text-[#006b36] disabled:opacity-60"
                  >
                    {checkingStatus ? 'CHECKING WITH SAFARICOM…' : 'CHECK PAYMENT STATUS'}
                  </button>
                  {statusCheckMessage && <p role="status" className="mt-3 rounded-xl bg-[#fff9e8] p-3 text-sm leading-6 text-[#715620]">{statusCheckMessage}</p>}
                </div>
              )}
            <div className="mt-5 flex gap-2">
              <button onClick={() => window.print()} className="h-11 flex-1 rounded-xl bg-[#08783e] text-sm font-bold text-white">Print receipt</button>
              <button onClick={() => setSelectedTx(null)} className="h-11 flex-1 rounded-xl border border-[#dce6df] text-sm font-bold">Close</button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}