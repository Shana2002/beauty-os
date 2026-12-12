import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import {
  addItem,
  draftTotal,
  findItems,
  formatLkr,
  lineIssue,
  loadCatalog,
  loadDrawer,
  parseLkr,
  type Catalog,
  type CatalogItem,
  type Client,
  type DraftLine,
  type Drawer,
  type Member,
} from '@flash/shared'

function Action({
  title,
  onPress,
  disabled = false,
  subtle = false,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  subtle?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, subtle && s.subtle, (disabled || pressed) && s.dim]}
    >
      <Text style={[s.action, subtle && s.accent]}>{title}</Text>
    </Pressable>
  )
}

export function Cash({ client }: { client: Client }) {
  const [drawer, setDrawer] = useState<Drawer>()
  const [amount, count] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, say] = useState('')
  const loading = useRef(false)
  const cents = parseLkr(amount)
  const previous = drawer?.previous_close_cents
  const differs = previous != null && cents !== null && previous !== cents
  const refresh = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    setBusy(true)
    try {
      const next = await loadDrawer(client)
      setDrawer(next)
      say('')
    } catch {
      say('Unable to confirm drawer status. Check the connection and refresh.')
    } finally {
      setBusy(false)
      loading.current = false
    }
  }, [client])
  useEffect(() => {
    void refresh()
  }, [refresh])
  async function open() {
    if (!drawer || drawer.session || cents === null || loading.current || (differs && !note.trim()))
      return
    loading.current = true
    setBusy(true)
    say('')
    try {
      const { error } = await client.rpc('open_drawer', {
        request_key: drawer.opening_key,
        opening: { opening_cents: cents, note: note.trim() },
      })
      if (error && error.code !== '55000') {
        say(
          error.code === '23514'
            ? 'Check the opening amount and note.'
            : error.code === '23505'
              ? 'The drawer has already been opened for this date.'
              : 'Opening unconfirmed. Refresh before retrying.',
        )
        return
      }
      setDrawer(await loadDrawer(client))
      say(error ? 'Another device already opened this drawer.' : 'Opening float recorded.')
    } catch {
      say('Opening unconfirmed. Refresh before retrying.')
    } finally {
      loading.current = false
      setBusy(false)
    }
  }
  return (
    <ScrollView contentContainerStyle={s.cash} keyboardShouldPersistTaps="handled">
      <View style={s.heading}>
        <Text style={s.title}>Cash drawer</Text>
        <Action subtle onPress={refresh} title="Refresh" disabled={busy} />
      </View>
      <View style={s.sheet}>
        {drawer?.session ? (
          <>
            <Text style={s.good}>Drawer open · {drawer.session.business_date}</Text>
            <Text style={s.label}>Opening float</Text>
            <Text style={s.title}>{formatLkr(drawer.session.opening_cents)}</Text>
            <Text style={s.meta}>Opened by {drawer.session.opened_by}</Text>
          </>
        ) : drawer ? (
          <>
            <Text style={s.name}>Open the shared drawer</Text>
            <Text style={s.meta}>Count all the cash in the drawer before you begin.</Text>
          </>
        ) : null}
        {drawer && (
          <View style={s.pair}>
            <Text style={s.meta}>Last accepted close</Text>
            <Text style={s.name}>{previous == null ? 'None yet' : formatLkr(previous)}</Text>
          </View>
        )}
        {drawer && !drawer.session && (
          <>
            <Text style={s.label}>Counted opening float (LKR)</Text>
            <TextInput
              accessibilityLabel="Counted opening float in LKR"
              style={s.input}
              editable={!busy}
              keyboardType="decimal-pad"
              value={amount}
              placeholder="0.00"
              onChangeText={count}
            />
            {amount !== '' && cents === null && (
              <Text style={s.warning}>
                Enter a non-negative amount with up to two decimal places.
              </Text>
            )}
            {differs && <Text style={s.warning}>Difference · {formatLkr(cents - previous)}</Text>}
            <Text style={s.label}>Opening note {differs ? '(required)' : '(optional)'}</Text>
            <TextInput
              accessibilityLabel="Opening note"
              style={s.input}
              value={note}
              editable={!busy}
              onChangeText={setNote}
              maxLength={300}
              placeholder={differs ? 'Explain the difference' : 'Add a note'}
            />
            <Action
              disabled={busy || cents === null || (differs && !note.trim())}
              title={busy ? 'Checking…' : 'Open drawer'}
              onPress={() => {
                if (cents !== null)
                  Alert.alert(
                    'Confirm opening float',
                    formatLkr(cents) +
                      ' will open the shared drawer. Only confirm an actual count. Drawer closing is not available yet.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      { text: 'Open drawer', onPress: () => void open() },
                    ],
                  )
              }}
            />
          </>
        )}
        {!drawer && busy && <Text style={s.meta}>Checking drawer…</Text>}
        {message !== '' && (
          <Text accessibilityLiveRegion="polite" style={s.accent}>
            {message}
          </Text>
        )}
      </View>
    </ScrollView>
  )
}

