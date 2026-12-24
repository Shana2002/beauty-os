import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { archiveReceipts, verifyReceipts } from '../scripts/receipts.mjs'
import {
  bookVisit,
  salonDay,
  ownerReport,
  reportTotals,
  reportTables,
  reportCsv,
  topics,
} from '../packages/shared/src/index.ts'

const day = '2024-01-31'
const bill = {
  id: 'i',
  number: 45,
  cashier: 'Owner',
  customer: '  =1+1',
  issued: day,
  amount: 3200000,
  status: 'Cash',
  reference: null,
}
const line = {
  id: 'i',
  number: 45,
  cashier: 'Owner',
  name: 'Cut, "short"',
  category: 'Hair',
  provider: 'a',
  provider_name: 'Ann',
  quantity: 1,
  price: 2400000,
  list: 2400000,
  reason: null,
  credit: false,
  posted: day,
}
const move = {
  id: 'm',
  posted: day,
  amount: 3200000,
  account: 'drawer',
  actor: 'Owner',
  bill: 'i',
  number: 45,
  cashier: 'Owner',
  statement: null,
  reference: null,
  expense: null,
  category: null,
  recorded_by: null,
  attached: false,
  kind: 'Payment',
}
const data = ownerReport.parse({
  start: day,
  end: day,
  as_of: day,
  bills: [bill, { ...bill, id: 'j', number: 46, amount: 390000, status: 'Pending' }],
  lines: [
    line,
    { ...line, provider: 'b', provider_name: 'Bea', price: 800000 },
    { ...line, id: 'j', number: 46, provider: null, provider_name: null, price: 390000 },
  ],
  moves: [
    move,
    {
      ...move,
      id: 'e',
      expense: 'e',
      bill: null,
      amount: -350000,
      category: 'Supplies',
      recorded_by: 'Owner',
      kind: 'Expense',
    },
  ],
  visits: [
    {
      id: 'v',
      customer: 'Visitor',
      starts_at: '2024-01-30T18:30:00Z',
      status: 'completed',
      team: [
        { id: 'a', name: 'Ann', service: 'Cut' },
        { id: 'a', name: 'Ann', service: 'Wash' },
        { id: 'b', name: 'Bea', service: 'Nails' },
      ],
    },
  ],
  trend: [{ day, net: 3590000 }],
  prior_spend: 3000,
  drawers: [],
  bank_opening: null,
  transit: [],
  products: [],
})

test('Report keeps unpaid sales, credits and later payouts separate', () => {
  const t = reportTotals(data)
  assert.equal(t.net, 3590000)
  assert.equal(t.remaining, 2850000)
  assert.equal(t.outstanding, 390000)
  assert.equal(t.average, 1795000)
  const credit = reportTotals({
    ...data,
    lines: [...data.lines, { ...line, credit: true, quantity: -1 }],
  })
  assert.equal(credit.net, 1190000)
  assert.equal(credit.collected, t.collected)
  const refund = reportTotals({
    ...data,
    moves: [...data.moves, { ...move, kind: 'Refund', account: 'bank', amount: -800000 }],
  })
  assert.equal(refund.net, t.net)
  assert.equal(refund.bankRefund, 800000)
  assert.equal(refund.collected, 2400000)
})

test('Each performer gets their service lines and a shared visit only once', () => {
  const [performance] = reportTables(data, 'Employees', false)
  assert.deepEqual(
    performance.rows.map((r) => r.cells),
    [
      ['Ann', 1, { cents: 2400000 }, 1, 1, 0, 0, '100%'],
      ['Bea', 1, { cents: 800000 }, 1, 1, 0, 0, '100%'],
    ],
  )
})

test('CSV uses the selected tables and quotes spreadsheet input', () => {
  for (const topic of topics) {
    for (const monthly of [false, true]) {
      const csv = reportCsv(data, topic, monthly)
      assert.ok(csv.startsWith(`\ufeff"BeautyOS","${topic}",`))
      assert.ok(csv.includes(monthly ? '"Monthly"' : '"Daily"'))
      for (const table of reportTables(data, topic, monthly))
        assert.ok(csv.includes('"' + table.title + '"'))
    }
  }
  assert.equal(reportTables(data, 'Summary', false)[0].rows[3].cells[1].cents, 0)
  const sales = reportCsv(data, 'Sales', false)
  assert.ok(sales.includes('"Cut, ""short"""'))
  assert.ok(sales.includes("'  =1+1"))
  assert.ok(!sales.includes('Supplies'))
  assert.ok(!sales.includes('Daily net sales'))
  assert.ok(reportCsv(data, 'Summary', false).includes('"Collections less expenses",28500.00'))
})

test('Booking retries only a rolled back deadlock using the identical request', async () => {
  const calls = []
  const client = {
    rpc: async (op, args) => {
      calls.push([op, args])
      return { error: { code: calls.length === 1 ? '40P01' : '23P01' } }
    },
  }
  await assert.rejects(
    bookVisit(client, 'one', {
      day: salonDay(),
      start: '10:00',
      customer_id: 'a',
      lines: [{}],
    }),
    { code: '23P01' },
  )
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
})

test('Private archive follows folders and pages, rejects corruption and never overwrites', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flash-archive-'))
  try {
    const archive = join(dir, 'copy')
    const bucket = {
      list: async (prefix, { offset }) => ({
        data: !prefix
          ? [{ name: 'folder', id: null }]
          : Array.from({ length: offset ? 1 : 100 }, (_, i) => ({
              id: 'id',
              name: String(offset + i),
            })),
      }),
      download: async (name) => ({ data: new Blob([name]) }),
    }
    assert.equal(await archiveReceipts(bucket, archive), 101)
    assert.equal(verifyReceipts(archive)[100].name, 'folder/100')
    await assert.rejects(archiveReceipts(bucket, archive), { code: 'EEXIST' })
    writeFileSync(join(archive, '0.bin'), 'changed')
    assert.throws(() => verifyReceipts(archive), /checksum/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
