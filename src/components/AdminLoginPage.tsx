import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

export function AdminLoginPage() {
  const [email, setEmail] = useState(() => window.localStorage.getItem('starpay.rememberedAdminEmail') ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return

    setError('')
    setNotice('')
    setSubmitting(true)
    const { data, error: loginError } = await supabase.auth.signInWithPassword({ email, password })
    setSubmitting(false)

    if (loginError) {
      setError(loginError.message)
      return
    }
    window.localStorage.setItem('starpay.rememberedAdminEmail', email)

    if (data.user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', data.user.id)
        .maybeSingle()

      if (profile?.role === 'SUPER_ADMIN') {
        navigate('/admin')
        return
      }

      // Not SUPER_ADMIN — sign out and show error
      await supabase.auth.signOut()
      setError('Super administrator access required. Please use the merchant login instead.')
      return
    }

    navigate('/request-payment')
  }

  return (
    <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f7faf8] px-5 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#e1eae4] bg-white p-7 shadow-[0_20px_60px_rgba(25,63,43,.08)] sm:p-9">
        <h1 className="text-3xl font-extrabold text-[#10251a]">Admin Login</h1>
        <p className="mt-2 text-sm leading-6 text-[#69786f]">Sign in to manage merchants and payment configurations.</p>
        <form className="mt-7 space-y-4" onSubmit={handleLogin}>
          <label className="block text-sm font-bold text-[#35483c]">Email address
            <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
          </label>
          <label className="block text-sm font-bold text-[#35483c]">Password
            <input required type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
          </label>
          <p className="text-sm text-[#69786f]">Keep me signed in on this device. Only your email is remembered locally.</p>
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p className="rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}
          <button disabled={submitting || !isSupabaseConfigured} className="h-12 w-full rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
        <p className="mt-5 text-center text-sm"><Link to="/login" className="font-bold text-[#08783e]">Back to Merchant Login</Link></p>
      </div>
    </main>
  )
}