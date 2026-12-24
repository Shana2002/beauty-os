import { useRef, useState } from 'react'
import {
  formatLkr,
  parseLkr,
  loadDrawer,
  remainingLines,
  businessTimeZone,
  type Receipt,
  type Client,
} from '@beautyos/shared'

type Operation = 'verify_transfer' | 'replace_payment' | 'refund_sale'
type Payload = {
  invoice_id: string
  session_id?: string
  [key: string]:
    string | number | undefined | { line_id: string; quantity: number; returned: number }[]
}
type Command = { op: Operation; payload: Payload; key: string }
type Submit = (op: Operation, data: Omit<Payload, 'invoice_id'>, drawer?: boolean) => void
const date = (value: string) =>
  new Date(value).toLocaleString('en-GB', { timeZone: businessTimeZone })

export function Settlement({
  client,
  bill,
  refresh,
  close,
  loading,
  enabled,
}: {
  client: Client
  bill: Receipt
  refresh: () => void
  close: () => void
  loading: boolean
  enabled: boolean
}) {
  const [pending, keep] = useState<Command>()
  const [busy, lock] = useState(false)
  const sending = useRef(false)
  const [error, report] = useState('')
  const [entry, setEntry] = useState('')
  const [amount, setAmount] = useState('')
  const [reason, explain] = useState('')
  const [rejecting, reject] = useState(false)
  const cents = parseLkr(amount)
  const t = bill.transfer

  async function send(command: Command, drawer = false) {
    if (sending.current) return
    sending.current = true
    lock(true)
    report('')
    try {
      if (drawer) {
        const { session } = await loadDrawer(client)
        if (session?.counting) return report('Cash count in progress. Posting is paused.')
        if (!session) return report('Open today’s drawer before recording cash.')
        command.payload.session_id = session.id
      }
      keep(command)
      const { error } = await client
        .rpc(command.op, { payload: command.payload, request_key: command.key })
        .abortSignal(AbortSignal.timeout(15000))
      if (error) {
        if (!['22023', 'P0001', '23514', '42501', '55000'].includes(error.code)) throw error
        keep(undefined)
        report(
          error.code === 'P0001' ? error.message : 'Check your access and the payment details.',
        )
        return
      }
      keep(undefined)
      refresh()
    } catch {
      report(
        command.payload.session_id || !drawer
          ? 'No confirmation yet. Check this request before making another entry.'
          : 'Could not confirm the open drawer. Refresh and retry.',
      )
    } finally {
      sending.current = false
      lock(false)
    }
  }
  const submit: Submit = (op, data, drawer) =>
    void send({ op, payload: { ...data, invoice_id: bill.id }, key: crypto.randomUUID() }, drawer)
  const paid = bill.status === 'paid'
  return (
    <section className="panel transactions settlement">
      <h2>
        {paid
          ? bill.method === 'cash'
            ? 'Cash payment'
            : 'Verified bank transfer'
          : 'Transfer details'}
      </h2>
      {t && (
        <>
          <div className="stat">
            Bank reference<strong>{t.reference}</strong>
          </div>
          <div className="stat">
            Reported amount<strong>{formatLkr(t.amount_cents)}</strong>
          </div>
          <div className="stat">
            Reported time<strong>{date(t.reported_at)}</strong>
          </div>
          {t.reviewer && (
            <p>
              {t.rejection ? 'Rejected' : 'Verified'} by {t.reviewer} · {date(t.decided_at!)}
              <br />
              {t.rejection ?? t.bank_entry}
            </p>
          )}
        </>
      )}
      {paid && bill.method === 'cash' && (
        <>
          <div className="stat">
            Cash received<strong>{formatLkr(bill.tendered_cents!)}</strong>
          </div>
          <div className="stat">
            Returned<strong>{formatLkr(bill.change_cents!)}</strong>
          </div>
        </>
      )}
      <div className="stat total">
        {paid ? 'Collected' : 'Outstanding'}
        <strong>{formatLkr(paid ? bill.total_cents : bill.outstanding_cents)}</strong>
      </div>
      {paid && <small>Collected {date(bill.paid_at!)}</small>}
      <fieldset className="transactions transaction-body" disabled={busy || loading || !!pending}>
        {t &&
          bill.status === 'pending' &&
          (rejecting ? (
            <>
              <label>
                Reason for rejection
                <input value={reason} maxLength={300} onChange={(e) => explain(e.target.value)} />
              </label>
              <button
                className="primary"
                disabled={!reason.trim()}
                onClick={() =>
                  submit('verify_transfer', { action: 'reject', reason, transfer_id: t.id })
                }
              >
                Reject transfer
              </button>
              <button onClick={() => reject(false)}>Cancel</button>
            </>
          ) : (
            <>
              <p className="payment-note">
                Check the credit in the studio bank account. A screenshot alone cannot confirm
                payment.
              </p>
              <label>
                Bank statement transaction ID
                <input value={entry} maxLength={100} onChange={(e) => setEntry(e.target.value)} />
              </label>
              <label>
                Amount credited (LKR)
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              {amount && cents !== bill.total_cents && (
                <small>The credit must match the full bill.</small>
              )}
              <button
                className="primary"
                disabled={!entry.trim() || cents !== bill.total_cents}
                onClick={() =>
                  submit('verify_transfer', {
                    action: 'verify',
                    bank_entry: entry,
                    amount_cents: bill.total_cents,
                    transfer_id: t.id,
                  })
                }
              >
                Confirm payment
              </button>
              <button onClick={close}>Leave pending</button>
              <button onClick={() => reject(true)}>Reject transfer</button>
            </>
          ))}
        {t && bill.status === 'rejected' && (
          <>
            <label>
              Replacement cash received (LKR)
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={cents === null || cents < bill.total_cents}
              onClick={() =>
                submit('replace_payment', { tendered_cents: cents!, transfer_id: t.id }, true)
              }
            >
              Confirm cash on this bill
            </button>
          </>
        )}
        {paid && enabled && <Refunds bill={bill} submit={submit} />}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {pending && !busy && <button onClick={() => void send(pending)}>Check and retry</button>}
      {busy && <p role="status">Saving…</p>}
    </section>
  )
}