type BillProps = {
  client: Client
  account: Member
  wide: boolean
  lines: DraftLine[]
  update: (lines: DraftLine[]) => void
}
const filters = ['Quick picks', 'Services', 'Products'] as const
export function NewBill({ client, account, wide, lines, update }: BillProps) {
  const [catalog, setCatalog] = useState<Catalog>({ items: [], providers: [] })
  const [filter, select] = useState<(typeof filters)[number]>('Quick picks')
  const [query, search] = useState('')
  const [review, showBill] = useState(false)
  const [editing, edit] = useState<number>()
  const [loading, load] = useState(true)
  const [error, report] = useState('')
  const [version, refresh] = useState(0)
  useEffect(() => {
    let alive = true
    let pending = false
    async function fetchItems() {
      if (pending) return
      pending = true
      try {
        const result = await loadCatalog(client)
        if (alive) {
          setCatalog(result)
          report('')
        }
      } catch {
        if (alive) report('Catalog unavailable. Check your connection and refresh.')
      } finally {
        pending = false
        if (alive) load(false)
      }
    }
    void fetchItems()
    const timer = setInterval(() => void fetchItems(), 30000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [client, version])
  const filtered = findItems(
    catalog.items.filter((item) => item.active),
    query,
  ).filter((item) =>
    filter === 'Quick picks'
      ? query.trim() !== '' || item.quick_pick
      : filter === 'Products'
        ? item.kind === 'product'
        : item.kind === 'service',
  )
  const total = draftTotal(lines)
  const units = lines.reduce((sum, line) => sum + line.quantity, 0)
  const amount = total === null ? 'Total too large' : formatLkr(total)
  function add(item: CatalogItem) {
    const next = addItem(lines, item, account.id)
    if (next === lines) return
    update(next)
    edit(undefined)
  }
  function change(index: number, fields: Partial<Pick<DraftLine, 'provider' | 'quantity'>>) {
    update(lines.map((l, i) => (i === index ? { ...l, ...fields } : l)))
  }
  function remove(index: number) {
    update(lines.filter((_, i) => i !== index))
    edit(undefined)
    if (lines.length === 1) showBill(false)
  }
  function clear() {
    Alert.alert('Clear this bill?', 'All items will be removed from this walk-in draft.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => {
          update([])
          edit(undefined)
          showBill(false)
        },
      },
    ])
  }
  const refreshNow = () => {
    load(true)
    refresh((v) => v + 1)
  }
  const browse = (
    <View style={s.browse}>
      <View style={s.heading}>
        <Text style={s.title}>New bill</Text>
        <Action title="Refresh" onPress={refreshNow} disabled={loading} subtle />
      </View>
      <TextInput
        accessibilityLabel="Search services or products"
        style={s.input}
        value={query}
        onChangeText={search}
        placeholder="Search services or products"
        autoCorrect={false}
      />
      <View style={s.filters}>
        {filters.map((f) => (
          <Pressable
            key={f}
            accessibilityRole="tab"
            accessibilityState={{ selected: filter === f }}
            onPress={() => select(f)}
            style={[s.filter, filter === f && s.selectedFilter]}
          >
            <Text style={filter === f ? s.accent : s.meta}>{f}</Text>
          </Pressable>
        ))}
      </View>
      {!wide && <Text style={s.meta}>Walk-in customer</Text>}
      {error !== '' && (
        <Text accessibilityLiveRegion="polite" style={s.warning}>
          {error}
        </Text>
      )}
      <ScrollView
        style={s.grow}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refreshNow} />}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[s.list, wide && s.grid]}
      >
        {filtered.map((item) => {
          const product = item.kind === 'product'
          const selected = lines
            .filter((l) => l.item.id === item.id)
            .reduce((n, l) => n + l.quantity, 0)
          const disabled = !!error || (product && selected >= (item.units ?? 0))
          const detail = product
            ? item.units
              ? item.units + ' in stock'
              : 'Out of stock'
            : item.duration_min + ' min'
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={
                'Add ' + item.name + ', ' + formatLkr(item.price_cents) + ', ' + detail
              }
              accessibilityState={{ disabled, selected: selected > 0 }}
              disabled={disabled}
              onPress={() => add(item)}
              style={({ pressed }) => [
                s.pick,
                wide && s.tile,
                selected > 0 && s.chosen,
                pressed && s.dim,
                product && !item.units && s.dim,
              ]}
            >
              <View style={[s.symbol, product && s.retail]}>
                <Text style={product ? s.good : s.accent}>{product ? '◈' : '✂'}</Text>
              </View>
              <View style={s.grow}>
                <Text style={s.name}>{item.name}</Text>
                <Text style={s.meta}>
                  {wide ? formatLkr(item.price_cents) + ' · ' : ''}
                  {detail}
                </Text>
              </View>
              {!wide && <Text style={s.money}>{formatLkr(item.price_cents).slice(4)}</Text>}
              <Text style={s.plus}>{selected > 0 ? '✓' : '+'}</Text>
            </Pressable>
          )
        })}
        {!filtered.length && !error && (
          <Text style={s.meta}>
            {loading
              ? 'Loading catalog…'
              : !catalog.items.length
                ? 'No active items. Ask an administrator to activate the catalog.'
                : query
                  ? 'No matches. Try a name, code or category.'
                  : 'No items in this view.'}
          </Text>
        )}
      </ScrollView>
      {!wide && (
        <Action
          title={
            lines.length ? 'View bill · ' + units + '  →  ' + amount : 'Select an item to begin'
          }
          onPress={() => showBill(true)}
          disabled={!lines.length}
        />
      )}
    </View>
  )
  const bill = (
    <View style={[s.bill, wide && s.side]}>
      <View style={s.heading}>
        <Text style={s.title}>Current bill</Text>
        <Action title="Clear" onPress={clear} disabled={!lines.length} subtle />
      </View>
      <View style={s.customer}>
        <Text style={s.name}>Walk-in customer</Text>
        <Text style={s.meta}>
          {units} {units === 1 ? 'item' : 'items'}
        </Text>
      </View>
      <ScrollView style={s.grow} keyboardShouldPersistTaps="handled">
        {!lines.length && <Text style={s.empty}>Add your first item to begin.</Text>}
        {lines.map((line, index) => {
          const item = line.item
          const provider = catalog.providers.find((p) => p.id === line.provider)
          const available = catalog.items.find((i) => i.id === item.id)?.units ?? 0
          const issue = loading || error ? null : lineIssue(line, catalog)
          const subtotal = draftTotal([line])
          return (
            <View key={index} style={s.line}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={'Edit ' + item.name}
                accessibilityState={{ expanded: editing === index }}
                onPress={() => edit(editing === index ? undefined : index)}
                style={s.heading}
              >
                <View style={s.grow}>
                  <Text style={s.name}>{item.name}</Text>
                  <Text style={s.meta}>
                    {item.kind === 'product'
                      ? line.quantity + ' × ' + formatLkr(item.price_cents)
                      : (provider?.name ?? 'Choose provider') + ' · ' + item.duration_min + ' min'}
                  </Text>
                </View>
                <Text style={s.money}>
                  {subtotal === null ? '—' : formatLkr(subtotal).slice(4)}
                </Text>
                <Text style={s.accent}>{editing === index ? 'Done' : 'Edit'}</Text>
              </Pressable>
              {issue && <Text style={s.warning}>{issue}</Text>}
              {editing === index && (
                <>
                  {item.kind === 'product' ? (
                    <View style={s.stepper}>
                      <Action
                        title="−"
                        disabled={line.quantity <= 1}
                        onPress={() => change(index, { quantity: line.quantity - 1 })}
                      />
                      <Text style={s.name}>{line.quantity}</Text>
                      <Action
                        title="+"
                        disabled={line.quantity >= available || !!error}
                        onPress={() => change(index, { quantity: line.quantity + 1 })}
                      />
                    </View>
                  ) : (
                    <>
                      <Text style={s.label}>Service provider</Text>
                      {catalog.providers.map((p) => (
                        <Pressable
                          key={p.id}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: p.id === line.provider }}
                          onPress={() => change(index, { provider: p.id })}
                          style={[s.provider, p.id === line.provider && s.chosen]}
                        >
                          <Text style={s.name}>{p.name}</Text>
                          <Text style={s.accent}>{p.id === line.provider ? '✓' : ''}</Text>
                        </Pressable>
                      ))}
                    </>
                  )}
                  <Action subtle title="Remove item" onPress={() => remove(index)} />
                </>
              )}
            </View>
          )
        })}
        {!wide && (
          <Action
            title="+ Add another item"
            subtle
            onPress={() => {
              edit(undefined)
              showBill(false)
            }}
          />
        )}
      </ScrollView>
      <View style={s.heading}>
        <Text style={s.name}>Total</Text>
        <Text style={s.title}>{amount}</Text>
      </View>
      <Text style={s.meta}>Draft only · Payments are unavailable</Text>
      <Pressable
        accessibilityRole="button"
        disabled
        accessibilityState={{ disabled: true }}
        style={[s.button, s.dim]}
      >
        <Text style={s.action}>Take payment</Text>
      </Pressable>
    </View>
  )
  return wide ? (
    <View style={s.split}>
      {browse}
      {bill}
    </View>
  ) : review ? (
    bill
  ) : (
    browse
  )
}

