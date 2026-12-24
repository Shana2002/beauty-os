import { useEffect, useRef, useState } from 'react'
import { Check, Landmark, LockKeyhole, Plus, RefreshCw } from 'lucide-react'
import {
  businessTimeZone,
  cashOverview,
  CashRejected,
  countReview,
  dateLabel,
  formatLkr,
  movementRows,
  parseLkr,
  postCash,
  type CashCommand,
  type CashOverview,
  type CashRequest,
  type Client,
  type DrawerSession,
} from '@beautyos/shared'
import { DateField } from './Directory'
import './cash.css'

type Send = (command: CashCommand) => void
type Deposit = CashOverview['deposits'][number]
const stamp = (time: string) =>
  new Date(time).toLocaleString('en-GB', {
    timeZone: businessTimeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  })

export function CashPage({ client, initialDay }: { client: Client; initialDay?: string }) {
  const [data, set] = useState<CashOverview>()
  const [day, select] = useState(initialDay ?? '')
  const [tick, reload] = useState(0)
  const [loading, load] = useState(true)
  const [error, report] = useState('')
  const [view, open] = useState('')
  const [pending, keep] = useState<CashRequest>()
  const [saving, lock] = useState(false)
  const sending = useRef(false)
  const disabled = loading || !!pending || saving
  function refresh(next = day) {
    load(true)
    open('')
    select(next)
    reload((n) => n + 1)
  }
  useEffect(() => {
    let alive = true
    async function read() {
      report('')
      const r = await client.rpc('cash_overview', { day })
      if (!alive) return
      if (r.error) throw r.error
      set(cashOverview.parse(r.data))
    }
    read()
      .catch(() => {
        if (alive) {
          set(undefined)
          report('Unable to load cash and bank balances. Refresh or verify your admin access.')
        }
      })
      .finally(() => {
        if (alive) load(false)
      })
    return () => {
      alive = false
    }
  }, [client, day, tick])
  async function save(request: CashRequest) {
    if (sending.current) return
    sending.current = true
    lock(true)
    keep(request)
    report('')
    try {
      await postCash(client, request)
      keep(undefined)
      refresh(request.op === 'confirm_deposit' ? data?.today : data?.day)
    } catch (e) {
      if (e instanceof CashRejected) {
        keep(undefined)
        report(e.message)
      } else report('No confirmation yet. Check this request before entering another transaction.')
    } finally {
      sending.current = false
      lock(false)
    }
  }
  const send: Send = (command) => void save({ ...command, key: crypto.randomUUID() })
  const d = data?.session
  const dispatch =
    d && !d.counting && !d.closed_at && d.business_date === data.today && d.expected_cents > 0
  const selected = data?.deposits.find((p) => p.id === view)
  function show(value: string) {
    report('')
    open(value)
  }
  return (
    <>
      <header>
        <h1>Cash &amp; bank</h1>
        <div className="catalog-actions">
          {data && !disabled && (
            <DateField
              day={data.day}
              change={(value) => {
                if (value > data.today) {
                  report('Choose today or an earlier date.')
                  return
                }
                refresh(value)
              }}
            />
          )}
          {day && (
            <button disabled={disabled} onClick={() => refresh('')}>
              Current drawer
            </button>
          )}
          <button aria-label="Refresh" disabled={disabled} onClick={() => refresh()}>
            <RefreshCw size={16} />
          </button>
          {dispatch && (
            <button className="primary" disabled={disabled || !!view} onClick={() => show('new')}>
              <Plus size={16} />
              Record deposit
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert">
          {error}
          {pending && (
            <button disabled={saving} onClick={() => void save(pending)}>
              Check and retry
            </button>
          )}
        </p>
      )}
      {(loading || saving) && <p role="status">{saving ? 'Saving…' : 'Checking balances…'}</p>}
      {data && (
        <fieldset className="page-pair equal cash-page" key={data.day} disabled={disabled}>
          <section className="panel">
            <h2>Cash on hand</h2>
            {d ? (
              <>
                <Amount label="Opening float" cents={d.opening_cents} />
                <Movements rows={movementRows(d.moves)} />
                <Amount total label="Expected cash" cents={d.expected_cents} />
                {d.accepted_cents !== null && (
                  <>
                    <Amount
                      label="Accepted difference"
                      cents={d.accepted_cents - d.expected_cents}
                    />
                    <Amount label="Closing cash" cents={d.accepted_cents} />
                  </>
                )}
                <small>
                  Opened by {d.opened_by} · {stamp(d.opened_at)}
                </small>
              </>
            ) : (
              <p>No drawer opened on {dateLabel(data.day, 'long')}.</p>
            )}
            {data.previous_close_cents !== null && (
              <Amount label="Previous close" cents={data.previous_close_cents} />
            )}
            <h2 className="cash-divider">Bank account</h2>
            {data.bank.opening === null ? (
              <div className="cash-note">
                Set the bank balance from before the first recorded bank movement to see totals.
                <button disabled={!!view} onClick={() => show('opening')}>
                  Set opening balance
                </button>
              </div>
            ) : (
              <Amount label="Opening bank balance" cents={data.bank.opening} />
            )}
            <Movements rows={movementRows(data.bank, true)} />
            {data.bank.balance !== null && (
              <Amount total label="Bank balance" cents={data.bank.balance} />
            )}
          </section>
          <section className="panel">
            {view ? (
              <BankForm
                key={view}
                opening={view === 'opening'}
                deposit={selected}
                session={data.session}
                send={send}
                cancel={() => show('')}
              />
            ) : (
              <>
                <h2>Drawer closing</h2>
                {d ? (
                  <Review key={d.id + ':' + d.revision} session={d} send={send} />
                ) : (
                  <p>Staff can open the shared drawer from Cash on Android.</p>
                )}
                <h2 className="cash-divider">Deposits</h2>
                <Amount label="In transit now · All dates" cents={data.in_transit_cents} />
                {data.deposits.length === 0 && (
                  <small>No deposits for this day or awaiting confirmation.</small>
                )}
                {data.deposits.map((p) => (
                  <div className="cash-deposit" key={p.id}>
                    <Amount label={p.slip} cents={p.amount_cents} />
                    <small>
                      Sent by {p.sender} · {stamp(p.dispatched_at)}
                    </small>
                    {p.confirmed_at ? (
                      <>
                        <span className="pill hue2">Confirmed</span>
                        <small>
                          {p.bank_entry} · {p.reviewer} · {stamp(p.confirmed_at)}
                        </small>
                      </>
                    ) : (
                      <button onClick={() => show(p.id)}>Match bank credit</button>
                    )}
                  </div>
                ))}
              </>
            )}
          </section>
        </fieldset>
      )}
    </>
  )
}
function Amount({
  label,
  cents,
  total = false,
}: {
  label: string
  cents: number
  total?: boolean
}) {
  return (
    <div className={'stat' + (total ? ' total' : '')}>
      <span>{label}</span>
      <strong>{formatLkr(cents)}</strong>
    </div>
  )
}
function Movements({ rows }: { rows: [string, number][] }) {
  return (
    <>
      {rows.map(([label, n]) => (
        <div key={label} className="stat">
          <span>{label}</span>
          <strong>
            {n > 0 ? '+' : ''}
            {formatLkr(n).slice(4)}
          </strong>
        </div>
      ))}
    </>
  )
}

