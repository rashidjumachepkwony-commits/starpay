export type ReportMode = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM'

export type ReportRange = {
  start: Date
  endExclusive: Date
  previousStart: Date
  previousEnd: Date
  title: string
}

export function kenyaDateStart(date: Date): Date {
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth()
  const day = date.getUTCDate()
  return new Date(Date.UTC(year, month, day, -3, 0, 0))
}

export function formatLocalInputDate(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  const year = values.year
  const month = values.month
  const day = values.day
  return `${year}-${month}-${day}`
}

export function parseKenyaDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, 3, 0, 0))
}

export function getReportRange(
  mode: ReportMode,
  selectedDate: string,
  customStart: string,
  customEnd: string,
): ReportRange {
  const base = parseKenyaDate(selectedDate)
  let start: Date
  let endExclusive: Date
  let title: string

  if (mode === 'DAILY') {
    start = kenyaDateStart(base)
    endExclusive = new Date(start)
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1)
    title = `Daily report - ${formatLocalInputDate(base)}`
  } else if (mode === 'WEEKLY') {
    const day = base.getUTCDay()
    const mondayOffset = day === 0 ? -6 : 1 - day
    start = kenyaDateStart(new Date(base.getTime() + mondayOffset * 86_400_000))
    endExclusive = new Date(start)
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 7)
    title = `Weekly report - ${formatLocalInputDate(start)}`
  } else if (mode === 'CUSTOM') {
    start = kenyaDateStart(parseKenyaDate(customStart))
    endExclusive = new Date(kenyaDateStart(parseKenyaDate(customEnd)).getTime())
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1)
    title = `Custom report - ${customStart} to ${customEnd}`
  } else {
    start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1, -3, 0, 0))
    endExclusive = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1, -3, 0, 0))
    title = `Monthly report - ${base.toLocaleString('en-KE', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`
  }

  const duration = endExclusive.getTime() - start.getTime()
  const previousEnd = new Date(start)
  const previousStart = mode === 'MONTHLY'
    ? new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - 1, 1, -3, 0, 0))
    : new Date(start.getTime() - duration)
  return { start, endExclusive, previousStart, previousEnd, title }
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 7) return '••••••'
  return `${digits.slice(0, 4)}•••${digits.slice(-3)}`
}
