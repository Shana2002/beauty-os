import { useEffect, useState, type FormEvent } from 'react'
import {
  ArrowUpRight,
  ChevronRight,
  Copy,
  Check,
  Download,
  Palette,
  Search,
  Store,
  Smartphone,
  ArrowRight,
} from 'lucide-react'
import { branding, initials, shopName } from '@beautyos/shared'
import { message, type Directory, type ShopEntry, type Update, type Session } from './operatorApi'

type Props = {
  data: Directory
  api: Session
  selected?: string
  select: (id: string) => void
  releases: () => void
  add: () => void
  busy: boolean
  update: Update
}
function Monogram({ shop }: { shop: ShopEntry }) {
  const hex = shop.branding.accentColor
  const [r, g, b] = [1, 3, 5].map(
    (index) => (parseInt(hex.slice(index, index + 2), 16) / 255) ** 2.2,
  )
  return (
    <span
      className="op-monogram"
      style={{
        backgroundColor: hex,
        color: 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? 'black' : 'white',
      }}
    >
      {initials(shop.displayName)}
    </span>
  )
}
export function ShopDirectory({ data, api, selected, select, releases, add, busy, update }: Props) {
  const [query, search] = useState('')
  const [editing, edit] = useState(false)
  const shops = data.shops.filter((s) =>
    [s.displayName, s.host, s.projectRef, s.shopId].some((value) =>
      value.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  )
  const shop = shops.find((s) => s.shopId === selected) ?? shops[0]
  if (!data.shops.length)
    return (
      <div className="op-box op-empty">
        <Store />
        <h2>No shops registered</h2>
        <button onClick={add}>Set up your first shop</button>
      </div>
    )
  const local = data.environment === 'local'
  return (
    <div className="op-directory">
      <div className="op-list">
        <div className="op-search">
          <Search size={17} />
          <input
            type="search"
            aria-label="Search shops"
            placeholder="Search shops"
            value={query}
            disabled={editing}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="op-choices" aria-label="Shops" role="group">
          {shops.map((s) => (
            <button
              key={s.shopId}
              aria-pressed={s === shop}
              disabled={editing}
              onClick={() => select(s.shopId)}
            >
              <Monogram shop={s} />
              <span>
                <strong>{s.displayName}</strong>
                <span>{s.host}</span>
              </span>
              {s.status !== 'active' ? (
                <span className="op-muted">Disabled</span>
              ) : s === shop ? (
                <ChevronRight size={16} />
              ) : null}
            </button>
          ))}
        </div>
      </div>
      {!shop ? (
        <div className="op-box op-empty">
          <h2>No matching shops</h2>
          <button onClick={() => search('')}>Clear search</button>
        </div>
      ) : (
        <section className="op-box op-details" key={shop.shopId}>
          <div className="op-line op-identity">
            <div>
              <div className="op-row">
                <h2>{shop.displayName}</h2>
                <span className={'op-badge ' + shop.status}>{shop.status}</span>
              </div>
              {shop.status === 'active' ? (
                <a
                  href={local ? 'http://' + shop.host + ':5173' : 'https://' + shop.host}
                  target="_blank"
                  rel="noreferrer"
                >
                  {shop.host} <ArrowUpRight size={15} />
                </a>
              ) : (
                <p>{shop.host}</p>
              )}
            </div>
            {!editing && (
              <button
                disabled={busy}
                onClick={() => {
                  select(shop.shopId)
                  search('')
                  edit(true)
                }}
              >
                <Palette size={17} />
                {shop.pendingBrand ? 'View branding' : 'Edit branding'}
              </button>
            )}
          </div>
          {editing ? (
            <BrandEditor
              shop={shop}
              local={local}
              busy={busy}
              close={() => edit(false)}
              update={update}
            />
          ) : (
            <>
              {shop.pendingBrand && (
                <p className="op-note">
                  {shop.pendingBrand.failed
                    ? 'Branding update failed. Open View branding to retry.'
                    : 'Branding update queued. Refresh after the worker runs.'}
                </p>
              )}
              <div className="op-overview">
                <div className="op-info">
                  <h3>
                    <Store size={18} />
                    Shop details
                  </h3>
                  <dl className="op-facts">
                    <dt>Shop ID</dt>
                    <dd>{shop.shopId}</dd>
                    <dt>Project reference</dt>
                    <dd>{shop.projectRef}</dd>
                    <dt>Schema version</dt>
                    <dd>{shop.schema || (local ? 'Local demo' : 'Unreported')}</dd>
                    <dt>Last release</dt>
                    <dd>{shop.lastRelease?.slice(0, 8) || 'No releases yet'}</dd>
                  </dl>
                  <button className="op-link" onClick={releases}>
                    View releases <ArrowRight size={15} />
                  </button>
                  <div className="op-brand-summary">
                    <h3>
                      <Palette size={18} />
                      Branding
                    </h3>
                    <dl className="op-facts">
                      <dt>Accent color</dt>
                      <dd>
                        <span
                          className="op-swatch"
                          style={{ backgroundColor: shop.branding.accentColor }}
                        />
                        {shop.branding.accentColor.toUpperCase()}
                      </dd>
                      <dt>Logo</dt>
                      <dd>{shop.branding.logoUrl?.split('/').pop() || 'BeautyOS default'}</dd>
                      <dt>Receipt footer</dt>
                      <dd>{shop.branding.receiptFooter || 'None'}</dd>
                    </dl>
                  </div>
                </div>
                <div className="op-activation">
                  <h3>
                    <Smartphone size={18} />
                    Mobile activation
                  </h3>
                  {shop.status === 'active' ? (
                    <Activation shop={shop} api={api} />
                  ) : (
                    <p>Activation is unavailable for disabled shops.</p>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  )
}

function Activation({ shop, api }: { shop: ShopEntry; api: Session }) {
  const [result, set] = useState<{ code: string; qr: string }>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [copied, show] = useState('')
  useEffect(() => {
    let active = true
    fail('')
    api
      .post<{ code: string; qr: string }>({ activation: shop.shopId })
      .then((value) => {
        if (active) set(value)
      })
      .catch((e) => {
        if (active) fail(message(e))
      })
    return () => {
      active = false
    }
  }, [shop.shopId, api, attempt])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => show(''), 3000)
    return () => clearTimeout(timer)
  }, [copied])
  if (error)
    return (
      <>
        <p role="alert">{error}</p>
        <button onClick={() => retry(attempt + 1)}>Retry QR</button>
      </>
    )
  if (!result) return <p role="status">Loading QR code…</p>
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      show('Copied')
    } catch {
      show('Select the code and copy it manually.')
    }
  }
  return (
    <>
      <p>Scan in the BeautyOS staff app or enter the shop code.</p>
      <img
        width="180"
        height="180"
        src={result.qr}
        alt={shop.displayName + ' activation QR code'}
      />
      <div className="op-code">
        <code>{result.code}</code>
        <button
          className="op-quiet"
          title="Copy shop code"
          aria-label="Copy shop code"
          onClick={() => copy(result.code)}
        >
          {copied === 'Copied' ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
      {copied && <p role="status">{copied}</p>}
      <a className="op-download" href={result.qr} download={'BeautyOS-' + shop.slug + '-QR.png'}>
        <Download size={16} />
        Download QR
      </a>
      <p className="op-caption">Staff sign-in is still required.</p>
    </>
  )
}

const logoFile = /^[a-zA-Z0-9_-]+\.(png|webp|jpg)$/

function LogoPreview({ url, local }: { url: string | null; local: boolean }) {
  const [unavailable, markUnavailable] = useState(false)
  if (!url) return <img src="/apple-touch-icon.png" alt="BeautyOS default" />
  if (local) return <span>Custom logo preview requires a hosted shop.</span>
  if (unavailable) return <span role="alert">Logo unavailable. Check the public filename.</span>
  return (
    <img
      alt="Shop logo"
      src={url}
      referrerPolicy="no-referrer"
      onError={() => markUnavailable(true)}
    />
  )
}

function BrandEditor({
  shop,
  local,
  close,
  update,
  busy,
}: {
  shop: ShopEntry
  local: boolean
  close: () => void
  update: Update
  busy: boolean
}) {
  const pending = shop.pendingBrand
  const source = pending ?? shop
  const [version] = useState(shop.version)
  const [name, setName] = useState(source.displayName)
  const [color, setColor] = useState(source.branding.accentColor)
  const [footer, setFooter] = useState(source.branding.receiptFooter)
  const [file, setFile] = useState(source.branding.logoUrl?.split('/').pop() ?? '')
  const [error, fail] = useState('')
  const logoUrl = file.trim()
    ? 'https://' + shop.projectRef + '.supabase.co/storage/v1/object/public/branding/' + file.trim()
    : null
  const validColor = /^#[a-f\d]{6}$/i.test(color)
  async function submit(event: FormEvent) {
    event.preventDefault()
    const details = { logoUrl, accentColor: color, receiptFooter: footer }
    if (!shopName.safeParse(name).success)
      return fail('Enter a shop name without angle brackets or control characters.')
    if (file.trim() && !logoFile.test(file.trim()))
      return fail('Use a PNG, WEBP or JPG filename with letters, numbers, underscores or hyphens.')
    if (!branding.safeParse(details).success)
      return fail(
        'Check the six-digit hex color and remove angle brackets or control characters from the footer.',
      )
    try {
      if (pending?.failed) await update({ retryBrand: shop.shopId }, 'Branding queued again.')
      else
        await update(
          { brand: { shopId: shop.shopId, version, displayName: name.trim(), branding: details } },
          local
            ? 'Branding saved for this local session.'
            : 'Branding queued for the protected worker.',
        )
      close()
    } catch (e) {
      fail(message(e))
    }
  }
  return (
    <form className="op-editor" onSubmit={submit}>
      <div className="op-line">
        <h3>{pending ? 'Requested branding' : 'Edit branding'}</h3>
        <p>Revision {version}</p>
      </div>
      {pending && (
        <p className="op-note">
          {pending.failed
            ? 'The worker could not publish this version. Check the worker logs and fix the issue before retrying.'
            : 'Waiting for the protected worker to publish these changes.'}
        </p>
      )}
      <div className="op-editor-grid">
        <fieldset disabled={busy || !!pending}>
          <label>
            Shop name
            <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div>
            <label htmlFor="brand-hex">Accent color</label>
            <div className="op-row op-color">
              <input
                type="color"
                aria-label="Choose accent color"
                value={validColor ? color : '#211923'}
                onChange={(e) => setColor(e.target.value)}
              />
              <input
                id="brand-hex"
                maxLength={7}
                required
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </div>
          </div>
          <label>
            Logo filename
            <input
              value={file}
              maxLength={300}
              placeholder="e.g. salon-v2.png"
              onChange={(e) => setFile(e.target.value)}
            />
            <span>
              Use a file from this shop’s public branding bucket. Leave blank for BeautyOS.
            </span>
          </label>
          <label>
            Receipt footer
            <input maxLength={200} value={footer} onChange={(e) => setFooter(e.target.value)} />
          </label>
        </fieldset>
        <div className="op-preview">
          <h3>Brand preview</h3>
          <div style={{ borderTopColor: validColor ? color : 'var(--plum)' }}>
            {!logoUrl || logoFile.test(file.trim()) ? (
              <LogoPreview key={logoUrl} local={local} url={logoUrl} />
            ) : (
              <span>Enter a PNG, WEBP or JPG filename.</span>
            )}
            <strong>{name.trim() || 'Shop name'}</strong>
            <p>{footer || 'No receipt footer'}</p>
          </div>
          <p>
            {local
              ? 'Local changes reset when the server restarts.'
              : 'The worker publishes this revision without an app rebuild.'}
          </p>
        </div>
      </div>
      {error && (
        <p className="op-error" role="alert">
          {error}
        </p>
      )}
      <div className="op-actions">
        <button type="button" disabled={busy} onClick={close}>
          {pending ? 'Back' : 'Cancel'}
        </button>
        {(!pending || pending.failed) && (
          <button className="primary" disabled={busy}>
            {pending ? 'Retry branding' : local ? 'Save branding' : 'Queue branding'}
          </button>
        )}
      </div>
    </form>
  )
}
