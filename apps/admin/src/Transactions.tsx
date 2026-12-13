import { useEffect, useState } from 'react'
import { Back, DateField, Grid, Row, Badge, Find } from './Directory'
import { salonDay, dateLabel, expenseTotals } from '@flash/shared'
import { Settlement } from './Settlement'
import { paymentStatus } from '@flash/shared'
import { AddExpense } from './AddExpense'
import { RefreshCw, FileDown, Plus, Landmark } from 'lucide-react'
import {
  approvals,
  bills,
  expenses,
  settings,
  parseLkr,
  formatLkr,
  businessTimeZone,
  type Client,
  type Receipt,
  type Expense,
} from '@flash/shared'
import './transactions.css'

type Approval = ReturnType<typeof approvals.parse>[number]
type Config = ReturnType<typeof settings.parse>
type Action = (action: string, payload: Record<string, string | number | boolean>) => Promise<void>
const date = (time: string) =>
  new Date(time).toLocaleString('en-GB', { timeZone: businessTimeZone })

export function Transactions({
  client,
  kind,
  initialRecord,
  cash,
}: {
  initialRecord?: string
  cash: () => void
  client: Client
  kind: 'bills' | 'expenses'
}) {
  const sales = kind === 'bills'
  const [policy, set] = useState<Config>()
  const [requests, queue] = useState<Approval[]>([])
  const [salesRows, list] = useState<Receipt[]>([])
  const [paid, record] = useState<Expense[]>([])
  const [query, input] = useState('')
  const [search, find] = useState('')
  const [tick, refresh] = useState(0)
  const [busy, lock] = useState(false)
  const [loading, load] = useState(true)
  const [message, report] = useState('')
  useEffect(() => {
    let active = true
    async function read() {
      load(true)
      const [config, history, pending] = await Promise.all([
        client.rpc('checkout_settings'),
        client.rpc('transaction_history', { kind, search }),
        sales ? client.rpc('price_queue') : null,
      ])
      if (!active) return
      const failure = [config, history, pending].find((result) => result?.error)
      if (failure?.error) {
        set(undefined)
        if (failure.error.code === 'PGRST202' || failure.error.code === '42883') {
          report('Checkout functions are missing. Check the cash checkout migration in Supabase.')
        } else if (failure.status === 401 || failure.status === 403) {
          report('Access denied. Sign in again with a verified administrator account.')
        } else if (failure.status === 0) {
          report('Cannot reach the server. Check your connection and refresh.')
        } else {
          report(
            'Could not load transactions. Refresh to retry. (' +
              (failure.error.code || failure.status) +
              ')',
          )
        }
        return
      }
      const nextPolicy = settings.parse(config.data)
      if (sales) {
        const nextBills = bills.parse(history.data)
        const nextQueue = approvals.parse(pending?.data).filter((r) => !r.approved)
        list(nextBills)
        queue(nextQueue)
      } else record(expenses.parse(history.data))
      set(nextPolicy)
      report('')
    }
    read()
      .catch(() => {
        if (!active) return
        set(undefined)
        report(
          'Could not read the transaction response. Refresh or check the app and database versions.',
        )
      })
      .finally(() => {
        if (active) load(false)
      })
    return () => {
      active = false
    }
  }, [client, kind, sales, tick, search])
  const act: Action = async (action, payload) => {
    if (busy) return
    lock(true)
    try {
      const result = await client.rpc('checkout_action', {
        action,
        payload,
        request_key: crypto.randomUUID(),
      })
      if (result.error) throw result.error
      refresh((n) => n + 1)
    } catch {
      report('Change unconfirmed. Refresh and check the record before trying again.')
    } finally {
      lock(false)
    }
  }
  async function evidence(path: string) {
    try {
      const { data, error } = await client.storage.from('receipts').download(path)
      if (error) throw error
      const link = document.createElement('a')
      link.href = URL.createObjectURL(data)
      link.download =
        'expense-receipt' +
        ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'application/pdf': '.pdf' }[data.type] ?? '')
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch {
      report('Unable to download this receipt. Check access and try again.')
    }
  }
  const [view, open] = useState(initialRecord ?? '')
  const [filter, filterBy] = useState('')
  const [day, change] = useState(() => salonDay())
  useEffect(() => {
    const timer = setTimeout(() => find(query.trim()), 300)
    return () => clearTimeout(timer)
  }, [query])
  const bill = salesRows.find((r) => r.id === view)
  const expense = paid.find((x) => x.id === view)
  const close = () => open('')
  const reload = () => refresh((n) => n + 1)
  const title = sales ? 'Bills & payments' : 'Expenses'
  const back = <Back label={sales ? 'Back to bills' : 'Back to expenses'} close={close} />
  const alert = message && (
    <p role="alert">
      {message} <button onClick={reload}>Refresh</button>
    </p>
  )
  if (view === 'new' && policy)
    return (
      <AddExpense
        client={client}
        policy={policy}
        cancel={close}
        saved={(d) => {
          change(d)
          close()
          reload()
        }}
      />
    )
  if (bill)
    return (
      <>
        <header>
          <h1>
            {bill.status === 'pending'
              ? 'Verify bank transfer'
              : bill.status === 'paid'
                ? 'Receipt'
                : 'Outstanding bill'}
          </h1>
          <div className="catalog-actions">
            <Badge label={paymentStatus(bill)} />
            <button disabled={loading} onClick={reload} aria-label="Refresh">
              <RefreshCw size={16} />
            </button>
          </div>
        </header>
        {alert}
        <div className="page-pair equal">
          <section className="panel">
            <h2>
              {bill.status === 'paid' ? 'Receipt' : 'Bill'} #FS-{bill.number}
            </h2>
            <strong>{bill.customer ?? 'Walk-in'}</strong>
            <p>
              {dateLabel(salonDay(new Date(bill.posted_at)), 'long')} · {bill.cashier}
            </p>
            <Lines bill={bill} />
            <div className="bottom">{back}</div>
          </section>
          <Settlement
            key={[
              bill.id,
              bill.status,
              bill.transfer?.id,
              ...bill.credits.map((c) => c.id + c.source),
            ].join('-')}
            client={client}
            bill={bill}
            loading={loading || !policy}
            enabled={!!policy?.transfers_enabled}
            close={close}
            refresh={reload}
          />
        </div>
      </>
    )
  if (policy && (expense || view === 'manage'))
    return (
      <>
        <header>
          <h1>{expense ? 'Expense details' : sales ? 'Price approvals' : 'Expense categories'}</h1>
          {back}
        </header>
        {alert}
        <fieldset className="panel narrow transactions" disabled={loading || busy}>
          {expense ? (
            <ExpenseRow row={expense} act={act} evidence={evidence} />
          ) : sales ? (
            <>
              <h2>Pending changes · {requests.length}</h2>
              {!requests.length && <p>No changes awaiting approval.</p>}
              {requests.map((r) => (
                <div className="transaction-body" key={r.id}>
                  <strong>{r.cashier}</strong>
                  <small>{date(r.posted_at)}</small>
                  <Lines bill={r} />
                  <button className="primary" onClick={() => act('approve_price', { id: r.id })}>
                    Approve this bill
                  </button>
                </div>
              ))}
              <Limit key={policy.limit_cents} policy={policy} act={act} />
            </>
          ) : (
            <Categories policy={policy} act={act} />
          )}
        </fieldset>
      </>
    )
  const rows = salesRows.filter(
    (x) =>
      (!day || salonDay(new Date(x.posted_at)) === day) &&
      (!filter ||
        filter === x.status ||
        filter === x.method ||
        (filter === 'credits' && x.credits.length > 0)),
  )
  const costs = paid.filter((x) => !day || x.paid_on === day)
  const totals = expenseTotals(costs)
  const amount = (n: number) => formatLkr(n).slice(4)
  const tools = (
    <div className="catalog-actions">
      <button onClick={() => change(day ? '' : salonDay())}>{day ? 'All dates' : 'Today'}</button>
      <button disabled={loading} onClick={reload} aria-label="Refresh">
        <RefreshCw size={16} />
      </button>
    </div>
  )
  return (
    <>
      <header>
        <h1>{title}</h1>
        <div className="catalog-actions">
          <DateField day={day} change={change} />
          <button
            className="primary"
            disabled={!policy}
            onClick={() => open(sales ? 'manage' : 'new')}
          >
            {sales ? (
              'Price approvals · ' + requests.length
            ) : (
              <>
                <Plus size={16} />
                Add expense
              </>
            )}
          </button>
        </div>
      </header>
      {alert}
      {!policy ? (
        loading && <p role="status">Loading transactions…</p>
      ) : sales ? (
        <section className="panel records" aria-busy={loading}>
          <div className="record-tools">
            <Find
              value={query}
              change={input}
              placeholder="Search bill, reference, customer or item"
            />
            {policy.transfers_enabled && (
              <select
                aria-label="Payment filter"
                value={filter}
                onChange={(e) => {
                  filterBy(e.target.value)
                  if (['pending', 'rejected'].includes(e.target.value)) change('')
                }}
              >
                <option value="">All payments</option>
                <option value="pending">Awaiting verification</option>
                <option value="rejected">Transfer rejected</option>
                <option value="bank">Bank transfers</option>
                <option value="cash">Cash</option>
                <option value="paid">Paid</option>
                <option value="credits">Credits &amp; refunds</option>
              </select>
            )}
            {tools}
          </div>
          <Grid
            columns={['Bill', 'Customer', 'Payment', 'Amount (LKR)', 'Status']}
            widths=".85fr 1.15fr 1fr 1fr 1.35fr"
            empty={!rows.length ? 'No matching bills.' : ''}
          >
            {rows.map((r) => (
              <Row open={() => open(r.id)} key={r.id}>
                <b>
                  #FS-{r.number}
                  {!day && <small>{dateLabel(salonDay(new Date(r.posted_at)))}</small>}
                </b>
                <span>{r.customer ?? 'Walk-in'}</span>
                <span>{r.method === 'bank' ? 'Bank transfer' : 'Cash'}</span>
                <span>{amount(r.total_cents)}</span>
                <Badge label={paymentStatus(r)} />
              </Row>
            ))}
          </Grid>
        </section>
      ) : (
        <div className="page-pair">
          <section className="panel">
            <div className="record-tools">
              <h2>Expenses recorded</h2>
              {tools}
            </div>
            <Grid
              columns={['Category', 'Method', 'Amount (LKR)', 'Added by']}
              widths="1.4fr 1fr 1fr .9fr"
              empty={!costs.length ? 'No expenses recorded.' : ''}
            >
              {costs.map((x) => (
                <Row key={x.id} open={() => open(x.id)}>
                  <b>
                    {x.category}
                    {!day && <small>{dateLabel(x.paid_on)}</small>}
                    {x.reversal_reason && <small>Reversed</small>}
                  </b>
                  <span>{x.source === 'drawer' ? 'Cash' : 'Bank transfer'}</span>
                  <span>
                    {x.reversal_reason ? <s>{amount(x.amount_cents)}</s> : amount(x.amount_cents)}
                  </span>
                  <span>{x.actor}</span>
                </Row>
              ))}
            </Grid>
            <div className="stat total">
              Total
              <b>
                <small>LKR</small> {amount(totals.total)}
              </b>
            </div>
          </section>
          <section className="panel">
            <h2>Paid from</h2>
            <div className="stat">
              Cash<strong>{amount(totals.cash)}</strong>
            </div>
            <div className="stat">
              Bank transfer<strong>{amount(totals.bank)}</strong>
            </div>
            <div className="stat total">
              Total<strong>{formatLkr(totals.total)}</strong>
            </div>
            <button onClick={cash}>
              <Landmark size={17} />
              View cash &amp; bank
            </button>
            <button style={{ marginTop: 12 }} onClick={() => open('manage')}>
              Manage categories
            </button>
          </section>
        </div>
      )}
    </>
  )
}

