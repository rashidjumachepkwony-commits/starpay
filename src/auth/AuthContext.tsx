import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

type AuthContextValue = {
  session: Session | null
  user: User | null
  role: 'SUPER_ADMIN' | 'MERCHANT_OWNER' | 'MERCHANT_EMPLOYEE' | null
  loading: boolean
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  user: null,
  role: null,
  loading: true,
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [role, setRole] = useState<AuthContextValue['role']>(null)

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false)
      return
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })

    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setLoading(false)
    })

    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    let active = true
    const userId = session?.user.id
    if (!userId || !supabase) {
      setRole(null)
      return
    }

    supabase
      .from('profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          console.error('Unable to load current account role', error)
          setRole(null)
          return
        }
        if (
          data?.role === 'SUPER_ADMIN'
          || data?.role === 'MERCHANT_OWNER'
          || data?.role === 'MERCHANT_EMPLOYEE'
        ) {
          setRole(data.role)
        } else {
          setRole(null)
        }
      })

    return () => {
      active = false
    }
  }, [session?.user.id])

  return (
    <AuthContext.Provider value={{ session, user: session?.user ?? null, role, loading }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
