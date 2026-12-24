import { routing } from './onboard.mjs'

export function affected(paths) {
  const has = (re) => paths.some((path) => re.test(path))
  const all = has(/^(packages\/shared\/|package.*json|pnpm-|tsconfig)/)
  const web =
    all ||
    has(
      /^(apps\/admin\/|api\/|vercel\.json|\.vercelignore|platform\/(directory|http|store|branding|onboard)\.mjs|scripts\/check-production)/,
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
export async function coordinate(state, provider, cfg, save, { commit, changes, canary, runPath }) {
  const snapshot = routing(state.shops, cfg)
  const active = state.shops.filter((row) => row.status === 'active')
  const first = active.find((row) => row.config.projectRef === canary)
  if (!first || state.jobs.some((j) => j.step !== 'complete' && j.done.includes('access')))
    throw Error('Check canary or incomplete setup')
  const targets = [first, ...active.filter((row) => row !== first)]
  const prior = state.releases[commit]
  if (prior?.phase === 'complete') return prior
  if (
    Object.values(state.releases).some(
      (r) => r.commit !== commit && ['running', 'publishing'].includes(r.phase),
    )
  )
    throw Error('Review interrupted release')
  const plan = snapshot
    .map((r) => r.config.shopId + '.' + r.config.projectRef + '.' + r.status)
    .sort()
  if (prior && JSON.stringify(prior.plan) !== JSON.stringify(plan)) throw Error('Targets changed')
  const report = (state.releases[commit] ??= { commit, plan, targets: {}, mobile: {}, changes })
  report.runPath = runPath
  changes = report.changes
  report.phase = 'running'
  for (const row of state.shops) {
    const id = row.config.projectRef
    report.targets[id] ??= { host: row.host, schema: row.schema }
    report.targets[id].status = row.status === 'active' ? 'skipped' : 'inactive'
  }
  await save()
  try {
    await provider.snapshot(snapshot)
    // Validate the entire fleet before the first migration, including previously successful targets.
    for (const row of targets) {
      const result = report.targets[row.config.projectRef]
      try {
        result.pending = await provider.plan(row, result.started)
        await save()
      } catch {
        result.status = 'failed'
        throw Error('Preflight failed')
      }
    }
    async function run(row) {
      const result = report.targets[row.config.projectRef]
      result.started = true
      result.status = 'in-flight'
      await save()
      try {
        if (result.pending.length) await provider.migrate(row)
        if (changes.edge && !result.edge) {
          await provider.edge(row)
          result.edge = true
        }
        const version = await provider.verify(row)
        row.schema = version
        result.schema = version
        result.status = 'passed'
      } catch {
        result.status = 'failed'
      } finally {
        await save()
      }
    }
    const batches = [[first]]
    for (let i = 1; i < targets.length; i += 2) batches.push(targets.slice(i, i + 2))
    for (const batch of batches) {
      const results = await Promise.allSettled(batch.map(run))
      if (
        results.some((r) => r.status === 'rejected') ||
        batch.some((s) => report.targets[s.config.projectRef].status !== 'passed')
      )
        throw Error('Migration gate')
    }
    report.phase = 'publishing'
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
      row.lastRelease = commit
      const result = report.targets[row.config.projectRef]
      result.web = report.web?.url ?? 'unchanged'
      result.mobile = Object.keys(report.mobile).length ? report.mobile : 'unchanged'
    }
    report.phase = 'complete'
    state.lastRelease = commit
    await save()
    return report
  } catch {
    report.failedAt = report.phase
    report.phase = 'failed'
    await save()
    throw Error('Release stopped. Inspect protected summary.')
  }
}