function Refunds({ bill, submit }: { bill: Receipt; submit: Submit }) {
  const available = remainingLines(bill)
  const [editing, edit] = useState(false)
  const [reason, explain] = useState('')
  const [source, choose] = useState('')
  const [items, set] = useState(() =>
    available.map((l) => ({ line_id: l.id, quantity: l.quantity, returned: 0 })),
  )
  const total = items.reduce((sum, x, i) => sum + x.quantity * available[i].unit_cents, 0)
  const change = (index: number, field: 'quantity' | 'returned', value: number) =>
    set(
      items.map((x, i) => {
        if (index !== i) return x
        const quantity = field === 'quantity' ? value : x.quantity
        return {
          ...x,
          quantity,
          returned: Math.min(quantity, field === 'returned' ? value : x.returned),
        }
      }),
    )
  return (
    <>
      {bill.credits.map((c) => (
        <div className="credit" key={c.id}>
          <strong>
            {c.source ? 'Refund recorded' : 'Credit · Payout due'} · {formatLkr(c.amount_cents)}
          </strong>
          <p>
            {c.reason} · {date(c.posted_at)}
          </p>
          {c.lines.map((x) => (
            <small key={x.line_id}>
              {x.quantity} × {bill.lines.find((l) => l.id === x.line_id)?.name}
              {x.returned > 0 ? ' · Restocked ' + x.returned : ''}
            </small>
          ))}
          {c.source ? (
            <small>
              {c.source === 'bank' ? 'Bank' : 'Cash'} · {date(c.paid_at!)}
            </small>
          ) : (
            <details>
              <summary>Record payout</summary>
              <p>Confirm only after returning the funds.</p>
              {['drawer', 'bank'].map((method) => (
                <button
                  key={method}
                  onClick={() =>
                    submit('refund_sale', { credit_id: c.id, source: method }, method === 'drawer')
                  }
                >
                  {method === 'drawer' ? 'Paid cash' : 'Paid by bank'}
                </button>
              ))}
            </details>
          )}
        </div>
      ))}
      {available.some((l) => l.unit_cents > 0) &&
        (!editing ? (
          <button onClick={() => edit(true)}>Issue refund</button>
        ) : (
          <form
            className="transaction-body"
            onSubmit={(e) => {
              e.preventDefault()
              if (total > 0 && reason.trim())
                submit(
                  'refund_sale',
                  {
                    credit_count: bill.credits.length,
                    lines: items.filter((x) => x.quantity > 0),
                    amount_cents: total,
                    reason,
                    source: source || undefined,
                  },
                  source === 'drawer',
                )
            }}
          >
            <h2>Issue refund</h2>
            {available.map((l, i) => (
              <div key={l.id} className="credit">
                <strong>
                  {l.name} · {formatLkr(l.unit_cents)} each
                </strong>
                <label>
                  Units to credit (up to {l.quantity})
                  <input
                    required
                    type="number"
                    min={0}
                    max={l.quantity}
                    value={items[i].quantity}
                    onChange={(e) => change(i, 'quantity', Number(e.target.value))}
                  />
                </label>
                {!l.provider_name && (
                  <label>
                    Sellable units received back
                    <input
                      required
                      type="number"
                      min={0}
                      max={items[i].quantity}
                      value={items[i].returned}
                      onChange={(e) => change(i, 'returned', Number(e.target.value))}
                    />
                  </label>
                )}
              </div>
            ))}
            <div className="stat total">
              Credit amount<strong>{formatLkr(total)}</strong>
            </div>
            <label>
              Refund method
              <select value={source} onChange={(e) => choose(e.target.value)}>
                <option value="">Credit only · Pay later</option>
                <option value="drawer">Cash paid out</option>
                <option value="bank">Bank refund paid</option>
              </select>
            </label>
            <label>
              Reason
              <input
                required
                maxLength={300}
                value={reason}
                onChange={(e) => explain(e.target.value)}
              />
            </label>
            <p className="payment-note">
              {source
                ? 'Confirm only after paying the customer. This records a credit and a withdrawal.'
                : 'This records a credit. Record the payout when the customer receives the money.'}
            </p>
            <button className="primary" disabled={!reason.trim() || total <= 0}>
              {source ? 'Confirm refund' : 'Confirm credit'}
            </button>
            <button type="button" onClick={() => edit(false)}>
              Cancel
            </button>
          </form>
        ))}
    </>
  )
}
