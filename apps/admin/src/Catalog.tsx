import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeft,
  Check,
  Droplet,
  Info,
  Pencil,
  Plus,
  Scissors,
  Upload,
  RefreshCw,
} from 'lucide-react'
import {
  findItems,
  formatLkr,
  importRows,
  itemData,
  loadCatalog,
  loadDrawer,
  parseLkr,
  sampleCatalog,
  stockHistory,
  businessTimeZone,
  type CatalogItem,
  type Client,
  type Drawer,
} from '@flash/shared'
import './catalog.css'

type Kind = CatalogItem['kind']
type Done = (message?: string) => void
const quantity = (value: string) =>
  /^\d+$/.test(value) && Number(value) <= 2147483647 ? Number(value) : null
const price = (cents: number) => formatLkr(cents).slice(4)

function useSave(done: Done) {
  const previous = useRef({ key: '', payload: '' })
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  async function save(
    payload: unknown,
    send: (key: string) => PromiseLike<{ error: { code: string } | null }>,
    message: string,
  ) {
    if (busy) return
    setBusy(true)
    fail('')
    try {
      const json = JSON.stringify(payload)
      if (json !== previous.current.payload)
        previous.current = { payload: json, key: crypto.randomUUID() }
      const { error } = await send(previous.current.key)
      if (!error) {
        done(message)
        return
      }
      const messages: Record<string, string> = {
        '23505': 'This code or opening count already exists. Refresh and check the item.',
        '40001': 'Someone changed this item. Go back and reopen it.',
        '42501': 'Sign in again with administrator access.',
        '22023': 'Check the quantities and opening count. Stock cannot go below zero.',
        '23514': 'Check the amounts, duration and adjustment reason.',
      }
      fail(messages[error.code] ?? 'Save could not be confirmed. Check your connection and retry.')
    } catch {
      fail('Save could not be confirmed. Retry without changing the form.')
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, fail, save }
}
function Icon({ kind }: { kind: Kind }) {
  return (
    <span className={'item-icon ' + kind}>
      {kind === 'service' ? <Scissors size={18} /> : <Droplet size={18} />}
    </span>
  )
}

export function CatalogPage({ client }: { client: Client }) {
  const [kind, select] = useState<Kind>('service')
  const [mode, setMode] = useState<'list' | 'edit' | 'import'>('list')
  const [selected, choose] = useState<CatalogItem>()
  const [items, setItems] = useState<CatalogItem[]>([])
  const [query, search] = useState('')
  const [message, notify] = useState('')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [version, refresh] = useState(0)
  useEffect(() => {
    let alive = true
    setStatus('loading')
    loadCatalog(client)
      .then((data) => {
        if (alive) {
          setItems(data.items)
          setStatus('ready')
        }
      })
      .catch(() => {
        if (alive) setStatus('error')
      })
    return () => {
      alive = false
    }
  }, [client, version])
  function done(text = '') {
    choose(undefined)
    setMode('list')
    notify(text)
    refresh((n) => n + 1)
    if (text) search('')
  }
  const shown = findItems(
    items.filter((i) => i.kind === kind),
    query,
  )
  if (mode === 'import') return <ImportCatalog client={client} done={done} />
  if (mode === 'edit')
    return <EditItem client={client} done={done} kind={kind} current={selected} />
  return (
    <>
      <header>
        <h1>Catalog</h1>
        <div className="catalog-actions">
          <button onClick={() => setMode('import')}>
            <Upload size={17} />
            Import
          </button>
          <button className="primary" onClick={() => setMode('edit')}>
            <Plus size={18} />
            Add {kind}
          </button>
        </div>
      </header>
      <section className="panel catalog">
        <div className="catalog-bar">
          <div className="segments">
            {(['service', 'product'] as const).map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                onClick={() => {
                  select(k)
                  search('')
                  notify('')
                }}
              >
                {k === 'product' ? 'Products' : 'Services'}
              </button>
            ))}
          </div>
          <input
            type="search"
            aria-label="Search catalog"
            placeholder={'Search ' + kind + 's'}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        {message && (
          <p className="catalog-notice" role="status">
            {message}
          </p>
        )}
        {status === 'error' ? (
          <button onClick={() => done()}>Could not load catalog. Retry</button>
        ) : status === 'loading' ? (
          <p role="status">Loading catalog…</p>
        ) : !shown.length ? (
          <div className="catalog-empty">
            <Icon kind={kind} />
            <h2>{query ? 'No matches' : 'No ' + kind + 's yet'}</h2>
            {query ? (
              <button onClick={() => search('')}>Clear search</button>
            ) : (
              <button onClick={() => setMode('import')}>Import a price book or sample items</button>
            )}
          </div>
        ) : (
          <>
            <div className="catalog-grid heading">
              <span>Name</span>
              <span>Category</span>
              <span>{kind === 'product' ? 'In stock' : 'Duration'}</span>
              <span>Price (LKR)</span>
              <span>Status</span>
            </div>
            {shown.map((i) => (
              <button
                className="catalog-grid"
                key={i.id}
                onClick={() => {
                  choose(i)
                  setMode('edit')
                }}
              >
                <span className="catalog-name">
                  <Icon kind={i.kind} />
                  <span>
                    {i.name}
                    <small>{i.code}</small>
                  </span>
                </span>
                <span>{i.category}</span>
                <span>
                  {i.kind === 'service' ? (
                    i.duration_min + ' min'
                  ) : i.units === null ? (
                    'Uncounted'
                  ) : (
                    <>
                      {i.units} units
                      {i.units <= i.low_stock && <small className="low">Low stock</small>}
                    </>
                  )}
                </span>
                <span>{price(i.price_cents)}</span>
                <span>
                  <b className={i.active ? 'state live' : 'state'}>
                    {i.active ? 'Active' : 'Inactive'}
                  </b>
                </span>
                <Pencil size={16} aria-hidden />
              </button>
            ))}
          </>
        )}
      </section>
    </>
  )
}

