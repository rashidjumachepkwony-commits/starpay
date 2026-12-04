import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'

type Merchant = {
  id: string
  business_name: string
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'
}

type PaymentAccount = {
  id: string
  account_type: 'BUY_GOODS' | 'PAYBILL'
  business_shortcode: string
  environment: 'SANDBOX' | 'PRODUCTION'
  transaction_type: string
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
  credentials_configured: boolean
  updated_at: string
}

const emptyCredentials = {
  consumerKey: '',
  consumerSecret: '',
  passkey: '',
}

function isPaymentAccount(value: unknown): value is PaymentAccount {
  if (typeof value !== 'object' || value === null) return false
  const account = value as Record<string, unknown>
  return typeof account.id === 'string'
    && typeof account.business_shortcode === 'string'
    && (account.account_type === 'BUY_GOODS' || account.account_type === 'PAYBILL')
    && (account.environment === 'SANDBOX' || account.environment === 'PRODUCTION')
    && typeof account.transaction_type === 'string'
    && ['PENDING', 'APPROVED', 'REJECTED', 'DISABLED'].includes(String(account.verification_status))
    && typeof account.credentials_configured === 'boolean'
    && typeof account.updated_at === 'string'
}

export function PaymentSettings() {
  const [merchant, setMerchant] = useState<Merchant | null>(null)
  const [accounts, setAccounts] = useState<PaymentAccount[]>([])
  const [accountType, setAccountType] = useState<PaymentAccount['account_type']>('BUY_GOODS')
  const [environment, setEnvironment] = useState<PaymentAccount['environment']>('SANDBOX')
  const [shortcode, setShortcode] = useState('')
  const [credentials, setCredentials] = useState(emptyCredentials)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true

    async function load() {
      if (!supabase) {
        setError('Supabase is not configured.')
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
        setError(merchantError.message)
        setLoading(false)
        return
      }

      const { data: accountData, error: accountError } = await supabase
        .from('merchant_payment_accounts')
        .select('id,account_type,business_shortcode,environment,transaction_type,verification_status,credentials_configured,updated_at')
        .eq('merchant_id', merchantData.id)
        .order('updated_at', { ascending: false })

      if (!active) return
      if (accountError) {
        setError(accountError.message)
      } else {
        setMerchant(merchantData)
        setAccounts(accountData ?? [])
        const existing = accountData?.find((account) => account.environment === environment)
        if (existing) {
          setAccountType(existing.account_type)
          setShortcode(existing.business_shortcode)
        }
      }
      setLoading(false)
    }

    void load()
    return () => {
      active = false
    }
  }, [environment])

  const currentAccount = accounts.find((account) => account.environment === environment)
  const blockedMerchant = merchant?.approval_status === 'REJECTED' || merchant?.approval_status === 'SUSPENDED'

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !merchant) return

    setSaving(true)
    setError('')
    setNotice('')
    const { data, error: saveError } = await supabase.functions.invoke('configure-payment-account', {
      body: {
        merchant_id: merchant.id,
        account_type: accountType,
        business_shortcode: shortcode,
        environment,
        consumer_key: credentials.consumerKey,
        consumer_secret: credentials.consumerSecret,
        passkey: credentials.passkey,
      },
    })
    setSaving(false)

    if (saveError) {
      setError(saveError.message)
      return
    }
    if (!data?.account) {
      setError('The server did not return a payment configuration.')
      return
    }

    if (!isPaymentAccount(data.account)) {
      setError('The server returned an invalid payment configuration.')
      return
    }

    const savedAccount = data.account
    setAccounts((current) => [
      savedAccount,
      ...current.filter((account) => account.id !== savedAccount.id),
    ])
    setCredentials(emptyCredentials)
    setNotice('Configuration submitted for administrator verification. Credentials are encrypted and cannot be viewed here.')
  }

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <Link to="/dashboard" className="inline-flex items-center gap-2 text-sm font-bold text-[#08783e]">
          <ArrowLeft size={16} /> Back to dashboard
        </Link>
        <div className="mt-5">
          <p className="text-sm font-bold text-[#08783e]">Payment settings</p>
          <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">M-Pesa account configuration</h1>
          <p className="mt-2 text-sm leading-6 text-[#69786f]">
            {merchant ? merchant.business_name : 'Configure an approved Daraja payment account.'}
          </p>
        </div>

        {loading ? (
          <div className="mt-7 h-72 animate-pulse rounded-2xl bg-[#edf2ef]" />
        ) : error && !merchant ? (
          <p className="mt-7 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>
        ) : (
          <>
            <section className="mt-7 rounded-2xl border border-[#dce9e0] bg-white p-5 sm:p-7">
              <div className="flex items-start gap-3 rounded-xl bg-[#edf7f1] p-4 text-sm leading-6 text-[#315940]">
                <ShieldCheck className="mt-0.5 shrink-0 text-[#08783e]" size={20} />
                <p>Credentials are encrypted server-side with AES-256-GCM. They are never returned to the browser or exposed in merchant records. Configuration stays pending until an administrator verifies it.</p>
              </div>

              {currentAccount && (
                <div className="mt-5 rounded-xl border border-[#e3ebe6] p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#7b887f]">{environment} configuration</p>
                  <p className="mt-2 font-bold text-[#10251a]">
                    {currentAccount.account_type === 'BUY_GOODS' ? 'Buy Goods Till' : 'PayBill'} · {currentAccount.business_shortcode}
                  </p>
                  <p className="mt-1 text-sm text-[#69786f]">Verification: {currentAccount.verification_status}</p>
                </div>
              )}

              <form className="mt-6 space-y-5" onSubmit={save}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-bold text-[#35483c]">Payment account type
                    <select value={accountType} onChange={(event) => setAccountType(event.target.value === 'PAYBILL' ? 'PAYBILL' : 'BUY_GOODS')} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] bg-white px-4 outline-none focus:border-[#08783e]">
                      <option value="BUY_GOODS">Buy Goods Till</option>
                      <option value="PAYBILL">PayBill</option>
                    </select>
                  </label>
                  <label className="block text-sm font-bold text-[#35483c]">Environment
                    <select value={environment} onChange={(event) => setEnvironment(event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX')} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] bg-white px-4 outline-none focus:border-[#08783e]">
                      <option value="SANDBOX">Sandbox</option>
                      <option value="PRODUCTION">Production</option>
                    </select>
                  </label>
                </div>

                <label className="block text-sm font-bold text-[#35483c]">Business shortcode
                  <input required minLength={5} maxLength={12} pattern="[0-9]{5,12}" inputMode="numeric" value={shortcode} onChange={(event) => setShortcode(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="Numbers only" />
                </label>

                <div className="border-t border-[#e7eee9] pt-5">
                  <h2 className="font-extrabold text-[#10251a]">Daraja credentials</h2>
                  <p className="mt-1 text-xs leading-5 text-[#7b887f]">To replace a saved configuration, enter all three credentials again. Existing secrets are never displayed.</p>
                </div>
                <label className="block text-sm font-bold text-[#35483c]">Consumer Key
                  <input required autoComplete="off" type="password" value={credentials.consumerKey} onChange={(event) => setCredentials((current) => ({ ...current, consumerKey: event.target.value }))} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
                </label>
                <label className="block text-sm font-bold text-[#35483c]">Consumer Secret
                  <input required autoComplete="new-password" type="password" value={credentials.consumerSecret} onChange={(event) => setCredentials((current) => ({ ...current, consumerSecret: event.target.value }))} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
                </label>
                <label className="block text-sm font-bold text-[#35483c]">Lipa Na M-Pesa Passkey
                  <input required autoComplete="new-password" type="password" value={credentials.passkey} onChange={(event) => setCredentials((current) => ({ ...current, passkey: event.target.value }))} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
                </label>

                {merchant?.approval_status === 'PENDING' && (
                  <p className="rounded-xl border border-[#f2d9a5] bg-[#fff9e8] p-3 text-xs leading-5 text-[#7a6024]">
                    Your business application is pending. You can submit payment settings for separate review; neither approval activates live payments automatically.
                  </p>
                )}
                {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
                {notice && <p className="rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}
                <button disabled={saving || blockedMerchant} className="h-12 w-full rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                  {saving ? 'Encrypting and submitting...' : 'Submit for verification'}
                </button>
                {blockedMerchant && <p className="text-xs text-red-700">A rejected or suspended business cannot change payment configuration.</p>}
              </form>
            </section>
          </>
        )}
      </div>
    </main>
  )
}
