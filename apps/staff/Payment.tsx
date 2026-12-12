import { useEffect, useRef, useState } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'
import { randomUUID } from 'expo-crypto'
import {
  adjustPrice,
  adjustmentAmount,
  approvals,
  bills,
  billVersion,
  businessTimeZone,
  draftTotal,
  formatLkr,
  loadDrawer,
  parseLkr,
  post,
  PostingRejected,
  receipt,
  settings,
  unitPrice,
  type Client,
  type DraftLine,
  type Posting,
  type Receipt,
} from '@flash/shared'
import { Action, s } from './Controls'

export function PriceEdit({
  line,
  save,
}: {
  line: DraftLine
  save: (value: DraftLine['adjustment']) => void
}) {
  const [amount, set] = useState(String(unitPrice(line) / 100))
  const [reason, explain] = useState(line.adjustment?.reason ?? '')
  const [error, report] = useState('')
  function apply() {
    try {
      save(adjustPrice(line, amount, reason).adjustment)
    } catch (e) {
      report((e as Error).message)
    }
  }
  return (
    <>
      <Text style={s.label}>Unit price · List {formatLkr(line.item.price_cents)}</Text>
      <TextInput
        accessibilityLabel="Unit price in LKR"
        value={amount}
        onChangeText={set}
        style={s.input}
        keyboardType="decimal-pad"
      />
      {parseLkr(amount) !== line.item.price_cents && (
        <TextInput
          accessibilityLabel="Reason for price change"
          value={reason}
          onChangeText={explain}
          style={s.input}
          placeholder="Reason for price change"
          maxLength={300}
        />
      )}
      {!!error && <Text style={s.warning}>{error}</Text>}
      <Action title="Apply price" onPress={apply} />
      {line.adjustment && (
        <Action subtle title="Restore list price" onPress={() => save(undefined)} />
      )}
    </>
  )
}

