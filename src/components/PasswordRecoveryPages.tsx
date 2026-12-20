import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function sendRecoveryEmail(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return

    setError('')
    setNotice('')
    setSubmitting(true)
    const appUrl = import.meta.env.VITE_APP_URL as string | undefined
    const baseUrl = appUrl || window.location.origin
    const redirectTo = new URL('/update-password', baseUrl).toString()
    const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo })
    setSubmitting(false)

    if (recoveryError) {
      const message = recoveryError.message.toLowerCase()
      if (message.includes('rate limit') || message.includes('too many')) {
        setError('Too many recovery emails were requested. Please wait about an hour and try again, or contact support to reset your password.')
        return
      }
      setError(recoveryError.message)
      return
    }
    setNotice('If an account exists for this address, a password recovery link has been sent.')
  }

  return (
    <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f7faf8] px-5 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#e1eae4] bg-white p-7 shadow-[0_20px_60px_rgba(25,63,43,.08)] sm:p-9">
        <h1 className="text-3xl font-extrabold text-[#10251a]">Reset your password</h1>
        <p className="mt-2 text-sm leading-6 text-[#69786f]">We’ll email you a secure link to choose a new password.</p>
        <form className="mt-7 space-y-4" onSubmit={sendRecoveryEmail}>
          <label className="block text-sm font-bold text-[#35483c]">Email address
            <input required type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
          </label>
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p className="rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}
          <button disabled={submitting || !isSupabaseConfigured} className="h-12 w-full rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? 'Sending...' : 'Send recovery link'}
          </button>
        </form>
        <p className="mt-5 text-center text-sm"><Link to="/login" className="font-bold text-[#08783e]">Back to sign in</Link></p>
      </div>
    </main>
  )
}

export function UpdatePasswordPage() {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()

  async function updatePassword(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    if (password.length < 8) {
      setError('Use a password with at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }

    setError('')
    setSubmitting(true)

    // Verify the recovery session is still valid before updating
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
    if (sessionError || !sessionData.session) {
      setSubmitting(false)
      setError('This recovery link is invalid or expired. Request a new one and try again.')
      return
    }

    const { error: updateError } = await supabase.auth.updateUser({ password })
    setSubmitting(false)
    if (updateError) {
      setError(updateError.message)
      return
    }

    // Fetch the new session to confirm the password update was successful
    const { data: newSessionData, error: newSessionError } = await supabase.auth.getSession()
    if (newSessionError || !newSessionData.session?.user) {
      setError('Password updated but failed to sign in. Please try again.')
      return
    }

    setNotice('Password updated. Opening your StarPay dashboard...')
    window.setTimeout(() => navigate('/request-payment', { replace: true }), 1200)
  }

  return (
    <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f7faf8] px-5 py-10">
      <div className="w-full max-w-md rounded-3xl border border-[#e1eae4] bg-white p-7 shadow-[0_20px_60px_rgba(25,63,43,.08)] sm:p-9">
        <h1 className="text-3xl font-extrabold text-[#10251a]">Choose a new password</h1>
        <p className="mt-2 text-sm leading-6 text-[#69786f]">Set a strong password for your StarPay account.</p>
        <form className="mt-7 space-y-4" onSubmit={updatePassword}>
          <label className="block text-sm font-bold text-[#35483c]">New password
            <input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
          </label>
          <label className="block text-sm font-bold text-[#35483c]">Confirm new password
            <input required minLength={8} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" />
          </label>
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {notice && <p className="rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}
          <button disabled={submitting || !isSupabaseConfigured} className="h-12 w-full rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {submitting ? 'Updating...' : 'Update password'}
          </button>
        </form>
      </div>
    </main>
  )
}
