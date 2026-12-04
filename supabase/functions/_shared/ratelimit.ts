const limiterCache = new Map<string, { count: number; windowStart: number }>()

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  resetAt: number
}

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): RateLimitResult {
  const now = Date.now()
  const record = limiterCache.get(key)
  if (!record || now - record.windowStart >= windowMs) {
    limiterCache.set(key, { count: 1, windowStart: now })
    return { allowed: true, remaining: maxRequests - 1, resetAt: now + windowMs }
  }
  if (record.count >= maxRequests) {
    return { allowed: false, remaining: 0, resetAt: record.windowStart + windowMs }
  }
  record.count++
  return { allowed: true, remaining: maxRequests - record.count, resetAt: record.windowStart + windowMs }
}

export function createRateLimitHeaders(result: RateLimitResult) {
  const headers = new Headers()
  headers.set('X-RateLimit-Remaining', String(result.remaining))
  headers.set('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)))
  return headers
}

export function clearRateLimit(key: string) {
  limiterCache.delete(key)
}

export async function recordAuditEvent(
  actorId: string,
  actorType: string,
  action: string,
  targetType: string,
  targetId: string | null,
  metadata: string
) {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceRoleKey) return
  const { createClient } = await import('npm:@supabase/supabase-js@2')
  const db = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  await db.rpc('record_audit_event', {
    p_actor_id: actorId,
    p_actor_type: actorType,
    p_action: action,
    p_target_type: targetType,
    p_target_id: targetId,
    p_metadata: metadata,
  })
}