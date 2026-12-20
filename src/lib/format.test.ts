import { describe, expect, it } from 'vitest'
import { isValidKenyanPhone, normalizePhoneInput, formatKes, formatDateTime, statusBadgeClass, statusLabel } from './format'

describe('Kenyan phone validation and normalization', () => {
  it('accepts 07 prefix numbers', () => {
    expect(isValidKenyanPhone('0712 345 678')).toBe(true)
    expect(isValidKenyanPhone('0712345678')).toBe(true)
    expect(isValidKenyanPhone('0712345678'.replace(/\s/g, ''))).toBe(true)
  })

  it('accepts 2547 prefix numbers', () => {
    expect(isValidKenyanPhone('254712345678')).toBe(true)
    expect(isValidKenyanPhone('+254712345678')).toBe(true)
  })

  it('accepts bare 7 prefix numbers', () => {
    expect(isValidKenyanPhone('712345678')).toBe(true)
  })

  it('accepts Kenyan 01 prefix numbers in local and international formats', () => {
    expect(isValidKenyanPhone('0112 345 678')).toBe(true)
    expect(isValidKenyanPhone('0112345678')).toBe(true)
    expect(isValidKenyanPhone('254112345678')).toBe(true)
    expect(isValidKenyanPhone('+254112345678')).toBe(true)
    expect(isValidKenyanPhone('112345678')).toBe(true)
  })

  it('rejects invalid numbers', () => {
    expect(isValidKenyanPhone('')).toBe(false)
    expect(isValidKenyanPhone('1234')).toBe(false)
    expect(isValidKenyanPhone('254712345678901')).toBe(false)
    expect(isValidKenyanPhone('abc123')).toBe(false)
    expect(isValidKenyanPhone('+1 (555) 123-4567')).toBe(false)
  })

  it('normalizes phone input by stripping non-digits', () => {
    expect(normalizePhoneInput('0712 345 678')).toBe('0712345678')
    expect(normalizePhoneInput('+254 712 345 678')).toBe('254712345678')
    expect(normalizePhoneInput('(0712) 345-678')).toBe('0712345678')
  })
})

describe('Currency and date formatting', () => {
  it('formats KES amounts', () => {
    expect(formatKes(48250)).toBe('KES 48,250')
    expect(formatKes(1234.56)).toBe('KES 1,234.56')
    expect(formatKes(0)).toBe('KES 0')
  })

  it('formats dates in Africa/Nairobi timezone', () => {
    const result = formatDateTime('2026-12-04T08:00:00Z')
    expect(result).toContain('2026')
    expect(result).not.toBe('—')
  })

  it('handles empty dates', () => {
    expect(formatDateTime(null)).toBe('—')
    expect(formatDateTime(undefined)).toBe('—')
    expect(formatDateTime('')).toBe('—')
    expect(formatDateTime('invalid')).toBe('—')
  })
})

describe('Transaction status display', () => {
  it('provides badge class for each status', () => {
    expect(statusBadgeClass('SUCCESS')).toContain('e7f6ec')
    expect(statusBadgeClass('PENDING')).toContain('fff4e0')
    expect(statusBadgeClass('FAILED')).toContain('fdeaea')
    expect(statusBadgeClass('INITIATED')).toBeDefined()
    expect(statusBadgeClass('UNKNOWN')).toBe('bg-[#eef2f7] text-[#4a5a6a]')
  })

  it('provides readable label for each status', () => {
    expect(statusLabel('SUCCESS')).toBe('Success')
    expect(statusLabel('PENDING')).toBe('Pending')
    expect(statusLabel('FAILED')).toBe('Failed')
    expect(statusLabel('TIMEOUT')).toBe('Timeout')
    expect(statusLabel('REVERSED')).toBe('Reversed')
    expect(statusLabel('CANCELLED')).toBe('Cancelled')
    expect(statusLabel('INITIATED')).toBe('Initiated')
  })
})