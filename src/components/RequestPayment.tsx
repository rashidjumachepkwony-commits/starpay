import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, CheckCircle2, CircleAlert, CircleCheck, Clock3, Home, LoaderCircle, Phone, Send, Smartphone } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { formatDateTime, formatKes, isValidKenyanPhone, normalizePhoneInput, type TransactionStatus } from '../lib/format'
import { getPaymentFailureMessage } from '../lib/payment-status'
import { supabase } from '../lib/supabase'

type Merchant = {
  id: string
  business_name: string
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'
}

type PaymentAccount = {
  id: string
  method_code: 'BUY_GOODS' | 'PAYBILL_FIXED' | 'PAYBILL_CUSTOMER' | 'PAYBILL_NONE'
  business_shortcode: string
  party_b_shortcode: string
  account_reference_mode: 'NONE' | 'FIXED' | 'CUSTOMER_INPUT'
  account_reference: string | null
  is_legacy_default: boolean
  environment: 'SANDBOX' | 'PRODUCTION'
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
  credentials_configured: boolean
  is_active: boolean
}

type ActivePayment = {
  id: string
  phone: string
  amount: number
  customerAccountReference: string
  status: TransactionStatus
  receipt: string | null
  transactionDate: string | null
  resultDescription: string | null
  resultCode: string | null
}

type TransactionSnapshot = {
  id: string
  status: TransactionStatus
  metadata: unknown
  processed_at: string | null
}

