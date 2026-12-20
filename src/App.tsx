import { lazy, Suspense, useEffect, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  Bell,
  Building2,
  Check,
  ChevronRight,
  CreditCard,
  Menu,
  MessageSquareText,
  ShieldCheck,
  Smartphone,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { ProtectedRoute } from './auth/ProtectedRoute'
import { AuthPage } from './components/AuthPage'
import { ForgotPasswordPage, UpdatePasswordPage } from './components/PasswordRecoveryPages'
import { MerchantLayout } from './components/MerchantLayout'
import { useAuth } from './auth/AuthContext'
import { InstallPrompt } from './components/InstallPrompt'

const AdminLoginPage = lazy(() => import('./components/AdminLoginPage').then((module) => ({ default: module.AdminLoginPage })))
const Dashboard = lazy(() => import('./components/Dashboard').then((module) => ({ default: module.Dashboard })))
const PaymentSettings = lazy(() => import('./components/PaymentSettings').then((module) => ({ default: module.PaymentSettings })))
const RequestPayment = lazy(() => import('./components/RequestPayment').then((module) => ({ default: module.RequestPayment })))
const TransactionsPage = lazy(() => import('./components/TransactionsPage').then((module) => ({ default: module.TransactionsPage })))
const ReportsPage = lazy(() => import('./components/ReportsPage').then((module) => ({ default: module.ReportsPage })))
const AdminArea = lazy(() => import('./components/AdminArea').then((module) => ({ default: module.AdminArea })))

const navItems = [
  ['Features', 'features'],
  ['How It Works', 'how-it-works'],
  ['Pricing', 'pricing'],
  ['About Us', 'about'],
  ['Contact', 'contact'],
]

const currentYear = 2026

function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2" aria-label="StarPay home">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#08783e] text-white shadow-sm">
        <Zap size={20} fill="currentColor" />
      </span>
      <span className={`text-xl font-extrabold tracking-tight ${light ? 'text-white' : 'text-[#10251a]'}`}>
        Star<span className="text-[#08783e]">Pay</span>
      </span>
    </Link>
  )
}

