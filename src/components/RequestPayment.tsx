import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, CircleAlert, LoaderCircle, Phone, Send } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { formatDateTime, isValidKenyanPhone, normalizePhoneInput, type TransactionStatus } from '../lib/format'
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
  status: TransactionStatus
  receipt: string | null
  transactionDate: string | null
  resultDescription: string | null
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

function readPaymentSnapshot(snapshot: TransactionSnapshot, phone: string, amount: number): ActivePayment {
  const metadata = asRecord(snapshot.metadata)
  return {
    id: snapshot.id,
    phone,
    amount,
    status: snapshot.status,
    receipt: typeof metadata.mpesa_receipt_number === 'string' ? metadata.mpesa_receipt_number : null,
    transactionDate: typeof metadata.mpesa_transaction_date === 'string' ? metadata.mpesa_transaction_date : snapshot.processed_at,
    resultDescription: typeof metadata.provider_result_description === 'string' ? metadata.provider_result_description : null,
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
  const [error, setError] = useState('')
  const [activePayment, setActivePayment] = useState<ActivePayment | null>(null)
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
    const payment = activePayment
    if (!payment || !['INITIATED', 'PENDING'].includes(payment.status)) return
    const paymentId = payment.id
    const paymentPhone = payment.phone
    const paymentAmount = payment.amount
    if (pollPaused) return
    let active = true
    let attempts = 0
    let timeoutId = 0

    async function refreshStatus() {
      if (!supabase || !active) return
      const { data, error: refreshError } = await supabase
        .from('transactions')
        .select('id,status,metadata,processed_at')
        .eq('id', paymentId)
        .maybeSingle()
      if (!active) return
      if (refreshError) {
        console.error('Unable to refresh payment status', refreshError)
        setError('Could not refresh payment status. You can check again from this screen.')
        return
      }
      if (data && isTransactionStatus(data.status)) {
        const nextPayment = readPaymentSnapshot(data as TransactionSnapshot, paymentPhone, paymentAmount)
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
    let data: Record<string, unknown> | null = null
    let sendError: unknown = null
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
          window.setTimeout(() => reject(new Error('The payment request timed out. Check transaction history before retrying.')), 20000)
        }),
      ])
      data = requestResult.data as Record<string, unknown> | null
      sendError = requestResult.error
    } catch (timeoutError) {
      sendError = timeoutError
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
      if (context && typeof context.json === 'function') {
        try {
          const body = await context.json()
          if (body?.error) detail = body.error
          if (body?.code === 'DARAJA_REJECTED' || body?.code === 'PREVIOUS_REQUEST_FAILED') {
            setIdempotencyKey(newIdempotencyKey())
          }
        } catch {
          // Keep the original Edge Function error.
        }
      }
      setError(detail)
      return
    }

    const transaction = data?.transaction && typeof data.transaction === 'object'
      ? data.transaction as Record<string, unknown>
      : null
    if (!transaction || typeof transaction.id !== 'string' || typeof data?.provider_request_id !== 'string') {
      setError('Safaricom did not return a confirmed checkout reference. Check transaction history before retrying.')
      return
    }

    setActivePayment({
      id: transaction.id,
      phone: requestedPhone,
      amount: requestedAmount,
      status: 'PENDING',
      receipt: null,
      transactionDate: null,
      resultDescription: null,
    })
    setPollPaused(false)
    setPhone('')
    setAmount('')
    setCustomerAccountReference('')
    setIdempotencyKey(newIdempotencyKey())
  }

  function startNewPayment() {
    setActivePayment(null)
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
    setActivePayment(null)
    setError('')
    setPollPaused(false)
    setIdempotencyKey(newIdempotencyKey())
  }

  async function checkStatusNow() {
    setError('')
    setPollPaused(false)
    setStatusCheckKey((key) => key + 1)
  }

  const pending = activePayment && ['INITIATED', 'PENDING'].includes(activePayment.status)
  const failed = activePayment && ['FAILED', 'REVERSED'].includes(activePayment.status)
  const cancelled = activePayment?.status === 'CANCELLED'
  const timedOut = activePayment?.status === 'TIMEOUT'
  const success = activePayment?.status === 'SUCCESS'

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
      ) : activePayment ? (
        <section aria-live="polite" className="rounded-3xl border border-[#e1eae4] bg-white p-6 shadow-sm sm:p-8">
          {pending && (
            <>
              <div className="flex items-center gap-3 text-[#006b36]">
                <LoaderCircle className="animate-spin" size={30} />
                <h2 className="text-2xl font-extrabold">Waiting for customer confirmation…</h2>
              </div>
              <p className="mt-5 text-lg leading-7 text-[#35483c]">Payment request sent. Ask the customer to check their phone.</p>
              <p className="mt-4 text-base text-[#526158]">{activePayment.phone} · KES {activePayment.amount.toLocaleString()}</p>
              {pollPaused && (
                <p className="mt-4 rounded-xl bg-[#fff9e8] p-4 text-base leading-6 text-[#715620]">
                  Payment confirmation is taking longer than expected. Check transaction status before trying again.
                </p>
              )}
              {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-base text-red-700">{error}</p>}
              <button type="button" onClick={() => void checkStatusNow()} className="mt-6 min-h-12 w-full rounded-xl border-2 border-[#008a45] text-base font-bold text-[#006b36]">
                Check payment status
              </button>
            </>
          )}
          {success && (
            <>
              <div className="flex items-center gap-3 text-[#168a45]">
                <CheckCircle2 size={34} />
                <h2 className="text-2xl font-extrabold">PAYMENT RECEIVED SUCCESSFULLY</h2>
              </div>
              <dl className="mt-6 space-y-3 text-lg">
                <div className="flex justify-between gap-4"><dt className="text-[#526158]">Amount received</dt><dd className="font-extrabold">KES {activePayment.amount.toLocaleString()}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-[#526158]">Customer phone</dt><dd className="font-bold">{activePayment.phone}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-[#526158]">M-PESA receipt</dt><dd className="font-bold">{activePayment.receipt ?? 'Receipt details are being updated'}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-[#526158]">Transaction time</dt><dd className="text-right font-bold">{formatDarajaTransactionDate(activePayment.transactionDate)}</dd></div>
              </dl>
              <button type="button" onClick={startNewPayment} className="mt-8 min-h-14 w-full rounded-xl bg-[#008a45] text-lg font-extrabold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006b36]">
                NEW PAYMENT
              </button>
            </>
          )}
          {failed && (
            <div className="text-center">
              <CircleAlert className="mx-auto text-[#d93025]" size={38} />
              <h2 className="mt-3 text-2xl font-extrabold text-[#202124]">Payment was not completed</h2>
              <p className="mt-2 text-base leading-6 text-[#526158]">
                {activePayment.resultDescription || 'No payment was recorded as successful. Check the customer phone, then try again.'}
              </p>
              <div className="mt-7 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={retryPayment} className="min-h-14 rounded-xl bg-[#008a45] text-base font-extrabold text-white">TRY AGAIN</button>
                <button type="button" onClick={startNewPayment} className="min-h-14 rounded-xl border-2 border-[#008a45] text-base font-extrabold text-[#006b36]">BACK TO PAYMENT FORM</button>
              </div>
            </div>
          )}
          {cancelled && (
            <div className="text-center">
              <CircleAlert className="mx-auto text-[#a06a12]" size={38} />
              <h2 className="mt-3 text-2xl font-extrabold text-[#202124]">Customer cancelled the payment.</h2>
              <div className="mt-7 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={retryPayment} className="min-h-14 rounded-xl bg-[#008a45] text-base font-extrabold text-white">TRY AGAIN</button>
                <button type="button" onClick={startNewPayment} className="min-h-14 rounded-xl border-2 border-[#008a45] text-base font-extrabold text-[#006b36]">BACK TO PAYMENT FORM</button>
              </div>
            </div>
          )}
          {timedOut && (
            <div className="text-center">
              <CircleAlert className="mx-auto text-[#a06a12]" size={38} />
              <h2 className="mt-3 text-2xl font-extrabold text-[#202124]">Payment confirmation is taking longer than expected. Check transaction status before trying again.</h2>
              <button type="button" onClick={() => void checkStatusNow()} className="mt-7 min-h-14 w-full rounded-xl border-2 border-[#008a45] text-lg font-extrabold text-[#006b36]">CHECK STATUS</button>
            </div>
          )}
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
            {submitting ? <><LoaderCircle className="animate-spin" size={24} /> SENDING…</> : <><Send size={23} /> SEND STK PUSH</>}
          </button>
        </form>
      )}
    </section>
  )
}
