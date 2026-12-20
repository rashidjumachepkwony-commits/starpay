import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowLeft, Download, LoaderCircle, Share2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { formatDateTime, formatKes, statusBadgeClass, statusLabel } from '../lib/format'
import { formatLocalInputDate, getReportRange, maskPhone, type ReportMode } from '../lib/report'

type ReportTransaction = {
  id: string
  customer_phone: string
  amount: number | string
  description: string | null
  account_reference: string | null
  payment_type: string | null
  business_shortcode: string | null
  status: string
  created_at: string
  processed_at: string | null
  metadata: unknown
}

type ReportData = {
  summary: {
    total_transactions: number
    successful_transactions: number
    pending_transactions: number
    failed_transactions: number
    cancelled_transactions: number
    timeout_transactions: number
    reversed_transactions: number
    successful_amount: number | string
    previous_successful_amount: number | string
    previous_successful_transactions: number
  }
  status_breakdown: Record<string, number>
  payment_method_breakdown: Record<string, number>
  daily_breakdown: Array<{ date: string; transaction_count: number; successful_count: number; successful_amount: number | string }>
  transactions: ReportTransaction[]
}

function csvEscape(value: string): string {
  const safe = value.replace(/"/g, '""')
  return /[,"\n]/.test(safe) ? `"${safe}"` : safe
}

function getReceipt(metadata: unknown): string {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return '—'
  const receipt = (metadata as Record<string, unknown>).mpesa_receipt_number
  return typeof receipt === 'string' && receipt ? receipt : '—'
}

async function fetchReportData(
  merchantId: string,
  mode: ReportMode,
  selectedDate: string,
  customStart: string,
  customEnd: string,
): Promise<ReportData> {
  if (!supabase) throw new Error('Supabase is not configured.')
  const range = getReportRange(mode, selectedDate, customStart, customEnd)
  const { data, error: reportError } = await supabase.rpc('get_merchant_transaction_report', {
    p_merchant_id: merchantId,
    p_start: range.start.toISOString(),
    p_end: range.endExclusive.toISOString(),
    p_previous_start: range.previousStart.toISOString(),
    p_previous_end: range.previousEnd.toISOString(),
  })
  if (reportError) throw reportError
  if (!data) throw new Error('No report data was returned for this merchant.')
  return data as ReportData
}

export function ReportsPage() {
  const [mode, setMode] = useState<ReportMode>('DAILY')
  const [selectedDate, setSelectedDate] = useState(() => formatLocalInputDate(new Date()))
  const [customStart, setCustomStart] = useState(() => formatLocalInputDate(new Date()))
  const [customEnd, setCustomEnd] = useState(() => formatLocalInputDate(new Date()))
  const [merchant, setMerchant] = useState<{ id: string; business_name: string } | null>(null)
  const [report, setReport] = useState<ReportData | null>(null)
  const [loading, setLoading] = useState(true)
  const [generatingPdf, setGeneratingPdf] = useState(false)
  const [error, setError] = useState('')
  const [shareNotice, setShareNotice] = useState('')

  useEffect(() => {
    let active = true
    async function loadMerchant() {
      if (!supabase) {
        setError('Supabase is not configured.')
        setLoading(false)
        return
      }
      const { data, error: merchantError } = await supabase
        .from('merchants')
        .select('id,business_name')
        .limit(1)
        .single()
      if (!active) return
      if (merchantError) {
        setError(merchantError.message)
        setLoading(false)
        return
      }
      setMerchant(data)
      try {
        const today = formatLocalInputDate(new Date())
        const reportData = await fetchReportData(
          data.id,
          'DAILY',
          today,
          today,
          today,
        )
        if (active) setReport(reportData)
      } catch (reportError) {
        if (active) {
          setError(reportError instanceof Error ? reportError.message : 'Could not load the report.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadMerchant()
    return () => { active = false }
  }, [])

  async function generate(event?: FormEvent, merchantOverride = merchant) {
    event?.preventDefault()
    const activeMerchant = merchantOverride
    if (!supabase || !activeMerchant) return
    if (mode === 'CUSTOM' && (!customStart || !customEnd)) {
      setError('Select both a start and end date.')
      return
    }
    if (mode === 'CUSTOM' && customStart > customEnd) {
      setError('The start date cannot be after the end date.')
      return
    }

    setLoading(true)
    setError('')
    try {
      const reportData = await fetchReportData(activeMerchant.id, mode, selectedDate, customStart, customEnd)
      setReport(reportData)
    } catch (reportError) {
      setError(reportError instanceof Error ? reportError.message : 'Could not generate the report.')
    } finally {
      setLoading(false)
    }
  }

  const range = useMemo(
    () => getReportRange(mode, selectedDate, customStart, customEnd),
    [mode, selectedDate, customStart, customEnd],
  )

  const summary = report?.summary
  const successfulAmount = Number(summary?.successful_amount ?? 0)
  const previousAmount = Number(summary?.previous_successful_amount ?? 0)
  const comparison = previousAmount === 0
    ? null
    : ((successfulAmount - previousAmount) / previousAmount) * 100

  function downloadCsv() {
    if (!report) return
    const header = ['Transaction ID', 'Date (EAT)', 'Phone', 'Amount (KES)', 'Payment method', 'Business shortcode', 'Description', 'Reference', 'M-PESA receipt', 'Status']
    const rows = report.transactions.map((tx) => [
      tx.id,
      formatDateTime(tx.created_at),
      maskPhone(tx.customer_phone),
      String(Number(tx.amount)),
      tx.payment_type ?? '',
      tx.business_shortcode ?? '',
      tx.description ?? '',
      tx.account_reference ?? '',
      getReceipt(tx.metadata),
      tx.status,
    ])
    const csv = [header, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `starpay-report-${range.start.toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  async function downloadPdf() {
    if (!report || !merchant) return
    setGeneratingPdf(true)
    setError('')
    setShareNotice('')
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ])
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      doc.setFillColor(8, 120, 62)
      doc.rect(0, 0, 210, 30, 'F')
      doc.setTextColor(255, 255, 255)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(18)
      doc.text('STARPay', 14, 18)
      doc.setFontSize(9)
      doc.text('Star Tech Africa Technologies', 14, 24)

      doc.setTextColor(16, 37, 26)
      doc.setFontSize(15)
      doc.text(range.title, 14, 42)
      doc.setFontSize(9)
      doc.setFont('helvetica', 'normal')
      doc.text(`Merchant: ${merchant.business_name}`, 14, 49)
      doc.text(`Generated: ${formatDateTime(new Date().toISOString())}`, 14, 55)

      autoTable(doc, {
        startY: 62,
        head: [['Financial summary', 'Value']],
        body: [
          ['Successful collections', formatKes(successfulAmount)],
          ['Successful transactions', String(summary?.successful_transactions ?? 0)],
          ['Transaction volume', String(summary?.total_transactions ?? 0)],
          ['Pending / initiated', String(summary?.pending_transactions ?? 0)],
          ['Failed', String(summary?.failed_transactions ?? 0)],
          ['Cancelled', String(summary?.cancelled_transactions ?? 0)],
        ],
        theme: 'grid',
        headStyles: { fillColor: [8, 120, 62] },
      })

      autoTable(doc, {
        startY: 130,
        head: [['Payment method', 'Transactions']],
        body: Object.entries(report.payment_method_breakdown).map(([method, count]) => [method.replaceAll('_', ' '), String(count)]),
        theme: 'striped',
        headStyles: { fillColor: [16, 37, 26] },
      })

      autoTable(doc, {
        startY: 178,
        head: [['Date', 'Phone', 'Reference', 'Amount', 'Status']],
        body: report.transactions.slice(0, 500).map((tx) => [
          formatDateTime(tx.created_at),
          maskPhone(tx.customer_phone),
          tx.id,
          formatKes(Number(tx.amount)),
          statusLabel(tx.status),
        ]),
        theme: 'grid',
        styles: { fontSize: 7, cellPadding: 1.8 },
        headStyles: { fillColor: [8, 120, 62] },
      })

      if (report.transactions.length > 500) {
        const finalY = (doc as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 270
        doc.setFontSize(8)
        doc.setTextColor(105, 120, 111)
        doc.text('Detailed transaction rows are limited to the first 500; summary totals cover the full report.', 14, Math.min(finalY + 6, 280))
      }

      const pageCount = doc.getNumberOfPages()
      for (let page = 1; page <= pageCount; page += 1) {
        doc.setPage(page)
        doc.setFontSize(8)
        doc.setTextColor(105, 120, 111)
        doc.text('STARPay - Confidential merchant report', 14, 287)
        doc.text(`Page ${page} of ${pageCount}`, 196, 287, { align: 'right' })
      }

      const blob = doc.output('blob')
      const file = new File([blob], `starpay-report-${range.start.toISOString().slice(0, 10)}.pdf`, { type: 'application/pdf' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.name
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)

      const shareData = { files: [file], title: range.title, text: `STARPay report for ${merchant.business_name}` }
      if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare(shareData)) {
        try {
          await navigator.share(shareData)
        } catch (shareError) {
          if (!(shareError instanceof DOMException && shareError.name === 'AbortError')) throw shareError
        }
      } else {
        setShareNotice('PDF downloaded. Direct file sharing is not supported by this browser; attach the downloaded PDF in your sharing app.')
      }
    } catch (pdfError) {
      setError(pdfError instanceof Error ? pdfError.message : 'Could not generate the PDF report.')
    } finally {
      setGeneratingPdf(false)
    }
  }

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <Link to="/dashboard" className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-[#08783e]">
          <ArrowLeft size={16} /> Back to dashboard
        </Link>
        <div className="mt-3 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm font-bold text-[#08783e]">Accounting reports</p>
            <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">Financial reports</h1>
          </div>
          {report && (
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" onClick={downloadCsv} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#dce6df] bg-white px-4 text-sm font-bold text-[#35483c]">
                <Download size={16} /> CSV
              </button>
              <button type="button" disabled={generatingPdf} onClick={() => void downloadPdf()} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#08783e] px-4 text-sm font-bold text-white disabled:opacity-60">
                {generatingPdf ? <LoaderCircle className="animate-spin" size={16} /> : <Share2 size={16} />} PDF / Share
              </button>
            </div>
          )}
        </div>

        <form onSubmit={generate} className="mt-6 rounded-2xl border border-[#e1eae4] bg-white p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-2 sm:flex">
            {(['DAILY', 'WEEKLY', 'MONTHLY', 'CUSTOM'] as ReportMode[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setMode(item)}
                className={`min-h-11 rounded-xl px-3 text-sm font-bold ${mode === item ? 'bg-[#08783e] text-white' : 'border border-[#dce6df] text-[#35483c]'}`}
              >
                {item === 'DAILY' ? 'Daily' : item === 'WEEKLY' ? 'Weekly' : item === 'MONTHLY' ? 'Monthly' : 'Custom'}
              </button>
            ))}
          </div>
          {mode === 'CUSTOM' ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-bold text-[#35483c]">From
                <input type="date" value={customStart} max={customEnd} onChange={(event) => setCustomStart(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-3" />
              </label>
              <label className="text-sm font-bold text-[#35483c]">To
                <input type="date" value={customEnd} min={customStart} onChange={(event) => setCustomEnd(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-3" />
              </label>
              <div className="flex items-end">
                <button type="submit" className="min-h-12 w-full rounded-xl bg-[#08783e] text-sm font-bold text-white">Generate report</button>
              </div>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(180px,240px)_auto]">
              <label className="text-sm font-bold text-[#35483c]">{mode === 'DAILY' ? 'Report date' : mode === 'WEEKLY' ? 'Week containing' : 'Report month'}
                <input type={mode === 'MONTHLY' ? 'month' : 'date'} value={mode === 'MONTHLY' ? selectedDate.slice(0, 7) : selectedDate} onChange={(event) => setSelectedDate(mode === 'MONTHLY' ? `${event.target.value}-01` : event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-3" />
              </label>
              <div className="flex items-end">
                <button type="submit" className="min-h-12 rounded-xl bg-[#08783e] px-5 text-sm font-bold text-white">Generate report</button>
              </div>
            </div>
          )}
        </form>

        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
        {shareNotice && <p role="status" className="mt-5 rounded-xl bg-[#edf7f1] p-4 text-sm text-[#315940]">{shareNotice}</p>}
        {loading ? (
          <div className="mt-6 grid min-h-72 place-items-center rounded-2xl border border-[#e1eae4] bg-white">
            <LoaderCircle className="animate-spin text-[#08783e]" size={36} />
          </div>
        ) : report && summary ? (
          <>
            <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#7b887f]">Successful collections</p>
                <p className="mt-2 text-2xl font-extrabold text-[#08783e]">{formatKes(successfulAmount)}</p>
              </article>
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#7b887f]">Successful transactions</p>
                <p className="mt-2 text-2xl font-extrabold text-[#10251a]">{summary.successful_transactions}</p>
              </article>
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#7b887f]">Transaction volume</p>
                <p className="mt-2 text-2xl font-extrabold text-[#10251a]">{summary.total_transactions}</p>
              </article>
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#7b887f]">Previous period</p>
                <p className="mt-2 text-2xl font-extrabold text-[#10251a]">{formatKes(previousAmount)}</p>
                {comparison !== null && <p className={`mt-1 text-xs font-bold ${comparison >= 0 ? 'text-[#08783e]' : 'text-[#b42318]'}`}>{comparison >= 0 ? '+' : ''}{comparison.toFixed(1)}%</p>}
              </article>
            </section>

            <section className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_.6fr]">
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-5">
                <h2 className="font-extrabold text-[#10251a]">Daily collections</h2>
                <div className="mt-4 space-y-3">
                  {report.daily_breakdown.length === 0 ? (
                    <p className="text-sm text-[#7b887f]">No transactions in this period.</p>
                  ) : report.daily_breakdown.map((day) => {
                    const max = Math.max(...report.daily_breakdown.map((item) => Number(item.successful_amount)), 1)
                    const width = Math.max(2, (Number(day.successful_amount) / max) * 100)
                    return (
                      <div key={day.date} className="grid grid-cols-[68px_1fr_90px] items-center gap-3 text-xs">
                        <span className="font-bold text-[#69786f]">{day.date.slice(5)}</span>
                        <div className="h-3 overflow-hidden rounded-full bg-[#edf2ef]"><div className="h-full rounded-full bg-[#08783e]" style={{ width: `${width}%` }} /></div>
                        <span className="text-right font-bold text-[#10251a]">{formatKes(Number(day.successful_amount))}</span>
                      </div>
                    )
                  })}
                </div>
              </article>
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-5">
                <h2 className="font-extrabold text-[#10251a]">Transaction status</h2>
                <div className="mt-4 space-y-2">
                  {Object.entries(report.status_breakdown).map(([status, count]) => (
                    <div key={status} className="flex items-center justify-between gap-3 text-sm">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass(status)}`}>{statusLabel(status)}</span>
                      <strong>{count}</strong>
                    </div>
                  ))}
                </div>
              </article>
            </section>

            <section className="mt-5 rounded-2xl border border-[#e1eae4] bg-white p-5">
              <h2 className="font-extrabold text-[#10251a]">Payment method breakdown</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(report.payment_method_breakdown).map(([method, count]) => (
                  <div key={method} className="flex items-center justify-between rounded-xl border border-[#eef2ef] p-3 text-sm">
                    <span className="text-[#69786f]">{method.replaceAll('_', ' ')}</span>
                    <strong className="text-[#10251a]">{count}</strong>
                  </div>
                ))}
              </div>
            </section>

            <section className="mt-5 rounded-2xl border border-[#e1eae4] bg-white p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-extrabold text-[#10251a]">Transactions</h2>
                <span className="text-right text-xs text-[#7b887f]">{report.transactions.length}{report.transactions.length === 5000 ? '+' : ''} records</span>
              </div>
              {report.transactions.length === 0 ? (
                <p className="mt-5 rounded-xl border border-dashed border-[#dce6df] p-6 text-center text-sm text-[#7b887f]">No transactions found for this period.</p>
              ) : (
                <>
                  {report.transactions.length >= 5000 && <p className="mt-3 text-xs leading-5 text-[#7b887f]">Detailed rows are limited to the latest 5,000 transactions. Summary totals include all transactions in the selected period.</p>}
                  <div className="mt-4 space-y-3 md:hidden">
                    {report.transactions.slice(0, 100).map((tx) => (
                      <article key={tx.id} className="rounded-xl border border-[#eef2ef] p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-extrabold text-[#10251a]">{formatKes(Number(tx.amount))}</p>
                            <p className="mt-1 text-xs text-[#7b887f]">{formatDateTime(tx.created_at)}</p>
                          </div>
                          <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${statusBadgeClass(tx.status)}`}>{statusLabel(tx.status)}</span>
                        </div>
                        <p className="mt-3 text-sm text-[#35483c]">{maskPhone(tx.customer_phone)} · {tx.account_reference ?? 'No reference'}</p>
                        <p className="mt-1 text-xs text-[#7b887f]">Receipt: {getReceipt(tx.metadata)}</p>
                      </article>
                    ))}
                  </div>
                  <div className="mt-4 hidden overflow-x-auto md:block">
                    <table className="w-full min-w-[760px] text-left text-sm">
                      <thead className="bg-[#f4f8f5] text-xs uppercase tracking-wider text-[#7b887f]">
                        <tr>
                          <th className="px-3 py-3">Date</th>
                          <th className="px-3 py-3">Phone</th>
                          <th className="px-3 py-3">Amount</th>
                          <th className="px-3 py-3">Method</th>
                          <th className="px-3 py-3">Reference</th>
                          <th className="px-3 py-3">Receipt</th>
                          <th className="px-3 py-3">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.transactions.slice(0, 500).map((tx) => (
                          <tr key={tx.id} className="border-t border-[#eef2ef]">
                            <td className="px-3 py-3">{formatDateTime(tx.created_at)}</td>
                            <td className="px-3 py-3">{maskPhone(tx.customer_phone)}</td>
                            <td className="px-3 py-3 font-bold">{formatKes(Number(tx.amount))}</td>
                            <td className="px-3 py-3">{tx.payment_type?.replaceAll('_', ' ') ?? '—'}</td>
                            <td className="px-3 py-3">{tx.account_reference ?? '—'}</td>
                            <td className="px-3 py-3">{getReceipt(tx.metadata)}</td>
                            <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-bold ${statusBadgeClass(tx.status)}`}>{statusLabel(tx.status)}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          </>
        ) : null}
      </div>
    </main>
  )
}