function ImportCatalog({ client, done }: { client: Client; done: Done }) {
  const [source, setSource] = useState('')
  const { busy, error, fail, save } = useSave(done)
  let data: ReturnType<typeof importRows.parse> | undefined
  let issue = ''
  if (source.trim()) {
    try {
      const parsed = importRows.safeParse(JSON.parse(source))
      if (parsed.success) data = parsed.data
      else {
        const i = parsed.error.issues[0]
        issue =
          (i.path.length
            ? 'Row ' + (Number(i.path[0]) + 1) + ' ' + i.path.slice(1).join('.') + ' · '
            : '') + i.message
      }
    } catch {
      issue = 'Choose a valid JSON price book.'
    }
  }
  return (
    <>
      <header>
        <h1>Import catalog</h1>
        <button onClick={() => done()} disabled={busy}>
          Cancel
        </button>
      </header>
      <div className="editor">
        <section className="panel import-form">
          <h2>Price book</h2>
          <p>
            New codes start inactive. Existing items and stock counts stay unchanged. Prices in the
            file use integer cents.
          </p>
          <label>
            JSON file
            <input
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                fail('')
                setSource('')
                try {
                  setSource(await file.text())
                } catch {
                  fail('Could not read the price book.')
                }
              }}
            />
          </label>
          <button
            onClick={() => {
              setSource(JSON.stringify(sampleCatalog, null, 2))
              fail('')
            }}
          >
            Use two sample items
          </button>
          <label>
            Import data
            <textarea
              rows={10}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="Paste a JSON array or load the examples"
            />
          </label>
          {(error || issue) && <p role="alert">{issue || error}</p>}
          <button
            disabled={busy || !data}
            className="primary"
            onClick={() => {
              const rows = data
              if (rows)
                void save(
                  rows,
                  (key) => client.rpc('import_catalog', { request_key: key, items: rows }),
                  'Import completed. Review new items before activating them.',
                )
            }}
          >
            {busy ? 'Importing…' : 'Import new codes'}
          </button>
        </section>
        <section className="panel">
          <h2>Review {data?.length ?? 0} items</h2>
          {data?.map((i) => (
            <div key={i.code} className="item-preview">
              <Icon kind={i.kind} />
              <span>
                {i.name}
                <small>{i.code}</small>
              </span>
              <strong>{formatLkr(i.price_cents)}</strong>
            </div>
          ))}
        </section>
      </div>
    </>
  )
}

