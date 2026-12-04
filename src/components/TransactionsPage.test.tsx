import { describe, expect, it } from 'vitest'
import { statusStyles } from '../lib/format'

function csvEscape(value: string): string {
  const safe = value.replace(/"/g, '""')
  return /[,"\n]/.test(safe) ? `"${safe}"` : safe
}

function buildCsv(rows: Array<{ id: string; created_at: string; customer_phone: string; amount: string; description: string | null; account_reference: string | null; status: string }>) {
  const header = ['ID', 'Date (EAT)', 'Phone', 'Amount (KES)', 'Description', 'Reference', 'Status']
  return [header, ...rows.map((r) => [r.id, r.created_at, r.customer_phone, r.amount, r.description ?? '', r.account_reference ?? '', r.status])].map((row) => row.map(csvEscape).join(',')).join('\n')
}

describe('CSV export safety', () => {
  it('escapes commas and quotes in CSV fields', () => {
    const rows = [{ id: 'tx_1', created_at: '2026-12-04', customer_phone: '0712345678', amount: '1000', description: 'Order #1, item A', account_reference: 'INV/1', status: 'SUCCESS' }]
    const csv = buildCsv(rows)
    const dataLine = csv.split('\n')[1]
    expect(dataLine.includes('Order #1, item A')).toBe(true)
    expect(dataLine.includes('"Order #1, item A"')).toBe(true)
    expect(dataLine.includes('INV/1')).toBe(true)
  })

  it('escapes embedded quotes by doubling them', () => {
    const rows = [{ id: 'tx_1', created_at: '2026-12-04', customer_phone: '0712345678', amount: '1000', description: 'Say "hi" please', account_reference: 'R', status: 'SUCCESS' }]
    const csv = buildCsv(rows)
    expect(csv.includes('"Say ""hi"" please"')).toBe(true)
  })
})

describe('Status styles completeness', () => {
  const statuses = ['INITIATED', 'PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'TIMEOUT', 'REVERSED'] as const
  it('has a style entry for every valid status', () => {
    statuses.forEach((s) => {
      expect(statusStyles[s]).toBeDefined()
      expect(statusStyles[s]?.label).toBeDefined()
      expect(statusStyles[s]?.className).toBeDefined()
    })
  })

  it('success status uses green styling', () => {
    expect(statusStyles.SUCCESS.className).toContain('e7f6ec')
    expect(statusStyles.SUCCESS.className).toContain('text-[#08783e]')
  })
})