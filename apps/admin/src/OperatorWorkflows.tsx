import { useState, type FormEvent } from 'react'
import { Check, ListChecks, RotateCw, ArrowRight, ArrowUpRight, Rocket } from 'lucide-react'
import { projectRef, slug, shopName } from '@flash/shared'
import {
  message,
  type Directory,
  type Update,
  type Session,
  type Release,
  type Setup,
} from './operatorApi'

const regions = {
  'ap-south-1': 'Mumbai',
  'ap-southeast-1': 'Singapore',
  'us-east-1': 'N. Virginia',
  'eu-west-1': 'Ireland',
  'eu-central-1': 'Frankfurt',
}
type Request = {
  name: string
  slug: string
  host: string
  action: string
  owner: string
  region: string
  environment: string
  projectRef?: string
  supabaseUrl?: string
  publishableKey?: string
}

async function checkConnection(url: string, key: string) {
  const response = await fetch(url + '/auth/v1/settings', {
    headers: { apikey: key },
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  }).catch(() => {
    throw Error('Could not reach Supabase. Check the project URL and try again.')
  })
  if (response.status === 401 || response.status === 403)
    throw Error('Supabase rejected this key. Copy the publishable key from the same project.')
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('Supabase Auth is unavailable. Check that the project is running.')
}

