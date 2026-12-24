import {
  bills,
  changeVisit,
  customers,
  expenseEntry,
  expenses,
  loadCatalog,
  loadDrawer,
  post,
  PostingRejected,
  receipt,
  salonDay,
  saveCustomer,
  schedule,
  settings,
  shiftDay,
  visitError,
  visitHistory,
  type Client,
  type Expense,
  type Receipt,
  type Customer,
} from '@beautyos/shared'
import type { Device } from './device.ts'
import {
  acknowledge,
  enqueue,
  mergeRows,
  project,
  pruneDays,
  related,
  resolveChange,
  type Change,
  type Draft,
  type Entry,
  type Ledger,
  type Snapshot,
} from './offline.ts'

function rejection(error: unknown) {
  if (error instanceof PostingRejected) return error.message
  const code = (error as { code?: string })?.code ?? ''
  if (/^(22|23|P0001|42501|55000|40001)/.test(code)) return visitError(error)
  return undefined
}

async function send(client: Client, storage: Device, ids: Ledger['ids'], entry: Entry) {
  const c = resolveChange(ids, entry.change)
  if (c.op === 'customer') return saveCustomer(client, c.key, c.form)
  if (c.op === 'status') return changeVisit(client, c.key, c.row, c.action)
  if (c.op === 'booking') {
    // A prior booking can be confirmed even after midnight. Only validate dates at entry.
    const response = await client.rpc('book_visit', { request_key: c.key, visit: c.form })
    if (response.error) throw response.error
    return response.data
  }
  if (c.op === 'record_expense' && c.payload.evidence) {
    const bytes = storage.bytes(c.key)
    if (!bytes || !entry.mime)
      throw new PostingRejected('Check the missing receipt before recording this expense.')
    const { error } = await client.storage
      .from('receipts')
      .upload(c.payload.evidence, bytes.slice().buffer, { contentType: entry.mime })
    // A retry after an interrupted upload can find our own immutable auth ID/request ID path.
    const code = error && 'code' in error ? error.code : undefined
    if (
      error &&
      error.status !== 409 &&
      error.statusCode !== '409' &&
      code !== 'Duplicate' &&
      code !== 'ResourceAlreadyExists'
    ) {
      if (['400', '413', '415'].includes(String(error.statusCode ?? error.status)))
        throw new PostingRejected('Receipt rejected. Check the file with an administrator.')
      throw error
    }
  }
  const result = await post(client, c, true)
  return c.op === 'record_expense' ? expenseEntry.parse(result) : receipt.parse(result)
}

