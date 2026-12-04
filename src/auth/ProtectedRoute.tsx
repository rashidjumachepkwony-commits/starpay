import { Navigate, Outlet } from 'react-router-dom'
import { isSupabaseConfigured } from '../lib/supabase'
import { useAuth } from './AuthContext'

export function ProtectedRoute() {
  const { user, loading } = useAuth()

  if (!isSupabaseConfigured) {
    return <Navigate to="/login" replace />
  }
  if (loading) {
    return (
      <main className="grid min-h-[calc(100vh-72px)] place-items-center bg-[#f7faf8]">
        <div className="h-9 w-9 animate-spin rounded-full border-4 border-[#dce8e0] border-t-[#08783e]" />
      </main>
    )
  }
  if (!user) {
    return <Navigate to="/login" replace />
  }
  return <Outlet />
}