function Lines({ bill }: { bill: Approval | Receipt }) {
  return (
    <>
      {bill.lines.map((l, i) => (
        <div key={i} className="movement">
          <span>
            {l.name}
            <small>
              {l.quantity} × {formatLkr(l.unit_cents)} {l.provider_name}
            </small>
            {l.reason && (
              <small>
                List {formatLkr(l.list_cents)} · {l.reason}
              </small>
            )}
          </span>
          <strong>{formatLkr(l.quantity * l.unit_cents)}</strong>
        </div>
      ))}
      <div className="stat total">
        Total{' '}
        <b>
          <small>LKR</small> {formatLkr(bill.total_cents).slice(4)}
        </b>
      </div>
    </>
  )
}

function Limit({ policy, act }: { policy: Config; act: Action }) {
  const [limit, change] = useState(String(policy.limit_cents / 100))
  const cents = parseLkr(limit)
  return (
    <form
      className="transaction-body"
      onSubmit={(e) => {
        e.preventDefault()
        if (cents !== null) void act('set_limit', { limit_cents: cents })
      }}
    >
      <label>
        Adjustment limit per bill (LKR)
        <input
          value={limit}
          onChange={(e) => change(e.target.value)}
          inputMode="decimal"
          required
        />
      </label>
      <p>
        Staff need approval when the sum of all price increases and decreases, counted separately,
        exceeds {formatLkr(policy.limit_cents)}.
      </p>
      <button disabled={cents === null || cents === policy.limit_cents}>Save limit</button>
    </form>
  )
}