function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function isTransactionStatus(value: unknown): value is TransactionStatus {
  return ['INITIATED', 'PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'TIMEOUT', 'REVERSED'].includes(String(value))
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      return {}
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function readPaymentSnapshot(
  snapshot: TransactionSnapshot,
  phone: string,
  amount: number,
  customerAccountReference: string,
): ActivePayment {
  const metadata = asRecord(snapshot.metadata)
  return {
    id: snapshot.id,
    phone,
    amount,
    customerAccountReference,
    status: snapshot.status,
    receipt: typeof metadata.mpesa_receipt_number === 'string' ? metadata.mpesa_receipt_number : null,
    transactionDate: typeof metadata.mpesa_transaction_date === 'string' ? metadata.mpesa_transaction_date : snapshot.processed_at,
    resultDescription: typeof metadata.provider_result_description === 'string' ? metadata.provider_result_description : null,
    resultCode: typeof metadata.provider_result_code === 'string' || typeof metadata.provider_result_code === 'number'
      ? String(metadata.provider_result_code)
      : null,
  }
}

function formatDarajaTransactionDate(value: string | null): string {
  if (!value) return '—'
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value)
  if (!match) return formatDateTime(value)
  const [, year, month, day, hour, minute, second] = match
  return formatDateTime(`${year}-${month}-${day}T${hour}:${minute}:${second}+03:00`)
}

export function RequestPayment() {
  const { user } = useAuth()
  const [merchant, setMerchant] = useState<Merchant | null>(null)
  const [accounts, setAccounts] = useState<PaymentAccount[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [phone, setPhone] = useState('')
  const [amount, setAmount] = useState('')
  const [customerAccountReference, setCustomerAccountReference] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [submittingPayment, setSubmittingPayment] = useState<{ phone: string; amount: number } | null>(null)
  const [error, setError] = useState('')
  const [activePayment, setActivePayment] = useState<ActivePayment | null>(null)
  const [networkError, setNetworkError] = useState(false)
  const [statusError, setStatusError] = useState('')
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [pollPaused, setPollPaused] = useState(false)
  const [statusCheckKey, setStatusCheckKey] = useState(0)
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey())
  const inFlight = useRef(false)

  useEffect(() => {
    let active = true
    async function load() {
      if (!supabase) {
        setError('Payment service is not configured.')
        setLoading(false)
        return
      }
      if (!user) {
        setError('Please sign in to request a payment.')
        setLoading(false)
        return
      }

      const { data: merchantData, error: merchantError } = await supabase
        .from('merchants')
        .select('id,business_name,approval_status')
        .limit(1)
        .single()
      if (!active) return
      if (merchantError) {
        console.error('Unable to load payment merchant', merchantError)
        setError('Could not load your business account.')
        setLoading(false)
        return
      }

      const { data: accountData, error: accountError } = await supabase
        .from('merchant_payment_accounts')
        .select('id,method_code,business_shortcode,party_b_shortcode,account_reference_mode,account_reference,is_legacy_default,environment,verification_status,credentials_configured,is_active')
        .eq('merchant_id', merchantData.id)
        .eq('verification_status', 'APPROVED')
        .eq('credentials_configured', true)
        .eq('is_active', true)
        .order('environment')
      if (!active) return
      if (accountError) {
        console.error('Unable to load approved payment accounts', accountError)
        setError('Could not load your approved payment setup.')
      } else {
        setMerchant(merchantData as Merchant)
        const availableAccounts = (accountData as PaymentAccount[]) ?? []
        setAccounts(availableAccounts)
        const defaultAccount = availableAccounts.find((item) => item.environment === 'PRODUCTION')
          ?? availableAccounts.find((item) => item.environment === 'SANDBOX')
        setSelectedAccountId(defaultAccount?.id ?? '')
      }
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [user])

  const account = accounts.find((item) => item.id === selectedAccountId)
  const canRequest = merchant?.approval_status === 'APPROVED' && Boolean(account)

  useEffect(() => {
    function handleOffline() {
      setNetworkError(true)
    }
    function handleOnline() {
      setNetworkError(false)
      setStatusError('')
      setPollPaused(false)
      setStatusCheckKey((key) => key + 1)
    }
    function handleVisible() {
      if (document.visibilityState === 'visible') {
        setPollPaused(false)
        setStatusCheckKey((key) => key + 1)
      }
    }
    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    document.addEventListener('visibilitychange', handleVisible)
    return () => {
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [])

  useEffect(() => {
    const payment = activePayment
    if (!payment || !['INITIATED', 'PENDING'].includes(payment.status)) return
    const paymentId = payment.id
    const paymentPhone = payment.phone
    const paymentAmount = payment.amount
    const paymentAccountReference = payment.customerAccountReference
    if (pollPaused) return
    let active = true
    let attempts = 0
    let timeoutId = 0

    async function refreshStatus() {
      if (!supabase || !active) return
      if (!navigator.onLine) {
        setNetworkError(true)
        return
      }
      const { data, error: refreshError } = await supabase
        .from('transactions')
        .select('id,status,metadata,processed_at')
        .eq('id', paymentId)
        .maybeSingle()
      if (!active) return
      if (refreshError) {
        console.error('Unable to refresh payment status', refreshError)
        setStatusError('Unable to update payment status. Check your connection or transaction history.')
        return
      }
      setNetworkError(false)
      setStatusError('')
      if (data && isTransactionStatus(data.status)) {
        const nextPayment = readPaymentSnapshot(
          data as TransactionSnapshot,
          paymentPhone,
          paymentAmount,
          paymentAccountReference,
        )
        setActivePayment((current) => {
          if (
            !current
            || current.id !== nextPayment.id
            || current.status !== nextPayment.status
            || current.receipt !== nextPayment.receipt
            || current.transactionDate !== nextPayment.transactionDate
            || current.resultDescription !== nextPayment.resultDescription
          ) return nextPayment
          return current
        })
      }
    }

    async function scheduleNext() {
      if (!active) return
      await refreshStatus()
      if (!active) return
      attempts += 1
      if (attempts >= 24) {
        setPollPaused(true)
        return
      }
      const delay = Math.min(8000, 2000 + (attempts - 1) * 750)
      timeoutId = window.setTimeout(() => void scheduleNext(), delay)
    }

    void scheduleNext()
    return () => {
      active = false
      window.clearTimeout(timeoutId)
    }
  }, [activePayment, pollPaused, statusCheckKey])

  function validate(): string | null {
    if (!user) return 'Please sign in again before sending a payment request.'
    if (!account) return 'An approved payment account is not available.'
    if (!isValidKenyanPhone(phone)) return 'Enter a valid Kenyan mobile number, such as 0712 345 678 or 0112 345 678.'
    const value = Number(amount)
    if (!Number.isSafeInteger(value) || value <= 0) return 'Enter a whole amount greater than KES 0.'
    if (value > 1_000_000) return 'Amount cannot exceed KES 1,000,000.'
    if (account.account_reference_mode === 'CUSTOMER_INPUT' && !/^[A-Za-z0-9]{1,12}$/.test(customerAccountReference)) {
      return 'Enter a customer account reference of 1 to 12 letters or numbers.'
    }
    return null
  }

  async function sendRequest(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current) return
    const problem = validate()
    if (problem) {
      setError(problem)
      return
    }
    if (!supabase || !merchant || !account) return

    inFlight.current = true
    setSubmitting(true)
    setError('')
    const requestedPhone = normalizePhoneInput(phone)
    const requestedAmount = Number(amount)
    setSubmittingPayment({ phone: requestedPhone, amount: requestedAmount })
    let data: Record<string, unknown> | null = null
    let sendError: unknown = null
    let requestTimeout = 0
    try {
      const requestResult = await Promise.race([
        supabase.functions.invoke('initiate-stk-push', {
          body: {
            merchant_id: merchant.id,
            customer_phone: requestedPhone,
            amount: requestedAmount,
            description: 'Payment',
            ...(account.account_reference_mode === 'CUSTOMER_INPUT'
              ? { account_reference: customerAccountReference }
              : account.is_legacy_default
                ? { account_reference: merchant.id }
                : {}),
            payment_account_id: account.id,
            environment: account.environment,
            idempotency_key: idempotencyKey,
          },
        }),
        new Promise<never>((_, reject) => {
          requestTimeout = window.setTimeout(() => reject(new Error('The payment request timed out. Check transaction history before retrying.')), 20000)
        }),
      ])
      data = requestResult.data as Record<string, unknown> | null
      sendError = requestResult.error
    } catch (timeoutError) {
      sendError = timeoutError
    } finally {
      window.clearTimeout(requestTimeout)
    }
    inFlight.current = false
    setSubmitting(false)

    if (sendError) {
      let detail = sendError instanceof Error
        ? sendError.message
        : typeof sendError === 'object' && sendError !== null && 'message' in sendError
          ? String((sendError as { message: unknown }).message)
          : 'The payment request could not be completed.'
      const context = (sendError as unknown as { context?: Response }).context
      let responseCode = ''
      if (context && typeof context.json === 'function') {
        try {
          const body = await context.json()
          if (body?.error) detail = body.error
          if (typeof body?.code === 'string') responseCode = body.code
          if (body?.code === 'DARAJA_REJECTED' || body?.code === 'PREVIOUS_REQUEST_FAILED') {
            setIdempotencyKey(newIdempotencyKey())
          }
        } catch {
          // Keep the original Edge Function error.
        }
      }

      const lowerDetail = detail.toLowerCase()
      const uncertain = responseCode === 'DARAJA_UNCONFIRMED'
        || lowerDetail.includes('timeout')
        || lowerDetail.includes('timed out')
        || lowerDetail.includes('network')
        || (typeof context?.status === 'number' && context.status >= 500 && responseCode !== 'DARAJA_REJECTED')
      if (uncertain) {
        const { data: recoveredTransaction, error: recoveryError } = await supabase
          .from('transactions')
          .select('id,status,metadata,processed_at')
          .eq('idempotency_key', idempotencyKey)
          .eq('merchant_id', merchant.id)
          .maybeSingle()
        if (recoveryError) {
          console.error('Unable to recover an uncertain payment request', recoveryError)
        } else if (recoveredTransaction && isTransactionStatus(recoveredTransaction.status)) {
          setActivePayment(readPaymentSnapshot(
            recoveredTransaction as TransactionSnapshot,
            requestedPhone,
            requestedAmount,
            customerAccountReference,
          ))
          setSubmittingPayment(null)
          setPollPaused(false)
          setNetworkError(false)
          return
        }
      }

      setSubmittingPayment(null)
      setError(lowerDetail.includes('timeout') || lowerDetail.includes('timed out') || lowerDetail.includes('network')
        ? 'Connection problem. We could not confirm whether Safaricom received the request. Check transaction history before retrying.'
        : detail)
      return
    }

    const transaction = data?.transaction && typeof data.transaction === 'object'
      ? data.transaction as Record<string, unknown>
      : null
    if (!transaction || typeof transaction.id !== 'string') {
      setSubmittingPayment(null)
      setError('Safaricom did not return a confirmed checkout reference. Check transaction history before retrying.')
      return
    }

    setActivePayment(readPaymentSnapshot({
      id: transaction.id,
      status: isTransactionStatus(transaction.status)
        ? transaction.status
        : isTransactionStatus(data?.status) ? data.status : 'PENDING',
      metadata: transaction.metadata,
      processed_at: typeof transaction.processed_at === 'string' ? transaction.processed_at : null,
    }, requestedPhone, requestedAmount, customerAccountReference))
    setSubmittingPayment(null)
    setPollPaused(false)
    setNetworkError(false)
    setPhone('')
    setAmount('')
    setCustomerAccountReference('')
    setIdempotencyKey(newIdempotencyKey())
  }

  function startNewPayment() {
    setActivePayment(null)
    setSubmittingPayment(null)
    setError('')
    setPollPaused(false)
    setPhone('')
    setAmount('')
    setCustomerAccountReference('')
    setIdempotencyKey(newIdempotencyKey())
  }

  function retryPayment() {
    if (!activePayment) return
    setPhone(activePayment.phone)
    setAmount(String(activePayment.amount))
    setCustomerAccountReference(activePayment.customerAccountReference)
    setActivePayment(null)
    setError('')
    setPollPaused(false)
    setIdempotencyKey(newIdempotencyKey())
  }

  async function checkStatusNow() {
    if (!activePayment || !merchant || !supabase || checkingStatus) return
    setError('')
    setStatusError('')
    setNetworkError(false)
    setCheckingStatus(true)
    let queryError: unknown = null
    try {
      const result = await supabase.functions.invoke('query-stk-status', {
        body: { transactionId: activePayment.id, merchantId: merchant.id },
      })
      queryError = result.error
    } catch (error) {
      queryError = error
    }
    if (queryError) {
      console.error('Unable to query payment status with Daraja', queryError)
      setStatusError('Safaricom status could not be queried right now. STARPay will continue checking the saved transaction status.')
    }
    setCheckingStatus(false)
    setPollPaused(false)
    setStatusCheckKey((key) => key + 1)
  }

  const pending = activePayment && ['INITIATED', 'PENDING'].includes(activePayment.status)
  const success = activePayment?.status === 'SUCCESS'
  const rejected = Boolean(activePayment && ['FAILED', 'CANCELLED', 'TIMEOUT', 'REVERSED'].includes(activePayment.status))
  const failureMessage = activePayment
    ? getPaymentFailureMessage(activePayment.status, activePayment.resultCode, activePayment.resultDescription)
    : null
  const paymentSummary = activePayment ?? (submittingPayment
    ? { ...submittingPayment, id: null }
    : null)

  return (
    <section className="mx-auto max-w-3xl">
      <div className="mb-6">
        <p className="text-sm font-extrabold uppercase tracking-[0.14em] text-[#008a45]">{merchant?.business_name ?? 'Merchant payment'}</p>
        <h1 className="mt-1 text-3xl font-extrabold text-[#202124] sm:text-4xl">Request payment</h1>
      </div>

      {loading ? (
        <div className="grid min-h-64 place-items-center rounded-3xl border border-[#e1eae4] bg-white">
          <LoaderCircle className="animate-spin text-[#008a45]" size={36} aria-label="Loading payment setup" />
        </div>
      ) : paymentSummary ? (
        <section aria-live="polite" className="overflow-hidden rounded-3xl border border-[#e1eae4] bg-white shadow-sm">
          <div className="border-b border-[#e7eee9] bg-[#fbfdfb] p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#08783e]">STARPay — LIVE PAYMENT</p>
                <h2 className="mt-1 text-2xl font-extrabold text-[#10251a] sm:text-3xl">Payment process</h2>
              </div>
              <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${pending || submitting ? 'bg-[#edf7f1] text-[#08783e]' : success ? 'bg-[#e7f6ec] text-[#08783e]' : 'bg-[#fff4e0] text-[#8b5a0a]'}`}>
                {submitting ? 'Sending request' : success ? 'Payment confirmed' : rejected ? 'Request resolved' : 'Live workflow'}
              </span>
            </div>
            <div className="mt-5 grid gap-3 rounded-2xl bg-[#f4f7f5] p-4 sm:grid-cols-2 sm:p-5">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-[#69786f]">Customer phone number</p>
                <p className="mt-1 break-all text-lg font-extrabold text-[#10251a]">{paymentSummary.phone}</p>
              </div>
              <div className="min-w-0 sm:text-right">
                <p className="text-xs font-bold uppercase tracking-wider text-[#69786f]">Payment amount</p>
                <p className="mt-1 text-2xl font-extrabold text-[#10251a]">{formatKes(paymentSummary.amount)}</p>
              </div>
              <div className="min-w-0 border-t border-[#e1eae4] pt-3 sm:col-span-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#69786f]">Transaction reference</p>
                <p className="mt-1 break-all font-mono text-sm font-bold text-[#35483c]">{activePayment?.id ?? 'Creating secure transaction reference…'}</p>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-7">
            <ol className="space-y-0">
              <li className="grid grid-cols-[2rem_1fr] gap-3">
                <div className="flex flex-col items-center">
                  <span className={`grid h-8 w-8 place-items-center rounded-full ${submitting ? 'bg-[#edf7f1] text-[#08783e]' : 'bg-[#e7f6ec] text-[#08783e]'}`}>
                    {submitting ? <LoaderCircle size={18} className="animate-spin" /> : <CircleCheck size={18} />}
                  </span>
                  <span className="my-1 min-h-6 w-0.5 flex-1 bg-[#dce6df]" />
                </div>
                <div className="pb-6">
                  <h3 className="font-extrabold text-[#10251a]">{submitting ? 'Sending payment request…' : 'Request sent to Safaricom'}</h3>
                  <p className="mt-1 text-sm leading-6 text-[#526158]">{submitting ? 'Securely submitting your request.' : 'STK request accepted.'}</p>
                </div>
              </li>
              <li className="grid grid-cols-[2rem_1fr] gap-3">
                <div className="flex flex-col items-center">
                  <span className={`grid h-8 w-8 place-items-center rounded-full ${submitting ? 'bg-[#f0f3f1] text-[#8a958e]' : 'bg-[#edf7f1] text-[#08783e]'}`}>
                    <Smartphone size={17} />
                  </span>
                  <span className="my-1 min-h-6 w-0.5 flex-1 bg-[#dce6df]" />
                </div>
                <div className="pb-6">
                  <h3 className="font-extrabold text-[#10251a]">Customer phone prompt</h3>
                  <p className="mt-1 text-sm leading-6 text-[#526158]">
                    {submitting ? 'Waiting for Safaricom to accept the request.' : 'Please check the customer phone and enter the M-PESA PIN to complete payment.'}
                  </p>
                </div>
              </li>
              <li className="grid grid-cols-[2rem_1fr] gap-3">
                <div className="flex flex-col items-center">
                  <span className={`grid h-8 w-8 place-items-center rounded-full ${pending ? 'bg-[#fff4e0] text-[#a06a12]' : submitting ? 'bg-[#f0f3f1] text-[#8a958e]' : success ? 'bg-[#e7f6ec] text-[#08783e]' : 'bg-[#f0f3f1] text-[#8a958e]'}`}>
                    {pending && !pollPaused ? <LoaderCircle size={18} className="animate-spin" /> : <Clock3 size={17} />}
                  </span>
                  <span className="my-1 min-h-6 w-0.5 flex-1 bg-[#dce6df]" />
                </div>
                <div className="pb-6">
                  <h3 className="font-extrabold text-[#10251a]">Waiting for customer</h3>
                  <p className="mt-1 text-sm leading-6 text-[#526158]">
                    {pollPaused
                      ? 'Automatic checks are paused. Check transaction history or use the status check before retrying.'
                      : 'Complete the payment on the phone. STARPay checks the verified transaction status automatically.'}
                  </p>
                </div>
              </li>
              <li className="grid grid-cols-[2rem_1fr] gap-3">
                <span className={`grid h-8 w-8 place-items-center rounded-full ${success ? 'bg-[#08783e] text-white' : rejected ? 'bg-[#fdeaea] text-[#b42318]' : 'bg-[#f0f3f1] text-[#8a958e]'}`}>
                  {success ? <CheckCircle2 size={19} /> : rejected ? <CircleAlert size={18} /> : <span className="text-sm font-bold">4</span>}
                </span>
                <div>
                  {success ? (
                    <>
                      <h3 className="text-lg font-extrabold text-[#08783e]">PAYMENT SUCCESSFUL</h3>
                      <dl className="mt-4 space-y-3 rounded-xl bg-[#edf7f1] p-4 text-sm">
                        <div className="flex flex-wrap justify-between gap-2"><dt className="text-[#526158]">Customer</dt><dd className="font-bold">{activePayment.phone}</dd></div>
                        <div className="flex flex-wrap justify-between gap-2"><dt className="text-[#526158]">Amount paid</dt><dd className="font-extrabold">{formatKes(activePayment.amount)}</dd></div>
                        <div className="flex flex-wrap justify-between gap-2"><dt className="text-[#526158]">M-PESA receipt</dt><dd className="break-all font-bold">{activePayment.receipt ?? 'Receipt details are being updated'}</dd></div>
                        <div className="flex flex-wrap justify-between gap-2"><dt className="text-[#526158]">Completed</dt><dd className="text-right font-bold">{formatDarajaTransactionDate(activePayment.transactionDate)}</dd></div>
                        <div className="flex flex-wrap justify-between gap-2"><dt className="text-[#526158]">Transaction reference</dt><dd className="break-all font-mono text-xs font-bold">{activePayment.id}</dd></div>
                      </dl>
                      <div className="mt-5 grid gap-3 sm:grid-cols-3">
                        <button type="button" onClick={startNewPayment} className="min-h-12 rounded-xl bg-[#08783e] px-4 text-sm font-extrabold text-white">NEW PAYMENT</button>
                        <button type="button" onClick={() => window.print()} className="min-h-12 rounded-xl border border-[#dce6df] px-4 text-sm font-bold text-[#35483c]">VIEW RECEIPT</button>
                        <Link to="/dashboard" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#dce6df] px-4 text-sm font-bold text-[#35483c]"><Home size={16} /> DASHBOARD</Link>
                      </div>
                    </>
                  ) : rejected && failureMessage ? (
                    <div className="rounded-xl border border-[#f2d9a5] bg-[#fff9e8] p-4">
                      <h3 className="font-extrabold text-[#715620]">{failureMessage.title}</h3>
                      <p className="mt-1 text-sm leading-6 text-[#715620]">{failureMessage.message}</p>
                      <div className="mt-4 grid gap-3 sm:grid-cols-2">
                        <button type="button" onClick={retryPayment} className="min-h-12 rounded-xl bg-[#08783e] text-sm font-extrabold text-white">TRY AGAIN</button>
                        <button type="button" onClick={retryPayment} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#dce6df] bg-white text-sm font-bold text-[#35483c]"><ArrowLeft size={16} /> BACK TO PAYMENT</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <h3 className="font-extrabold text-[#10251a]">{submitting ? 'Payment request in progress' : 'Payment confirmation pending'}</h3>
                      <p className="mt-1 text-sm leading-6 text-[#526158]">
                        {submitting ? 'We will show the result as soon as the initiation response is received.' : 'Do not send a duplicate request. Ask the customer to check their phone.'}
                      </p>
                      {networkError && (
                        <p role="status" className="mt-3 rounded-xl bg-[#fff9e8] p-3 text-sm leading-6 text-[#715620]">
                          Connection interrupted. The transaction remains unconfirmed; STARPay will check again when connectivity returns. Do not retry until its status is verified.
                        </p>
                      )}
                      {statusError && <p role="status" className="mt-3 rounded-xl bg-[#fff9e8] p-3 text-sm leading-6 text-[#715620]">{statusError}</p>}
                      {pollPaused && (
                        <p className="mt-3 rounded-xl bg-[#fff9e8] p-3 text-sm leading-6 text-[#715620]">
                          Confirmation is taking longer than expected. Check the transaction status before trying again.
                        </p>
                      )}
                      {!submitting && activePayment && (
                        <button type="button" disabled={checkingStatus} onClick={() => void checkStatusNow()} className="mt-4 min-h-12 w-full rounded-xl border-2 border-[#008a45] text-sm font-bold text-[#006b36] disabled:opacity-60">
                          {checkingStatus ? 'CHECKING WITH SAFARICOM…' : 'CHECK PAYMENT STATUS'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            </ol>
          </div>
        </section>
      ) : !canRequest ? (
        <div className="rounded-3xl border border-[#f2d9a5] bg-white p-6 text-lg leading-7 text-[#715620]">
          <p className="font-extrabold">Payment requests are not available yet.</p>
          <p className="mt-2">Your business and payment setup must be approved before you can request a payment.</p>
          {account?.environment === 'SANDBOX' && <p className="mt-3 font-bold">Only Sandbox is configured. Sandbox requests do not send a live customer prompt.</p>}
          {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-base text-red-700">{error}</p>}
        </div>
      ) : (
        <form onSubmit={sendRequest} className="rounded-3xl border border-[#e1eae4] bg-white p-6 shadow-sm sm:p-8">
          {accounts.length > 1 && (
            <label className="mb-6 block text-base font-bold text-[#202124]">
              PAYMENT METHOD
              <select
                value={selectedAccountId}
                onChange={(event) => {
                  setSelectedAccountId(event.target.value)
                  setCustomerAccountReference('')
                }}
                className="mt-2 h-14 w-full rounded-xl border-2 border-[#cfdad3] bg-white px-4 text-base outline-none focus:border-[#008a45]"
              >
                {accounts.map((method) => (
                  <option key={method.id} value={method.id}>
                    {method.method_code === 'BUY_GOODS'
                      ? `Buy Goods · Till ${method.party_b_shortcode}`
                      : method.method_code === 'PAYBILL_FIXED'
                        ? `PayBill · Fixed account ${method.account_reference}`
                        : method.method_code === 'PAYBILL_CUSTOMER'
                          ? 'PayBill · Customer account'
                          : 'PayBill · No customer account'}
                    {' · '}{method.environment}
                  </option>
                ))}
              </select>
            </label>
          )}
          {account?.method_code === 'BUY_GOODS' && (
            <p className="mb-5 rounded-xl bg-[#edf7f1] p-4 text-sm leading-6 text-[#315940]">
              Buy Goods · Store {account.business_shortcode} · Till {account.party_b_shortcode}
            </p>
          )}
          {account?.method_code === 'PAYBILL_FIXED' && (
            <p className="mb-5 rounded-xl bg-[#edf7f1] p-4 text-sm leading-6 text-[#315940]">
              PayBill {account.business_shortcode}. Account reference {account.account_reference} is already configured.
            </p>
          )}
          {account?.method_code === 'PAYBILL_CUSTOMER' && (
            <label className="mb-5 block text-base font-bold text-[#202124]">
              CUSTOMER ACCOUNT REFERENCE
              <input
                required
                maxLength={12}
                pattern="[A-Za-z0-9]{1,12}"
                autoComplete="off"
                value={customerAccountReference}
                onChange={(event) => setCustomerAccountReference(event.target.value)}
                className="mt-2 h-14 w-full rounded-xl border-2 border-[#cfdad3] px-4 text-base outline-none focus:border-[#008a45]"
                placeholder="Enter account reference"
              />
              <span className="mt-1 block text-sm font-normal text-[#526158]">PayBill {account.business_shortcode}</span>
            </label>
          )}
          {account?.method_code === 'PAYBILL_NONE' && (
            <p className="mb-5 rounded-xl bg-[#edf7f1] p-4 text-sm leading-6 text-[#315940]">
              PayBill {account.business_shortcode} · No customer account reference is required.
            </p>
          )}
          {account?.environment === 'SANDBOX' && (
            <p className="mb-5 rounded-xl bg-[#fff9e8] p-4 text-base leading-6 text-[#715620]">
              Sandbox mode: this is a simulation and will not send a live M-PESA prompt.
            </p>
          )}
          <label className="block text-lg font-bold text-[#202124]">
            CUSTOMER PHONE NUMBER
            <span className="relative mt-2 block">
              <Phone className="absolute left-4 top-1/2 -translate-y-1/2 text-[#526158]" size={22} />
              <input
                required
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                className="h-16 w-full rounded-xl border-2 border-[#cfdad3] pl-12 pr-4 text-xl outline-none focus:border-[#008a45] focus:ring-2 focus:ring-[#008a45]/20"
                placeholder="Enter M-PESA phone number"
                aria-describedby="phone-help"
              />
            </span>
          </label>
          <p id="phone-help" className="mt-2 text-sm leading-6 text-[#526158]">For example, 0712 345 678 or 0112 345 678.</p>

          <label className="mt-6 block text-lg font-bold text-[#202124]">
            AMOUNT
            <span className="mt-2 flex h-16 items-center rounded-xl border-2 border-[#cfdad3] focus-within:border-[#008a45] focus-within:ring-2 focus-within:ring-[#008a45]/20">
              <span className="pl-4 text-base font-bold text-[#526158]">KSh</span>
              <input
                required
                type="number"
                inputMode="numeric"
                min="1"
                max="1000000"
                step="1"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className="h-full min-w-0 flex-1 rounded-xl bg-transparent px-3 text-xl outline-none"
                placeholder="Enter amount"
              />
            </span>
          </label>

          {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-base leading-6 text-[#d93025]">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="mt-8 inline-flex min-h-16 w-full items-center justify-center gap-3 rounded-xl bg-[#008a45] px-5 text-xl font-extrabold text-white shadow-sm transition-colors hover:bg-[#006b36] focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-[#006b36] disabled:cursor-wait disabled:opacity-60"
          >
            {submitting ? <><LoaderCircle className="animate-spin" size={24} /> SENDING…</> : <><Send size={23} /> REQUEST PAYMENT</>}
          </button>
        </form>
      )}
      {success && activePayment && (
        <article className="starpay-print-receipt" aria-label="STARPay payment receipt">
          <p className="text-sm font-extrabold uppercase tracking-widest text-[#08783e]">STARPay · Star Tech Africa Technologies</p>
          <h2 className="mt-4 text-3xl font-extrabold text-[#10251a]">Payment receipt</h2>
          <p className="mt-2 text-sm text-[#69786f]">Verified M-PESA collection</p>
          <dl className="mt-8 space-y-4">
            <div><dt>Merchant</dt><dd>{merchant?.business_name ?? 'STARPay merchant'}</dd></div>
            <div><dt>Amount received</dt><dd>{formatKes(activePayment.amount)}</dd></div>
            <div><dt>Customer phone</dt><dd>{activePayment.phone}</dd></div>
            <div><dt>M-PESA receipt</dt><dd>{activePayment.receipt ?? 'Receipt details unavailable'}</dd></div>
            <div><dt>Transaction reference</dt><dd>{activePayment.id}</dd></div>
            <div><dt>Payment time</dt><dd>{formatDarajaTransactionDate(activePayment.transactionDate)}</dd></div>
            <div><dt>Status</dt><dd>SUCCESSFUL</dd></div>
          </dl>
          <p className="mt-10 border-t border-[#dce6df] pt-4 text-xs text-[#69786f]">Generated by STARPay. This receipt reflects the verified transaction status recorded by Safaricom.</p>
        </article>
      )}
    </section>
  )
}
