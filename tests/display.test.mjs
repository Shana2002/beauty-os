import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bookingOptions,
  expenseTotals,
  maskMobile,
  statusOf,
  dateLabel,
} from '../packages/shared/src/index.ts'

test('directory masks international and local mobiles and handles missing values', () => {
  assert.equal(maskMobile('+94771234021'), '077 ••• 4021')
  assert.equal(maskMobile('077 123 4021'), '077 ••• 4021')
  assert.equal(maskMobile(''), '—')
  assert.equal(dateLabel('2026-12-12', 'weekday'), 'Saturday, 12 December')
})

test('posted payment takes precedence over an open bill or completed service', () => {
  const completed = { status: 'completed' }
  assert.equal(statusOf(completed), 'Ready to bill')
  assert.equal(statusOf({ ...completed, bill_id: 'a' }), 'Open bill')
  assert.equal(statusOf({ ...completed, bill_id: 'a', receipt: 7 }), 'Paid')
})

test('expense breakdown excludes reversals and preserves cents', () => {
  assert.deepEqual(
    expenseTotals([
      { source: 'drawer', amount_cents: 12001 },
      { source: 'bank', amount_cents: 10000 },
      { source: 'drawer', amount_cents: 100, reversal_reason: 'duplicate' },
    ]),
    { cash: 12001, bank: 10000, total: 22001 },
  )
})

const services = [
  { id: 'wash', duration_min: 30 },
  { id: 'cut', duration_min: 15 },
]
const booking = {
  start: '09:30',
  lines: [
    { item_id: 'wash', employee_id: 'a' },
    { item_id: 'cut', employee_id: 'b' },
  ],
}
const day = {
  roster: [
    { id: 'a', name: 'Sam', start: '09:00', end: '11:00' },
    { id: 'b', name: 'Sam', start: '09:30', end: '11:00' },
  ],
  visits: [
    {
      id: 'x',
      status: 'booked',
      starts_at: '2026-12-12T04:30:00Z',
      lines: [
        { employee_id: 'a', minutes: 30 },
        { employee_id: 'b', minutes: 15 },
      ],
    },
  ],
  blocks: [
    {
      employee_id: 'b',
      employee: 'Sam',
      start: '2026-12-12T09:30:00+05:30',
      end: '2026-12-12T09:45:00+05:30',
    },
  ],
}
test('time suggestions check sequential performers, shifts, time off and touching intervals', () => {
  const result = bookingOptions(day, services, booking)
  assert.deepEqual(result, {
    slots: ['09:15', '09:30'],
    available: true,
    duration: 45,
    end: '10:15',
  })
  assert.equal(bookingOptions(day, services, { ...booking, start: '09:31' }).available, false)
  assert.equal(bookingOptions(day, services, { ...booking, start: '10:30' }).available, false)
  assert.equal(bookingOptions(day, services, { ...booking, lines: [] }), null)
  assert.equal(bookingOptions(day, services, { ...booking, start: '25:30' }).available, false)
})
test('rescheduling excludes the original visit and cancelled visits free the slot', () => {
  const input = { ...booking, start: '10:00' }
  assert.equal(bookingOptions(day, services, input).available, false)
  assert.equal(bookingOptions(day, services, { ...input, id: 'x' }).available, true)
  for (const status of ['cancelled', 'no_show']) {
    assert.equal(
      bookingOptions({ ...day, visits: [{ ...day.visits[0], status }] }, services, input).available,
      true,
    )
  }
})