type Managed = { data: Directory; busy: boolean; update: Update }
export function AddShop({
  api,
  data,
  busy,
  update,
  finish,
}: Managed & { api: Session; finish: () => void }) {
  const [action, change] = useState('create')
  const manual = action === 'manual'
  const [mode, setMode] = useState('adopt')
  const [address, setAddress] = useState('')
  const [custom, setCustom] = useState(false)
  const [review, show] = useState<{ request: Request; cost: string }>()
  const [error, fail] = useState('')
  const [loading, wait] = useState(false)
  const host = address + '.' + data.base
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    fail('')
    if (review) {
      try {
        await update(
          { request: review.request, confirm: review.request.host },
          review.request.host + ' added to the setup queue.',
        )
        finish()
      } catch (err) {
        fail(message(err))
      }
      return
    }
    const values = new FormData(e.currentTarget)
    const field = (key: string) => String(values.get(key) ?? '').trim()
    if (!shopName.safeParse(field('name')).success)
      return fail('Enter a valid shop name without angle brackets.')
    if (!slug.safeParse(address).success)
      return fail(
        'Choose an available, non-reserved subdomain with letters, digits or internal hyphens.',
      )
    if (action === 'adopt' && !projectRef.safeParse(field('ref')).success)
      return fail('Enter the verified project reference using 20 lowercase letters.')
    const match = /^https:\/\/([a-z]{20})\.supabase\.co\/?$/.exec(field('projectUrl'))
    const key = field('publishableKey')
    if (manual && !match) return fail('Enter a project URL like https://<reference>.supabase.co.')
    if (manual && !/^sb_publishable_[A-Za-z0-9_-]{10,180}$/.test(key))
      return fail('Use the sb_publishable_ key. Never enter a secret or service role key.')
    const request: Request = {
      action: manual ? mode : action,
      name: field('name'),
      slug: address,
      host,
      owner: field('owner'),
      region: field('region'),
      environment: data.environment,
      ...(action === 'adopt' ? { projectRef: field('ref') } : {}),
    }
    if (manual && match) {
      request.projectRef = match[1]
      request.supabaseUrl = 'https://' + match[1] + '.supabase.co'
      request.publishableKey = key
    }
    wait(true)
    try {
      if (request.supabaseUrl && data.environment !== 'local')
        await checkConnection(request.supabaseUrl, key)
      const { cost } = await api.post<{ cost: string }>({ request })
      show({ request, cost })
    } catch (err) {
      fail(message(err))
    } finally {
      wait(false)
    }
  }
  return (
    <form onSubmit={submit}>
      <fieldset disabled={loading || !!review || busy} hidden={!!review}>
        <label>
          Shop name
          <input
            name="name"
            placeholder="Orchid Salon"
            required
            maxLength={80}
            onChange={(e) => {
              if (!custom)
                setAddress(
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .slice(0, 48)
                    .replace(/^-|-$/g, ''),
                )
            }}
          />
        </label>
        <label>
          Subdomain
          <input
            name="slug"
            required
            maxLength={48}
            placeholder="orchid-salon"
            value={address}
            onChange={(e) => {
              setCustom(true)
              setAddress(e.target.value.toLowerCase())
            }}
          />
          <span>{address ? host : 'Your shop address will end in .' + data.base}</span>
        </label>
        <label>
          Owner email
          <input
            type="email"
            name="owner"
            maxLength={254}
            required
            placeholder="owner@example.com"
          />
        </label>
        <div className="op-fields">
          <label>
            Region
            <select name="region">
              {Object.entries(regions).map(([key, name]) => (
                <option value={key} key={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Project
            <select
              name="action"
              value={action}
              onChange={(e) => {
                change(e.target.value)
                setMode('adopt')
                fail('')
              }}
            >
              <option value="create">Create new</option>
              <option value="adopt">Use existing</option>
              <option value="manual">Connect manually</option>
            </select>
          </label>
        </div>
        {manual && (
          <>
            <label>
              Project setup
              <select
                name="projectSetup"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value)
                  fail('')
                }}
              >
                <option value="fresh">Fresh Project</option>
                <option value="adopt">Existing Project</option>
              </select>
            </label>
            <p className="op-note">
              {mode === 'fresh'
                ? 'Install BeautyOS in an empty Supabase project. The worker checks approval and project contents before setup, then invites the owner.'
                : 'Connect a project that already has BeautyOS. The worker verifies the existing owner, database and approval. No invitation is sent.'}
            </p>
            <label>
              Supabase Project URL
              <input
                type="url"
                name="projectUrl"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="https://your-project-ref.supabase.co"
              />
            </label>
            <label>
              Publishable Key
              <input
                name="publishableKey"
                type="password"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="sb_publishable_…"
              />
              <span>Use the public key from Supabase Settings → API Keys.</span>
            </label>
          </>
        )}
        {action === 'adopt' && (
          <label>
            Verified project reference
            <input name="ref" required maxLength={20} />
            <span>Use only a project already verified for this shop.</span>
          </label>
        )}
      </fieldset>
      {review && (
        <>
          <h3>Review setup</h3>
          <dl className="op-facts">
            <dt>Shop name</dt>
            <dd>{review.request.name}</dd>
            <dt>Address</dt>
            <dd>{review.request.host}</dd>
            <dt>Owner</dt>
            <dd>{review.request.owner}</dd>
            <dt>Region</dt>
            <dd>{review.request.region}</dd>
            <dt>Environment</dt>
            <dd>{review.request.environment}</dd>
            <dt>Project</dt>
            <dd>{review.request.supabaseUrl ?? review.request.projectRef ?? 'Create new'}</dd>
            {review.request.publishableKey && (
              <>
                <dt>Setup</dt>
                <dd>{review.request.action === 'fresh' ? 'Fresh Project' : 'Existing Project'}</dd>
                <dt>Publishable key</dt>
                <dd>••••{review.request.publishableKey.slice(-4)}</dd>
              </>
            )}
          </dl>
          <p className="op-note">{review.cost}</p>
        </>
      )}
      {error && (
        <p className="op-error" role="alert">
          {error}
        </p>
      )}
      <div className="op-actions">
        {review && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              show(undefined)
              fail('')
            }}
          >
            Edit details
          </button>
        )}
        <button className="primary" disabled={loading || busy}>
          {review ? 'Confirm and queue' : loading ? 'Checking…' : 'Review setup'}
          <ArrowRight size={16} />
        </button>
      </div>
    </form>
  )
}

