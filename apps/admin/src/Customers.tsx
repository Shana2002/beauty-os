import { useEffect, useState } from 'react'
import { Grid, Person, Row, Find } from './Directory'
import { maskMobile, dateLabel, formatLkr } from '@beautyos/shared'
import { Wind, Plus, Check, Info } from 'lucide-react'
import {
  customerForm,
  customers,
  mobileNumber,
  nextBirthday,
  salonDay,
  saveCustomer,
  suggestBirthday,
  visitError,
  visitHistory,
  visitLabel,
  type Client,
  type Customer,
  type DirectoryMode,
  type Visit,
} from '@beautyos/shared'
import './visits.css'

export function useCustomers(
  client: Client,
  term: string,
  mode: DirectoryMode = 'search',
  tick = 0,
) {
  const [data, set] = useState<Customer[]>([])
  const [failed, fail] = useState(false)
  useEffect(() => {
    let active = true
    const timer = setTimeout(
      () =>
        customers(client, term, mode)
          .then((rows) => {
            if (active) {
              set(rows)
              fail(false)
            }
          })
          .catch(() => {
            if (active) {
              set([])
              fail(true)
            }
          }),
      200,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [client, term, mode, tick])
  return { data, failed }
}
export function CustomersPage({ client }: { client: Client }) {
  const [mode, show] = useState<DirectoryMode>('search')
  const [term, search] = useState('')
  const [row, open] = useState<Customer | null>()
  const [tick, refresh] = useState(0)
  const [notice, say] = useState('')
  const { data, failed } = useCustomers(client, term, mode, tick)
  if (row !== undefined)
    return (
      <EditProfile
        client={client}
        key={row?.id ?? 'new'}
        row={row ?? undefined}
        close={() => open(undefined)}
        saved={() => {
          refresh((n) => n + 1)
          open(undefined)
          say('Customer saved.')
        }}
      />
    )
  return (
    <>
      <header>
        <h1>Customers</h1>
        <button
          className="primary"
          onClick={() => {
            open(null)
            say('')
          }}
        >
          <Plus size={17} />
          Add customer
        </button>
      </header>
      <section className="panel records tall-rows directory">
        <div className="record-tools">
          {mode === 'search' ? (
            <Find value={term} change={search} placeholder="Search by name or mobile" />
          ) : (
            <h2>{mode === 'birthdays' ? 'Upcoming birthdays' : 'Matching mobile numbers'}</h2>
          )}
          <div className="segments">
            {(['search', 'duplicates', 'birthdays'] as const).map((m, i) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() => {
                  show(m)
                  say('')
                }}
              >
                {['All', 'Shared mobiles', 'Birthdays'][i]}
              </button>
            ))}
          </div>
        </div>
        {notice && (
          <p role="status" className="suggestion hue2">
            {notice}
          </p>
        )}
        <Grid
          columns={['Name', 'Mobile number', 'Last visit', 'Birthday', 'Visits']}
          widths="1.35fr 1.1fr 1fr 1fr .58fr"
          empty={
            failed ? 'Could not load customers.' : !data.length ? 'No matching customers.' : ''
          }
        >
          {data.map((c, i) => (
            <Row
              key={c.id}
              open={() => {
                open(c)
                say('')
              }}
            >
              <Person name={c.name} index={i} />
              <span>
                {maskMobile(c.mobile)}
                {c.shared && <small>Shared mobile</small>}
              </span>
              <span>{c.last_visit ? dateLabel(c.last_visit) : '—'}</span>
              <span>
                {c.birthday ? dateLabel(nextBirthday(c.birthday)!) : '—'}
                {mode === 'birthdays' && (
                  <small>{c.marketing ? 'Opted in' : 'Marketing off'}</small>
                )}
              </span>
              <span>{c.visits ?? '—'}</span>
            </Row>
          ))}
        </Grid>
      </section>
    </>
  )
}
function EditProfile({
  client,
  row,
  saved,
  close,
}: {
  client: Client
  row?: Customer
  saved: () => void
  close: () => void
}) {
  const [form, set] = useState(() => customerForm(row))
  const [key, rekey] = useState(() => crypto.randomUUID())
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const [nic, enter] = useState('')
  const [usingNIC, toggle] = useState(false)
  const [history, list] = useState<Visit[]>()
  const phone = mobileNumber(form.mobile)
  const matches = useCustomers(client, phone ?? '').data.filter(
    (c) => c.mobile === phone && c.id !== row?.id,
  )
  useEffect(() => {
    if (!row) return
    let active = true
    visitHistory(client, row.id)
      .then((v) => {
        if (active) list(v)
      })
      .catch(() => {
        if (active) report('Could not load visits.')
      })
    return () => {
      active = false
    }
  }, [client, row])
  function change(fields: Partial<typeof form>) {
    report('')
    set({ ...form, ...fields })
    rekey(crypto.randomUUID())
  }
  function suggest() {
    const birthday = suggestBirthday(nic)
    enter('')
    toggle(false)
    if (!birthday)
      return report('Could not suggest a date. Check the format or enter the date manually.')
    change({ birthday })
  }
  async function submit() {
    lock(true)
    report('')
    enter('')
    try {
      await saveCustomer(client, key, form)
      saved()
    } catch (e) {
      report(visitError(e))
    } finally {
      lock(false)
    }
  }
  return (
    <>
      <header>
        <h1>{row ? 'Customer details' : 'Add customer'}</h1>
        <button disabled={busy} onClick={close}>
          Cancel
        </button>
      </header>
      <div className="page-pair">
        <section className="panel">
          <form
            className="stretch"
            onSubmit={(e) => {
              e.preventDefault()
              if (!busy && !usingNIC) void submit()
            }}
          >
            <label>
              Name
              <input
                value={form.name}
                required
                maxLength={100}
                onChange={(e) => change({ name: e.target.value })}
              />
            </label>
            <label>
              Mobile
              <input
                value={form.mobile}
                type="tel"
                placeholder="077 123 4567"
                required
                onChange={(e) => change({ mobile: e.target.value, allow_shared: false })}
              />
            </label>
            {!!matches.length && (
              <label className="toggle">
                <input
                  type="checkbox"
                  required
                  checked={form.allow_shared}
                  onChange={(e) => change({ allow_shared: e.target.checked })}
                />
                Confirm shared mobile with {matches.map((c) => c.name).join(', ')}
              </label>
            )}
            <label>
              NIC (optional)
              <input
                type="password"
                spellCheck={false}
                autoComplete="off"
                value={nic}
                placeholder="Only with customer permission"
                maxLength={12}
                onChange={(e) => {
                  enter(e.target.value)
                  toggle(!!e.target.value)
                }}
              />
            </label>
            {usingNIC && (
              <div className="catalog-actions">
                <button type="button" onClick={suggest}>
                  Suggest birthday
                </button>
                <button
                  type="button"
                  onClick={() => {
                    enter('')
                    toggle(false)
                  }}
                >
                  Skip
                </button>
              </div>
            )}
            <label>
              Birthday
              <input
                type="date"
                value={form.birthday ?? ''}
                max={salonDay()}
                onChange={(e) => change({ birthday: e.target.value || null })}
              />
            </label>
            <div className="suggestion" style={{ background: 'var(--ivory)' }}>
              <Info size={16} />
              Confirm the birthday and century before saving. The NIC will be discarded.
            </div>
            {form.birthday && (
              <button type="button" onClick={() => change({ birthday: null })}>
                Remove birthday
              </button>
            )}
            <label className="toggle">
              <input
                type="checkbox"
                checked={form.marketing}
                onChange={(e) => change({ marketing: e.target.checked })}
              />
              Customer has opted in to marketing
            </label>
            {error && <p role="alert">{error}</p>}
            <div className="bottom">
              <button disabled={busy || usingNIC} className="primary">
                <Check size={17} />
                {busy ? 'Saving…' : 'Save customer'}
              </button>
            </div>
          </form>
        </section>
        {row && (
          <section className="panel">
            <h2>Recent visits</h2>
            {!history?.length && <p>{history ? 'No visits yet.' : 'Loading visits…'}</p>}
            {history?.map((v) => (
              <div key={v.id} className="service-detail">
                <Wind size={20} />
                <span>
                  {v.lines.map((l) => l.name).join(', ')}
                  <small>
                    {dateLabel(salonDay(new Date(v.starts_at)))} ·{' '}
                    {v.total_cents != null ? formatLkr(v.total_cents) : visitLabel(v)}
                  </small>
                </span>
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  )
}
