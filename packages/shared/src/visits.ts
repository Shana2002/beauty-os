import { z } from 'zod'
import type { Client } from './index.ts'
import { loadCatalog, type DraftLine } from './catalog.ts'

// Use the salon's calendar day even when the device is in another time zone.
export function salonDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  return ['year', 'month', 'day'].map((k) => parts.find((p) => p.type === k)!.value).join('-')
}
export function localTime(instant: string) {
  return new Date(instant).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Colombo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
export function shiftDay(day: string, days: number) {
  const date = new Date(day + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
export function mobileNumber(value: string) {
  const match = /^(?:\+94|94|0)?(7\d{8})$/.exec(value.replace(/[ ()-]/g, ''))
  return match ? '+94' + match[1] : null
}

export function validBirthday(date: string, today = salonDay()) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(date) &&
    date >= '0001-01-01' &&
    date <= today &&
    new Date(date + 'T00:00:00Z').toJSON()?.slice(0, 10) === date
  )
}
// NIC day codes reserve a 29 February slot even in non-leap years.
export function suggestBirthday(input: string, today = salonDay()) {
  const text = input.trim()
  const legacy = /^\d{9}[VX]$/i.test(text)
  if (!legacy && !/^\d{12}$/.test(text)) return null
  const year = legacy ? '19' + text.slice(0, 2) : text.slice(0, 4)
  const start = legacy ? 2 : 4
  const code = Number(text.slice(start, start + 3))
  const day = code >= 501 ? code - 500 : code
  if (day < 1 || day > 366) return null
  const date = year + new Date(Date.UTC(2000, 0, day)).toISOString().slice(4, 10)
  return validBirthday(date, today) ? date : null
}
export function nextBirthday(birthday: string | null, today = salonDay()) {
  if (!birthday) return null
  const first = Number(today.slice(0, 4))
  for (let year = first; year <= first + 8; year++) {
    const candidate = year + birthday.slice(4)
    if (candidate >= today && validBirthday(candidate, candidate)) return candidate
  }
  return null
}

const customer = z.object({
  id: z.uuid(),
  revision: z.int(),
  name: z.string(),
  mobile: z.string(),
  birthday: z.string().nullable(),
  marketing: z.boolean(),
  shared: z.boolean(),
  visits: z.int().optional(),
  last_visit: z.string().nullable().optional(),
})
export type Customer = z.infer<typeof customer>
export type CustomerInput = {
  id?: string
  revision?: number
  name: string
  mobile: string
  birthday: string | null
  marketing: boolean
  allow_shared: boolean
}
export function customerForm(row?: Customer): CustomerInput {
  return {
    id: row?.id,
    revision: row?.revision,
    name: row?.name ?? '',
    mobile: row?.mobile ?? '',
    birthday: row?.birthday ?? null,
    marketing: row?.marketing ?? false,
    allow_shared: false,
  }
}
export function customerPayload(form: CustomerInput) {
  const mobile = mobileNumber(form.mobile)
  if (!mobile || !form.name.trim()) throw Error('Enter a name and a Sri Lankan mobile number.')
  if (form.birthday && !validBirthday(form.birthday))
    throw Error('Enter a valid birthday in YYYY-MM-DD format.')
  // Explicit allowlist so temporary suggestion input never enters an RPC or retry payload.
  return {
    ...(form.id ? { id: form.id, revision: form.revision } : {}),
    name: form.name.trim(),
    mobile,
    birthday: form.birthday || null,
    marketing: form.marketing,
    allow_shared: form.allow_shared,
  }
}
export type DirectoryMode = 'search' | 'duplicates' | 'birthdays'
export async function customers(client: Client, search: string, mode: DirectoryMode = 'search') {
  const { data, error } = await client.rpc('find_customers', {
    search: mobileNumber(search) ?? search.trim(),
    mode,
  })
  if (error) throw error
  const rows = customer.array().parse(data)
  if (mode !== 'birthdays') return rows
  const today = salonDay()
  return rows
    .map((row) => ({ row, next: nextBirthday(row.birthday, today)! }))
    .sort((a, b) => a.next.localeCompare(b.next))
    .map((x) => x.row)
}
export async function saveCustomer(client: Client, key: string, form: CustomerInput) {
  const { data, error } = await client.rpc('save_customer', {
    request_key: key,
    profile: customerPayload(form),
  })
  if (error) throw error
  return data
}

const visit = z.object({
  id: z.uuid(),
  revision: z.int(),
  customer_id: z.uuid(),
  customer: z.string(),
  mobile_hint: z.string().optional(),
  total_cents: z.int().nullable().optional(),
  starts_at: z.string(),
  ends_at: z.string(),
  bill_id: z.uuid().nullable(),
  receipt: z.int().nullable(),
  outstanding: z.enum(['pending', 'rejected']).nullish(),
  status: z.enum(['booked', 'checked_in', 'in_service', 'completed', 'cancelled', 'no_show']),
  lines: z.array(
    z.object({
      item_id: z.uuid(),
      name: z.string(),
      employee_id: z.uuid(),
      performer: z.string(),
      minutes: z.int(),
    }),
  ),
})
export type Visit = z.infer<typeof visit>
const daySchedule = z.object({
  visits: visit.array(),
  roster: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      start: z.string(),
      end: z.string(),
      custom: z.boolean(),
    }),
  ),
  blocks: z.array(
    z.object({
      id: z.uuid(),
      employee: z.string(),
      employee_id: z.uuid().optional(),
      kind: z.enum(['block', 'leave']),
      start: z.string(),
      end: z.string(),
    }),
  ),
})
export type Schedule = z.infer<typeof daySchedule>
export type BookingLine = { item_id: string; employee_id: string }
export type Booking = {
  day: string
  start: string
  customer_id: string
  lines: BookingLine[]
  id?: string
  revision?: number
}
export const transitions: Record<Visit['status'], Visit['status'][]> = {
  booked: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_service', 'cancelled'],
  in_service: ['completed'],
  completed: [],
  cancelled: [],
  no_show: [],
}
export const actionLabel = {
  checked_in: 'Check in',
  in_service: 'Start service',
  completed: 'Complete',
  cancelled: 'Cancel visit',
  no_show: 'No-show',
  booked: 'Book',
}
export function visitLabel(v: Visit) {
  return (
    localTime(v.starts_at) +
    ' – ' +
    localTime(v.ends_at) +
    ' · ' +
    v.status.replaceAll('_', ' ') +
    (v.receipt
      ? ' · Paid #' + v.receipt
      : v.outstanding
        ? ' · Transfer ' + v.outstanding
        : v.bill_id
          ? ' · Open bill'
          : '')
  )
}
export function visitServices(v: Visit) {
  return v.lines.map((l) => l.name + ' · ' + l.performer).join(' / ')
}
export function reschedule(v: Visit): Booking {
  return {
    id: v.id,
    revision: v.revision,
    customer_id: v.customer_id,
    day: salonDay(new Date(v.starts_at)),
    start: localTime(v.starts_at),
    lines: v.lines.map(({ item_id, employee_id }) => ({ item_id, employee_id })),
  }
}
export function visitError(error: unknown) {
  const code = (error as { code?: string })?.code
  if (code === '23P01') return 'This time is already booked or blocked. Choose another slot.'
  if (code === 'P0001') return (error as { message: string }).message
  if (code === '22023' || code === '23514' || code === '22007' || code === '22008')
    return 'Check the dates, times and required fields.'
  if (error instanceof Error && !code && !(error instanceof z.ZodError)) return error.message
  return 'Unable to confirm. Refresh the list before trying again.'
}
export async function visitHistory(client: Client, id: string) {
  const { data, error } = await client.rpc('customer_visits', { customer_id: id })
  if (error) throw error
  return visit.array().parse(data).reverse()
}
export async function schedule(client: Client, day: string) {
  const { data, error } = await client.rpc('day_schedule', { day })
  if (error) throw error
  return daySchedule.parse(data)
}
export function watchCalendar(client: Client, refresh: () => void) {
  const channel = client
    .channel('calendar-changes')
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'calendar_revision' },
      refresh,
    )
    .subscribe((state) => {
      if (state === 'SUBSCRIBED') refresh()
    })
  const poll = setInterval(refresh, 60000)
  return () => {
    clearInterval(poll)
    void client.removeChannel(channel)
  }
}
export async function bookVisit(client: Client, key: string, input: Booking) {
  if (
    !input.customer_id ||
    !input.lines.length ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.start) ||
    !validBirthday(input.day, '9999-12-31') ||
    input.day < salonDay()
  )
    throw Error('Choose a customer, service, date and start time.')
  // Simultaneous inserts at the slot exclusion constraint can deadlock.
  // PostgreSQL rolled back the victim. Retry once to get the final slot decision.
  const args = { request_key: key, visit: input }
  let result = await client.rpc('book_visit', args)
  if (result.error?.code === '40P01') result = await client.rpc('book_visit', args)
  if (result.error) throw result.error
  return result.data
}
export async function changeVisit(
  client: Client,
  key: string,
  row: Visit,
  action: Visit['status'] | 'create_bill',
) {
  const { data, error } = await client.rpc('visit_action', {
    request_key: key,
    change: { id: row.id, revision: row.revision, action },
  })
  if (error) throw error
  return data
}
export type BillCustomer = {
  customer_id: string
  name: string
  mobile_hint?: string
  appointment_id?: string
  bill_id?: string
}
export async function appointmentDraft(client: Client, key: string, row: Visit) {
  const catalog = await loadCatalog(client)
  const lines: DraftLine[] = row.lines.map((l) => {
    const item = catalog.items.find((i) => i.id === l.item_id && i.active && i.kind === 'service')
    if (!item || !catalog.providers.some((p) => p.id === l.employee_id))
      throw Error('The service or performer is inactive. Contact an administrator.')
    return { item, quantity: 1, provider: l.employee_id }
  })
  const bill_id = await changeVisit(client, key, row, 'create_bill')
  if (!bill_id) throw Error('Unable to confirm the bill.')
  return {
    lines,
    customer: {
      customer_id: row.customer_id,
      name: row.customer,
      mobile_hint: row.mobile_hint,
      appointment_id: row.id,
      bill_id,
    },
  }
}
