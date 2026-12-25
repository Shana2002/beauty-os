import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Database,
  CircleHelp,
  ListChecks,
  LogOut,
  Plus,
  RefreshCw,
  Rocket,
  Store,
  X,
} from 'lucide-react'
import {
  localDemo,
  message,
  operatorSession,
  type Directory,
  type Session,
  type Update,
} from './operatorApi'
import { DatabaseMigrations } from './DatabaseMigrations'
import { ShopDirectory } from './ShopDirectory'
import { AddShop, SetupQueue, Releases } from './OperatorWorkflows'
import './operator.css'

const pages = {
  Shops: Store,
  'Setup queue': ListChecks,
  'Database migrations': Database,
  Releases: Rocket,
}
type Page = keyof typeof pages

export function Operator() {
  const [login, enter] = useState<{ api: Session; data: Directory }>()
  const [busy, setBusy] = useState(localDemo)
  const [error, showError] = useState('')
  const [canDemo, allowDemo] = useState(localDemo)
  async function signIn(api: Session) {
    setBusy(true)
    showError('')
    try {
      enter({ api, data: await api.read() })
    } catch (e) {
      if (api.demo) allowDemo(false)
      else showError(message(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (localDemo) void signIn(operatorSession())
  }, [])
  if (login) return <Panel api={login.api} initial={login.data} leave={() => enter(undefined)} />
  return (
    <main className="login">
      <aside>
        <img width="175" alt="BeautyOS" src="/beautyos-primary.svg" />
      </aside>
      <section>
        <form
          className="auth"
          onSubmit={(e) => {
            e.preventDefault()
            void signIn(operatorSession(String(new FormData(e.currentTarget).get('token')).trim()))
          }}
        >
          <h1>Operator sign in</h1>
          <p>Manage shops and releases with your BeautyOS operator token.</p>
          <label>
            Operator token
            <input name="token" type="password" autoComplete="off" required />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy}>
            {busy ? 'Connecting…' : 'Sign in'}
          </button>
          {canDemo && (
            <button type="button" disabled={busy} onClick={() => void signIn(operatorSession())}>
              Open local demo
            </button>
          )}
        </form>
      </section>
    </main>
  )
}

function Panel({ api, initial, leave }: { api: Session; initial: Directory; leave: () => void }) {
  const [data, setData] = useState(initial)
  const [page, setPage] = useState<Page>('Shops')
  const [selected, select] = useState<string>()
  const [modal, open] = useState<'guide' | 'add'>()
  const [notice, say] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const count = data.jobs.filter((j) => j.step !== 'complete').length
  function navigate(p: Page) {
    setPage(p)
    say('')
    setError('')
  }
  async function refresh() {
    setBusy(true)
    setError('')
    say('')
    try {
      setData(await api.read())
      say('Directory refreshed.')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  const update: Update = async (body, success) => {
    setBusy(true)
    setError('')
    say('')
    try {
      await api.post(body)
      try {
        setData(await api.read())
      } catch {
        setError('Request accepted. Refresh to see the latest changes.')
      }
      say(success)
    } finally {
      setBusy(false)
    }
  }
  function showShop(id: string) {
    select(id)
    navigate('Shops')
  }
  return (
    <div className="ops">
      <div className="op-bar">
        <div className="op-wrap op-toolbar">
          <img className="op-logo" src="/beautyos-dark.svg" alt="BeautyOS" />
          <nav aria-label="Operator">
            {(Object.keys(pages) as Page[]).map((name) => {
              const Icon = pages[name]
              return (
                <button
                  key={name}
                  aria-current={page === name ? 'page' : undefined}
                  onClick={() => navigate(name)}
                >
                  <Icon size={17} />
                  {name}
                  {name === 'Setup queue' && count > 0 && <span>{count}</span>}
                </button>
              )
            })}
          </nav>
          <div className="op-tools">
            <span className="op-env">{api.demo ? 'Local demo' : data.environment}</span>
            <button
              title="Refresh directory"
              aria-label="Refresh directory"
              onClick={refresh}
              disabled={busy}
            >
              <RefreshCw size={17} />
            </button>
            <button
              title="Operator guide"
              aria-label="Operator guide"
              onClick={() => open('guide')}
            >
              <CircleHelp size={19} />
            </button>
            <button title="Sign out" aria-label="Sign out" onClick={leave}>
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </div>
      <main className="op-wrap">
        <div className="op-title">
          <div>
            <h1>{page}</h1>
            <p>
              {page === 'Shops'
                ? data.shops.length +
                  ' ' +
                  (data.shops.length === 1 ? 'shop' : 'shops') +
                  ' · ' +
                  data.shops.filter((s) => s.status === 'active').length +
                  ' active' +
                  (count ? ' · ' + count + ' in setup' : '')
                : page === 'Setup queue'
                  ? 'Track new shops and retry failed setup steps.'
                  : page === 'Database migrations'
                    ? 'Check schema versions and review migration history across shops.'
                    : 'Check web, mobile and database updates across shops.'}
            </p>
          </div>
          {page === 'Database migrations' ? (
            <button disabled={busy} onClick={refresh}>
              <RefreshCw size={16} />
              Refresh status
            </button>
          ) : page !== 'Releases' ? (
            <button className="primary" onClick={() => open('add')} disabled={busy}>
              <Plus size={18} />
              Add shop
            </button>
          ) : (
            <button onClick={() => open('guide')}>
              <CircleHelp size={17} />
              Release guide
            </button>
          )}
        </div>
        {error && (
          <p className="op-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <div className="op-notice" role="status">
            {notice}
            <button aria-label="Dismiss" onClick={() => say('')}>
              <X size={16} />
            </button>
          </div>
        )}
        {page === 'Shops' ? (
          <ShopDirectory
            {...{ data, api, selected, select, update, busy }}
            releases={() => navigate('Releases')}
            add={() => open('add')}
          />
        ) : page === 'Setup queue' ? (
          <SetupQueue {...{ data, showShop, update, busy }} />
        ) : page === 'Database migrations' ? (
          <DatabaseMigrations {...{ data, busy, update }} />
        ) : (
          <Releases {...{ data, showShop }} />
        )}
      </main>
      {modal && (
        <Dialog
          title={modal === 'guide' ? 'Operator guide' : 'Add shop'}
          close={() => open(undefined)}
          busy={busy}
        >
          {modal === 'guide' ? (
            <Guide local={data.environment === 'local'} />
          ) : (
            <AddShop
              {...{ api, data, update, busy }}
              finish={() => {
                open(undefined)
                setPage('Setup queue')
              }}
            />
          )}
        </Dialog>
      )}
    </div>
  )
}

function Dialog({
  title,
  children,
  close,
  busy,
}: {
  title: string
  children: ReactNode
  close: () => void
  busy: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="op-line">
        <h2 id="dialog-title">{title}</h2>
        <button className="op-quiet" disabled={busy} aria-label="Close" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
function Guide({ local }: { local: boolean }) {
  return (
    <div className="op-guide">
      {local && (
        <p className="op-note">
          This local directory resets when the server restarts. Setup requests stay in the queue. No
          projects, invitations or deployments are created.
        </p>
      )}
      <h3>Register a shop</h3>
      <p>
        Choose Add shop. Enter the business details and review the domain, region and cost. Confirm
        once. Check Setup queue for the next step.
      </p>
      <h3>Update branding</h3>
      <p>
        Choose a shop and select Edit branding. Save the name, color, logo filename and receipt
        footer. On a hosted site the protected “Process shop requests” workflow publishes changes.
        Refresh to check the result.
      </p>
      <h3>Connect a tablet</h3>
      <p>
        Download the QR or copy the shop code. In the BeautyOS staff app, scan or enter it. Confirm
        the shop name and sign in with a staff account.
      </p>
      <h3>Manage releases</h3>
      <p>
        Use the approved release branch in GitHub Actions. Review the staging checks before
        approving production. Open Releases to check each shop, web verification and mobile builds.
        If a step fails, resolve it and rerun the same commit in Actions.
      </p>
    </div>
  )
}
