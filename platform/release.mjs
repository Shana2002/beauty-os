import { MigrationError } from './credentials.mjs'
import { immutable } from './migrations.mjs'
import { routing } from './onboard.mjs'

export function affected(paths) {
  const has = (re) => paths.some((path) => re.test(path))
  const all = has(/^(packages\/shared\/|package.*json|pnpm-|tsconfig)/)
  const web =
    all ||
    has(
      /^(apps\/admin\/|api\/|vercel\.json|\.vercelignore|platform\/(directory|http|store|branding|onboard|queue)\.mjs|scripts\/check-production)/,
    )
  const mobile = all || has(/^apps\/staff\//)
  const native = has(
    /^(pnpm-|package.*json|apps\/staff\/(?!.*\.(?:tsx?|png|jpg|webp|svg)$)|apps\/staff\/(ios|android)\/|packages\/shared\/package)/,
  )
  return {
    web,
    mobile,
    native,
    edge: has(/^supabase\/(functions|config)/),
    database: has(/^supabase\/migrations\//),
  }
}
export function mobileRoute(changes, runtime, installed) {
  if (!changes.mobile) return 'skip'
  return changes.native || !runtime || runtime !== installed ? 'build' : 'update'
}
export function checkHistory(expected, actual) {
  if (actual.length > expected.length || actual.some((id, i) => id !== expected[i]))
    throw Error('Migration history drift')
  return expected.slice(actual.length)
}
export function workflowRun(env) {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id } = env
  if (/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(repo) && /^\d+$/.test(id))
    return repo + '/actions/runs/' + id
}
function category(error) {
  return error instanceof MigrationError ? error.message : 'operation_failed'
}
const timestamp = () => new Date().toISOString()
function finish(record) {
  record.completedAt = timestamp()
  record.durationMs = Date.parse(record.completedAt) - Date.parse(record.startedAt)
}
export function batchSize(value) {
  if (!/^[1-8]$/.test(String(value || '2'))) throw Error('Invalid migration batch size')
  return Number(value || 2)
}

// Block competing revisions before creating a report or moving either release cursor.
export function assertReleaseAvailable(state, id) {
  for (const [other, release] of Object.entries(state.releases)) {
    if (other === id) continue
    if (
      ['running', 'publishing'].includes(release.phase) ||
      (release.phase === 'failed' &&
        (release.publicationStarted ||
          release.failedAt === 'publishing' ||
          Object.values(release.targets ?? {}).some(
            (target) => target.started && target.status !== 'passed',
          )))
    )
      throw new MigrationError('interrupted_release')
  }
}

// GitHub summaries can be public. Keep all project and deployment details in the operator registry.
export function workflowSummary(report) {
  if (!report) return { blocked: true }
  const counts = {}
  for (const { status } of Object.values(report.targets)) {
    const key = [
      'passed',
      'ready',
      'failed',
      'blocked',
      'skipped',
      'inactive',
      'recovery_required',
    ].includes(status)
      ? status
      : 'unfinished'
    counts[key] = (counts[key] ?? 0) + 1
  }
  return {
    phase: ['failed', 'complete', 'previewed'].includes(report.phase) ? report.phase : 'unfinished',
    target: /^\d{14}$/.test(report.target) ? report.target : undefined,
    counts,
  }
}

export async function coordinate(
  state,
  provider,
  cfg,
  save,
  { commit, changes, canary, runPath, concurrency = '2', preview = false, databaseOnly = false },
) {
  const size = batchSize(concurrency)
  const id = databaseOnly ? 'database-' + commit : commit
  const prior = state.releases[id]
  if (!preview) {
    assertReleaseAvailable(state, id)
    if (prior?.phase === 'complete') return prior
    if (
      (prior?.environment && prior.environment !== cfg.stage) ||
      (prior?.canary && prior.canary !== canary)
    )
      throw new MigrationError('release_binding_changed')
    const scope = prior?.changes ?? changes
    if (databaseOnly && (scope.web || scope.mobile || scope.edge))
      throw new MigrationError('invalid_database_scope')
  }
  const report = preview
    ? (state.preview = {
        commit,
        id: 'preview-' + commit,
        preview: true,
        changes,
        targets: {},
        mobile: {},
      })
    : (state.releases[id] ??= { id, commit, targets: {}, mobile: {}, changes, databaseOnly })
  const now = timestamp()
  Object.assign(report, {
    id: preview ? 'preview-' + commit : id,
    publicationStarted: report.publicationStarted || report.failedAt === 'publishing',
    runPath,
    environment: cfg.stage,
    target: provider.latest,
    phase: 'running',
    startedAt: report.startedAt ?? now,
    attemptAt: now,
    attempt: (report.attempt ?? 0) + 1,
  })
  for (const key of ['failedAt', 'error', 'completedAt', 'durationMs']) delete report[key]
  changes = report.changes
  const active = state.shops.filter((row) => row.status === 'active')
  const first = active.find((row) => row.config.projectRef === canary)
  const targets = [first, ...active.filter((row) => row !== first)]
  const resultFor = (row) => report.targets[row.config.projectRef]
  function mark(result, status) {
    result.status = status
    result.updatedAt = timestamp()
  }
  function fail(result, error) {
    result.error = category(error)
    if (result.error.startsWith('credentials_')) result.credential = result.error.slice(12)
    mark(result, result.error === 'recovery_required' ? 'recovery_required' : 'failed')
    finish(result)
  }
  try {
    const refs = state.shops.map((row) => row.config.projectRef)
    if (new Set(refs).size !== refs.length) throw new MigrationError('duplicate_database')
    const snapshot = routing(state.shops, cfg)
    const plan = snapshot
      .map((r) => r.config.shopId + '.' + r.config.projectRef + '.' + r.status)
      .sort()
    if (report.plan && JSON.stringify(report.plan) !== JSON.stringify(plan))
      throw new MigrationError('targets_changed')
    report.plan = plan
    for (const row of state.shops) {
      const { shopId, projectRef, slug } = row.config
      const old = resultFor(row)
      const job = state.jobs.find((j) => j.shopId === shopId && j.ref === projectRef)
      const result = (report.targets[projectRef] = {
        shopId,
        projectRef,
        slug,
        host: row.host,
        region: row.region ?? job?.info.region,
        schema: row.schema,
        current: row.schema,
        previous: old?.previous ?? row.schema,
        target: provider.latest,
        credential: 'unknown',
        applied: old?.applied ?? [],
        startedAt: now,
        started: old?.started,
        edge: old?.edge,
      })
      mark(result, row.status === 'active' ? 'pending' : 'inactive')
      if (row.status !== 'active') finish(result)
    }
    await save()
    if (!first || state.jobs.some((j) => j.step !== 'complete' && j.done.includes('access')))
      throw new MigrationError('canary_or_setup')
    if (provider.manifest) immutable(state.migrationManifest ?? {}, provider.manifest)
    await provider.snapshot(snapshot)
    // Do not short-circuit: operators need a result for every active credential.
    for (const row of targets) {
      const result = resultFor(row)
      mark(result, 'validating')
      await save()
      try {
        result.pending = await provider.plan(
          { ...row, region: result.region },
          result.started,
          result,
          preview,
        )
        mark(result, 'ready')
        if (preview) finish(result)
      } catch (error) {
        fail(result, error)
      }
      await save()
    }
    if (targets.some((row) => resultFor(row).status !== 'ready'))
      throw new MigrationError('preflight_failed')
    if (preview) {
      report.phase = 'previewed'
      finish(report)
      await save()
      return report
    }
    provider.stageAccounts?.(targets)
    report.canary = canary
    if (provider.manifest) state.migrationManifest = provider.manifest
    async function run(row) {
      const result = resultFor(row)
      try {
        if (result.pending.length) {
          result.started = true
          mark(result, 'migrating')
          await save()
          await provider.migrate(row, result)
        }
        if (changes.edge && !result.edge) {
          await provider.edge(row)
          result.edge = true
        }
        mark(result, 'verifying')
        await save()
        const candidate = { ...row }
        const version = await provider.verify(candidate)
        if (provider.latest && version !== provider.latest)
          throw new MigrationError('verification_failed')
        if (
          !result.pending.length &&
          result.observedFingerprint &&
          (result.observedFingerprint !== candidate.fingerprint ||
            result.observedStructure !== candidate.structure)
        )
          throw new MigrationError('schema_drift')
        Object.assign(row, {
          schema: version,
          fingerprint: candidate.fingerprint,
          structure: candidate.structure,
          organizationSlug: result.organizationSlug ?? row.organizationSlug,
          region: result.region,
        })
        result.schema = result.current = version
        if (result.history) {
          result.history.push(...result.pending)
          result.applied = result.history.slice(result.history.indexOf(result.previous) + 1)
        }
        result.pending = []
        result.started = false
        mark(result, 'passed')
        finish(result)
      } catch (error) {
        fail(result, error)
        if (result.started && provider.history) {
          try {
            const history = await provider.history(result.projectRef)
            result.history = history
            result.current = history.at(-1)
            result.applied = history.slice(history.indexOf(result.previous) + 1)
            result.pending = Object.keys(provider.manifest)
              .slice(history.length)
              .map((name) => name.slice(0, 14))
            if (result.current !== row.schema) mark(result, 'recovery_required')
          } catch {
            mark(result, 'recovery_required')
          }
        }
      } finally {
        await save()
      }
    }
    const batches = [[first]]
    for (let i = 1; i < targets.length; i += size) batches.push(targets.slice(i, i + size))
    for (const batch of batches) {
      const results = await Promise.allSettled(batch.map(run))
      if (
        results.some((r) => r.status === 'rejected') ||
        batch.some((row) => resultFor(row).status !== 'passed')
      )
        throw new MigrationError('migration_failed')
    }
    report.phase = 'publishing'
    report.publicationStarted = true
    await save()
    if (provider.stageTest && !report.staged) {
      await provider.stageTest(targets)
      report.staged = true
      await save()
    }
    if (changes.web && !report.web?.verified) {
      const deployment = report.web?.pending ? report.web : await provider.deploy(commit)
      report.web = { ...deployment, pending: true }
      await save()
      try {
        await provider.promote(deployment.url)
        await provider.smoke(targets, commit)
        report.web = { ...deployment, pending: false, verified: true }
      } catch {
        report.web.rollback = 'required'
        await save()
        await provider.promote(deployment.previous)
        report.web.rollback = 'restored'
        throw Error('Web smoke failed')
      }
      await save()
    }
    if (changes.mobile) {
      for (const platform of ['android', 'ios']) {
        if (report.mobile[platform]?.id) continue
        const { runtime, installed } = await provider.runtime(platform)
        const route = mobileRoute(changes, runtime, installed)
        const entry = (report.mobile[platform] ??= { route, runtime, action: 'pending' })
        if (entry.action === 'started') {
          const resolved = await provider.reconcile?.(platform, commit)
          if (!resolved) throw Error('Reconcile mobile publication before retry')
          if (resolved !== 'retry') {
            entry.id = resolved
            entry.action = 'reconciled, installation unconfirmed'
            continue
          }
        }
        entry.action = 'started'
        await save()
        const id = await provider.mobile(platform, route, commit)
        if (!id) throw Error('Unknown mobile outcome')
        report.mobile[platform] = {
          route,
          runtime,
          id,
          action:
            route === 'build'
              ? 'signed build requested, review and installation pending'
              : 'update published, device installation unconfirmed',
        }
        await save()
      }
    }
    for (const row of targets) {
      if (!databaseOnly) row.lastRelease = commit
      const result = report.targets[row.config.projectRef]
      result.web = report.web?.url ?? 'unchanged'
      result.mobile = Object.keys(report.mobile).length ? report.mobile : 'unchanged'
    }
    report.phase = 'complete'
    finish(report)
    state.lastDatabaseRelease = commit
    if (!databaseOnly) state.lastRelease = commit
    await save()
    return report
  } catch (error) {
    report.error = category(error)
    for (const target of Object.values(report.targets)) {
      if (['ready', 'pending', 'validating'].includes(target.status)) {
        mark(target, report.error === 'migration_failed' ? 'skipped' : 'blocked')
        finish(target)
      }
    }
    finish(report)
    report.failedAt = report.phase
    report.phase = 'failed'
    await save()
    throw Error('Release stopped. Inspect protected summary.')
  }
}
