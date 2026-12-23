import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  adjustPrice,
  addItem,
  billVersion,
  draftTotal,
  sampleCatalog,
  post,
  PostingRejected,
  ConnectionError,
  readAccess,
} from '../packages/shared/src/index.ts'

const actor = randomUUID()
const [wash, oil] = sampleCatalog.map((item) => ({
  ...item,
  id: randomUUID(),
  active: true,
  revision: 1,
  units: item.kind === 'product' ? 12 : null,
}))
const draft = addItem(addItem([], wash, actor), oil)
const adjusted = [adjustPrice(draft[0], '2,100', ' Extra styling time '), draft[1]]
const request = {
  op: 'issue_invoice',
  key: randomUUID(),
  payload: {
    bill: billVersion(adjusted, randomUUID(), randomUUID()),
    tendered_cents: 400000,
  },
}

test('each walk-in service needs its own employee, including repeats of the same service', () => {
  const colleague = randomUUID()
  assert.equal(addItem(draft, wash), draft)
  const lines = addItem(adjusted, wash, colleague)
  const bill = billVersion(lines, randomUUID(), randomUUID())
  assert.deepEqual(
    bill.lines.map((line) => line.provider),
    [actor, null, colleague],
  )
  assert.equal(bill.lines[0].unit_cents, 210000)
  assert.equal(bill.lines[2].unit_cents, 180000)
})

test('walk-in charges preserve list prices and snapshot the service performer', () => {
  assert.equal(draftTotal(draft), 360000)
  assert.equal(draftTotal(adjusted), 390000)
  assert.equal(draftTotal([draft[0]]), 180000)
  assert.equal(draftTotal([draft[1]]), 180000)
  assert.equal(wash.price_cents, 180000)
  assert.deepEqual(request.payload.bill.lines[0], {
    item_id: wash.id,
    provider: actor,
    list_cents: 180000,
    unit_cents: 210000,
    reason: 'Extra styling time',
    quantity: 1,
  })
  assert.throws(() => adjustPrice(draft[0], '2100', '  '))
  assert.throws(() => adjustPrice(draft[0], '2100.005', 'Too precise'))
  assert.equal(adjustPrice(adjusted[0], '1800', '').adjustment, undefined)
  const mixed = addItem([adjusted[0], adjustPrice(draft[1], '1650', 'Sale')], oil, actor)
  assert.equal(draftTotal(mixed), 540000)
  const product = billVersion(mixed, randomUUID(), randomUUID()).lines[1]
  assert.equal(product.quantity, 2)
  assert.equal(product.unit_cents, 165000)
  assert.equal(product.reason, 'Sale')
})

function mock(...results) {
  const calls = []
  return {
    calls,
    rpc(name, args) {
      calls.push(name)
      assert.equal(args.request_key, request.key)
      assert.deepEqual(args.payload, request.payload)
      return { abortSignal: async () => results.shift() }
    },
  }
}
test('a lost payment response resolves through the original key without posting twice', async () => {
  const saved = { number: 8, total_cents: 390000 }
  const client = mock({ error: { code: '', message: 'timeout' } }, { data: saved })
  await assert.rejects(post(client, request, false))
  assert.deepEqual(await post(client, request, true), saved)
  assert.deepEqual(client.calls, ['issue_invoice', 'posting_result'])
})
test('retry posts only after the server confirms there is no result', async () => {
  const client = mock({ data: null }, { error: { code: 'P0001', message: 'Insufficient stock' } })
  await assert.rejects(post(client, request, true), PostingRejected)
  assert.deepEqual(client.calls, ['posting_result', 'issue_invoice'])
  const offline = mock({ error: { code: '' } })
  await assert.rejects(post(offline, request, true))
  assert.deepEqual(offline.calls, ['posting_result'])
})
test('network loss and revoked access are distinguishable during a draft', async () => {
  await assert.rejects(readAccess({ rpc: async () => ({ error: { code: '' } }) }), ConnectionError)
  await assert.rejects(
    readAccess({ rpc: async () => ({ data: null }) }),
    (e) => !(e instanceof ConnectionError),
  )
})
