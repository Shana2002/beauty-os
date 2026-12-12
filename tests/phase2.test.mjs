import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  addItem,
  catalogSnapshot,
  draftTotal,
  findItems,
  formatLkr,
  importRows,
  lineIssue,
  parseLkr,
  sampleCatalog,
} from '../packages/shared/src/index.ts'

const provider = randomUUID()
const catalog = catalogSnapshot.parse({
  items: sampleCatalog.map((row) => ({
    ...row,
    id: randomUUID(),
    active: true,
    revision: 1,
    units: row.kind === 'product' ? 2 : null,
  })),
  providers: [{ id: provider, name: 'Stylist' }],
})
const [wash, oil] = catalog.items

test('LKR input uses exact cents and rejects incomplete amounts and unsafe totals', () => {
  assert.equal(parseLkr(' 1,800.05 '), 180005)
  assert.equal(parseLkr('0'), 0)
  assert.equal(parseLkr('20.5'), 2050)
  for (const value of ['', '-1', '10.123', '.', '1,80', '1e4', '90071992547410'])
    assert.equal(parseLkr(value), null)
  assert.equal(
    draftTotal([{ item: { ...oil, price_cents: 99999999999 }, quantity: 1000000, provider: null }]),
    null,
  )
})

test('import normalizes codes, strips activation and inventory and validates services', () => {
  const [row] = importRows.parse([{ ...oil, code: ' prd-oil ', opening_units: 123 }])
  assert.deepEqual(row, sampleCatalog[1])
  assert.equal(importRows.safeParse([row, { ...row, code: 'prd-oil' }]).success, false)
  for (const duration_min of [null, 0, 1.2, undefined])
    assert.equal(importRows.safeParse([{ ...wash, duration_min }]).success, false)
  assert.equal(importRows.safeParse([{ ...oil, price_cents: 123.4 }]).success, false)
})

test('quick search matches code, name and category across multiple words', () => {
  assert.deepEqual(findItems(catalog.items, 'PRD care'), [oil])
  assert.deepEqual(findItems(catalog.items, ' blow  WASH '), [wash])
  assert.deepEqual(findItems(catalog.items, '  '), catalog.items)
})

test('walk-in edits preserve the original quote, inventory and prior draft', () => {
  const original = structuredClone(catalog)
  const service = addItem([], wash, provider)
  const lines = addItem(service, oil, provider)
  assert.equal(lines[0].provider, provider)
  assert.equal(lines[1].provider, null)
  assert.equal(formatLkr(draftTotal(lines)), 'LKR 3,600')
  const more = addItem(lines, oil, provider)
  assert.equal(more.length, 2)
  assert.equal(more[1].quantity, 2)
  assert.equal(draftTotal(more), 540000)
  assert.equal(addItem(more, oil, provider), more)
  assert.equal(lines[1].quantity, 1)
  assert.equal(service.length, 1)
  assert.equal(draftTotal([]), 0)
  assert.deepEqual(catalog, original)
})

test('unavailable providers, stock and changed prices are flagged on refresh', () => {
  const [service, product] = addItem(addItem([], wash, provider), oil, provider)
  assert.equal(lineIssue(service, catalog), null)
  assert.match(lineIssue({ ...service, provider: randomUUID() }, catalog), /provider/)
  for (const [fields, issue] of [
    [{ units: 0 }, /stock/],
    [{ active: false }, /available/],
    [{ price_cents: 190000 }, /Price/],
  ]) {
    const updated = { ...oil, ...fields }
    assert.match(lineIssue(product, { ...catalog, items: [updated] }), issue)
    if (!updated.units || !updated.active) assert.deepEqual(addItem([], updated, provider), [])
  }
  assert.deepEqual(addItem([], wash, ''), [])
})
