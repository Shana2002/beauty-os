import { useEffect, useRef, useState } from 'react'
import { Panes, Heading, Next, Metric, Select, Status, Total, u, useTablet } from './Layout'
import { Check, Banknote } from 'lucide-react-native'
import { salonDay, dateLabel, type Catalog } from '@flash/shared'
import { Text, TextInput, View } from 'react-native'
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
  type BillCustomer,
  type DraftLine,
  type Posting,
  type Receipt,
} from '@flash/shared'
import { Action, s } from './Controls'

export function PriceEdit({
  line,
  catalog,
  save,
  back,
  remove,
  others,
}: {
  line: DraftLine
  catalog: Catalog
  save: (value: DraftLine) => void
  back: () => void
  remove?: () => void
  others: DraftLine[]
}) {
  const [amount, set] = useState(String(unitPrice(line) / 100))
  const [reason, explain] = useState(line.adjustment?.reason ?? '')
  const [quantity, count] = useState(line.quantity)
  const [provider, choose] = useState(line.provider)
  const [error, report] = useState('')
  const item = line.item
  const price = parseLkr(amount)
  const available = catalog.items.find((i) => i.id === item.id)?.units ?? 0
  const total =
    price != null
      ? draftTotal([...others, { ...line, quantity, adjustment: { cents: price, reason } }])
      : null
  function apply() {
    try {
      save(adjustPrice({ ...line, provider, quantity }, amount, reason))
    } catch (e) {
      report((e as Error).message)
    }
  }
  return (
    <>
      <Heading title="Edit item" back={back} />
      <View style={s.line}>
        <Text style={u.sub}>{item.name}</Text>
        <Text style={s.meta}>
          {item.duration_min ? item.duration_min + ' min · ' : ''}
          {formatLkr(item.price_cents)}
        </Text>
      </View>
      {item.kind === 'product' ? (
        <View style={s.stepper}>
          <Action title="−" disabled={quantity <= 1} onPress={() => count(quantity - 1)} />
          <Text style={u.sub}>{quantity}</Text>
          <Action title="+" disabled={quantity >= available} onPress={() => count(quantity + 1)} />
        </View>
      ) : (
        <Select
          label="Service provider"
          value={provider ?? ''}
          change={choose}
          options={catalog.providers}
          disabled={!remove}
        />
      )}
      <Text style={s.label}>Price for this bill (LKR)</Text>
      <TextInput
        accessibilityLabel="Unit price in LKR"
        value={amount}
        onChangeText={set}
        style={s.input}
        keyboardType="decimal-pad"
      />
      {price !== item.price_cents && (
        <>
          <Text style={s.label}>Reason for change</Text>
          <TextInput
            accessibilityLabel="Reason for price change"
            value={reason}
            onChangeText={explain}
            style={s.input}
            placeholder="Enter a reason"
            maxLength={300}
          />
          <View style={s.customer}>
            <Text style={s.meta}>
              The regular price will stay at {formatLkr(item.price_cents)}.
            </Text>
          </View>
          <Action
            subtle
            title="Restore list price"
            onPress={() => {
              set(String(item.price_cents / 100))
              explain('')
            }}
          />
        </>
      )}
      {remove && <Action subtle title="Remove item" onPress={remove} />}
      {!!error && <Text style={s.warning}>{error}</Text>}
      <View style={u.bottom}>
        {total !== null && <Metric label="New bill total" value={formatLkr(total)} />}
        <Action title="Apply changes" disabled={total === null} onPress={apply} />
      </View>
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
      <Text style={s.good}>Paid in cash · Receipt #FS-{sale.number}</Text>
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
            title={'#FS-' + r.number + ' · ' + r.lines[0].name + ' · ' + formatLkr(r.total_cents)}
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
  cashier,
  providers,
  customer,
  client,
  lines,
  offline,
  onPaid,
  onRejected,
  back,
}: {
  cashier: string
  providers: Catalog['providers']
  client: Client
  lines: DraftLine[]
  offline: boolean
  customer?: BillCustomer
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
      setBill(billVersion(lines, drawer.session.id, version, customer))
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
  }, [client, lines, version, tick, offline, pending, sale, customer])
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
  const wide = useTablet()
  const [name] = useState(customer?.name ?? 'Walk-in customer')
  const [showReceipt, toggle] = useState(false)
  const summary = (
    <View style={s.sheet}>
      <View style={s.heading}>
        <Text style={[u.sub, s.grow]}>{name}</Text>
        <Status label={sale ? 'Paid' : 'In progress'} />
      </View>
      <Text style={s.meta}>
        {dateLabel(salonDay(sale ? new Date(sale.posted_at) : new Date()), 'full')} ·{' '}
        {sale?.cashier ?? cashier}
      </Text>
      {sale
        ? sale.lines.map((l, i) => (
            <View key={i} style={s.line}>
              <Metric label={l.name} value={formatLkr(l.quantity * l.unit_cents).slice(4)} />
              <Text style={s.meta}>
                {l.quantity} × {formatLkr(l.unit_cents)} {l.provider_name}
              </Text>
            </View>
          ))
        : lines.map((l, i) => (
            <View style={[u.inline, s.line]} key={i}>
              <View style={s.grow}>
                <Text style={s.name}>{l.item.name}</Text>
                <Text style={l.adjustment ? s.accent : s.meta}>
                  {l.provider
                    ? providers.find((p) => p.id === l.provider)?.name
                    : l.quantity + ' × ' + formatLkr(unitPrice(l))}
                  {l.adjustment
                    ? ' · ' + l.adjustment.reason
                    : l.item.duration_min
                      ? ' · ' + l.item.duration_min + ' min'
                      : ''}
                </Text>
              </View>
              <Text style={s.money}>{formatLkr(unitPrice(l) * l.quantity).slice(4)}</Text>
            </View>
          ))}
      <Total amount={sale?.total_cents ?? total} />
    </View>
  )
  const canEdit = !pending && !checking && !(offline && requested)
  const detail = sale ? (
    <>
      <View style={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 14 }}>
        <View style={u.notice}>
          <Check size={34} color="#116b4e" />
        </View>
        <Text style={s.title}>Payment received</Text>
        <Text style={[s.title, { color: '#81274c', fontSize: 31 }]}>
          {formatLkr(sale.total_cents)}
        </Text>
        <Text style={s.meta}>Cash · Receipt #FS-{sale.number}</Text>
        {!wide && (
          <Action
            title={showReceipt ? 'Hide receipt' : 'View receipt'}
            onPress={() => toggle(!showReceipt)}
            subtle
          />
        )}
      </View>
      {!wide && showReceipt && <Paid sale={sale} />}
      <Metric label="Cash received" value={formatLkr(sale.tendered_cents)} />
      <Metric label="Change to return" value={formatLkr(sale.change_cents)} />
      <Next title="New bill" onPress={back} />
    </>
  ) : (
    <>
      {!wide && (
        <>
          <Heading title="Take payment" back={canEdit && !requested ? edit : undefined} />
          <View style={s.sheet}>
            <Text style={s.meta}>Amount due</Text>
            <Text style={[s.title, { fontSize: 30 }]}>{formatLkr(total)}</Text>
            <Text style={s.meta}>{name}</Text>
          </View>
        </>
      )}
      <Text style={s.label}>Payment method</Text>
      <View style={[s.pick, s.chosen, { minHeight: 52, justifyContent: 'center' }]}>
        <Banknote size={20} color="#81274c" />
        <Text style={s.accent}>Cash</Text>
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
          <Text style={s.label}>Cash received (LKR)</Text>
          <TextInput
            style={s.input}
            accessibilityLabel="Cash tendered in LKR"
            keyboardType="decimal-pad"
            value={tender}
            placeholder="0.00"
            onChangeText={setTender}
            editable={!pending}
          />
          {cash !== null &&
            (cash < total ? (
              <Text style={s.warning}>Short by {formatLkr(total - cash)}</Text>
            ) : (
              <View style={u.notice}>
                <Text style={s.good}>Amount covered · Confirm before returning change.</Text>
              </View>
            ))}
        </>
      )}
      {!!(message || error) && <Text style={s.warning}>{error || message}</Text>}
      {!pending && (
        <Action
          title="Refresh"
          subtle
          disabled={offline || checking}
          onPress={() => refresh(tick + 1)}
        />
      )}
      {!wide && requested && !pending && (
        <Action title="Cancel approval and edit" subtle disabled={!canEdit} onPress={edit} />
      )}
      {(pending || !needsApproval || approved) && (
        <View style={u.bottom}>
          <Next
            title={busy ? 'Confirming…' : pending ? 'Check payment and retry' : 'Confirm cash'}
            amount={pending ? undefined : total}
            onPress={submit}
            disabled={
              offline ||
              busy ||
              (!pending && (checking || !!message || !bill || cash === null || cash < total))
            }
          />
        </View>
      )}
    </>
  )
  return (
    <Panes screen={sale ? 'paid' : 'pay'} focus detail={detail}>
      <Text style={s.title}>{sale ? 'Payment status' : 'Take payment'}</Text>
      {summary}
      {!sale && !pending && (
        <View style={{ alignSelf: 'flex-start' }}>
          <Action
            title={requested ? 'Cancel approval and edit' : '←  Back to bill'}
            subtle
            disabled={!canEdit}
            onPress={edit}
          />
        </View>
      )}
    </Panes>
  )
}
