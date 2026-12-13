import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  movementRows,
  countReview,
  drawerStatus,
  cashOverview,
  postCash,
  CashRejected,
} from '../packages/shared/src/index.ts'

const moves = { payments: 2400000, expenses: -250000, refunds: 0, reversals: 0, deposits: -2000000 }
const session = {
  id: randomUUID(),
  business_date: '2026-12-13',
  opened_by: 'Staff',
  opened_at: '2026-12-13T04:00:00Z',
  opening_cents: 500000,
  expected_cents: 650000,
  revision: 3,
  closed_at: null,
  closed_by: null,
  accepted_cents: null,
  counting: true,
  count: null,
  moves,
}
test('staff and admin reconcile signed movements with separate cash and bank balances', () => {
  const bank = {
    payments: 800000,
    expenses: -100000,
    refunds: 0,
    reversals: 0,
    deposits: 2000000,
    opening: 2000000,
    balance: 4700000,
  }
  const status = {
    session,
    opening_key: randomUUID(),
    previous_close_cents: 500000,
    closed_today: false,
    bank,
  }
  assert.equal('bank' in drawerStatus.parse(status), false)
  const overview = cashOverview.parse({
    ...status,
    day: session.business_date,
    today: session.business_date,
    in_transit_cents: 0,
    deposits: [],
  })
  assert.equal(
    movementRows(moves).reduce((n, [, v]) => n + v, session.opening_cents),
    session.expected_cents,
  )
  assert.equal(
    movementRows(bank, true).reduce((n, [, v]) => n + v, bank.opening),
    overview.bank.balance,
  )
  assert.equal(movementRows({ ...moves, refunds: -2000, reversals: 3000 }).length, 5)
})
test('a count can match immediately, while either variance needs a recount and explanation', () => {
  assert.equal(countReview(session), null)
  for (const diff of [-20000, 0, 5000]) {
    const count = { counted_cents: session.expected_cents + diff, attempt: 1 }
    assert.deepEqual(countReview({ ...session, count }), {
      difference: diff,
      needsRecount: diff !== 0,
    })
    assert.equal(
      countReview({ ...session, count: { ...count, attempt: 2, explanation: ' ' } }).needsRecount,
      diff !== 0,
    )
    assert.equal(
      countReview({ ...session, count: { ...count, attempt: 2, explanation: 'Counted twice' } })
        .needsRecount,
      false,
    )
  }
})
test('a deposit retry preserves its original key and a stale count is a definitive rejection', async () => {
  const request = {
    op: 'dispatch_deposit',
    key: randomUUID(),
    payload: { session_id: session.id, amount_cents: 2000000, slip: 'DEP-02' },
  }
  const calls = []
  const id = randomUUID()
  const results = [
    { error: { code: '', message: 'network' } },
    { data: id },
    { error: { code: 'P0001', message: 'Count changed.' } },
  ]
  const client = {
    rpc(op, args) {
      calls.push([op, args])
      return { abortSignal: async () => results.shift() }
    },
  }
  await assert.rejects(postCash(client, request), (e) => !(e instanceof CashRejected))
  assert.equal(await postCash(client, request), id)
  assert.deepEqual(calls[0], calls[1])
  assert.equal(calls[1][1].request_key, request.key)
  await assert.rejects(
    postCash(client, {
      op: 'close_drawer',
      key: randomUUID(),
      payload: { session_id: session.id, count_id: randomUUID(), approve_variance: false },
    }),
    CashRejected,
  )
})
