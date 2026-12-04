import { useEffect, useState } from 'react'
import { ArrowLeft, Check, ShieldCheck, X } from 'lucide-react'
import { Link } from 'react-router-dom'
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
  business_shortcode: string
  environment: 'SANDBOX' | 'PRODUCTION'
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
  credentials_configured: boolean
  created_at: string
  updated_at: string
}

export function AdminArea() {
  const { user, loading: authLoading } = useAuth()
  const [merchants, setMerchants] = useState<Merchant[]>([])
  const [accounts, setAccounts] = useState<PaymentAccount[]>([])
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

      // Enforce SUPER_ADMIN role
      if (!user) {
        setError('Authentication required.')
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

      const { data: aData, error: aErr } = await supabase
        .from('merchant_payment_accounts')
        .select('id,merchant_id,account_type,business_shortcode,environment,verification_status,credentials_configured,created_at,updated_at')

      if (!active) return
      if (aErr) { setError(aErr.message); setLoading(false); return }
      setAccounts(aData as PaymentAccount[])
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [user, authLoading])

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
    const { error: e } = await supabase.functions.invoke('review-payment-account', {
      body: { payment_account_id: id, status: 'APPROVED' },
    })
    if (e) { setError(e.message); return }
    setAccounts((prev) => prev.map((a) => a.id === id ? { ...a, verification_status: 'APPROVED' } : a))
  }

  async function rejectAccount(id: string) {
    if (!supabase) return
    const { error: e } = await supabase.functions.invoke('review-payment-account', {
      body: { payment_account_id: id, status: 'REJECTED', review_note: 'Rejected by administrator' },
    })
    if (e) { setError(e.message); return }
    setAccounts((prev) => prev.map((a) => a.id === id ? { ...a, verification_status: 'REJECTED' } : a))
  }

  if (loading) return <div className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8"><div className="mx-auto max-w-6xl"><div className="h-96 animate-pulse rounded-2xl bg-[#edf2ef]" /></div></div>

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <Link to="/dashboard" className="inline-flex items-center gap-2 text-sm font-bold text-[#08783e]">
          <ArrowLeft size={16} /> Back to dashboard
        </Link>
        <div className="mt-5">
          <p className="text-sm font-bold text-[#08783e]">Admin area</p>
          <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">Platform administration</h1>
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
                    <td className="px-4 py-3 text-[#35483c]">{a.account_type}</td>
                    <td className="px-4 py-3 text-[#35483c]">{a.business_shortcode}</td>
                    <td className="px-4 py-3 text-[#35483c]">{a.environment}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${a.verification_status === 'APPROVED' ? 'bg-[#e7f6ec] text-[#08783e]' : a.verification_status === 'PENDING' ? 'bg-[#fff4e0] text-[#a06a12]' : 'bg-[#fdeaea] text-[#b42318]'}`}>{a.verification_status}</span></td>
                    <td className="px-4 py-3">
                      {a.verification_status === 'PENDING' && (
                        <div className="flex gap-2">
                          <button onClick={() => approveAccount(a.id)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#08783e] px-3 text-xs font-bold text-white"><Check size={14} /> Approve</button>
                          <button onClick={() => rejectAccount(a.id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]"><X size={14} /> Reject</button>
                        </div>
                      )}
                      {a.verification_status === 'APPROVED' && <button onClick={() => rejectAccount(a.id)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#f2d9a5] px-3 text-xs font-bold text-[#a06a12]">Revoke</button>}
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