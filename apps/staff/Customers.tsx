import { useEffect, useState } from 'react'
import { colors } from './theme'
import { Avatar, Heading, Next, Panes, u, Metric, useTablet } from './Layout'
import { ChevronRight, Wind, Search } from 'lucide-react-native'
import { maskMobile, dateLabel, formatLkr, statusOf } from '@beautyos/shared'
import { Pressable, Switch, Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  customerForm,
  mobileNumber,
  nextBirthday,
  salonDay,
  suggestBirthday,
  visitError,
  visitLabel,
  type Client,
  type Customer,
  type Visit,
} from '@beautyos/shared'
import { Action, s } from './Controls'
import { useWork } from './Work'
import { findPeople, localId, syncStatus, syncLabel } from './offline'

export function CustomerSearch({
  client,
  onSelect,
  initial,
}: {
  client: Client
  initial?: (row: Customer) => void
  onSelect: (row: Customer) => void
}) {
  const [query, search] = useState('')
  const work = useWork()
  const rows = findPeople(work.view.people, query)
  const statuses = syncStatus(work.state)
  const online = work.online
  useEffect(() => {
    if (!online) return
    const timer = setTimeout(() => void work.search(query), 220)
    return () => clearTimeout(timer)
  }, [work, query, online])
  useEffect(() => {
    if (!query && rows[0]) initial?.(rows[0])
  }, [query, rows[0]?.id])
  return (
    <>
      <View style={[s.input, u.inline]}>
        <Search color={colors.muted} size={20} />
        <TextInput
          style={[s.grow, { fontFamily: 'Inter', fontSize: 16, color: colors.plum }]}
          accessibilityLabel="Search customers"
          placeholder="Find by name or mobile number"
          value={query}
          onChangeText={search}
        />
      </View>
      <Text style={u.sub}>{query ? 'Search results' : 'Recent customers'}</Text>
      {!online && (
        <Text style={s.meta}>Showing recent customers and profiles saved on this device.</Text>
      )}
      {!rows.length ? (
        <Text style={s.meta}>{rows ? 'No matching customers.' : 'Loading…'}</Text>
      ) : (
        <View style={u.list}>
          {rows.map((c, i) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              style={u.row}
              onPress={() => onSelect(c)}
            >
              <Avatar name={c.name} index={i} />
              <View style={s.grow}>
                <Text style={s.name}>{c.name}</Text>
                <Text style={s.meta}>
                  {maskMobile(c.mobile)}
                  {c.shared ? ' · Shared mobile' : ''}
                  {statuses.has(c.id) ? ' · ' + syncLabel[statuses.get(c.id)!] : ''}
                </Text>
              </View>
              <ChevronRight size={17} color={colors.muted} />
            </Pressable>
          ))}
        </View>
      )}
    </>
  )
}

type Props = {
  client: Client
  offline: boolean
  onBill: (row: Customer) => void
  onBook: (row: Customer) => void
}
export function Customers({ client, offline, onBill, onBook }: Props) {
  const work = useWork()
  const [selected, select] = useState<Customer | null>()
  const row =
    selected &&
    (work.view.people.find((c) => c.id === (work.state.ids[selected.id] ?? selected.id)) ??
      selected)
  const [editing, edit] = useState(false)
  const history = row
    ? (work.view.history[row.id] ??
      Object.values(work.view.days)
        .flatMap((d) => d.visits)
        .filter((v) => v.customer_id === row.id))
    : []
  useEffect(() => {
    if (row && !offline) void work.visits(row)
  }, [work, row?.id, offline])
  const wide = useTablet()
  const [tick, reload] = useState(0)
  const detail = editing ? (
    <>
      <Heading title={row ? 'Edit customer' : 'Add customer'} back={() => edit(false)} />
      <Profile
        client={client}
        offline={offline}
        row={row ?? undefined}
        saved={(c) => {
          select(c)
          edit(false)
          reload((n) => n + 1)
        }}
      />
    </>
  ) : row ? (
    <>
      <Heading title="Customer details" back={wide ? undefined : () => select(undefined)} />
      <View style={[s.line, u.inline]}>
        <Avatar name={row.name} />
        <View style={s.grow}>
          <Text style={u.sub}>{row.name}</Text>
          <Text style={s.meta}>
            {maskMobile(row.mobile)}
            {row.shared ? ' · Shared mobile' : ''}
          </Text>
        </View>
        <Action subtle title="Edit" onPress={() => edit(true)} />
      </View>
      <Metric label="Last visit" value={row.last_visit ? dateLabel(row.last_visit, 'long') : '—'} />
      <Metric
        label="Birthday"
        value={row.birthday ? dateLabel(nextBirthday(row.birthday)!, 'birthday') : '—'}
      />
      <Metric label="Visits" value={String(row.visits ?? '—')} />
      <Text style={u.sub}>Visit history</Text>
      {offline && <Text style={s.meta}>Saved visits only</Text>}
      {!history.length ? (
        <Text style={s.meta}>{history ? 'No visits yet.' : 'Loading…'}</Text>
      ) : (
        history.map((v) => (
          <View style={u.row} key={v.id}>
            <View style={s.symbol}>
              <Wind color={colors.accent} size={19} />
            </View>
            <View style={s.grow}>
              <Text style={s.name}>{v.lines.map((l) => l.name).join(', ')}</Text>
              <Text style={s.meta}>
                {dateLabel(salonDay(new Date(v.starts_at)))} ·{' '}
                {v.total_cents != null ? formatLkr(v.total_cents) : statusOf(v)}
              </Text>
              <Text style={s.meta}>{visitLabel(v)}</Text>
            </View>
          </View>
        ))
      )}
      <View style={u.bottom}>
        <Action title="Book appointment" subtle onPress={() => onBook(row)} />
        <Next title="Add to bill" onPress={() => onBill(row)} />
      </View>
    </>
  ) : null
  return (
    <Panes detail={detail} focus={!!detail} screen={editing ? 'profile' : row?.id}>
      <View style={s.heading}>
        <Text style={s.title}>Customers</Text>
        <Action
          title="+  Add customer"
          disabled={editing}
          onPress={() => {
            select(null)
            edit(true)
          }}
        />
      </View>
      <CustomerSearch
        key={tick}
        client={client}
        initial={wide ? (c) => select((prev) => (prev === undefined ? c : prev)) : undefined}
        onSelect={(c) => {
          if (!editing) select(c)
        }}
      />
    </Panes>
  )
}

