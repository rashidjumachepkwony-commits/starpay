import { useEffect, useState } from 'react'
import { Check, LogOut, ShieldCheck, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'

type Merchant = {
  id: string
  business_name: string
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'
  category: string | null
  county: string | null
  created_at: string
}

type PaymentAccount = {
  id: string
  merchant_id: string
  account_type: 'BUY_GOODS' | 'PAYBILL'
  method_code: 'BUY_GOODS' | 'PAYBILL_FIXED' | 'PAYBILL_CUSTOMER' | 'PAYBILL_NONE'
  business_shortcode: string
  party_b_shortcode: string
  account_reference_mode: 'NONE' | 'FIXED' | 'CUSTOMER_INPUT'
  account_reference: string | null
  is_active: boolean
  environment: 'SANDBOX' | 'PRODUCTION'
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
  credentials_configured: boolean
  created_at: string
  updated_at: string
}

type PaymentAccountChange = {
  payment_account_id: string
  merchant_id: string
  environment: 'SANDBOX' | 'PRODUCTION'
  action: 'UPSERT' | 'UPDATE' | 'DELETE'
  account_type: 'BUY_GOODS' | 'PAYBILL'
  method_code: PaymentAccount['method_code']
  business_shortcode: string
  party_b_shortcode: string
  account_reference_mode: PaymentAccount['account_reference_mode']
  account_reference: string | null
  transaction_type: string
  submitted_by: string
  created_at: string
}

export function AdminArea() {
  const { user, loading: authLoading } = useAuth()
  const navigate = useNavigate()
  const [merchants, setMerchants] = useState<Merchant[]>([])
  const [accounts, setAccounts] = useState<PaymentAccount[]>([])
  const [accountChanges, setAccountChanges] = useState<PaymentAccountChange[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (authLoading) return
    let active = true

    async function load() {
      if (!supabase) {
        setError('Supabase is not configured.')
        setLoading(false)
        return
      }

      // If not authenticated, redirect to admin login
      if (!user) {
        navigate('/admin-login')
        setLoading(false)
        return
      }

      const { data: profile, error: pErr } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle()

      if (!active) return
      if (pErr) { setError(pErr.message); setLoading(false); return }
      if (!profile || profile.role !== 'SUPER_ADMIN') {
        setError('Super administrator access required.')
        setLoading(false)
        return
      }

      const { data: mData, error: mErr } = await supabase
        .from('merchants')
        .select('id,business_name,approval_status,category,county,created_at')
        .order('created_at', { ascending: false })

      if (!active) return
      if (mErr) { setError(mErr.message); setLoading(false); return }
      setMerchants(mData as Merchant[])

      const [accountResult, changeResult] = await Promise.all([
        supabase
          .from('merchant_payment_accounts')
          .select('id,merchant_id,account_type,method_code,business_shortcode,party_b_shortcode,account_reference_mode,account_reference,is_active,environment,verification_status,credentials_configured,created_at,updated_at'),
        supabase
          .from('merchant_payment_account_changes')
          .select('payment_account_id,merchant_id,environment,action,account_type,method_code,business_shortcode,party_b_shortcode,account_reference_mode,account_reference,transaction_type,submitted_by,created_at'),
      ])

      if (!active) return
      if (accountResult.error || changeResult.error) {
        setError(accountResult.error?.message ?? changeResult.error?.message ?? 'Could not load payment account changes.')
        setLoading(false)
        return
      }
      setAccounts(accountResult.data as PaymentAccount[])
      setAccountChanges(changeResult.data as PaymentAccountChange[])
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [user, authLoading, navigate])

  async function logout() {
    if (!supabase) return
    await supabase.auth.signOut()
    navigate('/login')
  }

  async function approveMerchant(id: string) {
    if (!supabase) return
    const { error: e } = await supabase.rpc('review_merchant', { p_merchant_id: id, p_status: 'APPROVED' })
    if (e) { setError(e.message); return }
    setMerchants((prev) => prev.map((m) => m.id === id ? { ...m, approval_status: 'APPROVED' } : m))
  }

  async function rejectMerchant(id: string) {
    if (!supabase) return
    const { error: e } = await supabase.rpc('review_merchant', { p_merchant_id: id, p_status: 'REJECTED' })
    if (e) { setError(e.message); return }
    setMerchants((prev) => prev.map((m) => m.id === id ? { ...m, approval_status: 'REJECTED' } : m))
  }

  async function approveAccount(id: string) {
    if (!supabase) return
    const { data, error: e } = await supabase.functions.invoke('review-payment-account', {
      body: { payment_account_id: id, status: 'APPROVED' },
    })
    if (e) { setError(e.message); return }
    const change = accountChanges.find((item) => item.payment_account_id === id)
    setAccounts((prev) => prev.map((a) => a.id === id ? {
      ...a,
      account_type: change?.action === 'UPSERT' ? change.account_type : a.account_type,
      method_code: change?.action === 'UPSERT' ? change.method_code : a.method_code,
      business_shortcode: change?.action === 'UPSERT' ? change.business_shortcode : a.business_shortcode,
      party_b_shortcode: change && change.action !== 'DELETE' ? change.party_b_shortcode : a.party_b_shortcode,
      account_reference_mode: change?.action === 'UPSERT' ? change.account_reference_mode : a.account_reference_mode,
      account_reference: change?.action === 'UPSERT' ? change.account_reference : a.account_reference,
      is_active: change?.action === 'DELETE' ? false : change?.action === 'UPSERT' ? true : a.is_active,
      verification_status: change?.action === 'DELETE' ? 'DISABLED' : change?.action === 'UPDATE' ? a.verification_status : 'APPROVED',
      credentials_configured: change?.action === 'DELETE' ? false : change?.action === 'UPSERT' ? true : a.credentials_configured,
      ...(data?.account?.reviewed_at ? { updated_at: data.account.reviewed_at } : {}),
    } : a))
    setAccountChanges((prev) => prev.filter((item) => item.payment_account_id !== id))
  }

  async function rejectAccount(id: string) {
    if (!supabase) return
    const { error: e } = await supabase.functions.invoke('review-payment-account', {
      body: { payment_account_id: id, status: 'REJECTED', review_note: 'Rejected by administrator' },
    })
    if (e) { setError(e.message); return }
    const hasStagedChange = accountChanges.some((item) => item.payment_account_id === id)
    setAccounts((prev) => prev.map((a) => a.id === id
      ? {
        ...a,
        verification_status: hasStagedChange && a.credentials_configured
          ? a.verification_status
          : 'REJECTED',
      }
      : a))
    setAccountChanges((prev) => prev.filter((item) => item.payment_account_id !== id))
  }

  if (loading) return <div className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8"><div className="mx-auto max-w-6xl"><div className="h-96 animate-pulse rounded-2xl bg-[#edf2ef]" /></div></div>

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-[#08783e]">Admin area</p>
            <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">Platform administration</h1>
          </div>
          <button onClick={logout} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] bg-white px-4 text-sm font-bold text-[#35483c]">
            <LogOut size={16} /> Logout
          </button>
        </div>

        {error && <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}

        <section className="mt-6 rounded-2xl border border-[#e1eae4] bg-white p-6">
          <h2 className="text-lg font-extrabold text-[#10251a]">Merchant applications</h2>
          <p className="mt-1 text-sm text-[#69786f]">Review pending merchant applications.</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#f4f8f5] text-xs uppercase tracking-wider text-[#7b887f]">
                <tr>
                  <th className="px-4 py-3">Business</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">County</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {merchants.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-[#7b887f]">No merchant applications.</td></tr>
                ) : merchants.map((m) => (
                  <tr key={m.id} className="border-t border-[#eef2ef]">
                    <td className="px-4 py-3 font-bold text-[#10251a]">{m.business_name}</td>
                    <td className="px-4 py-3 text-[#35483c]">{m.category ?? '—'}</td>
                    <td className="px-4 py-3 text-[#35483c]">{m.county ?? '—'}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${m.approval_status === 'APPROVED' ? 'bg-[#e7f6ec] text-[#08783e]' : m.approval_status === 'PENDING' ? 'bg-[#fff4e0] text-[#a06a12]' : 'bg-[#fdeaea] text-[#b42318]'}`}>{m.approval_status}</span></td>
                    <td className="px-4 py-3">
                      {m.approval_status === 'PENDING' && (
                        <div className="flex gap-2">
                          <button onClick={() => approveMerchant(m.id)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#08783e] px-3 text-xs font-bold text-white"><Check size={14} /> Approve</button>
                          <button onClick={() => rejectMerchant(m.id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]"><X size={14} /> Reject</button>
                        </div>
                      )}
                      {m.approval_status === 'APPROVED' && <button onClick={() => rejectMerchant(m.id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]">Revoke</button>}
                      {m.approval_status === 'REJECTED' && <button onClick={() => approveMerchant(m.id)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#08783e] px-3 text-xs font-bold text-white">Reactivate</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-[#e1eae4] bg-white p-6">
          <h2 className="text-lg font-extrabold text-[#10251a]">Payment account changes awaiting approval</h2>
          <p className="mt-1 text-sm text-[#69786f]">Existing credentials and account numbers remain active until a requested change is approved.</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#f4f8f5] text-xs uppercase tracking-wider text-[#7b887f]">
                <tr>
                  <th className="px-4 py-3">Merchant</th>
                  <th className="px-4 py-3">Change</th>
                  <th className="px-4 py-3">Proposed account</th>
                  <th className="px-4 py-3">Environment</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {accountChanges.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-[#7b887f]">No credential changes awaiting approval.</td></tr>
                ) : accountChanges.map((change) => (
                  <tr key={change.payment_account_id} className="border-t border-[#eef2ef]">
                    <td className="px-4 py-3 font-bold text-[#10251a]">
                      {merchants.find((merchant) => merchant.id === change.merchant_id)?.business_name ?? '—'}
                    </td>
                    <td className="px-4 py-3">
                      {change.action === 'DELETE' ? 'Delete credentials' : change.action === 'UPDATE' ? 'Update Till number' : 'Replace credentials'}
                    </td>
                    <td className="px-4 py-3">
                      {change.action === 'DELETE'
                        ? 'Remove saved secrets'
                        : change.action === 'UPDATE'
                          ? `Store ${change.business_shortcode} · Till ${change.party_b_shortcode}`
                          : change.method_code === 'BUY_GOODS'
                            ? `BUY GOODS · Store ${change.business_shortcode} · Till ${change.party_b_shortcode}`
                            : `PAYBILL ${change.business_shortcode}${change.method_code === 'PAYBILL_FIXED' ? ` · Fixed ref ${change.account_reference}` : change.method_code === 'PAYBILL_CUSTOMER' ? ' · Customer ref' : ''}`}
                    </td>
                    <td className="px-4 py-3">{change.environment}</td>
                    <td className="px-4 py-3">{new Date(change.created_at).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        <button onClick={() => approveAccount(change.payment_account_id)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#08783e] px-3 text-xs font-bold text-white"><Check size={14} /> Approve</button>
                        <button onClick={() => rejectAccount(change.payment_account_id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]"><X size={14} /> Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-[#e1eae4] bg-white p-6">
          <h2 className="text-lg font-extrabold text-[#10251a]">Payment configurations</h2>
          <p className="mt-1 text-sm text-[#69786f]">Review merchant payment account submissions.</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#f4f8f5] text-xs uppercase tracking-wider text-[#7b887f]">
                <tr>
                  <th className="px-4 py-3">Merchant</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Shortcode</th>
                  <th className="px-4 py-3">Env</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {accounts.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-[#7b887f]">No payment configurations.</td></tr>
                ) : accounts.map((a) => (
                  <tr key={a.id} className="border-t border-[#eef2ef]">
                    <td className="px-4 py-3 font-bold text-[#10251a]">{merchants.find((m) => m.id === a.merchant_id)?.business_name ?? '—'}</td>
                    <td className="px-4 py-3 text-[#35483c]">
                      {a.method_code === 'BUY_GOODS' ? 'BUY GOODS' : a.method_code.replace('PAYBILL_', 'PAYBILL · ')}
                    </td>
                    <td className="px-4 py-3 text-[#35483c]">
                      {a.account_type === 'BUY_GOODS'
                        ? `Store ${a.business_shortcode} · Till ${a.party_b_shortcode}`
                        : `PayBill ${a.business_shortcode}${a.account_reference ? ` · Ref ${a.account_reference}` : ''}`}
                    </td>
                    <td className="px-4 py-3 text-[#35483c]">{a.environment}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${a.verification_status === 'APPROVED' ? 'bg-[#e7f6ec] text-[#08783e]' : a.verification_status === 'PENDING' ? 'bg-[#fff4e0] text-[#a06a12]' : 'bg-[#fdeaea] text-[#b42318]'}`}>{a.verification_status}</span></td>
                    <td className="px-4 py-3">
                      {a.verification_status === 'PENDING' && (
                        !accountChanges.some((change) => change.payment_account_id === a.id) && (
                        <div className="flex gap-2">
                          <button onClick={() => approveAccount(a.id)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#08783e] px-3 text-xs font-bold text-white"><Check size={14} /> Approve</button>
                          <button onClick={() => rejectAccount(a.id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]"><X size={14} /> Reject</button>
                        </div>
                        )
                      )}
                      {a.verification_status === 'APPROVED' && !accountChanges.some((change) => change.payment_account_id === a.id) && <button onClick={() => rejectAccount(a.id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]">Revoke</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-6 rounded-2xl border border-[#e1eae4] bg-white p-6">
          <div className="flex items-center gap-2"><ShieldCheck size={20} className="text-[#08783e]" /><h2 className="text-lg font-extrabold text-[#10251a]">Security notes</h2></div>
          <ul className="mt-3 space-y-2 text-sm text-[#69786f]">
            <li>All admin actions are audit-logged via <code>record_audit_event</code> RPC.</li>
            <li>Payment credentials are encrypted with AES-256-GCM and never exposed to the browser.</li>
            <li>Merchant approval and payment config approval are separate states.</li>
            <li>RLS policies enforce tenant isolation on all merchant data.</li>
          </ul>
        </section>
      </div>
    </main>
  )
}