// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { jsonResponse } from './http.ts'

describe('jsonResponse', () => {
  it.each([
    'https://starpay.startechafrica.co.ke',
    'https://starpay-dd2.pages.dev',
    'https://master.starpay-dd2.pages.dev',
  ])('allows the configured website origin %s', (origin) => {
    const request = new Request('https://example.test', { headers: { Origin: origin } })
    const response = jsonResponse(request, { status: 'ok' }, 201)

    expect(response.status).toBe(201)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin)
  })

  it('does not allow an unconfigured website origin', () => {
    const request = new Request('https://example.test', {
      headers: { Origin: 'https://attacker.example' },
    })

    expect(jsonResponse(request, { status: 'ok' }).headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})