const steps: Record<string, string> = {
  project: 'Project',
  schema: 'Database',
  services: 'Services',
  access: 'Access',
  invite: 'Owner invite',
  publish: 'Publish',
}
type View = { data: Directory; showShop: (id: string) => void }
export function SetupQueue({ data, showShop, update, busy }: View & Managed) {
  const local = data.environment === 'local'
  const [error, fail] = useState('')
  const [cancel, confirm] = useState('')
  async function action(job: Setup, remove = false) {
    fail('')
    try {
      await update(
        remove ? { cancel: job.id } : { retry: job.id },
        remove ? 'Request cancelled.' : 'Request queued for retry.',
      )
      confirm('')
    } catch (e) {
      fail(message(e))
    }
  }
  if (!data.jobs.length)
    return (
      <div className="op-box op-empty">
        <ListChecks size={30} />
        <h2>No setup requests</h2>
        <p>Use Add shop to register a new salon or connect a verified project.</p>
      </div>
    )
  return (
    <div className="op-stack">
      {local && (
        <p className="op-note">
          Local previews stay queued until the server restarts. No projects are created or
          invitations sent.
        </p>
      )}
      {error && (
        <p role="alert" className="op-error">
          {error}
        </p>
      )}
      {[...data.jobs].reverse().map((job) => (
        <article key={job.id} className="op-box op-job">
          <div className="op-line">
            <div>
              <h2>{job.name}</h2>
              {job.action === 'fresh' && <p>Fresh Project</p>}
              <p>
                {job.host} · {job.region} · {job.projectRef ?? 'New project'}
              </p>
            </div>
            <span className={'op-badge ' + (job.failed ? 'failed' : job.step)}>
              {job.failed ? 'Failed at ' + steps[job.failed] : (steps[job.step] ?? job.step)}
            </span>
          </div>
          <ol>
            {Object.entries(steps)
              .filter(([key]) => key !== 'invite' || job.action !== 'adopt')
              .map(([key, label]) => (
                <li
                  key={key}
                  className={
                    job.failed === key
                      ? 'failed'
                      : job.done.includes(key)
                        ? 'passed'
                        : job.step === key
                          ? 'current'
                          : ''
                  }
                >
                  {job.done.includes(key) ? <Check size={14} /> : null}
                  {label}
                </li>
              ))}
          </ol>
          <div className="op-line">
            <p>Request {job.id}</p>
            {job.step === 'complete' ? (
              <button onClick={() => showShop(job.shopId)}>
                View shop
                <ArrowRight size={16} />
              </button>
            ) : job.failed ? (
              <button disabled={busy} onClick={() => action(job)}>
                <RotateCw size={15} />
                Retry setup
              </button>
            ) : job.step === 'queued' && !job.done.length ? (
              cancel === job.id ? (
                <div className="op-row">
                  <button onClick={() => confirm('')}>Keep request</button>
                  <button disabled={busy} onClick={() => action(job, true)}>
                    Confirm cancellation
                  </button>
                </div>
              ) : (
                <button onClick={() => confirm(job.id)}>Cancel request</button>
              )
            ) : null}
          </div>
          {job.failed && (
            <p className="op-note">
              Check this request in the protected worker logs. Resolve the failed step and verify
              any project creation or owner invite before retrying.
            </p>
          )}
        </article>
      ))}
    </div>
  )
}
function MobileOutcome({ release, platform }: { release: Release; platform: 'android' | 'ios' }) {
  const value = release.mobile[platform]
  if (!value) return <>{release.changes.mobile ? 'Waiting' : 'Unchanged'}</>
  return (
    <>
      {value.route === 'build' ? 'Build' : 'Update'} · {value.action}
      {value.id && <code>{value.id}</code>}
    </>
  )
}