function Review({ session: d, send }: { session: DrawerSession; send: Send }) {
  const review = countReview(d)
  const [approve, check] = useState(false)
  const [intent, choose] = useState('')
  if (!d.closed_at && !d.counting)
    return <p>Waiting for staff to start a count in Cash on Android.</p>
  const variance = !!review?.difference
  return (
    <>
      <span className={'pill ' + (d.closed_at || (review && !variance) ? 'hue2' : 'hue3')}>
        {d.closed_at
          ? 'Day closed'
          : review?.needsRecount
            ? 'Recount required'
            : variance
              ? 'Approval required'
              : review
                ? 'Count received'
                : 'Counting in progress'}
      </span>
      {d.count && review && (
        <>
          <div className="stat">
            Counted by
            <strong>
              {d.count.actor} · Count {d.count.attempt}
            </strong>
          </div>
          <small>{stamp(d.count.submitted_at)}</small>
          <Amount label="Counted cash" cents={d.count.counted_cents} />
          <Amount label="Expected cash" cents={d.expected_cents} />
          <Amount
            label={review.difference < 0 ? 'Shortage' : variance ? 'Overage' : 'Difference'}
            cents={Math.abs(review.difference)}
            total
          />
          {d.count.explanation && <p>{d.count.explanation}</p>}
          {review.needsRecount ? (
            <p className="cash-note">
              Ask staff to recount and explain any remaining difference in Cash.
            </p>
          ) : !variance ? (
            <p className="cash-note matched">The cash count matches the expected balance.</p>
          ) : (
            !d.closed_at && (
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={approve}
                  onChange={(e) => check(e.target.checked)}
                />
                Approve the {formatLkr(Math.abs(review.difference))}{' '}
                {review.difference < 0 ? 'shortage' : 'overage'}
              </label>
            )
          )}
        </>
      )}
      {d.closed_at ? (
        <p>
          Closed by {d.closed_by} · {stamp(d.closed_at)}
        </p>
      ) : (
        <div className="cash-actions">
          {d.count && review && !review.needsRecount && intent !== 'resume' && (
            <>
              {intent === 'close' && (
                <p>
                  Closing locks this day and carries {formatLkr(d.count.counted_cents)} to the next
                  opening.
                </p>
              )}
              <button
                className="primary"
                disabled={variance && !approve}
                onClick={() => {
                  if (intent !== 'close') choose('close')
                  else
                    send({
                      op: 'close_drawer',
                      payload: {
                        session_id: d.id,
                        count_id: d.count!.id,
                        approve_variance: approve,
                      },
                    })
                }}
              >
                <LockKeyhole size={16} />
                {intent === 'close' ? 'Confirm close' : 'Close drawer'}
              </button>
            </>
          )}
          {intent !== 'close' && (
            <>
              {intent === 'resume' && (
                <p>Unlocking discards the current count. Staff must count again before closing.</p>
              )}
              <button
                onClick={() =>
                  intent === 'resume'
                    ? send({
                        op: 'count_drawer',
                        payload: { action: 'resume', session_id: d.id, revision: d.revision },
                      })
                    : choose('resume')
                }
              >
                {intent === 'resume' ? 'Confirm unlock' : 'Unlock drawer'}
              </button>
            </>
          )}
          {intent && <button onClick={() => choose('')}>Cancel</button>}
        </div>
      )}
    </>
  )
}