export class StaffWork {
  state: Ledger
  view: Snapshot
  online = false
  syncing = false
  warning = ''
  private generation = 0
  private drawerRead = 0
  drawerVerified = false
  private warm = false
  private stopped = false
  private flight?: Promise<void>
  private revision = 0
  private listeners = new Set<() => void>()
  readonly client: Client
  readonly authId: string
  private storage: Device
  constructor(client: Client, authId: string, storage: Device) {
    this.client = client
    this.authId = authId
    this.storage = storage
    this.state = storage.read()
    this.view = project(this.state)
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.revision
  private notify() {
    this.revision++
    this.listeners.forEach((fn) => fn())
  }
  private commit(next: Ledger, options?: Parameters<Device['save']>[1]) {
    if (this.stopped) throw Error('Sign in again.')
    const view = project(next)
    try {
      this.storage.save(next, options)
    } catch {
      this.warning = 'Device storage unavailable. Free space and retry.'
      this.notify()
      throw Error('Could not save to this device. Free space and retry.')
    }
    this.state = next
    this.view = view
    this.notify()
  }
  draft(next: Draft) {
    if (this.stopped) return
    this.storage.draft(next)
    this.state = { ...this.state, draft: next }
    this.notify()
  }
  stop() {
    this.stopped = true
    this.online = false
    this.generation++
  }
  connect(online: boolean) {
    if (this.stopped) return
    if (this.online !== online) {
      this.online = online
      this.drawerVerified = false
      this.warm = online
      this.generation++
      this.notify()
    }
    if (online && this.ready()) void this.sync()
  }
  get financial() {
    return this.state.queue.some(
      ({ change: c }) =>
        c.op === 'record_expense' || c.op === 'issue_invoice' || c.op === 'replace_payment',
    )
  }
  async submit(c: Change, file?: { bytes: ArrayBuffer; type: string }) {
    const next = enqueue(this.state, c, file?.type)
    this.commit(next, file ? { attach: { key: c.key, bytes: file.bytes } } : undefined)
    if (this.financial) this.drawerVerified = false
    this.generation++
    await this.sync()
    return this.state.queue.find((e) => e.change.key === c.key)
  }
  retry(key: string) {
    if (!this.online || this.syncing) return
    this.generation++
    this.commit({
      ...this.state,
      queue: this.state.queue.map((e) => (e.change.key === key ? { ...e, error: undefined } : e)),
    })
    void this.sync()
  }
  resolve(key: string, expected: string[]) {
    const group = related(this.state.queue, key)
    if (
      !this.online ||
      !group[0]?.error ||
      group.map((e) => e.change.key).join() !== expected.join()
    )
      return
    const recent = group.map((e) => ({
      key: e.change.key,
      label: e.label,
      at: e.at,
      resolved: true,
    }))
    this.commit(
      {
        ...this.state,
        queue: this.state.queue.filter((e) => !group.includes(e)),
        recent: [...recent, ...this.state.recent].slice(0, 30),
      },
      { archive: group },
    )
    this.generation++
    void this.refresh()
  }
  sync() {
    if (!this.online || this.stopped) return Promise.resolve()
    if (!this.flight && this.state.queue.length) {
      this.flight = this.drain().finally(() => {
        this.flight = undefined
        this.syncing = false
        this.notify()
      })
    }
    return this.flight ?? Promise.resolve()
  }
  private ready() {
    const queue = this.state.queue
    return queue.find(
      (e) => !e.error && !e.depends.some((k) => queue.some((p) => p.change.key === k)),
    )
  }
  private async drain() {
    this.syncing = true
    this.notify()
    while (this.online && !this.stopped) {
      const entry = this.ready()
      if (!entry) break
      let result: string | Receipt | Expense
      try {
        result = await send(this.client, this.storage, this.state.ids, entry)
        if (!result) throw Error()
      } catch (error) {
        if (this.stopped) return
        const message = rejection(error)
        if (!message) {
          this.connect(false)
          return
        }
        try {
          this.commit({
            ...this.state,
            queue: this.state.queue.map((e) => (e === entry ? { ...e, error: message } : e)),
          })
        } catch {
          return
        }
        continue
      }
      if (this.stopped) return
      this.generation++
      try {
        this.commit(acknowledge(this.state, entry, result), { confirmed: entry.change.key })
      } catch {
        return
      }
    }
    void this.refresh(this.warm)
  }
  // Ignore reads started before a local write. Never fold an unconfirmed server
  // payment into the baseline and then add the same local payment on top.
  private async load(query: () => Promise<Partial<Snapshot>>) {
    if (!this.online || this.stopped) return
    const generation = this.generation
    try {
      const patch = await query()
      if (this.stopped || generation !== this.generation) return
      const base = { ...this.state.base, ...patch }
      if (patch.people) base.people = mergeRows(patch.people, this.state.base.people).slice(0, 500)
      if (patch.days)
        base.days = { ...pruneDays(this.state.base.days, this.state.queue), ...patch.days }
      if (patch.history) base.history = { ...this.state.base.history, ...patch.history }
      if (
        (Object.keys(patch) as (keyof Snapshot)[]).every(
          (k) => JSON.stringify(base[k]) === JSON.stringify(this.state.base[k]),
        )
      )
        return true
      this.commit({ ...this.state, base })
      return true
    } catch (error) {
      if (this.stopped || generation !== this.generation) return
      if (
        !(error as { code?: string })?.code &&
        !(error instanceof Error && error.message.includes('device'))
      )
        this.connect(false)
      else {
        this.warning = 'Could not refresh all records. Showing saved data.'
        this.notify()
      }
    }
  }
  async refresh(full = false) {
    if (!this.online || this.stopped) return
    if (full) this.warm = false
    this.warning = ''
    const today = salonDay()
    const requests: Promise<boolean | undefined>[] = [
      this.load(async () => {
        const { data, error } = await this.client.rpc('checkout_settings')
        if (error) throw error
        return { policy: settings.parse(data) }
      }),
    ]
    if (!this.ready()) {
      requests.push(
        this.load(async () => ({ catalog: await loadCatalog(this.client) })),
        this.refreshDrawer(),
      )
      if (full) requests.push(this.transactions('bills'), this.transactions('expenses'))
    }
    if (full) {
      requests.push(this.search(''))
      for (let i = 0; i < 7; i++) requests.push(this.day(shiftDay(today, i)))
    } else requests.push(this.day(today))
    await Promise.all(requests)
  }
  async refreshDrawer() {
    if (this.financial && this.ready()) return false
    const read = ++this.drawerRead
    const ok = await this.load(async () => {
      const drawer = await loadDrawer(this.client)
      return read === this.drawerRead ? { drawer } : {}
    })
    if (read === this.drawerRead && this.drawerVerified !== !!ok) {
      this.drawerVerified = !!ok
      this.notify()
    }
    return !!ok
  }
  transactions(kind: 'bills' | 'expenses') {
    if (this.financial && this.ready()) return Promise.resolve(undefined)
    return this.load(async () => {
      const { data, error } = await this.client.rpc('transaction_history', { kind, search: '' })
      if (error) throw error
      return kind === 'bills' ? { sales: bills.parse(data) } : { costs: expenses.parse(data) }
    })
  }
  day(day: string) {
    return this.load(async () => {
      const result = await schedule(this.client, day)
      return { days: { [day]: result } }
    })
  }
  search(term: string) {
    return this.load(async () => ({ people: await customers(this.client, term) }))
  }
  visits(customer: Customer) {
    const id = this.state.ids[customer.id] ?? customer.id
    if (id.startsWith('local-')) return Promise.resolve()
    return this.load(async () => ({ history: { [id]: await visitHistory(this.client, id) } }))
  }
}
