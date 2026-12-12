import { useEffect, useRef, useState } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'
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
    confirm('Recorded ' + formatLkr(posted.amount_cents) + ' for ' + posted.category + '.')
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
  return (
    <ScrollView contentContainerStyle={s.cash} keyboardShouldPersistTaps="handled">
      <View style={s.heading}>
        <Text style={s.title}>Paid expenses</Text>
        <Action
          title="Refresh"
          subtle
          onPress={() => refresh(tick + 1)}
          disabled={offline || frozen}
        />
      </View>
      <View style={s.sheet}>
        <Text style={s.label}>Amount paid (LKR)</Text>
        <TextInput
          accessibilityLabel="Amount paid"
          editable={!frozen}
          style={s.input}
          keyboardType="decimal-pad"
          value={amount}
          onChangeText={enter}
        />
        <Text style={s.label}>Category</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {config?.categories
            .filter((c) => c.active)
            .map((c) => (
              <Action
                key={c.id}
                title={c.name}
                disabled={frozen}
                subtle={category !== c.id}
                onPress={() => choose(c.id)}
              />
            ))}
        </View>
        <Text style={s.label}>Paid from</Text>
        <View style={s.filters}>
          {(['drawer', 'bank'] as const).map((code) => (
            <Action
              key={code}
              title={code === 'drawer' ? 'Cash drawer' : 'Bank'}
              subtle={source !== code}
              disabled={frozen}
              onPress={() => select(code)}
            />
          ))}
        </View>
        <Text style={s.label}>Date paid (YYYY-MM-DD)</Text>
        <TextInput
          accessibilityLabel="Date paid"
          style={s.input}
          editable={!frozen}
          value={date}
          onChangeText={setDate}
        />
        <TextInput
          accessibilityLabel="Expense note"
          placeholder="Optional note"
          style={s.input}
          editable={!frozen}
          value={note}
          onChangeText={describe}
          maxLength={300}
        />
        <Action
          title={file ? 'Remove ' + file.name : 'Attach private receipt'}
          subtle
          disabled={frozen}
          onPress={() => (file ? attach(undefined) : pick())}
        />
        <Action
          title={
            busy || preparing
              ? 'Recording…'
              : pending
                ? 'Check expense and retry'
                : 'Record paid expense'
          }
          disabled={offline || busy || preparing || (!pending && !valid)}
          onPress={submit}
        />
        {!!(message || error) && <Text style={s.warning}>{message || error}</Text>}
        {!!success && <Text style={s.good}>{success}</Text>}
      </View>
      <Text style={s.name}>My expenses posted today</Text>
      {rows.map((r) => (
        <View key={r.id} style={s.pair}>
          <View>
            <Text style={s.name}>
              {r.category} · {r.source}
            </Text>
            <Text style={s.meta}>
              {r.reversal_reason ? 'Reversed' : r.reviewed_by ? 'Reviewed' : 'Recorded'} ·{' '}
              {r.paid_on}
            </Text>
          </View>
          <Text style={s.money}>{formatLkr(r.amount_cents)}</Text>
        </View>
      ))}
    </ScrollView>
  )
}
