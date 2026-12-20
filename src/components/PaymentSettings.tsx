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
  method_code: 'BUY_GOODS' | 'PAYBILL_FIXED' | 'PAYBILL_CUSTOMER' | 'PAYBILL_NONE'
  business_shortcode: string
  party_b_shortcode: string
  account_reference_mode: 'NONE' | 'FIXED' | 'CUSTOMER_INPUT'
  account_reference: string | null
  is_active: boolean
  is_legacy_default: boolean
  environment: 'SANDBOX' | 'PRODUCTION'
  transaction_type: string
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
  credentials_configured: boolean
  updated_at: string
}

type PaymentAccountChange = {
  payment_account_id: string
  merchant_id: string
  environment: PaymentAccount['environment']
  action: 'UPSERT' | 'UPDATE' | 'DELETE'
  account_type: PaymentAccount['account_type']
  method_code: PaymentAccount['method_code']
  business_shortcode: string
  party_b_shortcode: string
  account_reference_mode: PaymentAccount['account_reference_mode']
  account_reference: string | null
  transaction_type: string
  submitted_by: string
  created_at: string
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
    && ['BUY_GOODS', 'PAYBILL_FIXED', 'PAYBILL_CUSTOMER', 'PAYBILL_NONE'].includes(String(account.method_code))
    && typeof account.business_shortcode === 'string'
    && typeof account.party_b_shortcode === 'string'
    && ['NONE', 'FIXED', 'CUSTOMER_INPUT'].includes(String(account.account_reference_mode))
    && (account.account_reference === null || typeof account.account_reference === 'string')
    && typeof account.is_active === 'boolean'
    && typeof account.is_legacy_default === 'boolean'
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
  const [pendingChanges, setPendingChanges] = useState<PaymentAccountChange[]>([])
  const [methodCode, setMethodCode] = useState<PaymentAccount['method_code']>('BUY_GOODS')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [environment, setEnvironment] = useState<PaymentAccount['environment']>('SANDBOX')
  const [shortcode, setShortcode] = useState('')
  const [tillNumber, setTillNumber] = useState('')
  const [accountReference, setAccountReference] = useState('')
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

      const [accountResult, changeResult] = await Promise.all([
        supabase
          .from('merchant_payment_accounts')
            .select('id,account_type,method_code,business_shortcode,party_b_shortcode,account_reference_mode,account_reference,is_active,is_legacy_default,environment,transaction_type,verification_status,credentials_configured,updated_at')
          .eq('merchant_id', merchantData.id)
          .order('updated_at', { ascending: false }),
        supabase
          .from('merchant_payment_account_changes')
          .select('payment_account_id,merchant_id,environment,action,account_type,method_code,business_shortcode,party_b_shortcode,account_reference_mode,account_reference,transaction_type,submitted_by,created_at')
          .eq('merchant_id', merchantData.id),
      ])

      if (!active) return
      if (accountResult.error || changeResult.error) {
        setError(accountResult.error?.message ?? changeResult.error?.message ?? 'Could not load payment settings.')
      } else {
        setMerchant(merchantData)
        const accountData = (accountResult.data as PaymentAccount[]) ?? []
        const changes = (changeResult.data as PaymentAccountChange[]) ?? []
        setAccounts(accountData)
        setPendingChanges(changes)
      }
      setLoading(false)
    }

    void load()
    return () => {
      active = false
    }
  }, [])

  const currentAccount = accounts.find((account) => account.id === editingId)
  const currentChange = pendingChanges.find((change) => change.payment_account_id === currentAccount?.id)
  const blockedMerchant = merchant?.approval_status === 'REJECTED' || merchant?.approval_status === 'SUSPENDED'
  const accountType = methodCode === 'BUY_GOODS' ? 'BUY_GOODS' : 'PAYBILL'
  const accountReferenceMode = methodCode === 'PAYBILL_FIXED'
    ? 'FIXED'
    : methodCode === 'PAYBILL_CUSTOMER'
      ? 'CUSTOMER_INPUT'
      : 'NONE'

  function openNewMethod() {
    setEditingId(null)
    setFormOpen(true)
    setMethodCode('BUY_GOODS')
    setEnvironment('SANDBOX')
    setShortcode('')
    setTillNumber('')
    setAccountReference('')
    setCredentials(emptyCredentials)
    setError('')
    setNotice('')
  }

  function openEditMethod(account: PaymentAccount) {
    setEditingId(account.id)
    setFormOpen(true)
    setMethodCode(account.method_code)
    setEnvironment(account.environment)
    setShortcode(account.business_shortcode)
    setTillNumber(account.party_b_shortcode)
    setAccountReference(account.account_reference ?? '')
    setCredentials(emptyCredentials)
    setError('')
    setNotice('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !merchant) return

    const enteredCredentials = Object.values(credentials).filter(Boolean).length
    const hasCompleteCredentials = enteredCredentials === 3
    if (enteredCredentials > 0 && !hasCompleteCredentials) {
      setError('Enter all three Daraja credentials together, or leave them blank to keep the current credentials.')
      return
    }
    if ((!currentAccount || currentAccount.is_legacy_default || !currentAccount.credentials_configured) && !hasCompleteCredentials) {
      setError('Enter all three Daraja credentials for a new payment method.')
      return
    }

    setSaving(true)
    setError('')
    setNotice('')
    const configBody = currentAccount?.is_legacy_default
      ? {
          merchant_id: merchant.id,
          account_type: accountType,
          business_shortcode: shortcode,
          party_b_shortcode: accountType === 'BUY_GOODS' ? tillNumber : shortcode,
          environment,
          consumer_key: credentials.consumerKey,
          consumer_secret: credentials.consumerSecret,
          passkey: credentials.passkey,
        }
      : {
          merchant_id: merchant.id,
          payment_method_id: currentAccount?.id ?? null,
          method_code: methodCode,
          account_type: accountType,
          business_shortcode: shortcode,
          party_b_shortcode: accountType === 'BUY_GOODS' ? tillNumber : shortcode,
          account_reference_mode: accountReferenceMode,
          account_reference: methodCode === 'PAYBILL_FIXED' ? accountReference : null,
          environment,
          consumer_key: credentials.consumerKey,
          consumer_secret: credentials.consumerSecret,
          passkey: credentials.passkey,
        }
    const { data, error: saveError } = await supabase.functions.invoke('configure-payment-account', {
      body: configBody,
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
    if (!currentAccount) {
      setAccounts((current) => [savedAccount, ...current.filter((account) => account.id !== savedAccount.id)])
    }
    setPendingChanges((current) => [
      {
        payment_account_id: savedAccount.id,
        merchant_id: merchant.id,
        environment,
        action: 'UPSERT',
        account_type: accountType,
        method_code: methodCode,
        business_shortcode: shortcode,
        party_b_shortcode: accountType === 'BUY_GOODS' ? tillNumber : shortcode,
        account_reference_mode: accountReferenceMode,
        account_reference: methodCode === 'PAYBILL_FIXED' ? accountReference : null,
        transaction_type: accountType === 'BUY_GOODS' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
        submitted_by: '',
        created_at: new Date().toISOString(),
      },
      ...current.filter((change) => change.payment_account_id !== savedAccount.id),
    ])
    setCredentials(emptyCredentials)
    setNotice(currentAccount?.credentials_configured && !hasCompleteCredentials
      ? 'Payment method changes were submitted for administrator approval. Current settings remain active until approval.'
      : 'Payment method and encrypted credentials were submitted for administrator approval.')
    setFormOpen(false)
    setEditingId(null)
  }

  async function toggleActive(account: PaymentAccount) {
    if (!supabase || !merchant || blockedMerchant) return
    setSaving(true)
    setError('')
    const { data, error: toggleError } = await supabase.functions.invoke('configure-payment-account', {
      body: {
        action: 'SET_ACTIVE',
        merchant_id: merchant.id,
        payment_account_id: account.id,
        is_active: !account.is_active,
      },
    })
    setSaving(false)
    if (toggleError) {
      setError(toggleError.message)
      return
    }
    if (typeof data?.method?.is_active !== 'boolean') {
      setError('The server did not confirm the payment method status change.')
      return
    }
    setAccounts((current) => current.map((item) => item.id === account.id
      ? { ...item, is_active: data.method.is_active }
      : item))
  }

  async function requestTillNumberUpdate() {
    if (!supabase || !merchant || !currentAccount || blockedMerchant) return
    if (!/^[0-9]{5,12}$/.test(tillNumber)) {
      setError('Till number must contain 5 to 12 digits.')
      return
    }

    setSaving(true)
    setError('')
    setNotice('')
    const { error: updateError } = await supabase.functions.invoke('configure-payment-account', {
      body: {
        action: 'UPDATE',
        merchant_id: merchant.id,
        payment_account_id: currentAccount.id,
        party_b_shortcode: tillNumber,
      },
    })
    setSaving(false)

    if (updateError) {
      setError(updateError.message)
      return
    }
    setPendingChanges((current) => [
      {
        payment_account_id: currentAccount.id,
        merchant_id: merchant.id,
        environment,
        action: 'UPDATE',
        account_type: currentAccount.account_type,
        method_code: currentAccount.method_code,
        business_shortcode: currentAccount.business_shortcode,
        party_b_shortcode: tillNumber,
        account_reference_mode: currentAccount.account_reference_mode,
        account_reference: currentAccount.account_reference,
        transaction_type: currentAccount.transaction_type,
        submitted_by: '',
        created_at: new Date().toISOString(),
      },
      ...current.filter((change) => change.payment_account_id !== currentAccount.id),
    ])
    setNotice('Till number change submitted for administrator approval. The existing account settings remain active until approval.')
  }

  async function requestCredentialDeletion() {
    if (!supabase || !merchant || !currentAccount || blockedMerchant) return
    if (!window.confirm(`Request deletion of the saved ${environment} credentials? They will remain active until an administrator approves the request.`)) return

    setSaving(true)
    setError('')
    setNotice('')
    const { error: deleteError } = await supabase.functions.invoke('configure-payment-account', {
      body: {
        action: 'DELETE',
        merchant_id: merchant.id,
        payment_account_id: currentAccount.id,
      },
    })
    setSaving(false)

    if (deleteError) {
      setError(deleteError.message)
      return
    }

    setPendingChanges((current) => [
      {
        payment_account_id: currentAccount.id,
        merchant_id: merchant.id,
        environment,
        action: 'DELETE',
        account_type: currentAccount.account_type,
        method_code: currentAccount.method_code,
        business_shortcode: currentAccount.business_shortcode,
        party_b_shortcode: currentAccount.party_b_shortcode,
        account_reference_mode: currentAccount.account_reference_mode,
        account_reference: currentAccount.account_reference,
        transaction_type: currentAccount.transaction_type,
        submitted_by: '',
        created_at: new Date().toISOString(),
      },
      ...current.filter((change) => change.payment_account_id !== currentAccount.id),
    ])
    setNotice('Credential deletion was submitted for administrator approval. The existing credentials remain active until approval.')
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
                <p>Credentials are encrypted server-side with AES-256-GCM and never returned to the browser. Replacement or deletion requests require administrator approval; your current approved credentials remain active until the change is approved.</p>
              </div>

              {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
              {notice && <p role="status" className="mt-5 rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}

              <div className="mt-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                <div>
                  <h2 className="text-xl font-extrabold text-[#10251a]">Payment methods</h2>
                  <p className="mt-1 text-sm text-[#69786f]">Each method has its own shortcode, approval state and encrypted credentials.</p>
                </div>
                <button type="button" onClick={openNewMethod} className="min-h-11 rounded-xl bg-[#08783e] px-4 text-sm font-bold text-white">
                  Add payment method
                </button>
              </div>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {accounts.map((item) => {
                  const pending = pendingChanges.some((change) => change.payment_account_id === item.id)
                  const title = item.method_code === 'BUY_GOODS'
                    ? 'Buy Goods'
                    : item.method_code === 'PAYBILL_FIXED'
                      ? 'PayBill · Fixed account'
                      : item.method_code === 'PAYBILL_CUSTOMER'
                        ? 'PayBill · Customer account'
                        : 'PayBill · No customer account'
                  return (
                    <article key={item.id} className="rounded-xl border border-[#e3ebe6] p-4">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div className="min-w-0">
                          <h3 className="font-extrabold text-[#10251a]">{title}</h3>
                          <p className="mt-1 text-sm text-[#35483c]">
                            {item.method_code === 'BUY_GOODS'
                              ? `Store ${item.business_shortcode} · Till ${item.party_b_shortcode}`
                              : `PayBill ${item.business_shortcode}${item.method_code === 'PAYBILL_FIXED' ? ` · Ref ${item.account_reference}` : ''}`}
                          </p>
                          <p className="mt-1 text-xs text-[#69786f]">{item.environment} · {item.verification_status} · {pending ? 'Change pending review' : item.is_active ? 'Active' : 'Inactive'}</p>
                        </div>
                        {item.verification_status === 'APPROVED' && item.credentials_configured && !pending && (
                          <button
                            type="button"
                            disabled={saving || blockedMerchant}
                            onClick={() => void toggleActive(item)}
                            className="shrink-0 rounded-lg border border-[#dce6df] px-3 py-2 text-xs font-bold text-[#08783e] disabled:opacity-50"
                          >
                            {item.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => openEditMethod(item)}
                        className="mt-4 min-h-10 rounded-lg border border-[#dce6df] px-3 text-sm font-bold text-[#35483c] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Edit method
                      </button>
                    </article>
                  )
                })}
                {accounts.length === 0 && (
                  <p className="rounded-xl border border-dashed border-[#cfdad3] p-5 text-sm text-[#69786f]">
                    No payment methods configured yet. Add one to submit it for administrator approval.
                  </p>
                )}
              </div>

              {formOpen && (
              <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 p-0 lg:relative lg:z-auto lg:mt-7 lg:overflow-visible lg:border-t lg:border-[#e7eee9] lg:bg-transparent lg:p-0">
              <div className="mx-auto min-h-full w-full max-w-3xl rounded-none bg-white p-5 pb-24 sm:p-7 lg:min-h-0 lg:rounded-none lg:p-0 lg:pt-6 lg:pb-0">
              <div className="flex items-start justify-between gap-4">
                <h2 className="text-lg font-extrabold text-[#10251a]">{currentAccount ? 'Edit payment method' : 'Add payment method'}</h2>
                <button type="button" onClick={() => setFormOpen(false)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#dce6df] lg:hidden" aria-label="Close payment method form">
                  ×
                </button>
              </div>

              {currentAccount && (
                <div className="mt-5 rounded-xl border border-[#e3ebe6] p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#7b887f]">{environment} configuration</p>
                  <p className="mt-2 font-bold text-[#10251a]">
                    {currentAccount.method_code === 'BUY_GOODS'
                      ? `Store ${currentAccount.business_shortcode} · Till ${currentAccount.party_b_shortcode}`
                      : `PayBill ${currentAccount.business_shortcode}${currentAccount.account_reference ? ` · Ref ${currentAccount.account_reference}` : ''}`}
                  </p>
                  <p className="mt-1 text-sm text-[#69786f]">Verification: {currentAccount.verification_status}</p>
                </div>
              )}

              {currentChange && (
                <div className="mt-5 rounded-xl border border-[#f2d9a5] bg-[#fff9e8] p-4 text-sm text-[#715620]">
                  <p className="font-bold">Change awaiting administrator approval</p>
                  <p className="mt-1">
                    {currentChange.action === 'DELETE'
                      ? 'Credential deletion is pending. Your current credentials remain active until approval.'
                      : currentChange.action === 'UPDATE'
                        ? `Till number ${currentChange.party_b_shortcode} is awaiting approval. The current Till number remains active until approval.`
                        : `Replacement ${currentChange.environment} credentials are pending. Your current approved credentials remain active until approval.`}
                  </p>
                </div>
              )}

              <form className="mt-6 space-y-5" onSubmit={save}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-bold text-[#35483c]">Payment method
                    <select disabled={Boolean(currentAccount?.is_legacy_default)} value={methodCode} onChange={(event) => setMethodCode(event.target.value as PaymentAccount['method_code'])} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] bg-white px-4 outline-none focus:border-[#08783e] disabled:bg-[#f5f8f6]">
                      <option value="BUY_GOODS">Buy Goods Till</option>
                      <option value="PAYBILL_FIXED">PayBill · Fixed account reference</option>
                      <option value="PAYBILL_CUSTOMER">PayBill · Customer account reference</option>
                      <option value="PAYBILL_NONE">PayBill · No customer account reference</option>
                    </select>
                  </label>
                  <label className="block text-sm font-bold text-[#35483c]">Environment
                    <select value={environment} onChange={(event) => setEnvironment(event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX')} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] bg-white px-4 outline-none focus:border-[#08783e]">
                      <option value="SANDBOX">Sandbox</option>
                      <option value="PRODUCTION">Production</option>
                    </select>
                  </label>
                </div>

                <label className="block text-sm font-bold text-[#35483c]">
                  {accountType === 'BUY_GOODS' ? 'Store number (BusinessShortCode)' : 'PayBill business number'}
                  <input required minLength={5} maxLength={12} pattern="[0-9]{5,12}" inputMode="numeric" value={shortcode} onChange={(event) => setShortcode(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="Numbers only" />
                </label>

                {accountType === 'BUY_GOODS' ? (
                  <label className="block text-sm font-bold text-[#35483c]">Buy Goods Till number (PartyB)
                    <input required minLength={5} maxLength={12} pattern="[0-9]{5,12}" inputMode="numeric" value={tillNumber} onChange={(event) => setTillNumber(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="Till number" />
                  </label>
                ) : null}

                {methodCode === 'PAYBILL_FIXED' && (
                  <label className="block text-sm font-bold text-[#35483c]">Fixed account reference
                    <input required minLength={1} maxLength={12} pattern="[A-Za-z0-9]{1,12}" autoComplete="off" value={accountReference} onChange={(event) => setAccountReference(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" placeholder="For example, 107823" />
                  </label>
                )}

                <div className="border-t border-[#e7eee9] pt-5">
                  <h2 className="font-extrabold text-[#10251a]">Daraja credentials</h2>
                  <p className="mt-1 text-xs leading-5 text-[#7b887f]">
                    {currentAccount && !currentAccount.is_legacy_default && currentAccount.credentials_configured
                      ? 'Leave all three credential fields blank to retain the current encrypted credentials, or enter all three to request a replacement.'
                      : 'Enter all three credentials. Existing secrets are never displayed.'}
                  </p>
                </div>
                <label className="block text-sm font-bold text-[#35483c]">Consumer Key
                  <input required={!currentAccount || currentAccount.is_legacy_default || !currentAccount.credentials_configured} autoComplete="off" type="password" value={credentials.consumerKey} onChange={(event) => setCredentials((current) => ({ ...current, consumerKey: event.target.value }))} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
                </label>
                <label className="block text-sm font-bold text-[#35483c]">Consumer Secret
                  <input required={!currentAccount || currentAccount.is_legacy_default || !currentAccount.credentials_configured} autoComplete="new-password" type="password" value={credentials.consumerSecret} onChange={(event) => setCredentials((current) => ({ ...current, consumerSecret: event.target.value }))} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
                </label>
                <label className="block text-sm font-bold text-[#35483c]">Lipa Na M-Pesa Passkey
                  <input required={!currentAccount || currentAccount.is_legacy_default || !currentAccount.credentials_configured} autoComplete="new-password" type="password" value={credentials.passkey} onChange={(event) => setCredentials((current) => ({ ...current, passkey: event.target.value }))} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
                </label>

                {merchant?.approval_status === 'PENDING' && (
                  <p className="rounded-xl border border-[#f2d9a5] bg-[#fff9e8] p-3 text-xs leading-5 text-[#7a6024]">
                    Your business application is pending. You can submit payment settings for separate review; neither approval activates live payments automatically.
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <button disabled={saving || blockedMerchant} className="h-12 rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
                    {saving ? 'Encrypting and submitting...' : 'Submit for approval'}
                  </button>
                  <button type="button" onClick={() => { setFormOpen(false); setEditingId(null); setError('') }} className="h-12 rounded-xl border border-[#dce6df] text-sm font-bold text-[#35483c]">
                    Cancel
                  </button>
                </div>
                {blockedMerchant && <p className="text-xs text-red-700">A rejected or suspended business cannot change payment configuration.</p>}
              </form>
              {currentAccount?.account_type === 'BUY_GOODS' && currentAccount.credentials_configured && !currentChange && tillNumber !== currentAccount.party_b_shortcode && (
                <button
                  type="button"
                  disabled={saving || blockedMerchant}
                  onClick={requestTillNumberUpdate}
                  className="mt-3 h-11 w-full rounded-xl border border-[#dce6df] text-sm font-bold text-[#08783e] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {saving ? 'Submitting Till number...' : 'Submit Till number change for approval'}
                </button>
              )}
              {currentAccount?.credentials_configured && !currentChange && (
                <button
                  type="button"
                  disabled={saving || blockedMerchant}
                  onClick={requestCredentialDeletion}
                  className="mt-3 h-11 w-full rounded-xl border border-red-200 text-sm font-bold text-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Request credential deletion
                </button>
              )}
              </div>
              </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  )
}