export function Releases({ data, showShop }: View) {
  const [commit, choose] = useState('')
  const reports = [...data.releases].reverse()
  const report =
    commit === 'current'
      ? undefined
      : (reports.find((r) => (r.id ?? r.commit) === commit) ?? reports[0])
  const targets = report
    ? Object.entries(report.targets).map(([ref, row]) => ({ ...row, ref }))
    : data.shops.map((s) => ({
        ref: s.projectRef,
        host: s.host,
        status: s.status,
        schema: s.schema,
      }))
  return (
    <div className="op-box op-release">
      <div className="op-line">
        {report ? (
          <div className="op-row">
            <Rocket size={19} />
            <h2>Release {report.commit.slice(0, 8)}</h2>
            <span className={'op-badge ' + report.phase}>{report.phase}</span>
          </div>
        ) : (
          <h2>{reports.length ? 'Current versions' : 'No releases recorded'}</h2>
        )}
        {reports.length > 0 && (
          <select
            aria-label="Release commit"
            value={report?.id ?? report?.commit ?? 'current'}
            onChange={(e) => choose(e.target.value)}
          >
            {reports.map((r, i) => (
              <option key={r.id ?? r.commit} value={r.id ?? r.commit}>
                {i === 0 ? 'Latest · ' : ''}
                {r.commit.slice(0, 12)}
              </option>
            ))}
            <option value="current">Current versions</option>
          </select>
        )}
      </div>
      {report ? (
        <>
          {report.phase === 'failed' && (
            <p className="op-error">
              Stopped during {report.failedAt === 'publishing' ? 'publication' : 'shop checks'}.
              Review the failed step in GitHub Actions, fix the cause and rerun this commit.
            </p>
          )}
          <dl className="op-facts">
            <dt>Commit</dt>
            <dd>
              <code>{report.commit}</code>
            </dd>
            {report.runPath && (
              <>
                <dt>Workflow</dt>
                <dd>
                  <a target="_blank" rel="noreferrer" href={'https://github.com/' + report.runPath}>
                    Open GitHub Actions run <ArrowUpRight size={16} />
                  </a>
                </dd>
              </>
            )}
            <dt>Web</dt>
            <dd>
              {report.web?.verified
                ? 'Verified'
                : report.web?.rollback === 'restored'
                  ? 'Previous version restored'
                  : report.web?.rollback === 'required'
                    ? 'Rollback required'
                    : report.changes.web
                      ? 'Awaiting verification'
                      : 'Unchanged'}
              {report.web?.url && <code>{report.web.url}</code>}
            </dd>
            <dt>Android</dt>
            <dd>
              <MobileOutcome platform="android" release={report} />
            </dd>
            <dt>iOS</dt>
            <dd>
              <MobileOutcome platform="ios" release={report} />
            </dd>
          </dl>
        </>
      ) : (
        !reports.length && (
          <p>
            {data.environment === 'local' ? 'Local demos do not publish builds. ' : ''}The last five
            releases appear here after the protected workflow runs.
          </p>
        )
      )}
      <h3>{report ? 'Shop checks' : 'Shop versions'}</h3>
      {targets.length ? (
        <div className="op-table">
          {targets.map((row) => {
            const shop = data.shops.find((s) => s.projectRef === row.ref)
            return (
              <div key={row.ref}>
                <div>
                  {shop ? (
                    <button className="op-link" onClick={() => showShop(shop.shopId)}>
                      {shop.displayName}
                      <ArrowRight size={14} />
                    </button>
                  ) : (
                    row.host
                  )}
                  <p>{row.ref}</p>
                </div>
                <p>Schema {row.schema ?? 'unreported'}</p>
                {!report && <p>{shop?.lastRelease?.slice(0, 8) ?? 'No release'}</p>}
                <span className={'op-badge ' + row.status}>{row.status}</span>
              </div>
            )
          })}
        </div>
      ) : (
        <p>No shops to report.</p>
      )}
    </div>
  )
}
