import { z } from 'zod'
import { drawerStatus } from './cash.ts'
import { appName } from './display.ts'
import { localTime, salonDay } from './visits.ts'

const text = z.string()
const optional = text.nullable()
const cents = z.int()
export const ownerReport = z.object({
  start: text,
  end: text,
  as_of: text,
  trend: z.array(z.object({ day: text, net: cents })),
  bills: z.array(
    z.object({
      id: text,
      number: z.int(),
      cashier: text,
      customer: text,
      issued: text,
      amount: cents,
      status: z.enum(['Cash', 'Verified', 'Pending', 'Rejected', 'Unpaid']),
      reference: optional,
    }),
  ),
  lines: z.array(
    z.object({
      id: text,
      number: z.int(),
      cashier: text,
      name: text,
      category: text,
      provider: optional,
      provider_name: optional,
      price: cents,
      list: cents,
      reason: optional,
      quantity: z.int(),
      credit: z.boolean(),
      posted: text,
    }),
  ),
  moves: z.array(
    z.object({
      id: text,
      posted: text,
      amount: cents,
      account: z.enum(['drawer', 'bank']),
      actor: text,
      bill: optional,
      number: z.int().nullable(),
      cashier: optional,
      statement: optional,
      reference: optional,
      expense: optional,
      category: optional,
      recorded_by: optional,
      attached: z.boolean(),
      kind: z.enum(['Payment', 'Refund', 'Expense', 'Reversal', 'Variance', 'Deposit']),
    }),
  ),
  prior_spend: cents,
  drawers: z.array(drawerStatus.shape.session.unwrap()),
  bank_opening: cents.nullable(),
  transit: z.array(z.object({ slip: text, amount: cents, sent: text })),
  visits: z.array(
    z.object({
      id: text,
      starts_at: text,
      status: text,
      customer: text,
      team: z.array(z.object({ id: text, name: text, service: text })),
    }),
  ),
  products: z.array(
    z.object({
      code: text,
      name: text,
      low_stock: z.int(),
      opening: z.int(),
      received: z.int(),
      returned: z.int(),
      adjusted: z.int(),
      sold: z.int(),
      closing: z.int(),
    }),
  ),
})
export type OwnerReport = z.infer<typeof ownerReport>
type Line = OwnerReport['lines'][number]
type Move = OwnerReport['moves'][number]
const sum = (items: { amount: number }[]) => items.reduce((n, x) => n + x.amount, 0)
const revenue = (line: Line) => line.quantity * line.price
const account = (m: Move) => (m.account === 'bank' ? 'Bank' : 'Cash')
export function reportTotals(r: OwnerReport) {
  const issued = r.bills.filter((b) => b.issued >= r.start)
  const unpaid = r.bills.filter((b) => b.status !== 'Cash' && b.status !== 'Verified')
  const receipts = r.moves.filter((m) => m.kind === 'Payment')
  const refunds = r.moves.filter((m) => m.kind === 'Refund')
  const expenses = r.moves.filter((m) => m.expense)
  const drawer = (m: Move) => m.account === 'drawer'
  const cash = sum(receipts.filter(drawer)),
    bank = sum(receipts) - cash
  const cashRefund = -sum(refunds.filter(drawer)),
    bankRefund = -sum(refunds) - cashRefund
  const collected = cash + bank - cashRefund - bankRefund
  const spent = -sum(expenses)
  const gross = sum(issued)
  let services = 0,
    products = 0,
    credits = 0
  for (const line of r.lines) {
    if (line.credit) credits -= revenue(line)
    else if (line.provider) services += revenue(line)
    else products += revenue(line)
  }
  const bankChange = sum(r.moves.filter((m) => !drawer(m)))
  return {
    issued,
    unpaid,
    outstanding: sum(unpaid),
    cash,
    bank,
    cashRefund,
    bankRefund,
    collected,
    spent,
    remaining: collected - spent,
    gross,
    services,
    products,
    credits,
    net: gross - credits,
    average: issued.length ? Math.round(gross / issued.length) : 0,
    expenses,
    bankChange,
    balance: r.bank_opening === null ? null : r.bank_opening + bankChange,
    transit: sum(r.transit),
  }
}

