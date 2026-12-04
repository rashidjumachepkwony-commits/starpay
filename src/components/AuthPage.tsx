import { useState, type FormEvent } from 'react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type Registration = {
  businessName: string
  category: string
  description: string
  businessPhone: string
  county: string
  subCounty: string
  town: string
  physicalLocation: string
  ownerName: string
  ownerPhone: string
  email: string
  password: string
  paymentType: 'BUY_GOODS' | 'PAYBILL'
}

const initialRegistration: Registration = {
  businessName: '',
  category: '',
  description: '',
  businessPhone: '',
  county: '',
  subCounty: '',
  town: '',
  physicalLocation: '',
  ownerName: '',
  ownerPhone: '',
  email: '',
  password: '',
  paymentType: 'BUY_GOODS',
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const [step, setStep] = useState(1)
  const [registration, setRegistration] = useState(initialRegistration)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const navigate = useNavigate()

  const update = (field: keyof Registration, value: string) =>
    setRegistration((current) => ({ ...current, [field]: value }))

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSubmitting(true)
    setError('')
    const { data, error: loginError } = await supabase.auth.signInWithPassword({ email, password })
    setSubmitting(false)
    if (loginError) {
      setError(loginError.message)
      return
    }
    // Redirect SUPER_ADMIN directly to the admin area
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
    }
    navigate('/dashboard')
  }

  async function handleRegister(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setSubmitting(true)
    setError('')

    const { data, error: signUpError } = await supabase.auth.signUp({
      email: registration.email,
      password: registration.password,
      options: {
        data: {
          full_name: registration.ownerName,
          phone: registration.ownerPhone,
        },
      },
    })
    if (signUpError) {
      setSubmitting(false)
      setError(signUpError.message)
      return
    }

    if (!data.session) {
      setSubmitting(false)
      setNotice('Account created. Verify your email before signing in.')
      return
    }

    const { error: registrationError } = await supabase.rpc('register_merchant', {
      p_business_name: registration.businessName,
      p_category: registration.category,
      p_description: registration.description,
      p_business_phone: registration.businessPhone,
      p_county: registration.county,
      p_sub_county: registration.subCounty,
      p_town: registration.town,
      p_physical_location: registration.physicalLocation,
      p_owner_name: registration.ownerName,
      p_owner_phone: registration.ownerPhone,
      p_payment_type: registration.paymentType,
    })
    setSubmitting(false)
    if (registrationError) {
      setError(registrationError.message)
      return
    }

    const { data: regProfile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', data.user!.id)
      .maybeSingle()
    if (regProfile?.role === 'SUPER_ADMIN') {
      navigate('/admin')
    } else {
      navigate('/dashboard')
    }
  }

  if (mode === 'login') {
    return (
      <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f7faf8] px-5 py-10">
        <div className="w-full max-w-md rounded-3xl border border-[#e1eae4] bg-white p-7 shadow-[0_20px_60px_rgba(25,63,43,.08)] sm:p-9">
          <h1 className="text-3xl font-extrabold text-[#10251a]">Welcome back</h1>
          <p className="mt-2 text-sm leading-6 text-[#69786f]">Sign in to your StarPay merchant account.</p>
          <form className="mt-7 space-y-4" onSubmit={handleLogin}>
            <label className="block text-sm font-bold text-[#35483c]">Email address
              <input required value={email} onChange={(event) => setEmail(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" type="email" autoComplete="email" />
            </label>
            <label className="block text-sm font-bold text-[#35483c]">Password
              <input required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" type="password" autoComplete="current-password" />
            </label>
            {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <button disabled={submitting || !isSupabaseConfigured} className="h-12 w-full rounded-xl bg-[#08783e] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
          {!isSupabaseConfigured && <p className="mt-4 rounded-xl border border-[#f2d9a5] bg-[#fff9e8] p-3 text-xs leading-5 text-[#7a6024]">Supabase credentials are not configured.</p>}
          <p className="mt-4 text-center text-sm"><Link to="/forgot-password" className="font-bold text-[#08783e]">Forgot your password?</Link></p>
          <p className="mt-5 text-center text-sm text-[#69786f]">New to StarPay? <Link to="/register" className="font-bold text-[#08783e]">Register your shop</Link></p>
        </div>
      </main>
    )
  }

  const field = (label: string, fieldName: keyof Registration, type = 'text', placeholder?: string) => (
    <label className="block text-sm font-bold text-[#35483c]">{label}
      <input required value={registration[fieldName]} onChange={(event) => update(fieldName, event.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dce6df] px-4 outline-none focus:border-[#08783e]" type={type} placeholder={placeholder} />
    </label>
  )

  return (
    <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f7faf8] px-5 py-10">
      <form onSubmit={handleRegister} className="w-full max-w-2xl rounded-3xl border border-[#e1eae4] bg-white p-6 shadow-[0_20px_60px_rgba(25,63,43,.08)] sm:p-9">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#08783e]">Merchant onboarding</p>
            <h1 className="mt-2 text-3xl font-extrabold text-[#10251a]">Register your shop</h1>
          </div>
          <span className="text-sm font-bold text-[#69786f]">{step} / 3</span>
        </div>
        <div className="mt-6 h-1.5 overflow-hidden rounded-full bg-[#edf2ef]">
          <div className="h-full rounded-full bg-[#08783e] transition-all" style={{ width: `${step * 33.333}%` }} />
        </div>

        {step === 1 && (
          <div className="mt-7 grid gap-4 sm:grid-cols-2">
            {field('Business name', 'businessName', 'text', 'Example Shop')}
            {field('Business category', 'category', 'text', 'Retail, restaurant, pharmacy')}
            <div className="sm:col-span-2">{field('Business description', 'description', 'text', 'Briefly describe your business')}</div>
            {field('Business phone', 'businessPhone', 'tel', '0712 345 678')}
          </div>
        )}
        {step === 2 && (
          <div className="mt-7 grid gap-4 sm:grid-cols-2">
            {field('County', 'county')}
            {field('Sub-county', 'subCounty')}
            {field('Town or village', 'town')}
            <div className="sm:col-span-2">{field('Physical location', 'physicalLocation')}</div>
          </div>
        )}
        {step === 3 && (
          <div className="mt-7 grid gap-4 sm:grid-cols-2">
            {field('Owner full name', 'ownerName')}
            {field('Owner phone', 'ownerPhone', 'tel', '0712 345 678')}
            {field('Email address', 'email', 'email')}
            {field('Password', 'password', 'password')}
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-sm font-bold text-[#35483c]">M-Pesa payment type</legend>
              <div className="grid grid-cols-2 gap-3">
                {(['BUY_GOODS', 'PAYBILL'] as const).map((type) => (
                  <button key={type} type="button" onClick={() => update('paymentType', type)} className={`rounded-xl border p-3 text-left text-sm font-bold ${registration.paymentType === type ? 'border-[#08783e] bg-[#edf7f1] text-[#08783e]' : 'border-[#dce6df]'}`}>
                    {type === 'BUY_GOODS' ? 'Buy Goods Till' : 'PayBill'}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs leading-5 text-[#7b887f]">Payment integration requires separate approval. Individual tills may not support STK Push.</p>
            </fieldset>
          </div>
        )}

        {error && <p className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {notice && <p className="mt-5 rounded-xl bg-[#edf7f1] p-3 text-sm text-[#08783e]">{notice}</p>}
        <div className="mt-7 flex items-center justify-between">
          {step > 1 ? (
            <button type="button" onClick={() => setStep((current) => current - 1)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#dce6df] px-4 text-sm font-bold">
              <ChevronLeft size={16} /> Back
            </button>
          ) : <Link to="/login" className="text-sm font-bold text-[#08783e]">Already registered?</Link>}
          {step < 3 ? (
            <button type="button" onClick={() => setStep((current) => current + 1)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#08783e] px-5 text-sm font-bold text-white">
              Continue <ChevronRight size={16} />
            </button>
          ) : (
            <button disabled={submitting || !isSupabaseConfigured} type="submit" className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#08783e] px-5 text-sm font-bold text-white disabled:opacity-50">
              <Check size={16} /> {submitting ? 'Creating account...' : 'Submit registration'}
            </button>
          )}
        </div>
        {!isSupabaseConfigured && <p className="mt-4 text-xs text-[#7a6024]">Supabase credentials are not configured. Registration is unavailable until configuration is completed.</p>}
      </form>
    </main>
  )
}