function Profile({
  client,
  row,
  saved,
  offline,
}: {
  client: Client
  row?: Customer
  offline: boolean
  saved: (c: Customer) => void
}) {
  const [form, set] = useState(() => customerForm(row))
  const [key, rekey] = useState(() => randomUUID())
  const [nic, enter] = useState('')
  const [suggesting, toggle] = useState(false)
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const work = useWork()
  const phone = mobileNumber(form.mobile)
  const matches = work.view.people.filter(
    (c) => c.mobile === phone && c.id !== (row && (work.state.ids[row.id] ?? row.id)),
  )
  useEffect(() => {
    if (phone && !offline) void work.search(phone)
  }, [work, phone, offline])
  function change(fields: Partial<typeof form>) {
    set({ ...form, ...fields })
    rekey(randomUUID())
    report('')
  }
  function suggest() {
    const date = suggestBirthday(nic)
    enter('')
    if (!date) {
      report('Could not suggest a date. Check the format or enter the birthday manually.')
      return
    }
    change({ birthday: date })
    toggle(false)
  }
  async function save() {
    if (busy) return
    lock(true)
    enter('')
    try {
      await work.submit({ op: 'customer', key, form })
      const id = form.id ?? localId(key)
      const result = work.view.people.find((c) => c.id === (work.state.ids[id] ?? id))
      if (!result) throw Error('Profile saved. Search by mobile to reopen it.')
      saved(result)
    } catch (e) {
      report(visitError(e))
    } finally {
      lock(false)
    }
  }
  return (
    <View style={{ gap: 12, flexGrow: 1 }} pointerEvents={busy ? 'none' : 'auto'}>
      <Text style={s.label}>Full name</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Customer name"
        value={form.name}
        onChangeText={(name) => change({ name })}
        maxLength={100}
      />
      <Text style={s.label}>Mobile number</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Mobile"
        value={form.mobile}
        onChangeText={(mobile) => change({ mobile, allow_shared: false })}
        keyboardType="phone-pad"
        placeholder="077 123 4567"
      />
      {!!matches.length && (
        <>
          <Text style={s.warning}>Also used by {matches.map((c) => c.name).join(', ')}</Text>
          <View style={s.heading}>
            <Text style={s.label}>Confirm shared number</Text>
            <Switch
              value={form.allow_shared}
              onValueChange={(allow_shared) => change({ allow_shared })}
            />
          </View>
        </>
      )}
      <Text style={s.label}>Optional birthday · YYYY-MM-DD</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Birthday"
        value={form.birthday ?? ''}
        onChangeText={(birthday) => change({ birthday })}
        placeholder="Leave blank to skip"
        maxLength={10}
      />
      {form.birthday ? (
        <>
          <Text style={s.meta}>
            Check the year and date with the customer. Correct them before confirming.
          </Text>
          <Action subtle title="Remove birthday" onPress={() => change({ birthday: null })} />
        </>
      ) : null}
      <Action
        subtle
        title={suggesting ? 'Skip NIC' : 'Suggest from NIC with permission'}
        onPress={() => {
          enter('')
          toggle(!suggesting)
        }}
      />
      {suggesting && (
        <>
          <Text style={s.meta}>
            Calculated on this device. Legacy V/X numbers suggest a year in the 1900s.
          </Text>
          <TextInput
            style={s.input}
            accessibilityLabel="Optional NIC"
            value={nic}
            onChangeText={enter}
            autoCorrect={false}
            autoComplete="off"
            importantForAutofill="no"
            maxLength={12}
            secureTextEntry
          />
          {suggestBirthday(nic) ? (
            <View style={[s.customer, { padding: 16, gap: 12, backgroundColor: colors.highlight }]}>
              <Text style={s.accent}>Suggested birthday</Text>
              <Text style={s.title}>{dateLabel(suggestBirthday(nic)!, 'long')}</Text>
              <Text style={s.meta}>
                Confirm with the customer. Only the birthday will be saved.
              </Text>
              <View style={s.heading}>
                <Action
                  title="Skip"
                  subtle
                  onPress={() => {
                    enter('')
                    toggle(false)
                  }}
                />
                <Action title="Confirm" onPress={suggest} />
              </View>
            </View>
          ) : (
            <Action title="Suggest date and clear NIC" onPress={suggest} />
          )}
        </>
      )}
      <View style={s.heading}>
        <Text style={[s.label, s.grow]}>Customer opted in to marketing</Text>
        <Switch value={form.marketing} onValueChange={(marketing) => change({ marketing })} />
      </View>
      {!!error && <Text style={s.warning}>{error}</Text>}
      <Action
        title={busy ? 'Saving…' : form.birthday ? 'Confirm birthday and save' : 'Save customer'}
        disabled={busy || suggesting || (!form.allow_shared && !!matches.length)}
        onPress={save}
      />
    </View>
  )
}