export const topics = [
  'Summary',
  'Sales',
  'Collections',
  'Expenses',
  'Cash & bank',
  'Employees',
  'Products',
] as const
export type Topic = (typeof topics)[number]
type Cell = string | number | null | { cents: number }
export type ReportRow = {
  cells: Cell[]
  bill?: string
  expense?: string
  drawer?: string
  visit?: string
  topic?: Topic
}
export type ReportTable = { title: string; columns: string[]; rows: ReportRow[] }
const money = (n: number | null | undefined) => (n == null ? null : { cents: n || 0 })
const row = (...cells: Cell[]): ReportRow => ({ cells })
const table = (title: string, columns: string[], rows: ReportRow[]): ReportTable => ({
  title,
  columns,
  rows,
})
const breakdown = (title: string, entries: [string, number | null | undefined, Topic?][]) =>
  table(
    title,
    ['Measure', 'LKR'],
    entries.map(([name, value, topic]) => ({ ...row(name, money(value)), topic })),
  )
const billNo = (n: number) => '#FS-' + n
function billTable(title: string, bills: OwnerReport['bills']) {
  return table(
    title,
    ['Issued', 'Bill', 'Customer', 'Cashier', 'Status', 'Reference', 'LKR'],
    bills.map((b) => ({
      ...row(
        b.issued,
        billNo(b.number),
        b.customer,
        b.cashier,
        b.status,
        b.reference,
        money(b.amount),
      ),
      bill: b.id,
    })),
  )
}
function grouped<T>(items: T[], key: (v: T) => string, value: (v: T) => number) {
  const groups = new Map<string, number>()
  for (const x of items) groups.set(key(x), (groups.get(key(x)) ?? 0) + value(x))
  return [...groups.entries()]
}

function employees(r: OwnerReport) {
  const people = new Map<
    string,
    {
      name: string
      units: number
      sales: number
      bookings: number
      served: number
      cancelled: number
      missed: number
    }
  >()
  function person(id: string, name: string) {
    if (!people.has(id))
      people.set(id, {
        name,
        units: 0,
        sales: 0,
        bookings: 0,
        served: 0,
        cancelled: 0,
        missed: 0,
      })
    return people.get(id)!
  }
  for (const line of r.lines)
    if (line.provider) {
      const p = person(line.provider, line.provider_name ?? 'Unknown')
      if (!line.credit) p.units += line.quantity
      p.sales += revenue(line)
    }
  for (const visit of r.visits) {
    const seen = new Set<string>()
    for (const member of visit.team) {
      if (seen.has(member.id)) continue
      seen.add(member.id)
      const p = person(member.id, member.name)
      p.bookings++
      if (visit.status === 'completed') p.served++
      if (visit.status === 'cancelled') p.cancelled++
      if (visit.status === 'no_show') p.missed++
    }
  }
  return table(
    'Service performance',
    [
      'Performer',
      'Services',
      'Net LKR',
      'Bookings',
      'Served',
      'Cancelled',
      'No-show',
      'Completion',
    ],
    [...people.values()].map((p) =>
      row(
        p.name,
        p.units,
        money(p.sales),
        p.bookings,
        p.served,
        p.cancelled,
        p.missed,
        p.bookings ? Math.round((100 * p.served) / p.bookings) + '%' : null,
      ),
    ),
  )
}

