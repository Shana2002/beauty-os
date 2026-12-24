import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { billVersion, sampleCatalog, salonDay, shiftDay } from '../packages/shared/src/index.ts'
import { device } from '../apps/staff/device.ts'
import { emptyLedger, expired, localId, syncStatus } from '../apps/staff/offline.ts'
import { StaffWork } from '../apps/staff/sync.ts'

const today = salonDay()
const auth = randomUUID()
const session = randomUUID()
const actor = randomUUID()
const [service, product] = sampleCatalog.map((item) => ({
  ...item,
  id: randomUUID(),
  revision: 1,
  active: true,
  units: item.kind === 'service' ? null : 2,
}))
const lines = [{ item: product, provider: null, quantity: 1 }]
const invoice = (items = lines, customer) => ({
  op: 'issue_invoice',
  key: randomUUID(),
  payload: { bill: billVersion(items, session, randomUUID(), customer), tendered_cents: 200000 },
})
const cost = (source = 'drawer') => ({
  op: 'record_expense',
  key: randomUUID(),
  payload: {
    source,
    session_id: source === 'drawer' ? session : null,
    category_id: randomUUID(),
    amount_cents: 25000,
    note: 'test',
    evidence: null,
    paid_on: today,
  },
})
const profile = () => ({
  op: 'customer',
  key: randomUUID(),
  form: {
    name: 'Test Customer',
    mobile: '0771234567',
    marketing: false,
    allow_shared: false,
    birthday: null,
  },
})
const booking = (customer_id) => ({
  op: 'booking',
  key: randomUUID(),
  name: 'Test Customer',
  form: {
    day: today,
    start: '10:00',
    customer_id,
    lines: [{ item_id: service.id, employee_id: actor }],
  },
})
function issued(bill) {
  return {
    id: bill.version,
    cashier: 'Staff',
    number: 23,
    total_cents: 180000,
    posted_at: new Date().toISOString(),
    tendered_cents: 200000,
    change_cents: 20000,
    lines: bill.lines.map((l) => ({ ...l, id: randomUUID(), name: 'Test', provider_name: null })),
  }
}
function fixture(
  fn = () => {
    throw Error('offline')
  },
) {
  const sql = new DatabaseSync(':memory:')
  const db = {
    execSync: (q) => sql.exec(q),
    runSync: (q, ...args) => sql.prepare(q).run(...args),
    getFirstSync: (q, ...args) => sql.prepare(q).get(...args),
    withTransactionSync(task) {
      sql.exec('BEGIN')
      try {
        task()
        sql.exec('COMMIT')
      } catch (e) {
        sql.exec('ROLLBACK')
        throw e
      }
    },
  }
  const store = device(db, auth)
  const state = emptyLedger()
  state.base.catalog = { items: [service, product], providers: [{ id: actor, name: 'Staff' }] }
  state.base.days[today] = {
    roster: [{ id: actor, name: 'Staff', start: '08:00', end: '18:00', custom: false }],
    visits: [],
    blocks: [],
  }
  state.base.drawer = {
    closed_today: false,
    session: {
      id: session,
      counting: false,
      business_date: today,
      expected_cents: 500000,
      moves: { expenses: 0, payments: 0 },
    },
  }
  state.base.policy = { today, transfers_enabled: true, categories: [] }
  store.save(state)
  const client = {
    rpc(op, args) {
      const result = fn(op, args)
      return { ...result, abortSignal: async () => result }
    },
  }
  const reopen = () => {
    const w = new StaffWork(client, auth, store)
    // Server snapshot reads are separate from the write acknowledgements under test.
    w.refresh = async () => {}
    return w
  }
  return { store, db, client, reopen, work: reopen(), sql }
}
test('mobile inactivity expires at twelve hours, including a clock rollback', () => {
  const last = Date.now()
  assert.equal(expired(last, last + 43200000 - 1), false)
  assert.equal(expired(last, last + 43200000), true)
  assert.equal(expired(last, last - 1), true)
})
test('draft survives reopening and becomes exactly one queued sale in the same SQLite transaction', async () => {
  const { work, store, db, reopen, sql } = fixture()
  work.draft({ lines })
  const next = reopen()
  assert.deepEqual(next.state.draft.lines, lines)
  sql.exec("CREATE TRIGGER full BEFORE INSERT ON work BEGIN SELECT RAISE(ABORT,'full'); END")
  await assert.rejects(next.submit(invoice()), /Could not save/)
  assert.deepEqual(store.read().draft.lines, lines)
  assert.equal(store.read().queue.length, 0)
  sql.exec('DROP TRIGGER full')
  await next.submit(invoice())
  await next.submit(cost())
  await next.submit(cost('bank'))
  const transfer = invoice()
  transfer.payload = {
    bill: transfer.payload.bill,
    transfer: { amount_cents: 180000, reference: 'Bank', time: '10:00' },
  }
  await next.submit(transfer)
  const after = reopen()
  assert.equal(after.state.queue.length, 4)
  assert.deepEqual(after.state.draft.lines, [])
  assert.equal(after.view.drawer.session.expected_cents, 655000)
  assert.equal(after.view.catalog.items[1].units, 0)
  await assert.rejects(after.submit(invoice()), /stock/)
  assert.equal(device(db, 'someone else').read().queue.length, 0)
})
test('lost acknowledgement followed by a restart looks up the payment and never charges twice', async () => {
  const request = invoice()
  let posted
  const calls = []
  const { work, reopen } = fixture((op, args) => {
    calls.push([op, args.request_key])
    if (op === 'posting_result') return { data: posted ?? null }
    posted = issued(args.payload.bill)
    return { error: { code: '' } }
  })
  work.connect(true)
  await work.submit(request)
  assert.equal(work.online, false)
  assert.equal(work.state.queue.length, 1)
  work.stop()
  const next = reopen()
  next.connect(true)
  await Promise.all([next.sync(), next.sync()])
  assert.deepEqual(
    calls,
    ['posting_result', 'issue_invoice', 'posting_result'].map((op) => [op, request.key]),
  )
  assert.equal(next.view.drawer.session.expected_cents, 680000)
  assert.equal(next.view.sales[0].number, 23)
  assert.equal(reopen().state.queue.length, 0)
})
test('offline customer through booked visit, service and invoice maps server IDs and revisions in order', async () => {
  const customer = randomUUID(),
    visit = randomUUID(),
    bill = randomUUID()
  const calls = []
  const { work, reopen } = fixture((op, args) => {
    calls.push([op, args])
    if (op === 'save_customer') return { data: customer }
    if (op === 'book_visit') return { data: visit }
    if (op === 'visit_action') return { data: args.change.action === 'create_bill' ? bill : visit }
    if (op === 'posting_result') return { data: null }
    return { data: issued(args.payload.bill) }
  })
  const person = profile()
  await work.submit(person)
  const customer_id = localId(person.key)
  const slot = booking(customer_id)
  await work.submit(slot)
  await assert.rejects(work.submit(booking(customer_id)), /available time/)
  for (const action of ['checked_in', 'in_service', 'completed', 'create_bill']) {
    const row = work.view.days[today].visits[0]
    await work.submit({ op: 'status', key: randomUUID(), action, row })
  }
  const row = work.view.days[today].visits[0]
  const pay = invoice([{ item: service, provider: actor, quantity: 1 }], {
    customer_id,
    appointment_id: row.id,
    bill_id: row.bill_id,
  })
  await work.submit(pay)
  assert.equal(syncStatus(work.state).get(row.id), 'payment')
  await assert.rejects(work.submit({ ...pay, key: randomUUID() }), /already exists/)
  const next = reopen()
  next.connect(true)
  await next.sync()
  assert.equal(next.state.queue.length, 0)
  assert.equal(calls[1][1].visit.customer_id, customer)
  assert.deepEqual(
    calls.slice(2, 6).map(([, args]) => [args.change.id, args.change.revision]),
    [1, 2, 3, 4].map((n) => [visit, n]),
  )
  assert.deepEqual(calls.at(-1)[1].payload.bill, {
    ...pay.payload.bill,
    customer_id: customer,
    appointment_id: visit,
    bill_id: bill,
  })
  assert.equal(next.view.days[today].visits[0].receipt, 23)
})
test('a booking conflict blocks dependent changes, preserves them after restart and lets unrelated work sync', async () => {
  const calls = []
  const { work, reopen } = fixture((op) => {
    calls.push(op)
    if (op === 'book_visit') return { error: { code: '23P01' } }
    return { data: randomUUID() }
  })
  const slot = booking(randomUUID())
  await work.submit(slot)
  await work.submit({
    op: 'status',
    key: randomUUID(),
    action: 'checked_in',
    row: work.view.days[today].visits[0],
  })
  await work.submit(profile())
  work.connect(true)
  await work.sync()
  assert.deepEqual(calls, ['book_visit', 'save_customer'])
  const next = reopen()
  assert.equal(next.state.queue.length, 2)
  assert.match(next.state.queue[0].error, /already booked/)
  const row = next.view.days[today].visits[0]
  assert.equal(syncStatus(next.state).get(row.id), 'review')
  await assert.rejects(
    next.submit({ op: 'status', key: randomUUID(), row, action: 'in_service' }),
    /linked entry/,
  )
  next.connect(true)
  await next.sync()
  assert.equal(calls.length, 2)
  next.resolve(
    slot.key,
    next.state.queue.map((e) => e.change.key),
  )
  assert.equal(reopen().state.queue.length, 0)
  assert.equal(reopen().state.recent[0].resolved, true)
})
test('a late drawer response cannot overwrite a queued payment or a newer balance', async () => {
  const { work, client, reopen } = fixture()
  const drawer = {
    opening_key: randomUUID(),
    previous_close_cents: null,
    closed_today: false,
    session: {
      ...work.view.drawer.session,
      opened_by: 'Staff',
      opened_at: new Date().toISOString(),
      opening_cents: 500000,
      revision: 1,
      closed_at: null,
      closed_by: null,
      accepted_cents: null,
      count: null,
      moves: { payments: 0, expenses: 0, reversals: 0, refunds: 0, deposits: 0 },
    },
  }
  const reads = []
  client.rpc = () => new Promise((resolve) => reads.push(resolve))
  work.connect(true)
  const old = work.refreshDrawer()
  const fresh = work.refreshDrawer()
  reads[1]({ data: drawer })
  await fresh
  reads[0]({ data: { ...drawer, session: null } })
  await old
  assert.equal(work.view.drawer.session.expected_cents, 500000)
  const interrupted = work.refreshDrawer()
  work.connect(false)
  await work.submit(invoice())
  reads[2]({ data: { ...drawer, session: { ...drawer.session, expected_cents: 680000 } } })
  await interrupted
  assert.equal(work.drawerVerified, false)
  assert.equal(reopen().view.drawer.session.expected_cents, 680000)
})

