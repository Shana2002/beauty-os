import { useEffect, useState } from 'react'
import { RefreshCw, FileDown } from 'lucide-react'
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

export function Transactions({ client, kind }: { client: Client; kind: 'bills' | 'expenses' }) {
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
  return (
    <>
      <header>
        <h1>{sales ? 'Bills & payments' : 'Expenses'}</h1>
        <button disabled={busy || loading} onClick={() => refresh((n) => n + 1)}>
          <RefreshCw size={16} /> Refresh
        </button>
      </header>
      {message && <p role="alert">{message}</p>}
      {loading && <p role="status">Loading transactions…</p>}
      {policy && (
        <fieldset className="editor transactions" disabled={busy || loading}>
          <section className="panel">
            {sales ? (
              <>
                <div className="catalog-bar">
                  <h2>Cash receipts</h2>
                  <form
                    className="transaction-search"
                    onSubmit={(e) => {
                      e.preventDefault()
                      find(query.trim())
                    }}
                  >
                    <input
                      type="search"
                      aria-label="Search bills"
                      placeholder="Number, cashier, item or date"
                      value={query}
                      onChange={(e) => {
                        input(e.target.value)
                        if (!e.target.value) find('')
                      }}
                    />
                    <button>Search</button>
                  </form>
                </div>
                {!salesRows.length && <p>{search ? 'No matching bills.' : 'No cash sales yet.'}</p>}
                {salesRows.map((r) => (
                  <details key={r.id}>
                    <summary>
                      <strong>#{r.number}</strong> · {r.cashier} · {date(r.posted_at)}{' '}
                      <b>{formatLkr(r.total_cents)}</b>
                    </summary>
                    <div className="transaction-body">
                      <h2>Paid in cash · Receipt #{r.number}</h2>
                      <Lines bill={r} />
                      <div className="movement">
                        Tendered <strong>{formatLkr(r.tendered_cents)}</strong>
                      </div>
                      <div className="movement">
                        Change <strong>{formatLkr(r.change_cents)}</strong>
                      </div>
                    </div>
                  </details>
                ))}
              </>
            ) : (
              <>
                <h2>Paid expenses</h2>
                {!paid.length && <p>No expenses yet.</p>}
                {paid.map((x) => (
                  <ExpenseRow key={x.id} row={x} act={act} evidence={evidence} />
                ))}
              </>
            )}
          </section>
          <section className="panel">
            {sales ? (
              <>
                <h2>Price approvals · {requests.length}</h2>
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
          </section>
        </fieldset>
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
      <div className="movement">
        Total <strong>{formatLkr(bill.total_cents)}</strong>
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
    <details>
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