// A timeout freezes the original input until the server confirms or rejects it.
export function usePosting(client: Client, onRejected?: () => void) {
  const [pending, keep] = useState<Posting>()
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const sending = useRef(false)
  async function send(request: Posting, confirmed: (value: unknown) => void) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    report('')
    keep(request)
    try {
      const result = await post(client, request, !!pending)
      confirmed(result)
      keep(undefined)
    } catch (e) {
      if (e instanceof PostingRejected) {
        keep(undefined)
        report(e.message)
        onRejected?.()
      } else report('No confirmation yet. Reconnect and check this request before trying again.')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return { pending, busy, error, send }
}

function Paid({ sale }: { sale: Receipt }) {
  return (
    <View style={s.sheet}>
      <Text style={s.good}>Paid in cash · Receipt #{sale.number}</Text>
      <Text style={s.title}>Flash Salon Studio</Text>
      <Text style={s.meta}>
        {new Date(sale.posted_at).toLocaleString('en-GB', { timeZone: businessTimeZone })} ·{' '}
        {sale.cashier}
      </Text>
      {sale.lines.map((line, i) => (
        <View key={i} style={s.line}>
          <View style={s.heading}>
            <View style={s.grow}>
              <Text style={s.name}>{line.name}</Text>
              <Text style={s.meta}>
                {line.quantity} × {formatLkr(line.unit_cents)} {line.provider_name}
              </Text>
            </View>
            <Text style={s.money}>{formatLkr(line.quantity * line.unit_cents)}</Text>
          </View>
        </View>
      ))}
      <View style={s.heading}>
        <Text style={s.name}>Total</Text>
        <Text style={s.title}>{formatLkr(sale.total_cents)}</Text>
      </View>
      <Text style={s.meta}>Tendered {formatLkr(sale.tendered_cents)}</Text>
      <Text style={s.good}>Change {formatLkr(sale.change_cents)}</Text>
    </View>
  )
}

export function TodaySales({ client }: { client: Client }) {
  const [rows, set] = useState<Receipt[]>()
  const [selected, open] = useState<Receipt>()
  const [failed, fail] = useState(false)
  const [tick, refresh] = useState(0)
  useEffect(() => {
    let active = true
    async function load() {
      const result = await client.rpc('transaction_history', { kind: 'bills', search: '' })
      if (active) {
        set(bills.parse(result.data))
        fail(false)
      }
    }
    load().catch(() => {
      if (active) fail(true)
    })
    return () => {
      active = false
    }
  }, [client, tick])
  return (
    <View style={{ gap: 8 }}>
      <View style={s.heading}>
        <Text style={s.name}>My cash sales</Text>
        <Action
          title="Refresh"
          subtle
          onPress={() => {
            open(undefined)
            refresh(tick + 1)
          }}
        />
      </View>
      {failed ? (
        <Text style={s.warning}>Could not load sales.</Text>
      ) : selected ? (
        <>
          <Paid sale={selected} />
          <Action title="All sales" subtle onPress={() => open(undefined)} />
        </>
      ) : rows?.length ? (
        rows.map((r) => (
          <Action
            key={r.id}
            subtle
            title={'#' + r.number + ' · ' + r.lines[0].name + ' · ' + formatLkr(r.total_cents)}
            onPress={() => open(r)}
          />
        ))
      ) : (
        <Text style={s.meta}>{rows ? 'No sales yet today.' : 'Loading…'}</Text>
      )}
    </View>
  )
}

export function Payment({
  client,
  lines,
  offline,
  onPaid,
  onRejected,
  back,
}: {
  client: Client
  lines: DraftLine[]
  offline: boolean
  onPaid: () => void
  onRejected: () => void
  back: () => void
}) {
  const [version] = useState(() => randomUUID())
  const [approvalKey] = useState(() => randomUUID())
  const [bill, setBill] = useState<ReturnType<typeof billVersion>>()
  const [needsApproval, requireApproval] = useState(false)
  const [requested, request] = useState(false)
  const [approved, approve] = useState(false)
  const [tender, setTender] = useState('')
  const [sale, paid] = useState<Receipt>()
  const [message, report] = useState('')
  const [checking, check] = useState(false)
  const [tick, refresh] = useState(0)
  const { busy, pending, error, send } = usePosting(client, onRejected)
  const total = draftTotal(lines)!
  const cash = parseLkr(tender)
  useEffect(() => {
    if (sale || pending || offline) {
      check(false)
      return
    }
    let alive = true
    async function load() {
      check(true)
      const [drawer, config, queue] = await Promise.all([
        loadDrawer(client),
        client.rpc('checkout_settings'),
        client.rpc('price_queue'),
      ])
      if (!alive) return
      const policy = settings.parse(config.data)
      if (!drawer.session || drawer.session.business_date !== policy.today) {
        setBill(undefined)
        report('Open today’s drawer in Cash, then refresh.')
        return
      }
      const match = approvals.parse(queue.data).find((r) => r.id === version)
      setBill(billVersion(lines, drawer.session.id, version))
      requireApproval(adjustmentAmount(lines) > policy.limit_cents)
      approve(!!match?.approved)
      request(!!match)
      report('')
    }
    load()
      .catch(() => {
        if (alive) report('Could not confirm drawer and approvals. Refresh to try again.')
      })
      .finally(() => {
        if (alive) check(false)
      })
    return () => {
      alive = false
    }
  }, [client, lines, version, tick, offline, pending, sale])
  async function ask() {
    if (!bill) return
    check(true)
    try {
      const result = await client.rpc('request_price', { request_key: approvalKey, bill })
      if (result.error) throw result.error
      request(true)
      report('')
    } catch {
      report('Unable to confirm approval request. Refresh or check availability.')
    } finally {
      check(false)
    }
  }
  async function edit() {
    if (requested) {
      check(true)
      try {
        const result = await client.rpc('checkout_action', {
          action: 'cancel_price',
          request_key: randomUUID(),
          payload: { id: version },
        })
        if (result.error) throw result.error
      } catch {
        report('Refresh to confirm cancellation before editing.')
        return
      } finally {
        check(false)
      }
    }
    back()
  }
  function submit() {
    if (offline || (!pending && (!bill || cash === null || cash < total))) return
    void send(
      pending ?? {
        op: 'issue_invoice',
        key: randomUUID(),
        payload: { bill: bill!, tendered_cents: cash! },
      },
      (data) => {
        paid(receipt.parse(data))
        onPaid()
      },
    )
  }
  if (sale)
    return (
      <ScrollView contentContainerStyle={s.cash}>
        <Paid sale={sale} />
        <Action title="New bill" onPress={back} />
      </ScrollView>
    )
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.cash}>
      <Text style={s.title}>Cash payment</Text>
      <View style={s.sheet}>
        {lines.map((l, i) => (
          <View key={i} style={s.heading}>
            <View style={s.grow}>
              <Text style={s.name}>
                {l.quantity} × {l.item.name}
              </Text>
              {l.adjustment && <Text style={s.meta}>{l.adjustment.reason}</Text>}
            </View>
            <Text style={s.money}>{formatLkr(unitPrice(l) * l.quantity)}</Text>
          </View>
        ))}
        <View style={s.pair}>
          <Text style={s.name}>Amount due</Text>
          <Text style={s.title}>{formatLkr(total)}</Text>
        </View>
        {approved && <Text style={s.good}>Price approved</Text>}
        {needsApproval && !approved && !pending ? (
          <>
            <Text style={s.meta}>
              {requested
                ? 'Waiting for an administrator. Refresh after approval.'
                : 'An administrator must approve this adjustment.'}
            </Text>
            {!requested && (
              <Action
                title="Request approval"
                disabled={offline || checking || !!message}
                onPress={ask}
              />
            )}
          </>
        ) : (
          <>
            <Text style={s.label}>Cash tendered (LKR)</Text>
            <TextInput
              style={s.input}
              accessibilityLabel="Cash tendered in LKR"
              keyboardType="decimal-pad"
              value={tender}
              onChangeText={setTender}
              editable={!pending}
            />
            {cash !== null && cash < total && (
              <Text style={s.warning}>Short by {formatLkr(total - cash)}</Text>
            )}
            <Action
              title={
                busy ? 'Confirming…' : pending ? 'Check payment and retry' : 'Confirm cash payment'
              }
              onPress={submit}
              disabled={
                offline ||
                busy ||
                (!pending && (checking || !!message || !bill || cash === null || cash < total))
              }
            />
          </>
        )}
        {!!(message || error) && <Text style={s.warning}>{error || message}</Text>}
        {!pending && (
          <>
            <Action
              title="Refresh"
              subtle
              disabled={offline || checking}
              onPress={() => refresh(tick + 1)}
            />
            <Action
              title={requested ? 'Cancel approval and edit' : 'Back to bill'}
              subtle
              disabled={checking || (offline && requested)}
              onPress={edit}
            />
          </>
        )}
      </View>
    </ScrollView>
  )
}
