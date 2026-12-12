import test from 'node:test'
import assert from 'node:assert/strict'
import {
  suggestBirthday,
  validBirthday,
  customerForm,
  customerPayload,
  mobileNumber,
  nextBirthday,
  salonDay,
  billVersion,
} from '../packages/shared/src/index.ts'
const today = '2026-12-13'
test('NIC suggestions preserve leap slots, legacy century, leading zeroes and offsets', () => {
  for (const [nic, expected] of [
    ['200006000000', '2000-02-29'],
    ['199906000000', null],
    ['199956100000', '1999-03-01'],
    ['995610000v', '1999-03-01'],
    ['990600000X', null],
    ['000010000x', '1900-01-01'],
    ['200086600000', '2000-12-31'],
    ['202600100000', '2026-01-01'],
    ...[
      '',
      '200000000000',
      '200036700000',
      '199950000000',
      '202686700000',
      '203000100000',
      '990010000A',
      '000000100000',
    ].map((n) => [n, null]),
  ])
    assert.equal(suggestBirthday(nic, today), expected)
  assert.equal(validBirthday('2026-02-29', today), false)
  assert.equal(nextBirthday('2000-02-29', today), '2028-02-29')
  assert.equal(nextBirthday('2000-12-13', today), today)
  assert.equal(nextBirthday(null), null)
  assert.equal(salonDay(new Date('2026-12-12T18:30:00Z')), today)
})
test('skip, correction and confirmation transmit only the selected profile fields', () => {
  for (const phone of ['077 123 4567', '+94 77 123 4567', '94771234567', '771234567'])
    assert.equal(mobileNumber(phone), '+94771234567')
  for (const phone of ['', '0112345678', '071234', '+940771234567', '077abc1234567'])
    assert.equal(mobileNumber(phone), null)
  const form = { ...customerForm(), name: 'Maya', mobile: '0771234567', nic: '199956100000' }
  assert.deepEqual(customerPayload(form), {
    name: 'Maya',
    mobile: '+94771234567',
    birthday: null,
    marketing: false,
    allow_shared: false,
  })
  const corrected = customerPayload({ ...form, birthday: '1999-03-02' })
  assert.equal(corrected.birthday, '1999-03-02')
  assert.equal(JSON.stringify(corrected).includes(form.nic), false)
  assert.throws(() => customerPayload({ ...form, birthday: '1999-02-29' }))
  assert.throws(() => customerPayload({ ...form, name: ' ' }))
  const bill = billVersion([], 'drawer', 'version', {
    customer_id: 'customer',
    name: 'Maya',
    appointment_id: 'visit',
    bill_id: 'bill',
  })
  assert.equal(bill.appointment_id, 'visit')
  assert.equal(bill.customer_id, 'customer')
  assert.equal(bill.name, undefined)
  assert.equal(billVersion([], 'drawer', 'version').customer_id, undefined)
})