function Categories({ policy, act }: { policy: Config; act: Action }) {
  const [name, change] = useState('')
  return (
    <>
      <h2>Categories</h2>
      {policy.categories.map((c) => (
        <div key={c.id} className="movement">
          <span>{c.name}</span>
          <button onClick={() => act('toggle_category', { id: c.id, active: !c.active })}>
            {c.active ? 'Retire' : 'Activate'}
          </button>
        </div>
      ))}
      <form
        className="transaction-body"
        onSubmit={(e) => {
          e.preventDefault()
          void act('add_category', { name: name.trim() })
          change('')
        }}
      >
        <label>
          New category
          <input value={name} required maxLength={70} onChange={(e) => change(e.target.value)} />
        </label>
        <button className="primary" disabled={!name.trim()}>
          Add category
        </button>
      </form>
    </>
  )
}

function ExpenseRow({
  row,
  act,
  evidence,
}: {
  row: Expense
  act: Action
  evidence: (path: string) => void
}) {
  const [reason, explain] = useState('')
  return (
    <details open>
      <summary>
        {row.paid_on} · {row.category} · {row.source} <b>{formatLkr(row.amount_cents)}</b>
        <small>
          {row.actor} ·{' '}
          {row.reversal_reason
            ? 'Reversed'
            : row.reviewed_by
              ? 'Reviewed by ' + row.reviewed_by
              : 'Awaiting review'}
        </small>
      </summary>
      <div className="transaction-body">
        {row.note && <p>{row.note}</p>}
        {row.evidence ? (
          <button onClick={() => evidence(row.evidence!)}>
            <FileDown size={16} />
            Download private receipt
          </button>
        ) : (
          <p>No receipt attached.</p>
        )}
        {row.reversal_reason ? (
          <p>Reversed · {row.reversal_reason}</p>
        ) : (
          <>
            {!row.reviewed_by && (
              <button className="primary" onClick={() => act('review_expense', { id: row.id })}>
                Mark reviewed
              </button>
            )}
            <details>
              <summary>Reverse expense</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void act('reverse_expense', { id: row.id, reason: reason.trim() })
                }}
              >
                <label>
                  Reason for reversal
                  <input
                    value={reason}
                    onChange={(e) => explain(e.target.value)}
                    maxLength={300}
                    required
                  />
                </label>
                <button disabled={!reason.trim()}>
                  Return {formatLkr(row.amount_cents)} to {row.source}
                </button>
              </form>
            </details>
          </>
        )}
      </div>
    </details>
  )
}
