import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Search, ShieldCheck, RotateCw, History } from 'lucide-react'
import { message, type Directory, type Update, type Release } from './operatorApi'
import './migrations.css'

function date(value?: string) {
  return value
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '—'
}
const label = (value?: string) => value?.replaceAll('_', ' ') ?? 'Unchecked'
function Run({ report }: { report?: Release }) {
  return report?.runPath && /^[\w-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(report.runPath) ? (
    <a href={'https://github.com/' + report.runPath} target="_blank" rel="noreferrer">
      Workflow run <ArrowUpRight size={15} />
    </a>
  ) : null
}
export function DatabaseMigrations({
  data,
  busy,
  update,
}: {
  data: Directory
  busy: boolean
  update: Update
}) {
  const [query, search] = useState('')
  const [selected, select] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState('')
  const release = data.releases.at(-1)
  const reports = [...data.releases, ...(data.preview ? [data.preview] : [])]
    .reverse()
    .sort((a, b) => (b.attemptAt ?? '').localeCompare(a.attemptAt ?? ''))
  const current: Release | undefined = reports[0]
  const active = data.shops.filter((s) => s.status === 'active')
  const rows = active.map((s) => current?.targets[s.projectRef])
  const pending = rows.reduce((total, r) => total + (r?.pending?.length ?? 0), 0)
  const failed = rows.filter((r) => ['failed', 'recovery_required'].includes(r?.status)).length
  const complete = rows.filter((r) => r?.status === 'passed').length
  const upToDate = rows.filter(
    (r) =>
      r?.history?.length &&
      r.current === current?.target &&
      ['ready', 'passed', 'blocked', 'skipped'].includes(r.status),
  ).length
  const progress = current?.preview ? rows.filter((r) => r?.status === 'ready').length : complete
  const found = data.shops.filter((s) =>
    [s.displayName, s.host, s.projectRef, s.region ?? '']
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const action = release?.phase === 'failed' ? 'retry' : 'resume'
  const canQueue = ['staging', 'production'].includes(data.environment)
  const canRetry = release?.id && release?.phase !== 'complete'
  async function queue(migration: string) {
    setError('')
    setConfirm('')
    try {
      await update(
        { migration, releaseId: migration === 'preview' ? undefined : release?.id },
        'Request queued for the protected worker. Refresh to check progress.',
      )
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <div className="db-panel">
      <section className="op-box db-summary">
        <div className="op-line">
          <h2>
            {current?.preview
              ? 'Migration preview'
              : current
                ? 'Latest release'
                : 'Awaiting first validation'}
          </h2>
          <div className="op-row">
            <Run report={current} />
            {canQueue && (
              <>
                <button
                  className="primary"
                  disabled={busy || !!data.migrationRequest}
                  onClick={() => queue('preview')}
                >
                  <ShieldCheck size={16} />
                  Validate &amp; preview
                </button>
                {canRetry && (
                  <button
                    disabled={busy || !!data.migrationRequest}
                    onClick={() => setConfirm(release.id!)}
                  >
                    <RotateCw size={15} />
                    {action === 'resume' ? 'Resume release' : 'Retry failed release'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className="db-metrics">
          {[
            ['Active shops', active.length],
            ['Up to date', current ? upToDate : '—'],
            ['Pending migrations', rows.some((r) => r?.pending) ? pending : '—'],
            ['Failed checks', current ? failed : '—'],
            [
              'Missing credentials',
              rows.some((r) => r?.credential && r.credential !== 'unknown')
                ? rows.filter((r) => r?.credential === 'missing').length
                : '—',
            ],
          ].map(([name, value]) => (
            <div key={name}>
              <span>{name}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
        <div className="op-line">
          <span>
            Target <b>{current?.target ?? '—'}</b>
          </span>
          <span>
            Last successful deployment <b>{date(data.lastDeployment)}</b>
          </span>
          <span>
            {current
              ? progress + ' / ' + active.length + (current.preview ? ' validated' : ' verified')
              : 'No checks recorded'}
          </span>
        </div>
        <progress
          aria-label="Database progress"
          value={progress}
          max={Math.max(active.length, 1)}
        />
        {current && (
          <p>
            {current.commit.slice(0, 10)} · {label(current.phase)} · {date(current.attemptAt)}
            {current.error && ' · ' + label(current.error)}
            {rows.some((r) => !r?.pending) && ' · Totals include reported checks only.'}
          </p>
        )}
        {!canQueue && <p>Hosted validation requires a protected staging or production worker.</p>}
        {data.migrationRequest && (
          <p className="op-note">
            Queued {data.migrationRequest.action}. If no workflow starts, run CI in GitHub Actions
            for {data.environment} using{' '}
            {data.migrationRequest.action === 'preview' ? 'preview' : 'retry'}. Request expires{' '}
            {date(data.migrationRequest.expiresAt)}.
          </p>
        )}
        {confirm && confirm === release?.id && (
          <div className="op-row">
            <p>
              Recheck all shops and continue {release.commit.slice(0, 10)} in {data.environment},
              including any pending publication?
            </p>
            <button onClick={() => setConfirm('')}>Cancel</button>
            <button className="primary" disabled={busy} onClick={() => queue(action)}>
              Confirm {action}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="op-error">
            {error}
          </p>
        )}
      </section>
      <section className="op-box db-list">
        <div className="op-line">
          <h2>Shop databases</h2>
          <div className="op-search">
            <Search size={17} />
            <input
              aria-label="Search databases"
              type="search"
              value={query}
              placeholder="Search shops or regions"
              onChange={(e) => search(e.target.value)}
            />
          </div>
        </div>
        <div className="db-grid db-heading" aria-hidden="true">
          {[
            'Shop / region',
            'Current / latest',
            'Pending',
            'Credentials',
            'Status',
            'Last checked',
            '',
          ].map((text) => (
            <span key={text}>{text}</span>
          ))}
        </div>
        {!found.length && <p>No matching shops.</p>}
        {found.map((shop) => {
          const ref = shop.projectRef
          const r = current?.targets[ref]
          const open = selected === ref
          return (
            <article key={shop.shopId}>
              <div className="db-grid">
                <div>
                  <strong>{shop.displayName}</strong>
                  <p>{shop.host}</p>
                  <p>{r?.region ?? shop.region ?? 'Region unknown'}</p>
                </div>
                <div>
                  <small>Current / latest</small>
                  <code>{r?.current ?? shop.schema ?? '—'}</code>
                  <p>{current?.target ?? '—'}</p>
                </div>
                <div>
                  <small>Pending</small>
                  {r?.pending?.length ?? '—'}
                </div>
                <div>
                  <small>Credentials</small>
                  {label(r?.credential)}
                </div>
                <div>
                  <small>Status</small>
                  <span className={'op-badge ' + r?.status}>
                    {shop.status !== 'active' ? shop.status : label(r?.status)}
                  </span>
                </div>
                <div>
                  <small>Last checked</small>
                  {date(r?.updatedAt)}
                </div>
                <button
                  className="op-link"
                  aria-expanded={open}
                  onClick={() => select(open ? '' : ref)}
                >
                  Details <ChevronDown size={15} />
                </button>
              </div>
              {open && (
                <div className="db-detail">
                  <h3>
                    <History size={18} />
                    Migration history
                  </h3>
                  <p>
                    {shop.shopId} · {ref}
                  </p>
                  {r?.error && <p className="op-error">{label(r.error)}</p>}
                  <dl className="op-facts">
                    <dt>Applied on database</dt>
                    <dd>{r?.history?.join(' · ') || 'Awaiting validation'}</dd>
                    <dt>Pending</dt>
                    <dd>{r?.pending?.join(' · ') || (r?.pending ? 'None' : 'Unknown')}</dd>
                    {!!r?.review?.length && (
                      <>
                        <dt>Review required</dt>
                        <dd>{r.review.join(' · ')}</dd>
                      </>
                    )}
                  </dl>
                  {reports
                    .filter((item) => item.targets[ref])
                    .map((item) => {
                      const t = item.targets[ref]
                      return (
                        <div className="op-line" key={item.id ?? item.commit}>
                          <span>
                            {item.preview ? 'Preview' : 'Release'} {item.commit.slice(0, 10)} ·{' '}
                            {date(t.updatedAt)} · {label(t.status)}
                            {t.durationMs != null && ' · ' + (t.durationMs / 1000).toFixed(1) + 's'}
                          </span>
                          <span>
                            {t.previous ?? '—'} → {t.current ?? t.schema ?? '—'}
                            {t.applied?.length ? ' · Applied ' + t.applied.join(', ') : ''}
                          </span>
                          <Run report={item} />
                        </div>
                      )
                    })}
                </div>
              )}
            </article>
          )
        })}
      </section>
    </div>
  )
}
