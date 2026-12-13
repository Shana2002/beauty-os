import { useEffect, useRef, useState } from 'react'
import { expenseTotals, dateLabel, localTime, timeLabel, salonDay } from '@flash/shared'
import { Heading, Metric, Next, Select, Total, Panes, u, useTablet } from './Layout'
import { ShoppingBag, ChevronRight, Landmark } from 'lucide-react-native'
import { Pressable, Text, TextInput, View } from 'react-native'
import { getDocumentAsync } from 'expo-document-picker'
import { File, Paths } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import {
  expenseEntry,
  expenses,
  formatLkr,
  loadDrawer,
  parseLkr,
  settings,
  type Client,
  type Expense,
} from '@flash/shared'
import { Action, s } from './Controls'
import { usePosting } from './Payment'

export function Expenses({
  client,
  offline,
  visible,
}: {
  client: Client
  offline: boolean
  visible: boolean
}) {
  const [config, set] = useState<ReturnType<typeof settings.parse>>()
  const [rows, list] = useState<Expense[]>([])
  const [adding, add] = useState(false)
  const [expanded, expand] = useState('')
  const wide = useTablet()
  const [amount, enter] = useState('')
  const [category, choose] = useState('')
  const [date, setDate] = useState('')
  const [source, select] = useState<'drawer' | 'bank'>('drawer')
  const [note, describe] = useState('')
  const [file, attach] = useState<{ bytes: ArrayBuffer; type: string; name: string }>()
  const [message, report] = useState('')
  const [success, confirm] = useState('')
  const [tick, refresh] = useState(0)
  const [preparing, prepare] = useState(false)
  const working = useRef(false)
  const { pending, busy, error, send } = usePosting(client)
  const cents = parseLkr(amount)
  const frozen = !!pending || preparing || busy
  useEffect(() => {
    if (!visible || offline) return
    let active = true
    async function load() {
      const [options, history] = await Promise.all([
        client.rpc('checkout_settings'),
        client.rpc('transaction_history', { kind: 'expenses', search: '' }),
      ])
      if (!active) return
      const policy = settings.parse(options.data)
      list(expenses.parse(history.data))
      set(policy)
      setDate((d) => d || policy.today)
      report('')
    }
    load().catch(() => {
      if (active) report('Unable to load expenses. Refresh to try again.')
    })
    return () => {
      active = false
    }
  }, [client, tick, visible, offline])
  async function pick() {
    report('')
    try {
      const result = await getDocumentAsync({
        type: ['image/jpeg', 'image/png', 'application/pdf'],
        copyToCacheDirectory: true,
      })
      if (result.canceled) return
      const asset = result.assets[0]
      const local = new File(asset.uri)
      try {
        if (local.size > 5 * 1024 * 1024) {
          report('Select a receipt up to 5 MB.')
          return
        }
        attach({
          bytes: await local.arrayBuffer(),
          name: asset.name,
          type: asset.mimeType ?? 'application/octet-stream',
        })
      } finally {
        if (local.uri.startsWith(Paths.cache.uri + '/')) local.delete()
      }
    } catch {
      report('Could not read the attachment. Choose a JPEG, PNG or PDF.')
    }
  }
  function finish(value: unknown) {
    const posted = expenseEntry.parse(value)
    confirm(
      formatLkr(posted.amount_cents) +
        ' recorded and deducted from ' +
        (posted.source === 'drawer' ? 'cash.' : 'the bank.'),
    )
    add(false)
    enter('')
    choose('')
    describe('')
    attach(undefined)
    setDate('')
    refresh((n) => n + 1)
  }
  async function submit() {
    if (working.current || offline) return
    if (pending) return send(pending, finish)
    if (!cents || !category) return
    working.current = true
    prepare(true)
    report('')
    confirm('')
    try {
      const session = source === 'drawer' ? (await loadDrawer(client)).session : null
      if (session?.counting) return report('Cash count in progress. Posting is paused.')
      if (source === 'drawer' && session?.business_date !== config?.today) {
        report('Open today’s drawer in Cash before posting.')
        return
      }
      const key = randomUUID()
      let evidence = null
      if (file) {
        const { data } = await client.auth.getSession()
        if (!data.session) throw Error()
        evidence = data.session.user.id + '/' + key
        const upload = await client.storage
          .from('receipts')
          .upload(evidence, file.bytes, { contentType: file.type })
        if (upload.error) throw upload.error
      }
      await send(
        {
          op: 'record_expense',
          key,
          payload: {
            session_id: session?.id ?? null,
            source,
            paid_on: date,
            amount_cents: cents,
            category_id: category,
            note: note.trim(),
            evidence,
          },
        },
        finish,
      )
    } catch {
      report('Could not prepare this expense. Check the connection and receipt.')
    } finally {
      working.current = false
      prepare(false)
    }
  }
  const valid =
    !!cents &&
    !!config?.categories.some((c) => c.id === category && c.active) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date <= config.today &&
    new Date(date).toJSON()?.slice(0, 10) === date
  const totals = expenseTotals(rows)
  const button = (
    <Action
      title={wide ? '+  Add expense' : 'Add expense'}
      disabled={adding || !config || offline}
      onPress={() => {
        add(true)
        confirm('')
      }}
    />
  )
  const detail = adding ? (
    <>
      <Heading title="Add expense" back={frozen ? undefined : () => add(false)} />
      <Text style={s.label}>Amount (LKR)</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Amount in LKR"
        keyboardType="decimal-pad"
        editable={!frozen}
        value={amount}
        onChangeText={enter}
      />
      <Select
        label="Category"
        value={category}
        options={config?.categories.filter((c) => c.active) ?? []}
        change={choose}
        disabled={frozen}
      />
      <Text style={s.label}>Description</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Expense note"
        editable={!frozen}
        value={note}
        onChangeText={describe}
        maxLength={300}
      />
      <Text style={s.label}>Paid from</Text>
      <View style={s.filters}>
        {(['drawer', 'bank'] as const).map((value, i) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ checked: source === value }}
            style={[s.filter, value === source && s.selectedFilter]}
            disabled={frozen}
            onPress={() => select(value)}
          >
            <Text style={value === source ? s.accent : s.meta}>{i ? 'Bank transfer' : 'Cash'}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={s.label}>Date paid (YYYY-MM-DD)</Text>
      <TextInput
        style={s.input}
        accessibilityLabel="Date paid"
        editable={!frozen}
        value={date}
        onChangeText={setDate}
      />
      <View style={s.input}>
        <Action
          title={file ? 'Remove ' + file.name : 'Attach receipt'}
          subtle
          disabled={frozen}
          onPress={() => (file ? attach(undefined) : pick())}
        />
      </View>
      {!!(message || error) && <Text style={s.warning}>{message || error}</Text>}
      <View style={u.bottom}>
        <Next
          title={
            busy || preparing
              ? 'Recording…'
              : pending
                ? 'Check expense and retry'
                : 'Record expense'
          }
          amount={cents ?? undefined}
          disabled={offline || busy || preparing || (!pending && !valid)}
          onPress={submit}
        />
      </View>
    </>
  ) : null
  return (
    <Panes detail={detail} focus={adding}>
      <View style={s.heading}>
        <Text style={s.title}>Expenses</Text>
        {wide && button}
      </View>
      {!!success && (
        <View style={u.notice}>
          <Text style={s.good} accessibilityLiveRegion="polite">
            {success}
          </Text>
        </View>
      )}
      <Text style={u.sub}>{dateLabel(config?.today ?? salonDay(), 'weekday')}</Text>
      {!adding && !!message && <Text style={s.warning}>{message}</Text>}
      <View style={u.list}>
        {!rows.length && (
          <Text style={s.empty}>
            {config ? 'No expenses posted today.' : 'No expenses loaded.'}
          </Text>
        )}
        {rows.map((r) => {
          const Icon = r.source === 'drawer' ? ShoppingBag : Landmark
          return (
            <Pressable
              accessibilityRole="button"
              key={r.id}
              style={s.line}
              onPress={() => expand(expanded === r.id ? '' : r.id)}
            >
              <View style={u.inline}>
                <View
                  style={[
                    s.symbol,
                    { backgroundColor: r.source === 'drawer' ? '#fbefdc' : '#edf0fa' },
                  ]}
                >
                  <Icon size={19} color={r.source === 'drawer' ? '#995909' : '#365498'} />
                </View>
                <View style={s.grow}>
                  <Text style={s.name}>{r.category}</Text>
                  <Text style={s.meta}>
                    {r.source === 'drawer' ? 'Cash' : 'Bank transfer'}
                    {r.posted_at ? ' · ' + timeLabel(localTime(r.posted_at)) : ''}
                  </Text>
                </View>
                <ChevronRight color="#70616b" size={16} />
              </View>
              <Metric
                label={r.reversal_reason ? 'Reversed' : r.note || r.paid_on}
                value={formatLkr(r.amount_cents)}
              />
              {expanded === r.id && (
                <Text style={s.meta}>
                  {r.actor} · {r.paid_on} ·{' '}
                  {r.reversal_reason ??
                    (r.reviewed_by ? 'Reviewed by ' + r.reviewed_by : 'Awaiting review')}
                </Text>
              )}
            </Pressable>
          )
        })}
      </View>
      <View style={s.sheet}>
        <Metric label="Paid in cash" value={formatLkr(totals.cash).slice(4)} />
        <Metric label="Paid by bank" value={formatLkr(totals.bank).slice(4)} />
        <Total amount={totals.total} />
      </View>
      <Action subtle title="Refresh" onPress={() => refresh((n) => n + 1)} disabled={frozen} />
      {!wide && <View style={u.bottom}>{button}</View>}
    </Panes>
  )
}