export function reportTables(r: OwnerReport, topic: Topic, monthly: boolean): ReportTable[] {
  const t = reportTotals(r)
  const sales = breakdown('Sales breakdown', [
    ['Services', t.services, 'Sales'],
    ['Products', t.products, 'Sales'],
    ['Issued sales', t.gross, 'Sales'],
    ['Credits', -t.credits, 'Sales'],
    ['Net sales', t.net, 'Sales'],
    ['Average bill', t.average, 'Sales'],
    ['Unpaid at period end', t.outstanding, 'Collections'],
  ])
  const payments: [string, number, Topic][] = [
    ['Cash received', t.cash, 'Collections'],
    ['Verified transfers', t.bank, 'Collections'],
    ['Cash refunds', -t.cashRefund, 'Collections'],
    ['Bank refunds', -t.bankRefund, 'Collections'],
    ['Net collections', t.collected, 'Collections'],
  ]
  const lines = (serviceOnly = false) =>
    table(
      serviceOnly ? 'Service lines' : 'Sales and credits',
      [
        'Posted',
        'Bill',
        'Item',
        'Performer',
        'Cashier',
        'Units',
        'List',
        'Price',
        'Change reason',
        'Net LKR',
      ],
      r.lines
        .filter((l) => !serviceOnly || l.provider)
        .map((l) => ({
          ...row(
            l.posted,
            billNo(l.number),
            l.name,
            l.provider_name,
            l.cashier,
            l.quantity,
            money(l.list),
            money(l.price),
            l.credit ? 'Credit' : l.reason,
            money(revenue(l)),
          ),
          bill: l.id,
        })),
    )
  const ledger = (title: string, moves: Move[]) =>
    table(
      title,
      [
        'Posted',
        'Account',
        'Type',
        'Bill / slip',
        'Reference',
        'Bank entry',
        'Cashier',
        'Posted by',
        'LKR',
      ],
      moves.map((m) => ({
        ...row(
          m.posted,
          account(m),
          m.kind,
          m.number ? billNo(m.number) : m.reference,
          m.bill ? m.reference : null,
          m.statement,
          m.cashier,
          m.actor,
          money(m.amount),
        ),
        bill: m.bill ?? undefined,
        expense: m.expense ?? undefined,
        drawer: !m.bill && !m.expense ? m.posted : undefined,
      })),
    )
  switch (topic) {
    case 'Summary':
      return [
        sales,
        breakdown('Money in and out', [
          ...payments,
          ['Expenses', -t.spent, 'Expenses'],
          ['Collections less expenses', t.remaining, 'Expenses'],
        ]),
      ]
    case 'Sales':
      return [
        sales,
        breakdown(
          'Net by category',
          grouped(r.lines, (l) => l.category, revenue),
        ),
        ...(monthly
          ? [
              breakdown(
                'Daily net sales',
                r.trend.map((x) => [x.day, x.net]),
              ),
            ]
          : []),
        billTable('Issued bills (' + t.issued.length + ')', t.issued),
        lines(),
      ]
    case 'Collections':
      return [
        breakdown('Settlements', [...payments, ['Unpaid at period end', t.outstanding]]),
        billTable('Unpaid bills and unmatched references', t.unpaid),
        ledger(
          'Payments and refunds',
          r.moves.filter((m) => m.bill),
        ),
      ]
    case 'Expenses': {
      const spend = (m: Move) => -m.amount
      return [
        breakdown('Expenses', [
          ['Net expenses', t.spent],
          ...(monthly
            ? ([
                ['Previous full month', r.prior_spend],
                ['Change', t.spent - r.prior_spend],
              ] as [string, number][])
            : []),
        ]),
        ...(
          [
            ['Category', (m) => m.category!],
            ['Source', account],
            ['Recorded by', (m) => m.recorded_by!],
            ['Receipt', (m) => (m.attached ? 'Attached' : 'Missing')],
          ] as [string, (m: Move) => string][]
        ).map(([title, key]) => breakdown(title, grouped(t.expenses, key, spend))),
        table(
          'Expenses and reversals',
          ['Posted', 'Type', 'Category', 'Source', 'Recorded by', 'Posted by', 'Receipt', 'LKR'],
          t.expenses.map((m) => ({
            ...row(
              m.posted,
              m.kind,
              m.category,
              account(m),
              m.recorded_by,
              m.actor,
              m.attached ? 'Attached' : 'Missing',
              money(-m.amount),
            ),
            expense: m.expense!,
          })),
        ),
      ]
    }
    case 'Cash & bank': {
      const last = r.drawers.at(-1)
      return [
        breakdown('Cash drawer', [
          ['First opening', r.drawers[0]?.opening_cents],
          [
            'Movements including approved differences',
            sum(r.moves.filter((m) => m.account === 'drawer')),
          ],
          ['Last expected', last?.expected_cents],
          ['Last accepted close', r.drawers.filter((d) => d.closed_at).at(-1)?.accepted_cents],
          ['Deposits in transit', t.transit],
        ]),
        breakdown('Bank ledger', [
          ['Opening', r.bank_opening],
          ['Movements', t.bankChange],
          ['Closing balance', t.balance],
        ]),
        table(
          'Daily cash counts',
          ['Day', 'Opening', 'Expected', 'Counted', 'Approved difference', 'Accepted', 'Closed by'],
          r.drawers.map((d) => ({
            ...row(
              d.business_date,
              money(d.opening_cents),
              money(d.expected_cents),
              money(d.count?.counted_cents),
              money(d.accepted_cents === null ? null : d.accepted_cents - d.expected_cents),
              money(d.accepted_cents),
              d.closed_by,
            ),
            drawer: d.business_date,
          })),
        ),
        table(
          'In transit at period end',
          ['Sent', 'Slip', 'LKR'],
          r.transit.map((d) => ({ ...row(d.sent, d.slip, money(d.amount)), drawer: d.sent })),
        ),
        ledger('Cash and bank movements', r.moves),
      ]
    }
    case 'Employees':
      return [
        employees(r),
        lines(true),
        table(
          'Visits',
          ['Day', 'Time', 'Customer', 'Services', 'Team', 'Status'],
          r.visits.map((v) => ({
            ...row(
              salonDay(new Date(v.starts_at)),
              localTime(v.starts_at),
              v.customer,
              v.team.map((p) => p.service).join(', '),
              [...new Set(v.team.map((p) => p.name))].join(', '),
              v.status.replaceAll('_', ' '),
            ),
            visit: salonDay(new Date(v.starts_at)),
          })),
        ),
      ]
    case 'Products':
      return [
        table(
          'Product movements',
          [
            'Code',
            'Product',
            'Opening',
            'Received',
            'Returns',
            'Adjustments',
            'Sold',
            'Closing',
            'Stock',
          ],
          r.products.map((p) =>
            row(
              p.code,
              p.name,
              p.opening,
              p.received,
              p.returned,
              p.adjusted,
              p.sold,
              p.closing,
              p.closing <= p.low_stock ? 'Low' : 'OK',
            ),
          ),
        ),
      ]
  }
}

// Preserve signed numeric cells. Treat user-entered spreadsheet formulas as text.
export function reportCsv(r: OwnerReport, topic: Topic, monthly: boolean) {
  function escape(cell: Cell) {
    if (cell === null) return ''
    if (typeof cell === 'number') return String(cell)
    if (typeof cell === 'object') return (cell.cents / 100).toFixed(2)
    const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(cell) ? "'" + cell : cell
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const rows: Cell[][] = [
    [appName, topic, monthly ? 'Monthly' : 'Daily', r.start, r.end, 'Asia/Colombo', 'LKR'],
  ]
  for (const section of reportTables(r, topic, monthly)) {
    rows.push([], [section.title], section.columns, ...section.rows.map((x) => x.cells))
  }
  return '\ufeff' + rows.map((cells) => cells.map(escape).join(',')).join('\r\n') + '\r\n'
}
