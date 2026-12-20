import { describe, expect, it } from 'vitest'
import { formatLocalInputDate, getReportRange, maskPhone, parseKenyaDate } from './report'

describe('Kenya report ranges', () => {
  it('creates an inclusive daily period ending at the next Nairobi midnight', () => {
    const range = getReportRange('DAILY', '2026-12-20', '', '')
    expect(range.start.toISOString()).toBe('2026-12-19T21:00:00.000Z')
    expect(range.endExclusive.toISOString()).toBe('2026-12-20T21:00:00.000Z')
  })

  it('creates Monday-to-Monday weekly periods', () => {
    const range = getReportRange('WEEKLY', '2026-12-23', '', '')
    expect(formatLocalInputDate(range.start)).toBe('2026-12-21')
    expect(formatLocalInputDate(range.endExclusive)).toBe('2026-12-28')
  })

  it('creates full calendar-month periods', () => {
    const range = getReportRange('MONTHLY', '2026-12-01', '', '')
    expect(formatLocalInputDate(range.start)).toBe('2026-12-01')
    expect(formatLocalInputDate(range.endExclusive)).toBe('2027-01-01')
    expect(formatLocalInputDate(range.previousStart)).toBe('2026-11-01')
    expect(formatLocalInputDate(range.previousEnd)).toBe('2026-12-01')
  })

  it('includes both custom dates', () => {
    const range = getReportRange('CUSTOM', '2026-12-20', '2026-12-10', '2026-12-12')
    expect(formatLocalInputDate(range.start)).toBe('2026-12-10')
    expect(formatLocalInputDate(range.endExclusive)).toBe('2026-12-13')
  })

  it('parses Kenya dates and masks customer phones', () => {
    expect(parseKenyaDate('2026-12-20').toISOString()).toBe('2026-12-20T03:00:00.000Z')
    expect(maskPhone('254712345678')).toBe('2547•••678')
  })
})