const s = StyleSheet.create({
  grow: { flex: 1 },
  cash: { padding: 20, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 48,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#2c202c', letterSpacing: -0.6, flexShrink: 1 },
  name: { fontSize: 15, fontWeight: '600', color: '#2c202c' },
  money: { fontSize: 14, fontWeight: '600', color: '#352336', fontVariant: ['tabular-nums'] },
  meta: { fontSize: 13, color: '#726773', lineHeight: 19 },
  good: { color: '#14634c', fontWeight: '600' },
  warning: { color: '#a12d39', fontSize: 14 },
  accent: { color: '#82234b', fontWeight: '600', fontSize: 14 },
  button: {
    minHeight: 50,
    borderRadius: 12,
    paddingHorizontal: 15,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#7c2549',
  },
  action: { fontSize: 16, fontWeight: '600', color: '#fff' },
  dim: { opacity: 0.5 },
  subtle: { backgroundColor: 'transparent', paddingHorizontal: 6, minHeight: 44 },
  sheet: {
    backgroundColor: '#fff',
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#eee6e9',
    gap: 12,
  },
  label: { fontSize: 14, fontWeight: '600', color: '#392937' },
  input: {
    backgroundColor: '#fff',
    minHeight: 50,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#ded5da',
    color: '#30222e',
    fontSize: 16,
  },
  pair: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
    paddingVertical: 16,
    borderTopWidth: 1,
    borderColor: '#eee6e9',
  },
  split: { flex: 1, flexDirection: 'row' },
  browse: { flex: 1, padding: 16, gap: 10 },
  bill: { flex: 1, padding: 16, gap: 10, backgroundColor: '#fff' },
  side: { flex: 0, width: '36%', minWidth: 292, borderLeftWidth: 1, borderColor: '#eee4e8' },
  filters: { flexDirection: 'row', borderRadius: 12, backgroundColor: '#f2edef', padding: 4 },
  filter: {
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    flex: 1,
  },
  selectedFilter: { backgroundColor: '#fff' },
  list: { paddingVertical: 6, gap: 9 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  pick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 72,
    padding: 12,
    borderRadius: 13,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#ece4e8',
  },
  tile: { width: '48.8%', minWidth: 188, flexGrow: 1 },
  chosen: { backgroundColor: '#fff5f9', borderColor: '#d987a9' },
  symbol: {
    height: 34,
    width: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fae5ef',
  },
  retail: { backgroundColor: '#e0f3eb' },
  plus: { fontSize: 20, color: '#81274c' },
  customer: { backgroundColor: '#f6f2f4', borderRadius: 13, padding: 15, gap: 4 },
  empty: { textAlign: 'center', marginVertical: 55, color: '#746673', fontSize: 15 },
  line: { paddingVertical: 14, borderBottomWidth: 1, borderColor: '#ede6e9', gap: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22 },
  provider: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
    borderWidth: 1,
    borderColor: '#eee5e9',
    borderRadius: 10,
  },
})
