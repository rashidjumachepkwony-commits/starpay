import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2'
import { jsonResponse } from './http.ts'

export type RequestContext = {
  db: SupabaseClient
  user: User
}

export async function authenticate(request: Request): Promise<
  | { context: RequestContext; error: null }
  | { context: null; error: Response }
> {
  const authorization = request.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) {
    return { context: null, error: jsonResponse(request, { error: 'Authentication required' }, 401) }
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const publicKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !publicKey || !serviceRoleKey) {
    console.error('Supabase function environment is incomplete')
    return { context: null, error: jsonResponse(request, { error: 'Service configuration error' }, 500) }
  }

  const authClient = createClient(supabaseUrl, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data: userData, error: authError } = await authClient.auth.getUser()
  if (authError || !userData.user) {
    return { context: null, error: jsonResponse(request, { error: 'Invalid or expired session' }, 401) }
  }

  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  return { context: { db, user: userData.user }, error: null }
}

export async function isSuperAdmin(db: SupabaseClient, userId: string) {
  const { data, error } = await db
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw error
  return data?.role === 'SUPER_ADMIN'
}