function Header() {
  const [open, setOpen] = useState(false)
  const { role } = useAuth()
  const location = useLocation()
  const merchantWorkspace = new Set(['/dashboard', '/settings/payment', '/request-payment', '/transactions'])
  const loginPage = location.pathname === '/login'

  if (merchantWorkspace.has(location.pathname)) return null

  return (
    <header className="sticky top-0 z-50 border-b border-[#e7eee9] bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-5 lg:px-8">
        <Logo />
        {loginPage && (
          <Link
            to="/admin-login"
            className="rounded-lg border border-[#dce6df] px-3 py-2 text-sm font-bold text-[#23392c] sm:px-4"
          >
            Admin Login
          </Link>
        )}
        {!loginPage && (
          <>
            <nav className="hidden items-center gap-7 lg:flex" aria-label="Main navigation">
              {navItems.map(([label, id]) => (
                <a key={id} href={`/welcome#${id}`} className="text-sm font-semibold text-[#526158] transition hover:text-[#08783e]">
                  {label}
                </a>
              ))}
            </nav>
            <div className="hidden items-center gap-3 lg:flex">
              {role === 'SUPER_ADMIN' && <Link to="/admin" className="px-4 py-2.5 text-sm font-bold text-[#08783e]">Admin</Link>}
              <Link to="/admin-login" className="px-4 py-2.5 text-sm font-bold text-[#23392c]">Admin Login</Link>
              <Link to="/login" className="px-4 py-2.5 text-sm font-bold text-[#23392c]">Merchant Login</Link>
              <Link to="/register" className="rounded-xl bg-[#08783e] px-5 py-3 text-sm font-bold text-white shadow-[0_8px_24px_rgba(8,120,62,.18)] transition hover:bg-[#066934]">
                Register Your Shop
              </Link>
            </div>
            <button className="grid h-10 w-10 place-items-center rounded-lg border border-[#dde6df] lg:hidden" onClick={() => setOpen(!open)} aria-label="Toggle navigation">
              {open ? <X size={20} /> : <Menu size={20} />}
            </button>
          </>
        )}
      </div>
      {!loginPage && open && (
        <nav className="border-t border-[#e7eee9] bg-white px-5 py-4 lg:hidden">
          <div className="flex flex-col gap-1">
            {navItems.map(([label, id]) => (
              <a key={id} href={`/welcome#${id}`} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-sm font-semibold text-[#526158]">{label}</a>
            ))}
            {role === 'SUPER_ADMIN' && <Link to="/admin" onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-sm font-bold text-[#08783e]">Admin</Link>}
            <Link to="/admin-login" onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-sm font-bold text-[#23392c]">Admin Login</Link>
            <Link to="/login" className="mt-2 rounded-lg border border-[#dbe5de] px-4 py-3 text-center text-sm font-bold">Merchant Login</Link>
            <Link to="/register" className="mt-2 rounded-lg bg-[#08783e] px-4 py-3 text-center text-sm font-bold text-white">Register Your Shop</Link>
          </div>
        </nav>
      )}
    </header>
  )
}

function LandingPage() {
  useEffect(() => {
    if (window.location.hash) {
      requestAnimationFrame(() => document.querySelector(window.location.hash)?.scrollIntoView())
    }
  }, [])

  return (
    <main>
      <section className="relative overflow-hidden bg-[#f7faf8]">
        <div className="hero-grid absolute inset-0 opacity-40" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-5 py-16 md:py-20 lg:grid-cols-[1.08fr_.92fr] lg:px-8 lg:py-24">
          <div>
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#d5e7db] bg-white px-3 py-1.5 text-xs font-bold text-[#08783e] shadow-sm">
              <span className="h-2 w-2 rounded-full bg-[#20a35b]" />
              Built for Kenyan businesses
            </div>
            <h1 className="max-w-2xl text-5xl font-extrabold leading-[1.05] tracking-[-0.045em] text-[#10251a] md:text-6xl lg:text-[68px]">
              Collect M-Pesa payments the <span className="text-[#08783e]">simple way.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-[#65766c]">
              StarPay helps small businesses across Kenya request, track and manage M-Pesa payments from any compatible mobile phone.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/register" className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#08783e] px-6 py-4 text-sm font-bold text-white shadow-[0_12px_30px_rgba(8,120,62,.22)] hover:bg-[#066934]">
                Register Your Business <ArrowRight size={17} />
              </Link>
              <Link to="/login" className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#d8e3dc] bg-white px-6 py-4 text-sm font-bold text-[#23392c] shadow-sm">
                Merchant Login
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-[#526158]">
              <span className="flex items-center gap-2"><Check size={16} className="text-[#08783e]" /> Fast setup</span>
              <span className="flex items-center gap-2"><Check size={16} className="text-[#08783e]" /> Secure callbacks</span>
              <span className="flex items-center gap-2"><Check size={16} className="text-[#08783e]" /> Clear reports</span>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-[520px]">
            <div className="absolute -inset-6 rounded-[40px] bg-[#08783e]/5 blur-2xl" />
            <div className="relative rounded-[28px] border border-[#dde8e1] bg-white p-4 shadow-[0_28px_70px_rgba(25,63,43,.14)] sm:p-6">
              <div className="rounded-2xl bg-[#10251a] p-5 text-white">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-white/60">Today&apos;s collections</p>
                    <p className="mt-1 text-3xl font-extrabold">KES 48,250</p>
                  </div>
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10"><BarChart3 size={22} /></span>
                </div>
                <div className="mt-5 h-20 rounded-xl bg-white/5 p-3">
                  <svg viewBox="0 0 400 90" className="h-full w-full" role="img" aria-label="Collections overview chart">
                    <path d="M0 72 C55 68 65 45 110 52 S170 68 215 38 S285 55 330 24 S375 28 400 10" fill="none" stroke="#61d394" strokeWidth="5" strokeLinecap="round" />
                  </svg>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-4">
                <div className="rounded-xl border border-[#e3ebe6] p-4">
                  <p className="text-xs font-semibold text-[#7b887f]">Successful</p>
                  <p className="mt-2 text-xl font-extrabold text-[#08783e]">32</p>
                </div>
                <div className="rounded-xl border border-[#e3ebe6] p-4">
                  <p className="text-xs font-semibold text-[#7b887f]">Pending</p>
                  <p className="mt-2 text-xl font-extrabold text-[#d18b20]">3</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#08783e]">Everything in one place</p>
          <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#10251a] md:text-4xl">Built for simple, reliable collections</h2>
        </div>
        <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[
            [Smartphone, 'STK Push requests', 'Send an M-Pesa prompt directly to a customer and track the response.'],
            [BarChart3, 'Live transaction view', 'See collections, pending requests and failed payments in one clear dashboard.'],
            [Users, 'Employee access', 'Give your team controlled access while keeping sensitive settings protected.'],
            [ShieldCheck, 'Tenant security', 'Merchant records stay isolated with database-level security policies.'],
            [MessageSquareText, 'Basic phone ready', 'A provider-ready USSD module supports future basic phone workflows.'],
            [Bell, 'Clear notifications', 'Keep merchants informed about approvals and payment outcomes.'],
          ].map(([Icon, title, text]) => (
            <article key={title as string} className="rounded-2xl border border-[#e3ebe6] bg-white p-6 transition hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(25,63,43,.08)]">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-[#edf7f1] text-[#08783e]"><Icon size={21} /></span>
              <h3 className="mt-5 text-lg font-extrabold text-[#10251a]">{title as string}</h3>
              <p className="mt-2 leading-7 text-[#69786f]">{text as string}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="bg-[#10251a] text-white">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 py-20 lg:grid-cols-[.75fr_1.25fr] lg:px-8">
          <div>
            <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#61d394]">How it works</p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight md:text-4xl">From payment request to receipt</h2>
            <p className="mt-5 leading-7 text-white/65">A straightforward workflow built for busy shops and low-friction customer payments.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              ['01', 'Enter details', 'Add the customer phone number and KES amount.'],
              ['02', 'Customer confirms', 'The customer receives the M-Pesa prompt on their phone.'],
              ['03', 'Track the result', 'See verified status and receipt details in your dashboard.'],
            ].map(([number, title, text]) => (
              <article key={number} className="rounded-2xl border border-white/10 bg-white/[0.06] p-5">
                <span className="text-sm font-black text-[#61d394]">{number}</span>
                <h3 className="mt-8 text-lg font-bold">{title}</h3>
                <p className="mt-3 text-sm leading-6 text-white/60">{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="pricing" className="mx-auto max-w-7xl px-5 py-20 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#08783e]">Plans</p>
          <h2 className="mt-3 text-3xl font-extrabold text-[#10251a] md:text-4xl">Simple plans for growing businesses</h2>
        </div>
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {[
            ['Basic', 'For small shops', 'KES 0', ['Payment requests', 'Basic transaction history']],
            ['Business', 'For active businesses', 'Contact us', ['Employee access', 'Reports and analytics', 'Priority support']],
            ['Enterprise', 'For larger operations', 'Custom', ['Multiple locations', 'Custom integrations', 'Advanced administration']],
          ].map(([name, subtitle, price, features], index) => (
            <article key={name as string} className={`rounded-2xl border p-6 ${index === 1 ? 'border-[#08783e] bg-[#08783e] text-white shadow-[0_20px_50px_rgba(8,120,62,.16)]' : 'border-[#e3ebe6] bg-white'}`}>
              <p className={`text-sm font-bold ${index === 1 ? 'text-[#91dfae]' : 'text-[#08783e]'}`}>{subtitle as string}</p>
              <h3 className="mt-2 text-2xl font-extrabold">{name as string}</h3>
              <p className="mt-5 text-3xl font-extrabold">{price as string}</p>
              <ul className="mt-6 space-y-3">
                {(features as string[]).map((feature) => (
                  <li key={feature} className="flex items-center gap-2 text-sm"><Check size={16} /> {feature}</li>
                ))}
              </ul>
              <Link to="/register" className={`mt-8 flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold ${index === 1 ? 'bg-white text-[#08783e]' : 'border border-[#dce7df] text-[#23392c]'}`}>
                Get started <ChevronRight size={16} />
              </Link>
            </article>
          ))}
        </div>
      </section>

      <section id="about" className="bg-[#f7faf8]">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-5 py-20 lg:grid-cols-2 lg:px-8">
          <div className="grid grid-cols-2 gap-4">
            {[Building2, CreditCard, ShieldCheck, Smartphone].map((Icon, index) => (
              <div key={index} className="grid h-36 place-items-center rounded-2xl border border-[#e1eae4] bg-white text-[#08783e] shadow-sm">
                <Icon size={38} strokeWidth={1.6} />
              </div>
            ))}
          </div>
          <div>
            <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#08783e]">About StarTech Africa</p>
            <h2 className="mt-3 text-3xl font-extrabold text-[#10251a] md:text-4xl">Technology that helps local businesses move faster</h2>
            <p className="mt-5 leading-8 text-[#65766c]">StarPay is being developed by StarTech Africa Technologies to make M-Pesa collection simpler, more visible and easier to manage for businesses across Kenya.</p>
          </div>
        </div>
      </section>

      <section id="contact" className="mx-auto max-w-7xl px-5 py-16 lg:px-8">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-[#08783e] p-8 text-white md:flex-row md:items-center md:p-10">
          <div>
            <h2 className="text-3xl font-extrabold">Ready to simplify your payments?</h2>
            <p className="mt-2 text-white/75">Create your StarPay merchant account and start onboarding.</p>
          </div>
          <Link to="/register" className="shrink-0 rounded-xl bg-white px-6 py-4 text-sm font-extrabold text-[#08783e]">Register Your Business</Link>
        </div>
      </section>
    </main>
  )
}

function EntryRedirect() {
  const { user, role, loading, roleLoading } = useAuth()
  if (loading || (user && roleLoading)) {
    return <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f5f8f6]"><div className="h-9 w-9 animate-spin rounded-full border-4 border-[#dce8e0] border-t-[#008a45]" /></main>
  }
  if (!user) return <Navigate to="/login" replace />
  return <Navigate to={role === 'SUPER_ADMIN' ? '/admin' : '/request-payment'} replace />
}

function Footer() {
  const location = useLocation()
  if (['/login', '/dashboard', '/settings/payment', '/request-payment', '/transactions', '/reports'].includes(location.pathname)) return null

  return (
    <footer className="border-t border-[#e7eee9] bg-white">
      <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-8 md:flex-row md:items-center md:justify-between lg:px-8">
        <Logo />
        <p className="text-sm text-[#7b887f]">© {currentYear} StarTech Africa Technologies</p>
      </div>
    </footer>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Header />
        <InstallPrompt />
        <Suspense fallback={<main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f5f8f6]" aria-label="Loading"><div className="h-9 w-9 animate-spin rounded-full border-4 border-[#dce8e0] border-t-[#008a45]" /></main>}>
          <Routes>
            <Route path="/" element={<EntryRedirect />} />
            <Route path="/welcome" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/admin-login" element={<AdminLoginPage />} />
            <Route path="/register" element={<AuthPage mode="register" />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/update-password" element={<UpdatePasswordPage />} />
            <Route path="/admin" element={<AdminArea />} />
            <Route element={<ProtectedRoute />}>
              <Route element={<MerchantLayout />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/settings/payment" element={<PaymentSettings />} />
                <Route path="/request-payment" element={<RequestPayment />} />
                <Route path="/transactions" element={<TransactionsPage />} />
                <Route path="/reports" element={<ReportsPage />} />
              </Route>
            </Route>
            <Route path="*" element={<EntryRedirect />} />
          </Routes>
        </Suspense>
        <Footer />
      </BrowserRouter>
    </AuthProvider>
  )
}
