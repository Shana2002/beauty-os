import { useEffect, useState } from 'react'
import { colors } from './theme'
import { Avatar, Heading, Panes, Select, Status, Metric, Next, u, useTablet } from './Layout'
import { ChevronLeft, ChevronRight, Scissors } from 'lucide-react-native'
import { bookingOptions, statusOf, dateLabel, timeLabel, formatLkr } from '@beautyos/shared'
import { Alert, Text, TextInput, View, Pressable, useWindowDimensions } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  actionLabel,
  appointmentDraft,
  localTime,
  reschedule,
  salonDay,
  shiftDay,
  transitions,
  visitError,
  visitLabel,
  visitServices,
  watchCalendar,
  type Booking,
  type Client,
  type Customer,
  type Visit,
} from '@beautyos/shared'
import { Action, s } from './Controls'
import { useWork } from './Work'
import { scheduleFor, localId, syncStatus, syncLabel } from './offline'
import { CustomerSearch } from './Customers'

type Props = {
  profile: () => void
  account: string
  client: Client
  offline: boolean
  initial?: Customer
  consumed: () => void
  hasDraft: boolean
  openBill: (draft: Awaited<ReturnType<typeof appointmentDraft>>) => void
}
export function Calendar({
  profile,
  account,
  client,
  offline,
  initial,
  consumed,
  hasDraft,
  openBill,
}: Props) {
  const [day, go] = useState(() => salonDay())
  const [tick, reload] = useState(0)
  const work = useWork()
  const statuses = syncStatus(work.state)
  function status(v: Visit) {
    const pending = statuses.get(v.id)
    return pending ? syncLabel[pending] : statusOf(v)
  }
  const data = scheduleFor(work.view, day)
  const services = work.view.catalog?.items.filter((i) => i.kind === 'service' && i.active) ?? []
  const [form, set] = useState<Booking>()
  const [name, label] = useState('')
  const [key, rekey] = useState(() => randomUUID())
  const [filter, filterBy] = useState('')
  const [selected, select] = useState('')
  const [filtering, toggle] = useState(false)
  const wide = useTablet()
  const roomy = useWindowDimensions().width >= 930
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const refresh = () => reload((t) => t + 1)
  function update(next: Booking | undefined) {
    set(next)
    rekey(randomUUID())
    report('')
  }
  function start(c?: Customer) {
    select('')
    label(c?.name ?? '')
    update({
      customer_id: c?.id ?? '',
      day,
      start: '10:00',
      lines: [{ item_id: '', employee_id: '' }],
    })
  }
  useEffect(() => {
    if (initial) {
      start(initial)
      consumed()
    }
  }, [initial])
  useEffect(() => {
    if (!offline) return watchCalendar(client, refresh)
  }, [client, offline])
  useEffect(() => {
    if (!offline) void work.day(day)
  }, [work, day, tick, offline])
  function navigate(d: string) {
    select('')
    go(d)
    report('')
    if (form) update({ ...form, day: d })
  }
  async function run(task: () => Promise<void>) {
    if (busy) return
    lock(true)
    report('')
    try {
      await task()
      refresh()
    } catch (e) {
      report(visitError(e))
      refresh()
    } finally {
      lock(false)
    }
  }
  function transition(row: Visit, status: Visit['status']) {
    const apply = () =>
      void run(async () => {
        await work.submit({ op: 'status', key: randomUUID(), row, action: status })
      })
    if (status === 'cancelled' || status === 'no_show')
      Alert.alert(actionLabel[status] + '?', row.customer + ' · ' + visitLabel(row), [
        { text: 'Back', style: 'cancel' },
        { text: actionLabel[status], onPress: apply },
      ])
    else apply()
  }
  async function createBill(row: Visit) {
    const catalog = work.view.catalog
    const lines = row.lines.map((l) => {
      const item = catalog?.items.find(
        (i) => i.id === l.item_id && i.active && i.kind === 'service',
      )
      if (!item || !catalog?.providers.some((p) => p.id === l.employee_id))
        throw Error('Refresh the services and staff list before billing.')
      return { item, quantity: 1, provider: l.employee_id }
    })
    let bill_id = row.bill_id
    if (!bill_id) {
      const key = randomUUID()
      await work.submit({ op: 'status', key, row, action: 'create_bill' })
      bill_id = work.state.ids[localId(key)] ?? localId(key)
    }
    openBill({
      lines,
      customer: {
        name: row.customer,
        customer_id: row.customer_id,
        mobile_hint: row.mobile_hint,
        appointment_id: row.id,
        bill_id,
      },
    })
  }
  const disabled = busy
  const rows =
    data?.visits.filter((v) => !filter || v.lines.some((l) => l.employee_id === filter)) ?? []
  const row =
    rows.find((v) => v.id === (work.state.ids[selected] ?? selected)) ??
    (wide ? rows[0] : undefined)
  const options = form && data ? bookingOptions(data, services, form) : null
  const prices = row?.lines.map((l) => services.find((i) => i.id === l.item_id)?.price_cents)
  const total =
    row?.total_cents ??
    (prices?.every((p) => p != null) ? prices.reduce<number>((a, b) => a + (b ?? 0), 0) : undefined)
  const notice = !!error && (
    <Text style={s.warning} accessibilityLiveRegion="polite">
      {error}
    </Text>
  )
  const dates = (
    <View style={u.inline}>
      <Pressable
        style={u.square}
        accessibilityLabel="Previous day"
        disabled={busy}
        onPress={() => navigate(shiftDay(day, -1))}
      >
        <ChevronLeft size={19} color={colors.muted} />
      </Pressable>
      <Pressable
        style={s.grow}
        disabled={busy}
        onPress={() => (day === salonDay() ? refresh() : navigate(salonDay()))}
      >
        <Text style={s.name}>{dateLabel(day, 'weekday')}</Text>
      </Pressable>
      <Pressable
        style={u.square}
        accessibilityLabel="Next day"
        disabled={busy}
        onPress={() => navigate(shiftDay(day, 1))}
      >
        <ChevronRight size={19} color={colors.muted} />
      </Pressable>
    </View>
  )
  function lineChange(index: number, fields: Partial<Booking['lines'][number]>) {
    if (form)
      update({
        ...form,
        lines: form.lines.map((l, i) => (i === index ? { ...l, ...fields } : l)),
      })
  }
  const detail = form ? (
    <View style={{ flexGrow: 1, gap: 14 }} pointerEvents={busy ? 'none' : 'auto'}>
      <Heading
        title={form.id ? 'Reschedule' : wide ? 'Appointment' : 'New appointment'}
        back={() => update(undefined)}
      />
      <Text style={s.label}>Customer</Text>
      {name ? (
        <View style={u.inline}>
          <Avatar name={name} />
          <Text style={[s.name, s.grow]}>{name}</Text>
          {!form.id && (
            <Action
              subtle
              title="Change"
              onPress={() => {
                label('')
                update({ ...form, customer_id: '' })
              }}
            />
          )}
        </View>
      ) : (
        <CustomerSearch
          client={client}
          onSelect={(c) => {
            label(c.name)
            update({ ...form, customer_id: c.id })
          }}
        />
      )}
      {form.lines.map((l, i) => (
        <View key={i} style={{ gap: 14 }}>
          <Select
            label="Service"
            options={services.map((x) => ({
              id: x.id,
              name: x.name + ' · ' + x.duration_min + ' min',
            }))}
            value={l.item_id}
            change={(item_id) => lineChange(i, { item_id })}
          />
          <Select
            label="Stylist"
            options={data?.roster ?? []}
            value={l.employee_id}
            change={(employee_id) => lineChange(i, { employee_id })}
          />
          {form.lines.length > 1 && (
            <Action
              subtle
              title="Remove service"
              onPress={() => update({ ...form, lines: form.lines.filter((_, n) => n !== i) })}
            />
          )}
        </View>
      ))}
      <Action
        subtle
        title="+ Add service"
        onPress={() =>
          update({ ...form, lines: [...form.lines, { item_id: '', employee_id: '' }] })
        }
      />
      <Text style={s.label}>Date</Text>
      {dates}
      <Text style={s.label}>Time · HH:MM</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Start time"
        value={form.start}
        maxLength={5}
        onChangeText={(start) => update({ ...form, start })}
      />
      {options && (
        <>
          <Select
            label=""
            placeholder={options.slots.length ? 'Available times' : 'No times available'}
            options={options.slots.map((t) => ({ id: t, name: timeLabel(t) }))}
            value={form.start}
            change={(start) => update({ ...form, start })}
          />
          {options.available && options.end ? (
            <View style={u.notice}>
              <Text style={s.good}>
                {offline ? 'Tentative' : 'Available'} · {timeLabel(form.start)} –{' '}
                {timeLabel(options.end)}
              </Text>
            </View>
          ) : (
            <Text style={s.warning}>Choose an available time.</Text>
          )}
        </>
      )}
      {notice}
      <View style={u.bottom}>
        <Next
          title="Save booking"
          disabled={disabled || !form.customer_id || !options?.available || day < salonDay()}
          onPress={() =>
            run(async () => {
              await work.submit({ op: 'booking', key, form, name })
              update(undefined)
              filterBy('')
            })
          }
        />
      </View>
    </View>
  ) : row ? (
    <>
      <Heading title="Appointment" back={!wide ? () => select('') : undefined} />
      <View style={u.inline}>
        <Avatar name={row.customer} index={rows.indexOf(row)} />
        <View style={s.grow}>
          <Text style={u.sub}>{row.customer}</Text>
          <Text style={s.meta}>{row.mobile_hint}</Text>
        </View>
      </View>
      <Status label={status(row)} />
      {statuses.has(row.id) && !row.outstanding && <Text style={s.meta}>{statusOf(row)}</Text>}
      {row.lines.map((l, i) => (
        <View key={i} style={[s.line, u.inline]}>
          <View style={s.symbol}>
            <Scissors size={20} color={colors.accent} />
          </View>
          <View style={s.grow}>
            <Text style={s.name}>{l.name}</Text>
            <Text style={s.meta}>
              {l.minutes} minutes · {l.performer}
            </Text>
          </View>
        </View>
      ))}
      <Metric label="Start time" value={timeLabel(localTime(row.starts_at))} />
      <Metric label="End time" value={timeLabel(localTime(row.ends_at))} />
      {total != null && (
        <Metric
          label={
            statuses.has(row.id) && row.outstanding
              ? 'Saved bill'
              : row.receipt
                ? 'Paid · #FS-' + row.receipt
                : row.outstanding
                  ? 'Outstanding'
                  : 'Service price'
          }
          value={formatLkr(total)}
        />
      )}
      {notice}
      <View style={u.bottom}>
        {row.status === 'booked' && (
          <Action
            title="Reschedule"
            disabled={disabled}
            subtle
            onPress={() => {
              label(row.customer)
              update(reschedule(row))
            }}
          />
        )}
        {transitions[row.status]
          .slice()
          .reverse()
          .map((status) => (
            <Action
              key={status}
              title={actionLabel[status]}
              disabled={disabled}
              subtle={status === 'cancelled' || status === 'no_show'}
              onPress={() => transition(row, status)}
            />
          ))}
        {row.status === 'completed' && !row.receipt && !row.outstanding && (
          <Next
            title={row.bill_id ? 'Open bill' : 'Create bill'}
            disabled={disabled}
            onPress={() => {
              if (hasDraft) {
                Alert.alert('Bill already open', 'Finish or clear the current bill first.')
                return
              }
              void run(() => createBill(row))
            }}
          />
        )}
      </View>
    </>
  ) : null
  return (
    <Panes screen={form ? 'booking' : row?.id} detail={detail} focus={!!form || !!row}>
      <View style={s.heading}>
        <Text style={s.title}>Today</Text>
        {!wide && (
          <Pressable accessibilityLabel="Account and receipts" onPress={profile}>
            <Avatar name={account} />
          </Pressable>
        )}
        {wide && (
          <Action
            title="+  New appointment"
            disabled={disabled || !!form}
            onPress={() => start()}
          />
        )}
      </View>
      {wide ? (
        dates
      ) : (
        <View style={s.heading}>
          <Pressable onPress={() => toggle(!filtering)}>
            <Text style={u.sub}>{dateLabel(day, 'full').replace(/ \d{4}$/, '')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[s.button, { backgroundColor: colors.highlight, minHeight: 44 }]}
            disabled={disabled}
            onPress={() => start()}
          >
            <Text style={s.accent}>＋ Book</Text>
          </Pressable>
        </View>
      )}
      {wide && (
        <View style={s.heading}>
          <Text style={u.sub}>
            {rows.length} appointment{rows.length !== 1 ? 's' : ''}
          </Text>
          <Action
            title={data?.roster.find((p) => p.id === filter)?.name ?? 'All stylists'}
            subtle
            onPress={() => toggle(!filtering)}
          />
        </View>
      )}
      {!wide && (
        <Action
          subtle
          title={data?.roster.find((p) => p.id === filter)?.name ?? 'Date and stylists'}
          onPress={() => toggle(!filtering)}
        />
      )}
      {filtering && (
        <View style={u.list}>
          {!wide && dates}
          {[{ id: '', name: 'All stylists' }, ...(data?.roster ?? [])].map((p) => (
            <Action
              subtle
              key={p.id}
              title={p.name}
              onPress={() => {
                filterBy(p.id)
                toggle(false)
                select('')
              }}
            />
          ))}
        </View>
      )}
      {offline && (
        <Text style={s.meta}>
          {work.view.days[day]
            ? 'Saved calendar. Times are confirmed after sync.'
            : 'No saved schedule for this date. Using the last downloaded staff hours. Bookings are tentative.'}
        </Text>
      )}
      {!detail && notice}
      <View style={roomy ? u.list : undefined}>
        {!rows.length && (
          <Text style={s.empty}>
            {data
              ? offline
                ? 'No saved appointments for this date.'
                : 'No appointments for this date.'
              : error
                ? 'Schedule unavailable'
                : 'Loading appointments…'}
          </Text>
        )}
        {rows.map((v, i) => (
          <Pressable
            key={v.id}
            style={u.row}
            accessibilityRole="button"
            disabled={busy || !!form}
            onPress={() => {
              select(v.id)
              report('')
            }}
          >
            <View style={{ width: 72 }}>
              <Text style={s.money}>{timeLabel(localTime(v.starts_at))}</Text>
              {!roomy && v.lines.length === 1 && <Text style={s.meta}>{v.lines[0].performer}</Text>}
            </View>
            {roomy && <Avatar name={v.customer} index={i} />}
            <View style={s.grow}>
              <Text style={s.name}>{v.customer}</Text>
              <Text style={s.meta}>
                {roomy || v.lines.length !== 1 ? visitServices(v) : v.lines[0].name}
              </Text>
            </View>
            <View>
              <Status label={status(v)} />
            </View>
            {roomy && <ChevronRight size={16} color={colors.muted} />}
          </Pressable>
        ))}
      </View>
      {data?.blocks.map((b) => (
        <Text key={b.id} style={s.meta}>
          {b.employee} · {b.kind} · {localTime(b.start)} – {localTime(b.end)}
        </Text>
      ))}
      <Action
        subtle
        title="Refresh"
        onPress={() => {
          report('')
          refresh()
        }}
        disabled={busy}
      />
    </Panes>
  )
}
