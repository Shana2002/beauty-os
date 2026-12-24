import { useRef, useState, type FormEvent } from 'react'
import './operator.css'
type Summary = {
  shops: { host: string; status: string; projectRef: string; schema: string; lastRelease: string }[]
  jobs: {
    id: string
    host: string
    step: string
    failed?: string
    projectRef?: string
    code?: string
    qr?: string
  }[]
  releases: unknown[]
}
type Request = Record<string, string>
export function Operator() {
  const token = useRef('')
  const [data, show] = useState<Summary>()
  const [notice, say] = useState('')
  const [busy, set] = useState(false)
  const [review, preview] = useState<Request>()
  const [adopt, toggle] = useState(false)
  async function api(body?: unknown) {
    const r = await fetch('/api/operator', {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token.current, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) throw Error()
    return r.json()
  }
  async function run(fn: () => Promise<void>) {
    set(true)
    say('')
    try {
      await fn()
    } catch {
      say('Request denied or unavailable. Check access and shop details.')
    } finally {
      set(false)
    }
  }
  const refresh = () => run(async () => show(await api()))
  const queue = (body: unknown) =>
    run(async () => {
      await api(body)
      preview(undefined)
      show(await api())
      say('Queued for the protected worker.')
    })
  function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fields = Object.fromEntries(new FormData(e.currentTarget)) as Request
    const request = {
      ...fields,
      action: adopt ? 'adopt' : 'create',
      environment: import.meta.env.DEV ? 'local' : import.meta.env.VITE_ENVIRONMENT,
      host: fields.slug + location.hostname.slice(5),
    }
    void run(async () => {
      const plan = await api({ request })
      preview(request)
      say(plan.hostname + ' · ' + plan.region + ' · ' + plan.cost)
    })
  }
  return (
    <main className="operations">
      <header>
        <h1>BeautyOS operations</h1>
        {data && (
          <>
            <button onClick={refresh}>Refresh</button>
            <button onClick={() => location.reload()}>Sign out</button>
          </>
        )}
      </header>
      {!data ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            token.current = String(new FormData(e.currentTarget).get('token'))
            void refresh()
          }}
        >
          <label>
            Operator token
            <input type="password" required name="token" autoComplete="off" />
          </label>
          <button disabled={busy} className="primary">
            Continue
          </button>
        </form>
      ) : (
        <>
          <h2>Shop setup</h2>
          <form
            onSubmit={check}
            onChange={() => {
              preview(undefined)
              say('')
            }}
          >
            <label>
              Shop name
              <input required name="name" />
            </label>
            <label>
              Subdomain
              <input required name="slug" pattern="[a-z0-9\-]+" />
            </label>
            <label>
              Owner email
              <input required name="owner" type="email" />
            </label>
            <label>
              Region
              <select name="region">
                {['ap-south-1', 'ap-southeast-1', 'us-east-1', 'eu-west-1', 'eu-central-1'].map(
                  (v) => (
                    <option key={v}>{v}</option>
                  ),
                )}
              </select>
            </label>
            <label>
              Project
              <select
                value={adopt ? 'adopt' : 'create'}
                onChange={(e) => toggle(e.target.value === 'adopt')}
              >
                <option value="create">New</option>
                <option value="adopt">Existing</option>
              </select>
            </label>
            {adopt && (
              <label>
                Verified reference
                <input required name="projectRef" />
              </label>
            )}
            <button disabled={busy}>Review setup</button>
          </form>
        </>
      )}
      <p role="status">{notice}</p>
      {review && (
        <button
          className="primary"
          disabled={busy}
          onClick={() => queue({ request: review, confirm: review.host })}
        >
          Queue {review.action} · {review.host}
        </button>
      )}
      {data && (
        <>
          <h2>Shops</h2>
          {data.shops.map((s) => (
            <article key={s.host}>
              <b>{s.host}</b>
              {s.status} · {s.projectRef} · Schema {s.schema} · Release {s.lastRelease || 'pending'}
            </article>
          ))}
          <h2>Setup progress</h2>
          {data.jobs.map((j) => (
            <article key={j.id}>
              <b>{j.host}</b>
              {j.projectRef} · {j.failed ? 'Stopped at ' + j.failed : j.step}
              {j.failed && (
                <button disabled={busy} onClick={() => queue({ retry: j.id })}>
                  Retry
                </button>
              )}
              {j.code}
              {j.qr && <img width="150" alt="Activation selector" src={j.qr} />}
            </article>
          ))}
          <h2>Recent releases</h2>
          {data.releases.map((r, i) => (
            <pre key={i}>{JSON.stringify(r, null, 2)}</pre>
          ))}
        </>
      )}
    </main>
  )
}
