export const KES = new Intl.NumberFormat('en-KE', {
  style: 'currency',
  currency: 'KES',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

export function formatKes(amount: number): string {
  return `KES ${amount.toLocaleString('en-KE', { maximumFractionDigits: 2 })}`
}

export const NAIROBI_TZ = 'Africa/Nairobi'

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-KE', {
    timeZone: NAIROBI_TZ,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-KE', {
    timeZone: NAIROBI_TZ,
    dateStyle: 'medium',
  }).format(date)
}

export type TransactionStatus =
  | 'INITIATED'
  | 'PENDING'
  | 'SUCCESS'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'REVERSED'

export const statusStyles: Record<TransactionStatus, { label: string; className: string }> = {
  INITIATED: { label: 'Initiated', className: 'bg-[#eef2f7] text-[#4a5a6a]' },
  PENDING: { label: 'Pending', className: 'bg-[#fff4e0] text-[#a06a12]' },
  SUCCESS: { label: 'Success', className: 'bg-[#e7f6ec] text-[#08783e]' },
  FAILED: { label: 'Failed', className: 'bg-[#fdeaea] text-[#b42318]' },
  CANCELLED: { label: 'Cancelled', className: 'bg-[#eef2f7] text-[#4a5a6a]' },
  TIMEOUT: { label: 'Timeout', className: 'bg-[#fff4e0] text-[#a06a12]' },
  REVERSED: { label: 'Reversed', className: 'bg-[#f3e8fd] text-[#6b21a8]' },
}

export function statusBadgeClass(status: string): string {
  return statusStyles[status as TransactionStatus]?.className ?? 'bg-[#eef2f7] text-[#4a5a6a]'
}

export function statusLabel(status: string): string {
  return statusStyles[status as TransactionStatus]?.label ?? status
}

export function normalizePhoneInput(phone: string): string {
  return phone.replace(/[^0-9]/g, '')
}

export function isValidKenyanPhone(phone: string): boolean {
  const digits = normalizePhoneInput(phone)
  return /^254[17]\d{8}$/.test(digits)
    || /^[17]\d{8}$/.test(digits)
    || /^0[17]\d{8}$/.test(digits)
}