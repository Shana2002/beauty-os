import { useEffect, useState } from 'react'
import { Avatar, Heading, Next, Panes, u, Metric, useTablet } from './Layout'
import { ChevronRight, Wind, Search } from 'lucide-react-native'
import { maskMobile, dateLabel, formatLkr, statusOf } from '@flash/shared'
import { Pressable, Switch, Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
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
  type Visit,
} from '@flash/shared'
import { Action, s } from './Controls'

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
  const [rows, list] = useState<Customer[]>()
  const [error, report] = useState(false)
  useEffect(() => {
    let active = true
    const timer = setTimeout(
      () =>
        customers(client, query)
          .then((data) => {
            if (active) {
              list(data)
              if (!query && data[0]) initial?.(data[0])
              report(false)
            }
          })
          .catch(() => {
            if (active) report(true)
          }),
      220,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [client, query])
  return (
    <>
      <View style={[s.input, u.inline]}>
        <Search color="#776973" size={20} />
        <TextInput
          style={[s.grow, { fontSize: 16, color: '#30222e' }]}
          accessibilityLabel="Search customers"
          placeholder="Find by name or mobile number"
          value={query}
          onChangeText={search}
        />
      </View>
      <Text style={u.sub}>{query ? 'Search results' : 'Recent customers'}</Text>
      {error ? (
        <Text style={s.warning}>Unable to load customers. Check the connection.</Text>
      ) : !rows?.length ? (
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
                </Text>
              </View>
              <ChevronRight size={17} color="#776973" />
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
  const [row, select] = useState<Customer | null>()
  const [editing, edit] = useState(false)
  const [history, show] = useState<Visit[]>()
  const [error, fail] = useState(false)
  useEffect(() => {
    if (!row) return
    let active = true
    show(undefined)
    fail(false)
    visitHistory(client, row.id)
      .then((data) => {
        if (active) show(data)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [client, row])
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
      {error ? (
        <Text style={s.warning}>Unable to load visits.</Text>
      ) : !history?.length ? (
        <Text style={s.meta}>{history ? 'No visits yet.' : 'Loading…'}</Text>
      ) : (
        history.map((v) => (
          <View style={u.row} key={v.id}>
            <View style={s.symbol}>
              <Wind color="#85274c" size={19} />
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
        <Action title="Book appointment" subtle disabled={offline} onPress={() => onBook(row)} />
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
          disabled={editing || offline}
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
  const [matches, list] = useState<Customer[]>([])
  const phone = mobileNumber(form.mobile)
  useEffect(() => {
    let active = true
    list([])
    if (phone)
      customers(client, phone)
        .then((rows) => {
          if (active) list(rows.filter((c) => c.mobile === phone && c.id !== row?.id))
        })
        .catch(() => {
          if (active) report('Could not check for matching numbers.')
        })
    return () => {
      active = false
    }
  }, [client, phone, row])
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
      const id = await saveCustomer(client, key, form)
      const result = (await customers(client, form.mobile)).find((c) => c.id === id)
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
            <View style={[s.customer, { padding: 16, gap: 12, backgroundColor: '#fff4f7' }]}>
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
        disabled={busy || offline || suggesting || (!form.allow_shared && !!matches.length)}
        onPress={save}
      />
    </View>
  )
}