function BankForm({
  opening,
  deposit,
  session,
  send,
  cancel,
}: {
  opening: boolean
  deposit?: Deposit
  session: DrawerSession | null
  send: Send
  cancel: () => void
}) {
  const [amount, enter] = useState('')
  const [reference, input] = useState('')
  const [confirmed, confirm] = useState(false)
  const cents = parseLkr(amount)
  const valid =
    cents !== null &&
    (opening
      ? confirmed
      : cents > 0 &&
        !!reference.trim() &&
        (deposit ? cents === deposit.amount_cents : session && cents <= session.expected_cents))
  return (
    <form
      className="stretch"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid || cents === null) return
        if (opening) send({ op: 'set_bank_opening', payload: { amount_cents: cents } })
        else if (deposit)
          send({
            op: 'confirm_deposit',
            payload: { deposit_id: deposit.id, amount_cents: cents, bank_entry: reference.trim() },
          })
        else if (session)
          send({
            op: 'dispatch_deposit',
            payload: { session_id: session.id, amount_cents: cents, slip: reference.trim() },
          })
      }}
    >
      <h2>{opening ? 'Opening bank balance' : deposit ? 'Confirm deposit' : 'Deposit cash'}</h2>
      {!opening && <span className="pill hue3">{deposit ? 'In transit' : 'Draft'}</span>}
      {deposit && (
        <>
          <Amount label={deposit.slip} cents={deposit.amount_cents} />
          <small>
            Sent by {deposit.sender} · {stamp(deposit.dispatched_at)}
          </small>
        </>
      )}
      <label>
        {deposit ? 'Amount credited' : 'Amount'} (LKR)
        <input
          required
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          onChange={(e) => {
            enter(e.target.value)
            confirm(false)
          }}
        />
      </label>
      {!!amount && (cents === null || (!opening && cents === 0)) && (
        <small>Check the amount and use up to two decimal places.</small>
      )}
      {!!deposit && cents !== null && cents !== deposit.amount_cents && (
        <small>The bank credit must match the entire deposit.</small>
      )}
      {!opening && !deposit && session && cents !== null && cents > session.expected_cents && (
        <small>Amount exceeds expected cash.</small>
      )}
      {!opening && (
        <label>
          {deposit ? 'Bank statement transaction ID' : 'Deposit slip reference'}
          <input
            required
            maxLength={100}
            value={reference}
            onChange={(e) => input(e.target.value)}
          />
        </label>
      )}
      <div className="cash-bank">
        <Landmark size={19} />
        Studio bank account
      </div>
      <p className="cash-note">
        {opening
          ? 'Enter the balance immediately before the first bank movement in this app. This sets the starting point for all dates and can only be saved once.'
          : deposit
            ? 'Check the credit on the bank statement. Confirmation posts to today’s bank balance.'
            : 'Record this when the cash leaves the drawer. The bank balance changes after confirmation.'}
      </p>
      {opening && (
        <label className="toggle">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />I
          checked the opening balance against the statement.
        </label>
      )}
      <div className="bottom cash-actions">
        <button className="primary" disabled={!valid}>
          <Check size={17} />
          {opening
            ? 'Save opening balance'
            : deposit
              ? 'Confirm bank deposit'
              : 'Mark cash in transit'}
        </button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