function EditItem({
  client,
  kind,
  current,
  done,
}: {
  client: Client
  kind: Kind
  current?: CatalogItem
  done: Done
}) {
  const [code, setCode] = useState(current?.code ?? '')
  const [name, setName] = useState(current?.name ?? '')
  const [category, setCategory] = useState(current?.category ?? '')
  const [amount, setAmount] = useState(current ? price(current.price_cents) : '')
  const [duration, setDuration] = useState(String(current?.duration_min ?? ''))
  const [threshold, setThreshold] = useState(String(current?.low_stock ?? 0))
  const [opening, setOpening] = useState('')
  const [active, activate] = useState(current?.active ?? false)
  const [quick, setQuick] = useState(current?.quick_pick ?? true)
  const { save, fail, busy, error } = useSave(done)
  const product = kind === 'product'
  const counted = current?.units != null
  const [managingStock, manageStock] = useState(false)
  const changed =
    current &&
    (current.name !== name ||
      current.category !== category ||
      price(current.price_cents) !== amount ||
      String(current.low_stock) !== threshold ||
      current.active !== active ||
      current.quick_pick !== quick)
  if (managingStock && current) return <StockPanel client={client} item={current} done={done} />
  const cents = parseLkr(amount)
  function submit(e: FormEvent) {
    e.preventDefault()
    const result = itemData.safeParse({
      name,
      category,
      kind,
      code,
      price_cents: cents,
      quick_pick: quick,
      duration_min: product ? null : quantity(duration),
      low_stock: product ? quantity(threshold) : null,
    })
    if (!result.success)
      return fail(
        'Check ' +
          result.error.issues[0].path.join(' ').replaceAll('_', ' ') +
          '. ' +
          result.error.issues[0].message,
      )
    const initial = product && !counted && opening !== '' ? quantity(opening) : null
    if (product && !counted && (active || opening !== '') && initial === null)
      return fail('Enter the counted opening units, including zero if none.')
    const item = {
      ...result.data,
      id: current?.id,
      revision: current?.revision,
      active,
      opening_units: initial,
    }
    void save(
      item,
      (key) => client.rpc('save_catalog_item', { request_key: key, item }),
      name + ' saved.',
    )
  }
  return (
    <>
      <header>
        <h1>
          {current ? 'Edit' : 'Add'} {kind}
        </h1>
        <button onClick={() => done()} disabled={busy}>
          <ArrowLeft size={17} />
          Back
        </button>
      </header>
      <div className="editor">
        <form className="panel" onSubmit={submit}>
          <label>
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              autoFocus
            />
          </label>
          <label>
            Code
            <input
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              disabled={!!current}
              maxLength={40}
            />
          </label>
          <label>
            Category
            <input
              value={category}
              required
              maxLength={70}
              onChange={(e) => setCategory(e.target.value)}
            />
          </label>
          <label>
            Price (LKR)
            <input
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          {product ? (
            <>
              {!counted && (
                <label>
                  Opening units
                  <input
                    type="number"
                    min={0}
                    value={opening}
                    required={active}
                    onChange={(e) => setOpening(e.target.value)}
                    placeholder="Enter the physical count"
                  />
                </label>
              )}
              <label>
                Low stock alert
                <input
                  type="number"
                  min={0}
                  required
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                />
              </label>
            </>
          ) : (
            <label>
              Duration (minutes)
              <input
                type="number"
                min={1}
                max={1440}
                required
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </label>
          )}
          <label className="toggle">
            <input type="checkbox" checked={quick} onChange={(e) => setQuick(e.target.checked)} />
            Show in Quick picks
          </label>
          <label className="toggle">
            <input type="checkbox" checked={active} onChange={(e) => activate(e.target.checked)} />
            Active at checkout
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            <Check size={18} />
            {busy ? 'Saving…' : 'Save ' + kind}
          </button>
        </form>
        <section className="panel">
          <h2>Checkout preview</h2>
          <div className="item-preview">
            <Icon kind={kind} />
            <span>
              {name || 'New ' + kind}
              <small>
                {cents === null ? 'Enter a price' : formatLkr(cents)} ·{' '}
                {product
                  ? (current?.units ?? (opening || '—')) + ' in stock'
                  : (duration || '—') + ' min'}
              </small>
            </span>
            <Plus size={18} />
          </div>
          <p className="hint">
            <Info size={17} />
            {active
              ? 'Active items appear on new bills.'
              : 'Inactive items are hidden from staff. Their history is kept.'}
          </p>
          {product && current && counted && (
            <div className="stock-panel">
              <h2>Stock · {current.units} units</h2>
              {changed && <p>Save your product changes before recording stock.</p>}
              <button disabled={changed || busy} onClick={() => manageStock(true)}>
                Manage stock &amp; history
              </button>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
function StockPanel({ client, item, done }: { client: Client; item: CatalogItem; done: Done }) {
  const [kind, select] = useState<'receipt' | 'adjustment'>('receipt')
  const [units, setUnits] = useState('')
  const [reason, setReason] = useState('')
  const [history, setHistory] = useState<ReturnType<typeof stockHistory.parse>>()
  const [failed, setFailed] = useState(false)
  const { save, fail, busy, error } = useSave(done)
  useEffect(() => {
    let alive = true
    async function load() {
      const { data, error } = await client.rpc('stock_history', { item_id: item.id })
      if (error) throw error
      if (alive) setHistory(stockHistory.parse(data))
    }
    load().catch(() => {
      if (alive) setFailed(true)
    })
    return () => {
      alive = false
    }
  }, [client, item.id])
  function submit(e: FormEvent) {
    e.preventDefault()
    const delta = Number(units)
    if (
      !Number.isInteger(delta) ||
      delta === 0 ||
      (kind === 'receipt' && delta < 0) ||
      (item.units ?? 0) + delta < 0
    )
      return fail('Check the number of units. Stock cannot go below zero.')
    if (kind === 'adjustment' && !reason.trim()) return fail('Enter a reason for the adjustment.')
    const movement = { kind, units: delta, item_id: item.id, reason: reason.trim() }
    void save(
      movement,
      (key) => client.rpc('record_stock', { request_key: key, movement }),
      'Stock updated for ' + item.name + '.',
    )
  }
  return (
    <div>
      <header>
        <h1>
          {item.name} · {item.units} units
        </h1>
        <button onClick={() => done()} disabled={busy}>
          <ArrowLeft size={17} /> Back to products
        </button>
      </header>
      <div className="editor">
        <form className="panel" onSubmit={submit}>
          <label>
            Movement
            <select
              value={kind}
              onChange={(e) => {
                select(e.target.value as typeof kind)
                setUnits('')
              }}
            >
              <option value="receipt">Receive stock</option>
              <option value="adjustment">Adjust stock</option>
            </select>
          </label>
          <label>
            {kind === 'receipt' ? 'Units received' : 'Units to add (+) or remove (−)'}
            <input
              type="number"
              value={units}
              required
              min={kind === 'receipt' ? 1 : -(item.units ?? 0)}
              onChange={(e) => setUnits(e.target.value)}
            />
          </label>
          <label>
            Reason {kind === 'receipt' ? '(optional)' : ''}
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              required={kind === 'adjustment'}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy}>{busy ? 'Saving…' : 'Record movement'}</button>
        </form>
        <section className="panel">
          <h2>Recent movements</h2>
          {failed && <p role="alert">Could not load movements.</p>}
          {history?.map((h) => (
            <div className="movement" key={h.id}>
              <span>
                {h.kind} · {h.employee}
                <small>
                  {new Date(h.posted_at).toLocaleString('en-GB', { timeZone: businessTimeZone })}
                </small>
                {h.reason && <small>{h.reason}</small>}
              </span>
              <strong>
                {h.units > 0 ? '+' : ''}
                {h.units}
              </strong>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

export function CashPage({ client }: { client: Client }) {
  const [drawer, set] = useState<Drawer>()
  const [failed, fail] = useState(false)
  const [key, refresh] = useState(0)
  useEffect(() => {
    let alive = true
    fail(false)
    loadDrawer(client)
      .then((d) => {
        if (alive) set(d)
      })
      .catch(() => {
        if (alive) fail(true)
      })
    return () => {
      alive = false
    }
  }, [client, key])
  return (
    <>
      <header>
        <h1>Cash &amp; bank</h1>
        <button onClick={() => refresh(key + 1)}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </header>
      <section className="panel">
        <h2>Cash drawer</h2>
        {failed ? (
          <p role="alert">Unable to load the drawer. Refresh to try again.</p>
        ) : !drawer ? (
          <p>Checking drawer…</p>
        ) : (
          <>
            {drawer.session ? (
              <>
                <div className="movement">
                  <span>Expected cash</span>
                  <strong>{formatLkr(drawer.session.expected_cents)}</strong>
                </div>
                <div className="movement">
                  <span>Opening float</span>
                  <strong>{formatLkr(drawer.session.opening_cents)}</strong>
                </div>
                <p>
                  Opened by {drawer.session.opened_by} on {drawer.session.business_date}
                </p>
              </>
            ) : (
              <p>The drawer is closed. Staff can open it from Cash on Android.</p>
            )}
            <div className="movement">
              <span>Last accepted close</span>
              <strong>
                {drawer.previous_close_cents === null
                  ? 'No previous close'
                  : formatLkr(drawer.previous_close_cents)}
              </strong>
            </div>
          </>
        )}
      </section>
    </>
  )
}
