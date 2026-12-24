import { useEffect, useRef, useState } from 'react'
import { colors } from './theme'
import { expenseTotals, dateLabel, localTime, timeLabel, salonDay } from '@beautyos/shared'
import { Heading, Metric, Next, Select, Total, Panes, u, useTablet } from './Layout'
import { Camera, Paperclip, ShoppingBag, ChevronRight, Landmark } from 'lucide-react-native'
import { Image, Keyboard, Pressable, Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import { formatLkr, parseLkr, type Client } from '@beautyos/shared'
import { Action, s } from './Controls'
import { useWork } from './Work'
import {
  chooseReceipt,
  ReceiptError,
  takeReceiptPhoto,
  type ExpenseReceipt,
} from './expenseReceipt'

export function Expenses({
  client,
  offline,
  visible,
}: {
  client: Client
  offline: boolean
  visible: boolean
}) {
  const work = useWork()
  const config = work.view.policy
  const rows = work.view.costs.filter(
    (r) => !r.posted_at || salonDay(new Date(r.posted_at)) === salonDay(),
  )
  const pending = work.state.queue.filter((e) => e.change.op === 'record_expense')
  const [adding, add] = useState(false)
  const [expanded, expand] = useState('')
  const wide = useTablet()
  const [amount, enter] = useState('')
  const [category, choose] = useState('')
  const [date, setDate] = useState('')
  const [source, select] = useState<'drawer' | 'bank'>('drawer')
  const [note, describe] = useState('')
  const [file, attach] = useState<ExpenseReceipt>()
  const [message, report] = useState('')
  const [success, confirm] = useState('')
  const [tick, refresh] = useState(0)
  const [preparing, prepare] = useState(false)
  const [picking, setPicking] = useState(false)
  const working = useRef(false)
  const cents = parseLkr(amount)
  const frozen = preparing || picking
  useEffect(() => {
    if (!visible) return
    if (!offline) void work.transactions('expenses')
    setDate((d) => d || salonDay())
  }, [work, tick, visible, offline])
  async function pick(camera: boolean) {
    if (working.current) return
    working.current = true
    setPicking(true)
    Keyboard.dismiss()
    report('')
    try {
      const receipt = await (camera ? takeReceiptPhoto() : chooseReceipt())
      if (receipt) attach(receipt)
    } catch (error) {
      report(
        error instanceof ReceiptError
          ? error.message
          : camera
            ? 'Could not take a bill photo. Try again or choose a file.'
            : 'Could not read the attachment. Choose a JPEG, PNG or PDF.',
      )
    } finally {
      working.current = false
      setPicking(false)
    }
  }
  async function submit() {
    if (working.current || !valid || !cents) return
    working.current = true
    prepare(true)
    report('')
    confirm('')
    try {
      const key = randomUUID()
      const entry = await work.submit(
        {
          op: 'record_expense',
          key,
          payload: {
            session_id: source === 'drawer' ? (work.view.drawer?.session?.id ?? null) : null,
            source,
            paid_on: date,
            amount_cents: cents,
            category_id: category,
            note: note.trim(),
            evidence: file ? work.authId + '/' + key : null,
          },
        },
        file,
      )
      confirm(
        formatLkr(cents) + (entry ? ' saved on this device. Check sync status.' : ' recorded.'),
      )
      add(false)
      enter('')
      choose('')
      describe('')
      attach(undefined)
      setDate(salonDay())
    } catch (e) {
      report((e as Error).message)
    } finally {
      working.current = false
      prepare(false)
    }
  }
  const valid =
    !!cents &&
    !!config?.categories.some((c) => c.id === category && c.active) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date <= salonDay() &&
    new Date(date).toJSON()?.slice(0, 10) === date
  const totals = expenseTotals(rows)
  const button = (
    <Action
      title={wide ? '+  Add expense' : 'Add expense'}
      disabled={adding || !config}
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
      <View style={{ gap: 8 }}>
        <Text style={s.label}>Receipt (optional)</Text>
        {file && (
          <View style={s.input}>
            {file.preview && (
              <Image
                accessibilityLabel="Bill photo preview"
                source={{ uri: file.preview }}
                resizeMode="contain"
                style={{ height: 180, marginTop: 12 }}
              />
            )}
            <View style={u.inline}>
              <Text numberOfLines={2} style={[s.meta, s.grow]}>
                {file.name}
              </Text>
              <Action
                title="Remove"
                subtle
                disabled={frozen}
                onPress={() => {
                  report('')
                  attach(undefined)
                }}
              />
            </View>
          </View>
        )}
        <View style={[u.inline, { gap: 8, flexWrap: 'wrap' }]}>
          {[
            {
              label: file?.preview ? 'Retake photo' : 'Take photo',
              Icon: Camera,
              camera: true,
            },
            { label: 'Choose file', Icon: Paperclip, camera: false },
          ].map(({ label, Icon, camera }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityState={{ disabled: frozen }}
              disabled={frozen}
              onPress={() => pick(camera)}
              style={({ pressed }) => [
                s.input,
                u.inline,
                { flexGrow: 1, justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
                (frozen || pressed) && s.dim,
              ]}
            >
              <Icon size={18} color={colors.accent} />
              <Text style={s.accent}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.meta} accessibilityLiveRegion="polite">
          {picking ? 'Preparing receipt…' : 'JPEG, PNG or PDF up to 5 MB'}
        </Text>
      </View>
      {!!message && (
        <Text style={s.warning} accessibilityRole="alert">
          {message}
        </Text>
      )}
      <View style={u.bottom}>
        <Next
          title={preparing ? 'Saving…' : offline ? 'Save expense offline' : 'Record expense'}
          amount={cents ?? undefined}
          disabled={frozen || !valid}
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
      <Text style={u.sub}>{dateLabel(salonDay(), 'weekday')}</Text>
      {!adding && !!message && <Text style={s.warning}>{message}</Text>}
      {!config && <Text style={s.meta}>Connect to download expense categories.</Text>}
      {pending.map((e) => (
        <Text key={e.change.key} style={s.accent}>
          {e.label} · {e.error ? 'Needs attention' : 'Waiting to sync'}
        </Text>
      ))}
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
                <ChevronRight color={colors.muted} size={16} />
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
        {!!pending.length && <Text style={s.meta}>Totals include synced expenses only.</Text>}
        <Metric label="Paid in cash" value={formatLkr(totals.cash).slice(4)} />
        <Metric label="Paid by bank" value={formatLkr(totals.bank).slice(4)} />
        <Total amount={totals.total} />
      </View>
      <Action subtle title="Refresh" onPress={() => refresh((n) => n + 1)} disabled={frozen} />
      {!wide && <View style={u.bottom}>{button}</View>}
    </Panes>
  )
}
