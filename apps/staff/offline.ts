import {
  bookingOptions,
  customerPayload,
  formatLkr,
  maskMobile,
  mobileNumber,
  salonDay,
  shiftDay,
  transitions,
  type BillCustomer,
  type Booking,
  type Catalog,
  type Customer,
  type CustomerInput,
  type DraftLine,
  type Drawer,
  type Expense,
  type Posting,
  type Receipt,
  type Schedule,
  type Visit,
  type settings,
} from '@beautyos/shared'

export const staffIdleMs = 12 * 60 * 60 * 1000
export function expired(last: number, now = Date.now()) {
  return !Number.isFinite(last) || last > now || now - last >= staffIdleMs
}

export type Change =
  | { op: 'customer'; key: string; form: CustomerInput }
  | { op: 'booking'; key: string; form: Booking; name: string }
  | { op: 'status'; key: string; row: Visit; action: Visit['status'] | 'create_bill' }
  | Posting
export type Entry = {
  change: Change
  label: string
  at: number
  error?: string
  depends: string[]
  mime?: string
}
export type Draft = { lines: DraftLine[]; customer?: BillCustomer }
export type Snapshot = {
  catalog?: Catalog
  drawer?: Drawer
  policy?: ReturnType<typeof settings.parse>
  days: Record<string, Schedule>
  people: Customer[]
  history: Record<string, Visit[]>
  sales: Receipt[]
  costs: Expense[]
}
export type Ledger = {
  base: Snapshot
  ids: Record<string, string>
  queue: Entry[]
  recent: { label: string; at: number; key: string; resolved?: boolean }[]
  draft: Draft
}
export function emptyLedger(): Ledger {
  return {
    base: { days: {}, people: [], history: {}, sales: [], costs: [] },
    ids: {},
    queue: [],
    recent: [],
    draft: { lines: [] },
  }
}
export const localId = (key: string) => 'local-' + key
export function resolveChange(ids: Ledger['ids'], change: Change): Change {
  const id = (value: string) => ids[value] ?? value
  switch (change.op) {
    case 'customer':
      return change.form.id
        ? { ...change, form: { ...change.form, id: id(change.form.id) } }
        : change
    case 'booking':
      return {
        ...change,
        form: {
          ...change.form,
          id: change.form.id && id(change.form.id),
          customer_id: id(change.form.customer_id),
        },
      }
    case 'status':
      return {
        ...change,
        row: { ...change.row, id: id(change.row.id), customer_id: id(change.row.customer_id) },
      }
    case 'issue_invoice': {
      const b = change.payload.bill
      return {
        ...change,
        payload: {
          ...change.payload,
          bill: {
            ...b,
            customer_id: b.customer_id && id(b.customer_id),
            appointment_id: b.appointment_id && id(b.appointment_id),
            bill_id: b.bill_id && id(b.bill_id),
          },
        },
      }
    }
    default:
      return change
  }
}
function references(c: Change): (string | undefined)[] {
  switch (c.op) {
    case 'customer':
      return [c.form.id]
    case 'booking':
      return [c.form.id, c.form.customer_id]
    case 'status':
      return [c.row.id, c.row.customer_id]
    case 'issue_invoice':
      return [c.payload.bill.customer_id, c.payload.bill.appointment_id, c.payload.bill.bill_id]
    case 'replace_payment':
      return [c.payload.invoice_id]
    default:
      return []
  }
}
function targets(c: Change) {
  if (c.op === 'customer' || c.op === 'booking') return [c.form.id ?? localId(c.key)]
  if (c.op === 'status') return [c.row.id, localId(c.key)]
  if (c.op === 'issue_invoice') return [c.payload.bill.appointment_id, c.payload.bill.version]
  if (c.op === 'replace_payment') return [c.payload.invoice_id]
  return []
}
export function related(queue: Entry[], key: string) {
  const keys = new Set([key])
  for (const item of queue) if (item.depends.some((k) => keys.has(k))) keys.add(item.change.key)
  return queue.filter((e) => keys.has(e.change.key))
}
// Highlight changes on their own records, including a pending cash bill. Only
// confirmed bank transfers should show "Awaiting verification" on the calendar.
export function syncStatus(state: Ledger) {
  const records = new Map<string, 'review' | 'payment' | 'saved'>()
  const blocked = new Set<string>()
  for (const entry of state.queue) {
    const c = resolveChange(state.ids, entry.change)
    const problem = entry.error || entry.depends.some((key) => blocked.has(key))
    if (problem) blocked.add(c.key)
    const status = problem ? 'review' : c.op === 'issue_invoice' ? 'payment' : 'saved'
    for (const id of targets(c)) if (id) records.set(id, status)
  }
  return records
}
export const syncLabel = {
  review: 'Needs attention',
  payment: 'Payment saved',
  saved: 'Waiting to sync',
}
export function findPeople(rows: Customer[], query: string) {
  const term = query.trim().toLowerCase()
  const digits = mobileNumber(term) ?? term.replace(/[^0-9]/g, '').replace(/^0/, '94')
  return rows
    .filter((c) => c.name.toLowerCase().includes(term) || (digits && c.mobile.includes(digits)))
    .slice(0, 50)
}
export function mergeRows<T extends { id: string }>(fresh: T[], old: T[]) {
  const seen = new Set(fresh.map((c) => c.id))
  return [...fresh, ...old.filter((c) => !seen.has(c.id))]
}
export function scheduleFor(base: Snapshot, day: string): Schedule {
  return base.days[day] ?? { visits: [], blocks: [], roster: base.days[salonDay()]?.roster ?? [] }
}
function applyVisit(base: Snapshot, row: Visit) {
  const day = salonDay(new Date(row.starts_at))
  const days = { ...base.days, [day]: scheduleFor(base, day) }
  for (const [date, data] of Object.entries(days)) {
    if (day !== date && !data.visits.some((v) => v.id === row.id)) continue
    const visits = data.visits.filter((v) => v.id !== row.id)
    if (date === day) visits.push(row)
    days[date] = {
      ...data,
      visits: visits.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)),
    }
  }
  const history = { ...base.history }
  if (history[row.customer_id])
    history[row.customer_id] = mergeRows([row], history[row.customer_id])
  return { ...base, days, history }
}
function visitFor(base: Snapshot, id: string) {
  return Object.values(base.days)
    .flatMap((d) => d.visits)
    .find((v) => v.id === id)
}
export function saleTotal(change: Extract<Posting, { op: 'issue_invoice' }>) {
  return change.payload.bill.lines.reduce((n, l) => n + l.quantity * l.unit_cents, 0)
}
function describe(c: Change, base: Snapshot) {
  switch (c.op) {
    case 'customer':
      return 'Customer · ' + c.form.name + ' · ' + maskMobile(c.form.mobile)
    case 'booking':
      return 'Booking · ' + c.name + ' · ' + c.form.day + ' ' + c.form.start
    case 'status':
      return c.row.customer + ' · ' + c.action.replaceAll('_', ' ')
    case 'record_expense':
      return (
        'Expense · ' +
        (base.policy?.categories.find((v) => v.id === c.payload.category_id)?.name ?? '') +
        ' · ' +
        c.payload.source +
        ' · ' +
        formatLkr(c.payload.amount_cents)
      )
    case 'replace_payment':
      return (
        'Replacement · ' +
        formatLkr(base.sales.find((r) => r.id === c.payload.invoice_id)!.total_cents)
      )
    case 'issue_invoice': {
      const b = c.payload.bill
      const name =
        base.people.find((v) => v.id === b.customer_id)?.name ??
        (b.appointment_id && visitFor(base, b.appointment_id)?.customer) ??
        'Walk-in'
      return (
        name +
        ' · ' +
        ('transfer' in c.payload ? 'Transfer' : 'Cash') +
        ' · ' +
        formatLkr(saleTotal(c))
      )
    }
  }
}