test('drawer accounting requires the known open session for today', async () => {
  for (const patch of [
    { counting: true },
    { business_date: shiftDay(today, -1) },
    { id: randomUUID() },
  ]) {
    const { work } = fixture()
    Object.assign(work.state.base.drawer.session, patch)
    await assert.rejects(work.submit(invoice()), /open drawer/)
    await assert.rejects(work.submit(cost()), /open drawer/)
    assert.equal(work.state.queue.length, 0)
  }
})
function expenseFixture() {
  return fixture((op, args) =>
    op === 'posting_result'
      ? { data: null }
      : {
          data: {
            ...args.payload,
            id: randomUUID(),
            actor: 'Staff',
            category: 'Food',
            reviewed_by: null,
            reversal_reason: null,
          },
        },
  )
}

test('receipt bytes stay private until the attached expense is acknowledged', async () => {
  const expense = cost()
  expense.payload.evidence = auth + '/' + expense.key
  const { work, reopen, client, store, db } = expenseFixture()
  const bytes = new Uint8Array([1, 2, 3])
  await work.submit(expense, { bytes: bytes.buffer, type: 'image/png' })
  assert.equal(device(db, 'another account').bytes(expense.key), undefined)
  const sent = []
  client.storage = {
    from: () => ({
      upload: async (path, data) => {
        sent.push([path, new Uint8Array(data)])
        return { error: { status: 409 } }
      },
    }),
  }
  const next = reopen()
  next.connect(true)
  await next.sync()
  assert.deepEqual(sent, [[expense.payload.evidence, bytes]])
  assert.equal(next.state.queue.length, 0)
  assert.equal(store.bytes(expense.key), undefined)
  assert.equal(next.view.drawer.session.expected_cents, 475000)
})

test('a bill photo survives an offline restart and uploads as JPEG without its preview', async () => {
  const expense = cost('bank')
  expense.payload.evidence = auth + '/' + expense.key
  const photo = {
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer,
    type: 'image/jpeg',
    name: 'Bill photo.jpg',
    preview: 'data:image/jpeg;base64,/9j/2Q==',
  }
  const { work, reopen, store, client } = expenseFixture()
  await work.submit(expense, photo)
  const next = reopen()
  assert.equal(next.state.queue[0].mime, 'image/jpeg')
  assert.ok(!JSON.stringify(next.state).includes(photo.preview))
  const uploads = []
  client.storage = {
    from: (bucket) => ({
      upload: async (path, data, options) => {
        uploads.push({ bucket, path, data, options })
        return { error: null }
      },
    }),
  }
  next.connect(true)
  await next.sync()
  assert.deepEqual(uploads, [
    {
      bucket: 'receipts',
      path: expense.payload.evidence,
      data: photo.bytes,
      options: { contentType: 'image/jpeg' },
    },
  ])
  assert.equal(next.state.queue.length, 0)
  assert.equal(next.view.costs[0].evidence, expense.payload.evidence)
  assert.equal(store.bytes(expense.key), undefined)
})
