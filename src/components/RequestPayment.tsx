import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, Send, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { isValidKenyanPhone, normalizePhoneInput } from '../lib/format'

type Merchant = {
  id: string
  business_name: string
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'
}

type PaymentAccount = {
  id: string
  environment: 'SANDBOX' | 'PRODUCTION'
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
}

function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function RequestPayment() {
  const [merchant, setMerchant] = useState<Merchant | null>(null)
  const [account, setAccount] = useState<PaymentAccount | null>(null)
  const [phone, setPhone] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [reference, setReference] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey())

  useEffect(() => {
    let active = true
    async function load() {
      if (!supabase) { setError('Supabase is not configured.'); setLoading(false); return }
      const { data: m, error: me } = await supabase.from('merchants').select('id,business_name,approval_status').limit(1).single()
      if (!active) return
      if (me) { setError(me.message); setLoading(false); return }
      setMerchant(m as Merchant)
      const { data: a } = await supabase.from('merchant_payment_accounts').select('id,environment,verification_status').eq('merchant_id', (m as Merchant).id).eq('verification_status', 'APPROVED').limit(1).maybeSingle()
      if (!active) return
      setAccount((a as PaymentAccount) ?? null)
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [])

  function validate(): string | null {
    if (!isValidKenyanPhone(phone)) return 'Enter a valid Kenyan phone number (e.g. 0712 345 678).'
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0) return 'Enter a valid amount greater than 0.'
    if (value > 1_000_000) return 'Amount cannot exceed KES 1,000,000.'
    if (!description.trim()) return 'A description is required.'
    if (!reference.trim()) return 'An account reference is required.'
    return null
  }

  function handleReview(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    const problem = validate()
    if (problem) { setError(problem); return }
    setConfirming(true)
  }

  async function sendRequest() {
    if (!supabase || !merchant) return
    setSubmitting(true)
    setError('')
    setNotice('')
    const { error: sendError } = await supabase.functions.invoke('initiate-stk-push', {
      body: {
        merchant_id: merchant.id,
        customer_phone: normalizePhoneInput(phone),
        amount: Number(amount),
        description: description.trim(),
        account_reference: reference.trim(),
        idempotency_key: idempotencyKey,
      },
    })
    setSubmitting(false)
    if (sendError) { setError(sendError.message); setConfirming(false); return }
    setNotice('STK Push request sent. The customer must enter their M-Pesa PIN on their own device. Status updates will appear in your dashboard once Safaricom confirms the result.')
    setConfirming(false)
    setPhone(''); setAmount(''); setDescription(''); setReference('')
    setIdempotencyKey(newIdempotencyKey())
  }

  const canRequest = merchant?.approval_status === 'APPROVED' && account?.verification_status === 'APPROVED'

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8">
      <div className="mx-auto max-w-2xl">
        <Link to="/dashboard" className="inline-flex items-center gap-2 text-sm font-bold text-[#08783e]">
          <ArrowLeft size={16} /> Back to dashboard
        </Link>
        <div className="mt-5">
          <p className="text-sm font-bold text-[#08783e]">Request payment</p>
          <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">Send an M-Pesa STK Push</h1>
          <p className="mt-2 text-sm leading-6 text-[#69786f]">
            {merchant ? merchant.business_name : 'Request a payment from your customer.'}
          </p>
        </div>

        {loading ? (
          <div className="mt-7 h-72 animate-pulse rounded-2xl bg-[#edf2ef]" />
        ) : !canRequest ? (
          <div className="mt-7 rounded-2xl border border-[#f2d9a5] bg-[#fff9e8] p-6 text-sm leading-6 text-[#715620]">
            <p className="font-bold">Payment requests are not available yet.</p>
            <p className="mt-2">Your business must be approved and your M-Pesa payment configuration must be separately approved by an administrator before you can request live payments.</p>
          </div>
        ) : confirming ? (
          <section className="mt-7 rounded-2xl border border-[#dce9e0] bg-white p-6">
            <div className="flex items-center gap-2 text-[#08783e]"><ShieldCheck size={20} /><h2 className="font-extrabold text-[#10251a]">Confirm payment request</h2></div>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-[#7b887f]">Customer phone</dt><dd className="font-bold">{phone}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Amount</dt><dd className="font-bold">KES {Number(amount).toLocaleString()}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Description</dt><dd>{description}</dd></div>
              <div className="flex justify-between"><dt className="text-[#7b887f]">Account reference</dt><dd>{reference}</dd></div>
            </dl>
            <p className="mt-4 rounded-xl bg-[#f4f8f5] p-3 text-xs leading-5 text-[#526158]">The customer will receive an M-Pesa prompt on their phone and must enter their PIN themselves. StarPay never sees or stores the M-Pesa PIN.</p>
            {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button disabled={submitting} onClick={() => setConfirming(false)} className="h-11 flex-1 rounded-xl border border-[#dce6df] text-sm font-bold">Go back</button>
              <button disabled={submitting} onClick={sendRequest} className="h-11 flex-1 rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:opacity-50">{submitting ? 'Sending...' : 'Send request'}</button>
            </div>
          </section>
        ) : (
          <section className="mt-7 rounded-2xl border border-[#dce9e0] bg-white p-6">
            <form className="space-y-5" onSubmit={handleReview}>
              <label className="block text-sm font-bold text-[#35483c]">Customer phone number
                <input required inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="0712 345 678" />
              </label>
              <label className="block text-sm font-bold text-[#35483c]">Amount (KES)
                <input required type="number" min="1" max="1000000" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="0" />
              </label>
              <label className="block text-sm font-bold text-[#35483c]">Description
                <input required maxLength={100} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="e.g. Order #1234" />
              </label>
              <label className="block text-sm font-bold text-[#35483c]">Account reference
                <input required maxLength={50} value={reference} onChange={(e) => setReference(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="e.g. INV-2026-001" />
              </label>
              {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
              {notice && <p className="rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}
              <button type="submit" className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#08783e] text-sm font-bold text-white">
                <Send size={16} /> Review request
              </button>
            </form>
          </section>
        )}
      </div>
    </main>
  )
}