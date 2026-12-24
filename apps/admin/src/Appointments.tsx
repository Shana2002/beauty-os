import { useEffect, useState } from 'react'
import { Grid, Row, Badge, Person, DateField, Back } from './Directory'
import { bookingOptions, statusOf, timeLabel, maskMobile } from '@beautyos/shared'
import { Check, Circle, Plus, RefreshCw } from 'lucide-react'
import {
  actionLabel,
  bookVisit,
  changeVisit,
  loadCatalog,
  localTime,
  reschedule,
  salonDay,
  schedule,
  transitions,
  visitError,
  visitLabel,
  watchCalendar,
  type Booking,
  type CatalogItem,
  type Client,
  type Schedule,
  type Visit,
} from '@beautyos/shared'
import { useCustomers } from './Customers'

type Run = (task: () => Promise<void>) => Promise<void>
export function AppointmentsPage({ client, initialDay }: { client: Client; initialDay?: string }) {
  const [day, go] = useState(() => initialDay ?? salonDay())
  const [tick, reload] = useState(0)
  const [data, show] = useState<Schedule>()
  const [services, list] = useState<CatalogItem[]>([])
  const [booking, edit] = useState<Visit | null>()
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const [failed, fail] = useState(false)
  const refresh = () => reload((n) => n + 1)
  useEffect(() => watchCalendar(client, refresh), [client])
  useEffect(() => {
    let active = true
    Promise.all([schedule(client, day), loadCatalog(client)])
      .then(([result, catalog]) => {
        if (active) {
          show(result)
          list(catalog.items.filter((x) => x.active && x.kind === 'service'))
          fail(false)
        }
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [client, day, tick])
  function navigate(next: string) {
    if (!next || day === next) return
    go(next)
    show(undefined)
    report('')
    edit(undefined)
  }
  const run: Run = async (task) => {
    if (busy) return
    lock(true)
    report('')
    try {
      await task()
    } catch (e) {
      report(visitError(e))
    } finally {
      refresh()
      lock(false)
    }
  }
  function transition(v: Visit, status: Visit['status']) {
    if (
      (status === 'cancelled' || status === 'no_show') &&
      !window.confirm(
        actionLabel[status] + ' for ' + v.customer + ' at ' + localTime(v.starts_at) + '?',
      )
    )
      return
    void run(async () => {
      await changeVisit(client, crypto.randomUUID(), v, status)
    })
  }
  const [selected, select] = useState('')
  const [manage, toggle] = useState(false)
  const visit = data?.visits.find((v) => v.id === selected)
  const close = () => {
    select('')
    toggle(false)
    edit(undefined)
    report('')
  }
  const title =
    booking !== undefined
      ? booking
        ? 'Reschedule appointment'
        : 'Book appointment'
      : manage
        ? 'Staff availability'
        : visit
          ? 'Appointment'
          : 'Appointments'
  return (
    <>
      <header>
        <h1>{title}</h1>
        <div className="catalog-actions">
          {booking !== undefined ? (
            <button disabled={busy} onClick={close}>
              Cancel
            </button>
          ) : visit || manage ? (
            <Back label="Appointments" close={close} />
          ) : (
            <>
              <DateField day={day} change={(d) => !busy && navigate(d || salonDay())} />
              <button className="primary" disabled={!data || busy} onClick={() => edit(null)}>
                <Plus size={17} />
                New appointment
              </button>
            </>
          )}
        </div>
      </header>
      {(failed || error) && (
        <p role="alert">
          {failed ? 'Unable to refresh appointments. Check your connection.' : error}{' '}
          <button disabled={busy} onClick={refresh}>
            Retry
          </button>
        </p>
      )}
      {!data ? (
        !failed && <p>Loading schedule…</p>
      ) : (
        <fieldset className="editor schedule" disabled={busy || failed}>
          {booking !== undefined ? (
            <Book
              client={client}
              day={day}
              row={booking ?? undefined}
              services={services}
              data={data}
              run={run}
              after={(d) => {
                close()
                navigate(d)
              }}
            />
          ) : manage ? (
            <section className="panel narrow">
              <Availability key={day} day={day} data={data} run={run} client={client} />
            </section>
          ) : visit ? (
            <section className="panel narrow">
              <div className="record-tools">
                <Person name={visit.customer} />
                <Badge label={statusOf(visit)} />
              </div>
              <p>
                {visit.mobile_hint} · {visitLabel(visit)}
              </p>
              {visit.lines.map((line, i) => (
                <div key={i} className="stat">
                  <strong>
                    {line.name} · {line.minutes} min
                  </strong>
                  {line.performer}
                </div>
              ))}
              <div className="schedule-actions">
                {transitions[visit.status].map((status, i) => (
                  <button
                    key={status}
                    className={i === 0 ? 'primary' : ''}
                    onClick={() => transition(visit, status)}
                  >
                    {actionLabel[status]}
                  </button>
                ))}
                {visit.status === 'booked' && (
                  <button onClick={() => edit(visit)}>Reschedule</button>
                )}
              </div>
            </section>
          ) : (
            <section className="panel records tall-rows">
              <div className="record-tools">
                <h2>{day === salonDay() ? 'Today’s schedule' : 'Daily schedule'}</h2>
                <div className="catalog-actions">
                  <button onClick={() => toggle(true)}>Staff availability</button>
                  <button aria-label="Refresh" onClick={refresh}>
                    <RefreshCw size={17} />
                  </button>
                </div>
              </div>
              <Grid
                columns={['Time', 'Customer', 'Service', 'Stylist', 'Status']}
                widths=".85fr 1.4fr 1.5fr 1fr 1.25fr"
                empty={!data.visits.length ? 'No appointments for this date.' : ''}
              >
                {data.visits.map((v, i) => (
                  <Row key={v.id} open={() => select(v.id)}>
                    <b>{timeLabel(localTime(v.starts_at))}</b>
                    <Person name={v.customer} index={i} />
                    <span>{v.lines.map((l) => l.name).join(', ')}</span>
                    <span>{v.lines.map((l) => l.performer).join(', ')}</span>
                    <Badge label={statusOf(v)} />
                  </Row>
                ))}
              </Grid>
            </section>
          )}
        </fieldset>
      )}
    </>
  )
}

function Book({
  client,
  day,
  row,
  services,
  data,
  run,
  after,
}: {
  client: Client
  day: string
  row?: Visit
  services: CatalogItem[]
  data: Schedule
  run: Run
  after: (day: string) => void
}) {
  const [form, set] = useState<Booking>(() =>
    row
      ? reschedule(row)
      : { day, start: '10:00', customer_id: '', lines: [{ item_id: '', employee_id: '' }] },
  )
  const [query, search] = useState('')
  const { data: rows, failed } = useCustomers(client, query)
  const [key, rekey] = useState(() => crypto.randomUUID())
  function update(fields: Partial<Booking>) {
    set({ ...form, ...fields })
    rekey(crypto.randomUUID())
  }
  function save() {
    void run(async () => {
      await bookVisit(client, key, form)
      after(form.day)
    })
  }
  const [other, preview] = useState<{ day: string; data: Schedule }>()
  const [unreachable, fail] = useState(false)
  useEffect(() => {
    let active = true
    preview(undefined)
    fail(false)
    if (form.day && form.day !== day)
      schedule(client, form.day)
        .then((d) => {
          if (active) preview({ day: form.day, data: d })
        })
        .catch(() => {
          if (active) fail(true)
        })
    return () => {
      active = false
    }
  }, [day, form.day, client, data])
  const calendar = form.day === day ? data : other?.day === form.day ? other.data : undefined
  const options = calendar && bookingOptions(calendar, services, form)
  return (
    <div className="page-pair">
      <section className="panel">
        {row && <h2>{row.customer}</h2>}
        <form
          className="stretch"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          {!row && (
            <>
              <div className="customer-picker">
                <label>
                  Customer
                  <select
                    required
                    value={form.customer_id}
                    onChange={(e) => update({ customer_id: e.target.value })}
                  >
                    <option value="">Choose customer</option>
                    {rows.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {maskMobile(c.mobile)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Find customer
                  <input
                    type="search"
                    placeholder="Name or mobile"
                    value={query}
                    onChange={(e) => {
                      search(e.target.value)
                      update({ customer_id: '' })
                    }}
                  />
                </label>
              </div>
              {failed && <p role="alert">Could not load customers.</p>}
            </>
          )}
          {form.lines.map((line, i) => (
            <div className="service-choice" key={i}>
              <label>
                Service {form.lines.length > 1 ? i + 1 : ''}
                <select
                  required
                  value={line.item_id}
                  onChange={(e) =>
                    update({
                      lines: form.lines.map((l, n) =>
                        i === n ? { ...l, item_id: e.target.value } : l,
                      ),
                    })
                  }
                >
                  <option value="">Choose service</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {s.duration_min} min
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Stylist
                <select
                  required
                  value={line.employee_id}
                  onChange={(e) =>
                    update({
                      lines: form.lines.map((l, n) =>
                        i === n ? { ...l, employee_id: e.target.value } : l,
                      ),
                    })
                  }
                >
                  <option value="">Choose performer</option>
                  {calendar?.roster.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {day === form.day ? ' · ' + p.start + ' – ' + p.end : ''}
                    </option>
                  ))}
                </select>
              </label>
              {form.lines.length > 1 && (
                <button
                  type="button"
                  onClick={() => update({ lines: form.lines.filter((_, n) => i !== n) })}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => update({ lines: [...form.lines, { item_id: '', employee_id: '' }] })}
          >
            <Plus size={15} />
            Add service
          </button>
          <label>
            Date
            <input
              required
              type="date"
              min={salonDay()}
              value={form.day}
              onChange={(e) => update({ day: e.target.value })}
            />
          </label>
          <label>
            Time
            <input
              required
              type="time"
              value={form.start}
              onChange={(e) => update({ start: e.target.value })}
            />
          </label>
          {options && (
            <div className={'suggestion ' + (options.available ? 'hue2' : 'hue3')}>
              {options.available && options.end ? (
                <>
                  <Check size={16} />
                  Available until {timeLabel(options.end)} · {options.duration} min
                </>
              ) : (
                'Choose an available time.'
              )}
            </div>
          )}
          <div className="bottom">
            <button disabled={!options?.available} className="primary">
              <Check size={17} />
              Save appointment
            </button>
          </div>
        </form>
      </section>
      <section className="panel">
        <h2>Available times</h2>
        <div className="slot-list">
          {!options ? (
            <p>
              {unreachable
                ? 'Unable to load times. Reselect the date to retry.'
                : 'Choose a service and stylist.'}
            </p>
          ) : !options.slots.length ? (
            <p>No available times for this date.</p>
          ) : (
            options.slots.map((t) => (
              <button
                key={t}
                className="slot-option"
                aria-pressed={t === form.start}
                onClick={() => update({ start: t })}
              >
                {timeLabel(t)}
                {t === form.start ? <Check size={17} /> : <Circle size={17} />}
              </button>
            ))
          )}
        </div>
      </section>
    </div>
  )
}

function Availability({
  client,
  day,
  data,
  run,
}: {
  client: Client
  day: string
  data: Schedule
  run: Run
}) {
  const [employee, select] = useState(data.roster[0]?.id ?? '')
  const [kind, mode] = useState('shift')
  const [start, from] = useState(data.roster[0]?.start ?? '10:00')
  const [end, to] = useState(data.roster[0]?.end ?? '19:00')
  async function change(entry: Record<string, string>) {
    await run(async () => {
      const result = await client.rpc('set_availability', {
        request_key: crypto.randomUUID(),
        entry,
      })
      if (result.error) throw result.error
    })
  }
  return (
    <>
      <h2>Staff availability</h2>
      {data.roster.map((p) => (
        <div key={p.id} className="movement">
          <span>
            {p.name}
            <small>
              {p.start} – {p.end}
            </small>
          </span>
          {p.custom && (
            <button onClick={() => change({ kind: 'reset', day, employee_id: p.id })}>
              Reset shift
            </button>
          )}
        </div>
      ))}
      {data.blocks.map((b) => (
        <div key={b.id} className="movement">
          <span>
            {b.employee} · {b.kind}
            <small>
              {localTime(b.start)} – {localTime(b.end)}
            </small>
          </span>
          <button onClick={() => change({ kind: 'release', id: b.id })}>Release</button>
        </div>
      ))}
      <form
        className="availability"
        onSubmit={(e) => {
          e.preventDefault()
          void change({ employee_id: employee, kind, day, start, end })
        }}
      >
        <label>
          Employee
          <select
            value={employee}
            onChange={(e) => {
              const person = data.roster.find((p) => p.id === e.target.value)!
              select(person.id)
              from(person.start)
              to(person.end)
            }}
          >
            {data.roster.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Change for {day}
          <select value={kind} onChange={(e) => mode(e.target.value)}>
            <option value="shift">Set shift</option>
            <option value="leave">Record leave</option>
            <option value="block">Block time</option>
          </select>
        </label>
        <div className="times">
          <label>
            Start
            <input required type="time" value={start} onChange={(e) => from(e.target.value)} />
          </label>
          <label>
            End
            <input required type="time" value={end} onChange={(e) => to(e.target.value)} />
          </label>
        </div>
        <button className="primary" disabled={!employee || day < salonDay() || end <= start}>
          Save availability
        </button>
      </form>
    </>
  )
}
