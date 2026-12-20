import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { BarChart3, CreditCard, FileText, History, LogOut, Menu, X, Zap } from 'lucide-react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { supabase } from '../lib/supabase'

const merchantLinks = [
  { to: '/request-payment', label: 'Request payment', icon: Zap },
  { to: '/dashboard', label: 'Dashboard', icon: BarChart3 },
  { to: '/transactions', label: 'Transaction history', icon: History },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/settings/payment', label: 'Payment settings', icon: CreditCard },
]

export function MerchantLayout() {
  const { user, role } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [merchantName, setMerchantName] = useState('')
  const [error, setError] = useState('')
  const menuButton = useRef<HTMLButtonElement>(null)
  const firstMenuLink = useRef<HTMLAnchorElement>(null)
  const menuPanel = useRef<HTMLElement>(null)

  useEffect(() => {
    let active = true
    async function loadMerchant() {
      if (!supabase) {
        setError('Payment service is not configured.')
        return
      }
      const { data, error: loadError } = await supabase
        .from('merchants')
        .select('business_name')
        .limit(1)
        .single()
      if (!active) return
      if (loadError) {
        console.error('Unable to load merchant name', loadError)
        setError('Could not load your business name.')
        return
      }
      setMerchantName(data.business_name)
    }
    void loadMerchant()
    return () => { active = false }
  }, [user?.id])

  useEffect(() => {
    if (!menuOpen) return
    firstMenuLink.current?.focus()
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menuButton.current?.focus()
      }
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [menuOpen])

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== 'Tab') return
    const focusable = menuPanel.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')
    if (!focusable?.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  async function logout() {
    if (!supabase) {
      setError('Payment service is not configured.')
      return
    }
    const { error: logoutError } = await supabase.auth.signOut({ scope: 'local' })
    if (logoutError) {
      console.error('Unable to sign out', logoutError)
      setError('Could not sign out. Please try again.')
      return
    }
    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (sessionError || session) {
      console.error('Unable to verify sign out', sessionError ?? new Error('Session remains after local sign out'))
      setError('Could not sign out. Please try again.')
      return
    }
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-screen bg-[#f5f8f6]">
      <header className="sticky top-0 z-30 border-b border-[#e1eae4] bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <Link to="/request-payment" className="inline-flex items-center gap-2" aria-label="STARPay request payment">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#008a45] text-white">
              <Zap size={22} fill="currentColor" />
            </span>
            <span className="text-xl font-extrabold tracking-tight text-[#202124]">STAR<span className="text-[#008a45]">Pay</span></span>
          </Link>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Merchant navigation">
            {merchantLinks.map(({ to, label }) => (
              <Link
                key={to}
                to={to}
                aria-current={location.pathname === to ? 'page' : undefined}
                className={`rounded-lg px-3 py-2 text-sm font-bold transition ${
                  location.pathname === to ? 'bg-[#eaf5ee] text-[#006b36]' : 'text-[#526158] hover:bg-[#f5f8f6]'
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <span className="hidden max-w-[16rem] truncate text-sm font-semibold text-[#526158] sm:inline">{merchantName}</span>
            <button
              ref={menuButton}
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              className="grid h-11 w-11 place-items-center rounded-xl border border-[#dce6df] text-[#202124] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#008a45]"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-controls="merchant-navigation"
            >
              {menuOpen ? <X size={23} /> : <Menu size={23} />}
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <nav
            ref={menuPanel}
            id="merchant-navigation"
            aria-label="Merchant menu"
            aria-modal="true"
            role="dialog"
            className="absolute right-0 top-0 flex h-full w-[min(22rem,88vw)] flex-col bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleMenuKeyDown}
          >
            <div className="mb-5 flex items-center justify-between border-b border-[#e7eee9] pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#008a45]">Menu</p>
                <p className="mt-1 max-w-[16rem] truncate text-lg font-extrabold text-[#202124]">{merchantName || 'Your business'}</p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="grid h-11 w-11 place-items-center rounded-xl border border-[#dce6df]"
                aria-label="Close menu"
              >
                <X size={20} />
              </button>
            </div>
            <div className="flex-1 space-y-2">
              {merchantLinks.map(({ to, label, icon: Icon }, index) => (
                <Link
                  key={to}
                  ref={index === 0 ? firstMenuLink : undefined}
                  to={to}
                  onClick={() => setMenuOpen(false)}
                  aria-current={location.pathname === to ? 'page' : undefined}
                  className={`flex min-h-12 items-center gap-3 rounded-xl px-4 text-base font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#008a45] ${
                    location.pathname === to ? 'bg-[#eaf5ee] text-[#006b36]' : 'text-[#35483c] hover:bg-[#f5f8f6]'
                  }`}
                >
                  <Icon size={20} /> {label}
                </Link>
              ))}
              {role === 'SUPER_ADMIN' && (
                <Link
                  to="/admin"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-12 items-center gap-3 rounded-xl px-4 text-base font-bold text-[#35483c] hover:bg-[#f5f8f6]"
                >
                  <CreditCard size={20} /> Administration
                </Link>
              )}
            </div>
            {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
            <button
              type="button"
              onClick={() => { setMenuOpen(false); void logout() }}
              className="flex min-h-12 items-center gap-3 rounded-xl border-t border-[#e7eee9] px-4 pt-3 text-base font-bold text-[#a52828] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#008a45]"
            >
              <LogOut size={20} /> Log out
            </button>
          </nav>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
        {error && !menuOpen && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <Outlet />
      </main>
    </div>
  )
}
