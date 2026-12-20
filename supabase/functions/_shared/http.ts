const allowedOrigins = new Set([
  'https://starpay.startechafrica.co.ke',
  'https://starpay-dd2.pages.dev',
  'https://master.starpay-dd2.pages.dev',
])

export function corsHeaders(request: Request) {
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  })
  const origin = request.headers.get('Origin')
  if (origin && allowedOrigins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin)
  }
  return headers
}

export function jsonResponse(request: Request, body: unknown, status = 200, extraHeaders?: HeadersInit) {
  const headers = corsHeaders(request)
  new Headers(extraHeaders).forEach((value, key) => headers.set(key, value))
  headers.set('Cache-Control', 'no-store')
  headers.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(JSON.stringify(body), { status, headers })
}

export function optionsResponse(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) })
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text()
    if (text.length > 16_384) return null
    const body: unknown = JSON.parse(text)
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
    return body as Record<string, unknown>
  } catch {
    return null
  }
}
