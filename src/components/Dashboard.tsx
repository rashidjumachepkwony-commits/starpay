import { useEffect, useState } from 'react'
import { ArrowRight, BarChart3, Building2, CreditCard, LogOut, Send, ShieldCheck, Users } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { formatKes, formatDateTime, statusBadgeClass, statusLabel } from '../lib/format'

type Merchant = {
  id: string
  business_name: string
  approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED'
  category: string | null
}

type PaymentAccount = {
  id: string
  environment: 'SANDBOX' | 'PRODUCTION'
  verification_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'DISABLED'
  business_shortcode: string
  party_b_shortcode: string
  account_type: 'BUY_GOODS' | 'PAYBILL'
}

type StatRow = { count: number; amount: string | null }

export function Dashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [merchant, setMerchant] = useState<Merchant | null>(null)
  const [paymentAccount, setPaymentAccount] = useState<PaymentAccount | null>(null)
  const [stats, setStats] = useState<{ today: StatRow; week: StatRow; month: StatRow } | null>(null)
  const [recentTx, setRecentTx] = useState<unknown[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    async function load() {
      if (!supabase) return
      const client = supabase
      const { data: merchantData, error: merchantError } = await client
        .from('merchants')
        .select('id,business_name,approval_status,category')
        .limit(1)
        .single<Merchant>()

      if (!active) return
      if (merchantError) { setLoading(false); return }

      setMerchant(merchantData)

      if (merchantData) {
        const { data: accountData } = await client
          .from('merchant_payment_accounts')
          .select('id,environment,verification_status,business_shortcode,party_b_shortcode,account_type')
          .eq('merchant_id', merchantData.id)
          .eq('verification_status', 'APPROVED')
          .limit(1)
          .maybeSingle<PaymentAccount>()
        if (active) setPaymentAccount(accountData)

        const now = new Date()
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate())
        const startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay())
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

        const queries = [
          client.from('transactions').select('id', { count: 'exact' })
            .eq('merchant_id', merchantData.id)
            .eq('status', 'SUCCESS')
            .gte('created_at', startOfDay.toISOString()),
          client.from('transactions').select('id', { count: 'exact' })
            .eq('merchant_id', merchantData.id)
            .eq('status', 'SUCCESS')
            .gte('created_at', startOfWeek.toISOString()),
          client.from('transactions').select('id', { count: 'exact' })
            .eq('merchant_id', merchantData.id)
            .eq('status', 'SUCCESS')
            .gte('created_at', startOfMonth.toISOString()),
          client.from('transactions')
            .select('id,customer_phone,amount,description,status,created_at')
            .eq('merchant_id', merchantData.id)
            .order('created_at', { ascending: false })
            .limit(5),
        ]

        const [todayRes, weekRes, monthRes, recentRes] = await Promise.all(queries)

        if (active) {
          setStats({
            today: { count: todayRes.count ?? 0, amount: null },
            week: { count: weekRes.count ?? 0, amount: null },
            month: { count: monthRes.count ?? 0, amount: null },
          })
          setRecentTx(recentRes.data ?? [])
        }
      }
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [])

  async function logout() {
    await supabase?.auth.signOut()
    navigate('/login')
  }

  const canRequest = merchant?.approval_status === 'APPROVED' && paymentAccount?.verification_status === 'APPROVED'

  return (
    <main className="min-h-[calc(100vh-72px)] bg-[#f7faf8] px-5 py-8 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-[#08783e]">Merchant dashboard</p>
            <h1 className="mt-1 text-3xl font-extrabold text-[#10251a]">{merchant?.business_name ?? 'StarPay account'}</h1>
          </div>
          <button onClick={logout} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] bg-white px-4 text-sm font-bold text-[#35483c]">
            <LogOut size={16} /> Logout
          </button>
        </div>

        {loading ? (
          <div className="mt-8 h-36 animate-pulse rounded-2xl bg-[#edf2ef]" />
        ) : merchant ? (
          <>
            <div className="mt-8 grid gap-5 md:grid-cols-3">
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-6">
                <Building2 className="text-[#08783e]" size={22} />
                <p className="mt-5 text-xs font-bold uppercase tracking-wider text-[#7b887f]">Business status</p>
                <p className={`mt-2 text-lg font-extrabold ${merchant.approval_status === 'APPROVED' ? 'text-[#08783e]' : 'text-[#b27a19]'}`}>
                  {merchant.approval_status}
                </p>
              </article>
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-6">
                <ShieldCheck className="text-[#08783e]" size={22} />
                <p className="mt-5 text-xs font-bold uppercase tracking-wider text-[#7b887f]">Payment access</p>
                <p className={`mt-2 text-lg font-extrabold ${paymentAccount?.verification_status === 'APPROVED' ? 'text-[#08783e]' : 'text-[#b27a19]'}`}>
                  {paymentAccount
                    ? `${paymentAccount.account_type === 'BUY_GOODS'
                      ? `Store ${paymentAccount.business_shortcode} · Till ${paymentAccount.party_b_shortcode}`
                      : `PayBill ${paymentAccount.business_shortcode}`} (${paymentAccount.verification_status})`
                    : 'NOT CONFIGURED'}
                </p>
              </article>
              <article className="rounded-2xl border border-[#e1eae4] bg-white p-6">
                <BarChart3 className="text-[#08783e]" size={22} />
                <p className="mt-5 text-xs font-bold uppercase tracking-wider text-[#7b887f]">Today's collections</p>
                <p className="mt-2 text-lg font-extrabold text-[#10251a]">{stats?.today?.count ?? 0} payments</p>
              </article>
            </div>

            <div className="mt-8 grid gap-5 lg:grid-cols-3">
              <article className="lg:col-span-2 rounded-2xl border border-[#e1eae4] bg-white p-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-extrabold text-[#10251a]">Recent transactions</h2>
                  <Link to="/transactions" className="text-sm font-bold text-[#08783e]">View all <ArrowRight size={14} /></Link>
                </div>
                {recentTx.length === 0 ? (
                  <p className="mt-4 text-sm text-[#7b887f]">No transactions yet.</p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {recentTx.map((tx: unknown) => {
                      const t = tx as { id: string; customer_phone: string; amount: string; description: string | null; status: string; created_at: string }
                      return (
                        <div key={t.id} className="flex items-center justify-between gap-4 rounded-xl border border-[#eef2ef] p-3">
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-[#10251a] truncate">{t.description ?? 'Payment'}</p>
                            <p className="text-xs text-[#7b887f]">{formatDateTime(t.created_at)} · {t.customer_phone}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-[#10251a]">{formatKes(Number(t.amount))}</p>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusBadgeClass(t.status)}`}>{statusLabel(t.status)}</span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </article>

              <article className="rounded-2xl border border-[#e1eae4] bg-white p-6">
                <h2 className="text-lg font-extrabold text-[#10251a]">Quick actions</h2>
                <div className="mt-4 space-y-3">
                  <Link to="/settings/payment" className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] px-5 text-sm font-bold text-[#08783e]">
                    <CreditCard size={16} /> Configure payment account
                  </Link>
                  <Link to="/transactions" className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] px-5 text-sm font-bold text-[#08783e]">
                    <BarChart3 size={16} /> View all transactions
                  </Link>
                  <Link to="/employees" className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] px-5 text-sm font-bold text-[#08783e]">
                    <Users size={16} /> Manage employees
                  </Link>
                  <Link to="/support" className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] px-5 text-sm font-bold text-[#08783e]">
                    <ShieldCheck size={16} /> Support tickets
                  </Link>
                  <Link
                    to="/request-payment"
                    className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#08783e] px-5 text-sm font-bold text-white ${!canRequest ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <Send size={16} /> Request payment
                  </Link>
                  {!canRequest && (
                    <p className="text-xs text-[#7b887f]">Available when business and payment config are approved.</p>
                  )}
                </div>
              </article>
            </div>
          </>
        ) : (
          <article className="mt-8 rounded-2xl border border-[#f2d9a5] bg-[#fff9e8] p-6 text-sm text-[#715620]">
            No merchant profile is linked to this account.
          </article>
        )}

        <p className="mt-5 text-xs text-[#8a958e]">Signed in as {user?.email}</p>
      </div>
    </main>
  )
}