// Apply a saved change to a copy of the last server snapshot. Until acknowledgement,
// local IDs let later edits, bookings and invoices refer to the same pending row.
function apply(base: Snapshot, c: Change, result?: string | Receipt | Expense): Snapshot {
  const id = typeof result === 'string' ? result : localId(c.key)
  if (c.op === 'customer') {
    const f = c.form
    const row = {
      ...base.people.find((p) => p.id === f.id),
      id: f.id ?? id,
      name: f.name,
      mobile: f.mobile,
      birthday: f.birthday,
      marketing: f.marketing,
      shared: f.allow_shared,
      revision: (f.revision ?? 0) + 1,
    }
    const days = { ...base.days }
    for (const [day, d] of Object.entries(days))
      days[day] = {
        ...d,
        visits: d.visits.map((v) =>
          v.customer_id === row.id
            ? { ...v, customer: row.name, mobile_hint: maskMobile(row.mobile) }
            : v,
        ),
      }
    return { ...base, days, people: mergeRows([row], base.people) }
  }
  if (c.op === 'booking') {
    const f = c.form
    const starts_at = new Date(f.day + 'T' + f.start + ':00+05:30').toISOString()
    const lines = f.lines.map((l) => {
      const item = base.catalog?.items.find((i) => i.id === l.item_id)
      const performer = scheduleFor(base, f.day).roster.find((p) => p.id === l.employee_id)
      return {
        ...l,
        name: item?.name ?? 'Service',
        minutes: item?.duration_min ?? 0,
        performer: performer?.name ?? 'Staff',
      }
    })
    return applyVisit(base, {
      id: f.id ?? id,
      revision: (f.revision ?? 0) + 1,
      status: 'booked',
      customer_id: f.customer_id,
      customer: c.name,
      lines,
      starts_at,
      ends_at: new Date(
        Date.parse(starts_at) + 60000 * lines.reduce((s, l) => s + l.minutes, 0),
      ).toISOString(),
      bill_id: null,
      receipt: null,
    })
  }
  if (c.op === 'status') {
    const row = visitFor(base, c.row.id) ?? c.row
    return applyVisit(base, {
      ...row,
      revision: c.row.revision + 1,
      ...(c.action === 'create_bill' ? { bill_id: id } : { status: c.action }),
    })
  }
  let next = { ...base }
  const session = base.drawer?.session
  const sessionId = c.op === 'issue_invoice' ? c.payload.bill.session_id : c.payload.session_id
  const expense =
    c.op === 'record_expense' && c.payload.source === 'drawer' ? c.payload.amount_cents : 0
  const received =
    c.op === 'issue_invoice'
      ? saleTotal(c)
      : c.op === 'replace_payment'
        ? (base.sales.find((s) => s.id === c.payload.invoice_id)?.total_cents ?? 0)
        : 0
  const payment = 'tendered_cents' in c.payload ? received : 0
  if (session && session.id === sessionId && (expense || payment)) {
    next.drawer = {
      ...base.drawer!,
      session: {
        ...session,
        expected_cents: session.expected_cents + payment - expense,
        moves: {
          ...session.moves,
          payments: session.moves.payments + payment,
          expenses: session.moves.expenses - expense,
        },
      },
    }
  }
  if (c.op === 'record_expense') {
    if (result && typeof result === 'object' && 'category' in result)
      next.costs = mergeRows([result], base.costs)
    return next
  }
  const receipt = result && typeof result === 'object' && 'number' in result ? result : undefined
  if (receipt) next.sales = mergeRows([receipt], base.sales)
  if (c.op === 'issue_invoice') {
    const bill = c.payload.bill
    if (base.catalog)
      next.catalog = {
        ...base.catalog,
        items: base.catalog.items.map((item) => {
          if (item.units === null) return item
          const sold = bill.lines
            .filter((l) => l.item_id === item.id)
            .reduce((n, l) => n + l.quantity, 0)
          return { ...item, units: Math.max(0, item.units - sold) }
        }),
      }
    const row = bill.appointment_id && visitFor(base, bill.appointment_id)
    if (row)
      next = applyVisit(next, {
        ...row,
        receipt: receipt?.status === 'paid' ? receipt.number : null,
        outstanding: receipt?.status === 'paid' ? null : (receipt?.status ?? 'pending'),
        total_cents: received,
      })
  }
  return next
}
export function project(state: Ledger) {
  return state.queue.reduce(
    (base, e) => apply(base, resolveChange(state.ids, e.change)),
    state.base,
  )
}
export function enqueue(state: Ledger, input: Change, mime?: string): Ledger {
  const c = resolveChange(state.ids, input)
  const base = project(state)
  if (state.queue.some((e) => e.change.key === c.key) || state.recent.some((e) => e.key === c.key))
    throw Error('Already saved. Check sync status.')
  if (c.op === 'customer') c.form = customerPayload(c.form)
  if (
    c.op === 'booking' &&
    (!c.form.customer_id ||
      c.form.day < salonDay() ||
      !bookingOptions(scheduleFor(base, c.form.day), base.catalog?.items ?? [], c.form)?.available)
  )
    throw Error('Check the customer and choose an available time.')
  if (c.op === 'status') {
    const row = visitFor(base, c.row.id)
    if (
      !row ||
      row.revision !== c.row.revision ||
      (c.action === 'create_bill'
        ? row.status !== 'completed' || row.bill_id
        : !transitions[row.status].includes(c.action))
    )
      throw Error('This visit changed. Reopen the calendar.')
  }
  if (
    c.op === 'issue_invoice' ||
    c.op === 'replace_payment' ||
    (c.op === 'record_expense' && c.payload.source === 'drawer')
  ) {
    const d = base.drawer?.session
    const sessionId = c.op === 'issue_invoice' ? c.payload.bill.session_id : c.payload.session_id
    if (
      !d ||
      d.id !== sessionId ||
      d.business_date !== salonDay() ||
      d.counting ||
      d.closed_at ||
      base.drawer?.closed_today
    )
      throw Error('Confirm today’s open drawer online before taking payments.')
  }
  if (c.op === 'issue_invoice') {
    const b = c.payload.bill
    const v = b.appointment_id && visitFor(base, b.appointment_id)
    if (v && (v.receipt || v.outstanding)) throw Error('A payment already exists for this visit.')
    if (
      b.lines.some(
        (l) =>
          l.provider === null &&
          l.quantity > (base.catalog?.items.find((i) => i.id === l.item_id)?.units ?? 0),
      )
    )
      throw Error('Check available stock.')
  }
  if (
    c.op === 'replace_payment' &&
    state.queue.some(
      (e) =>
        e.change.op === 'replace_payment' && e.change.payload.invoice_id === c.payload.invoice_id,
    )
  )
    throw Error('Payment already saved. Check sync status.')
  const refs = references(c)
  const parents = state.queue.filter((e) =>
    targets(resolveChange(state.ids, e.change)).some((t) => t && refs.includes(t)),
  )
  const statuses = syncStatus(state)
  if (refs.some((id) => id && statuses.get(id) === 'review'))
    throw Error('Resolve the linked entry in Sync status before continuing.')
  if (
    refs.some(
      (ref) => ref?.startsWith('local-') && !parents.some((p) => localId(p.change.key) === ref),
    )
  )
    throw Error('Reopen this record after resolving its sync issue.')
  const entry = {
    change: c,
    label: describe(c, base),
    at: Date.now(),
    depends: parents.map((p) => p.change.key),
    mime,
  }
  return {
    ...state,
    queue: [...state.queue, entry],
    draft: c.op === 'issue_invoice' ? { lines: [] } : state.draft,
  }
}
export function acknowledge(
  state: Ledger,
  entry: Entry,
  result: string | Receipt | Expense,
): Ledger {
  const c = resolveChange(state.ids, entry.change)
  const ids = typeof result === 'string' ? { ...state.ids, [localId(c.key)]: result } : state.ids
  const base = apply(state.base, c, result)
  const label =
    entry.label +
    (typeof result === 'object' && 'number' in result ? ' · #FS-' + result.number : '')
  return {
    ...state,
    base,
    ids,
    queue: state.queue.filter((e) => e.change.key !== c.key),
    recent: [{ key: c.key, at: entry.at, label }, ...state.recent].slice(0, 30),
  }
}
export function pruneDays(days: Snapshot['days'], queue: Entry[]) {
  const today = salonDay()
  const keep = new Set(
    queue.flatMap(({ change: c }) =>
      c.op === 'booking'
        ? [c.form.day]
        : c.op === 'status'
          ? [salonDay(new Date(c.row.starts_at))]
          : [],
    ),
  )
  return Object.fromEntries(
    Object.entries(days).filter(
      ([d]) => keep.has(d) || (d >= shiftDay(today, -7) && d <= shiftDay(today, 30)),
    ),
  )
}
