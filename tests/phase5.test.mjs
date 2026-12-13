import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  paymentStatus,
  receipt,
  remainingLines,
  settings,
  statusOf,
  transferInput,
  post,
} from '../packages/shared/src/index.ts'

const id = randomUUID()
const cash = {
  id: randomUUID(),
  number: 7,
  cashier: 'Anu',
  posted_at: '2026-12-13T04:00:00Z',
  lines: [
    {
      id,
      name: 'Hair oil',
      provider_name: null,
      reason: null,
      quantity: 2,
      unit_cents: 180000,
      list_cents: 180000,
    },
  ],
  total_cents: 360000,
  tendered_cents: 400000,
  change_cents: 40000,
}
test('cash history stays readable while an older project waits for the transfer migration', () => {
  assert.equal(
    settings.parse({ today: '2026-12-13', limit_cents: 0, categories: [] }).transfers_enabled,
    false,
  )
  const bill = receipt.parse(cash)
  assert.equal(paymentStatus(bill), 'Paid')
  assert.equal(bill.method, 'cash')
  assert.equal(bill.paid_at, cash.posted_at)
  assert.throws(() => receipt.parse({ ...cash, tendered_cents: null }))
})
test('staff must report the full amount, a reference and a valid Colombo time', () => {
  assert.deepEqual(transferInput(390000, 390000, ' FT 101 ', '09:30'), {
    transfer: { amount_cents: 390000, reference: 'FT 101', time: '09:30' },
  })
  for (const amount of [null, 390001, 389999])
    assert.equal(transferInput(390000, amount, 'FT 101', '09:30'), null)
  for (const time of ['24:00', '09:60', '5:00', ''])
    assert.equal(transferInput(390000, 390000, 'FT 101', time), null)
  assert.equal(transferInput(390000, 390000, '  ', '23:59'), null)
})
test('issued transfers have no receipt or editable open bill while outstanding', async () => {
  const bill = receipt.parse({
    ...cash,
    status: 'pending',
    method: 'bank',
    paid_at: null,
    tendered_cents: null,
    change_cents: null,
    outstanding_cents: 360000,
    credits: [],
    transfer: {
      id: randomUUID(),
      reference: 'FT 101',
      amount_cents: 360000,
      reported_at: cash.posted_at,
      rejection: null,
      reviewer: null,
      decided_at: null,
      bank_entry: null,
    },
  })
  assert.equal(paymentStatus(bill), 'Awaiting verification')
  for (const outstanding of ['pending', 'rejected']) {
    assert.equal(
      statusOf({ bill_id: id, receipt: null, outstanding }),
      paymentStatus({ ...bill, status: outstanding }),
    )
  }
  const request = {
    op: 'replace_payment',
    key: randomUUID(),
    payload: {
      invoice_id: cash.id,
      transfer_id: randomUUID(),
      session_id: randomUUID(),
      ...transferInput(360000, 360000, 'FT 101', '09:30'),
    },
  }
  const client = {
    rpc(name, args) {
      assert.equal(name, 'posting_result')
      assert.equal(args.operation, request.op)
      assert.equal(args.request_key, request.key)
      assert.deepEqual(args.payload, request.payload)
      return { abortSignal: async () => ({ data: bill }) }
    },
  }
  assert.deepEqual(await post(client, request, true), bill)
})
test('credits consume original quantities independently of restocking and payout', () => {
  const bill = receipt.parse(cash)
  const credit = {
    amount_cents: 180000,
    source: null,
    lines: [{ line_id: id, quantity: 1, returned: 0 }],
  }
  bill.credits.push(credit)
  assert.equal(paymentStatus(bill), 'Payout due')
  assert.equal(remainingLines(bill)[0].quantity, 1)
  credit.source = 'bank'
  assert.equal(paymentStatus(bill), 'Partly refunded')
  bill.credits.push({ ...credit, source: 'drawer' })
  assert.equal(paymentStatus(bill), 'Refunded')
  assert.deepEqual(remainingLines(bill), [])
})
