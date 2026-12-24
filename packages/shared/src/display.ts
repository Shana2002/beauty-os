import type { Booking, CatalogItem, Expense, Schedule, Visit } from './index.ts'
import { localTime } from './visits.ts'

export const appName = 'BeautyOS'

export function maskMobile(value: string) {
  const digits = value.replace(/\D/g, '').replace(/^94/, '0')
  return digits.length === 10 ? digits.slice(0, 3) + ' ••• ' + digits.slice(-4) : '—'
}
export function dateLabel(
  day: string,
  style: 'short' | 'full' | 'birthday' | 'weekday' | 'long' = 'short',
) {
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: style === 'long' || style === 'weekday' || style === 'birthday' ? 'long' : 'short',
    timeZone: 'UTC',
  }
  if (style === 'full' || style === 'long') options.year = 'numeric'
  if (style === 'weekday' || style === 'full')
    options.weekday = style === 'weekday' ? 'long' : 'short'
  const date = new Date(day + 'T12:00:00Z')
  return date.toLocaleDateString('en-GB', options).replace(/^(\w+) (\d)/, '$1, $2')
}
export function statusOf(row: Visit) {
  if (row.outstanding)
    return row.outstanding === 'pending' ? 'Awaiting verification' : 'Transfer rejected'
  if (row.receipt) return 'Paid'
  if (row.bill_id) return 'Open bill'
  return {
    booked: 'Booked',
    checked_in: 'Checked in',
    in_service: 'In service',
    completed: 'Ready to bill',
    cancelled: 'Cancelled',
    no_show: 'No-show',
  }[row.status]
}
export function expenseTotals(rows: Expense[]) {
  let cash = 0,
    bank = 0
  for (const r of rows)
    if (!r.reversal_reason) {
      if (r.source === 'drawer') cash += r.amount_cents
      else bank += r.amount_cents
    }
  return { cash, bank, total: cash + bank }
}
const minute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
const clock = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')

// The preview is based on the selected calendar day. PostgreSQL rechecks at save time.
export function bookingOptions(day: Schedule, services: CatalogItem[], booking: Booking) {
  const occupied: { id: string; from: number; to: number }[] = []
  for (const visit of day.visits) {
    if (visit.id === booking.id || visit.status === 'cancelled' || visit.status === 'no_show')
      continue
    let from = minute(localTime(visit.starts_at))
    for (const line of visit.lines) {
      occupied.push({ id: line.employee_id, from, to: from + line.minutes })
      from += line.minutes
    }
  }
  for (const b of day.blocks) {
    for (const p of day.roster.filter((p) =>
      b.employee_id ? p.id === b.employee_id : p.name === b.employee,
    )) {
      occupied.push({
        id: p.id,
        from: minute(localTime(b.start)),
        to: minute(localTime(b.end)),
      })
    }
  }
  let duration = 0
  const parts = booking.lines.map((line) => {
    const person = day.roster.find((p) => p.id === line.employee_id)
    const length = services.find((i) => i.id === line.item_id)?.duration_min
    if (!person || !length) return null
    const offset = duration
    duration += length
    return {
      id: person.id,
      opens: minute(person.start),
      closes: minute(person.end),
      offset,
      length,
    }
  })
  if (!parts.length || parts.some((x) => !x)) return null
  function fits(start: number) {
    return parts.every((part) => {
      if (!part) return false
      const from = start + part.offset,
        to = from + part.length
      return (
        from >= part.opens &&
        to <= part.closes &&
        !occupied.some((t) => t.id === part.id && from < t.to && to > t.from)
      )
    })
  }
  const slots: string[] = []
  for (let m = 0; m < 1440; m += 15) if (fits(m)) slots.push(clock(m))
  const start = minute(booking.start)
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(booking.start)
  return {
    slots,
    duration,
    available: valid && fits(start),
    end: valid && start + duration <= 1440 ? clock(start + duration) : null,
  }
}
