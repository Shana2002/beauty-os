import { parseArgs } from 'node:util'
import { appendFileSync, readFileSync } from 'node:fs'
import { intent, fixtures, settings, plan } from '../platform/directory.mjs'
import { empty, reserve, status, store } from '../platform/store.mjs'
import { provision, routing } from '../platform/onboard.mjs'
import { processBrands, publishBrand, requestBrand } from '../platform/branding.mjs'
import {
  coordinate,
  affected,
  workflowRun,
  workflowSummary,
  assertReleaseAvailable,
} from '../platform/release.mjs'
import { providers, command, latest, versions } from '../platform/providers.mjs'
import { delivery } from '../platform/delivery.mjs'
import { changedFiles } from './check-release.mjs'
import { claim } from '../platform/queue.mjs'
import { immutable, manifest } from '../platform/migrations.mjs'
import { stageTest, stageAccounts } from '../platform/stage.mjs'

// Resume only the known staging checkout failure after a new, zero-change preview.
// The release ID, database plan, migration manifest and original history remain pinned.
function stagingCheckoutRetry(state, cfg, env, action, head) {
  const failed = '69ab150938ab8d4fc242d6bfa690a90b47fe1c1b'
  const prior = state.releases['database-' + failed]
  if (
    action !== 'retry' ||
    cfg.stage !== 'staging' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    head === failed ||
    prior?.phase !== 'failed' ||
    prior.failedAt !== 'publishing' ||
    prior.environment !== 'staging' ||
    prior.commit !== failed ||
    prior.staged ||
    !prior.databaseOnly
  )
    return head
  const preview = state.preview
  const targets = Object.values(prior.targets)
  const allowed = ['platform/stage.mjs', 'scripts/shops.mjs']
  if (
    !prior.publicationStarted ||
    prior.target !== latest ||
    preview?.commit !== head ||
    preview.environment !== 'staging' ||
    preview.phase !== 'previewed' ||
    preview.target !== latest ||
    JSON.stringify(prior.plan) !== JSON.stringify(preview.plan) ||
    changedFiles(failed, head).some((path) => !allowed.includes(path)) ||
    targets.length !== 2 ||
    targets.some((result) => {
      const check = preview.targets[result.projectRef]
      return (
        result.status !== 'passed' ||
        result.schema !== latest ||
        result.started ||
        check?.status !== 'ready' ||
        check.current !== latest ||
        check.pending?.length !== 0
      )
    })
  )
    throw Error('Release gate')
  return failed
}

const out = (value) => console.log(JSON.stringify(value, null, 2))
async function main() {
  const [action, ...args] = process.argv.slice(2)
  const { values: v } = parseArgs({
    args,
    options: Object.fromEntries(
      [
        'slug',
        'name',
        'env',
        'owner',
        'region',
        'ref',
        'host',
        'file',
        'dry-run',
        'all',
        'apply',
        'inspect',
      ].map((k) => [
        k,
        { type: ['dry-run', 'all', 'apply', 'inspect'].includes(k) ? 'boolean' : 'string' },
      ]),
    ),
  })
  const env = { ...process.env, SHOP_ENV: v.env ?? process.env.SHOP_ENV }
  const cfg = settings(env)
  if (!cfg.local && env.SHOP_ENV !== process.env.SHOP_ENV) throw Error('Environment mismatch')
  const dry = v['dry-run'] || !v.apply
  if (v.apply && (cfg.local || env.CONFIRM_SHOP_ENV !== env.SHOP_ENV || v['dry-run']))
    throw Error('Not enabled')
  const local = empty()
  local.shops = fixtures().map((s) => ({ ...s, schema: latest, lastRelease: 'local' }))
  const ops = store(env, cfg.local ? local : null)
  if (action === 'validate' || action === 'status') {
    const state = await ops.read()
    const rows = routing(state.shops, cfg)
    if (!cfg.local && action === 'validate') await providers(env, cfg).snapshot(rows)
    return out(
      action === 'status'
        ? status(state)
        : { environment: cfg.stage, shops: rows.length, versions },
    )
  }
  if (['adopt', 'create'].includes(action)) {
    const sample = cfg.local ? local.shops.find((r) => r.config.slug === v.slug) : null
    const info = intent(
      {
        action,
        environment: cfg.stage,
        name: v.name ?? sample?.config.displayName,
        slug: v.slug,
        host: v.host ?? v.slug + '.' + cfg.base,
        region: v.region ?? (cfg.local ? 'ap-south-1' : undefined),
        owner: v.owner ?? (cfg.local ? 'owner@example.test' : undefined),
        projectRef: v.ref ?? (action === 'adopt' ? sample?.config.projectRef : undefined),
      },
      cfg,
    )
    if (v.inspect) {
      if (action !== 'adopt' || cfg.local || !dry) throw Error()
      const provider = providers(env, cfg, { onboarding: true })
      await provider.ready({ ref: info.projectRef, info })
      return out({
        versions: await provider.history(info.projectRef),
        ...(await provider.inspect(info.projectRef)),
      })
    }
    if (dry) return out({ ...plan(info), dryRun: true, existingFixture: !!sample })
    return ops.exclusive(async (state) => out({ queued: reserve(state, info).id }))
  }
  if (action === 'history' || action === 'retry-plan') {
    const state = await ops.read()
    return out(
      action === 'history'
        ? Object.values(state.releases)
        : {
            dryRun: true,
            workflow: 'CI / retry',
            releases: Object.values(state.releases)
              .filter((r) => r.phase !== 'complete')
              .map((r) => ({
                commit: r.commit,
                phase: r.phase,
                runPath: r.runPath,
                targets: r.targets,
              })),
          },
    )
  }
  if (action === 'migrate') {
    if (!dry || !v.all) throw Error('Use release workflow')
    const state = await ops.read()
    routing(state.shops, cfg)
    if (cfg.local) return out({ dryRun: true, target: latest, versions, hostedChecks: false })
    try {
      await coordinate(state, providers(env, cfg), cfg, async () => {}, {
        preview: true,
        commit: command('git', ['rev-parse', 'HEAD']),
        canary: env.CANARY_REF,
        changes: { database: true },
      })
    } finally {
      out(state.preview)
    }
    return
  }
  if (
    dry ||
    !['worker', 'release', 'database', 'preview', 'retry', 'attest', 'brand'].includes(action)
  )
    throw Error('Explicit opt-in required')
  if (
    action !== 'brand' &&
    (env.GITHUB_ACTIONS !== 'true' ||
      env.GITHUB_REF_TYPE !== 'branch' ||
      !env.BEAUTYOS_RELEASE_BRANCH ||
      env.GITHUB_REF_NAME !== env.BEAUTYOS_RELEASE_BRANCH ||
      env.TASK !== action ||
      !['push', 'workflow_dispatch', ...(action === 'worker' ? ['schedule'] : [])].includes(
        env.GITHUB_EVENT_NAME,
      ))
  )
    throw Error('Not enabled')
  const p = providers(env, cfg, { onboarding: action === 'worker' })
  const commit = env.GITHUB_SHA
  if (!/^[0-9a-f]{40}$/.test(commit) || command('git', ['rev-parse', 'HEAD']) !== commit)
    throw Error('Unexpected commit')
  await ops.exclusive(async (state, save) => {
    if (action === 'attest') {
      if (
        cfg.stage !== 'staging' ||
        ![state.releases[commit], state.releases['database-' + commit]].some(
          (r) => r?.phase === 'complete' && r.staged,
        )
      )
        throw Error('Release gate')
      return
    }
    if (action === 'worker') {
      assertReleaseAvailable(state)
      if (
        ((state.lastDatabaseRelease ?? state.lastRelease) &&
          (state.lastDatabaseRelease ?? state.lastRelease) !== commit) ||
        Object.values(state.releases).some((r) => r.phase !== 'complete' && r.commit === commit)
      )
        throw Error('Release gate')
      immutable(state.migrationManifest ?? {}, manifest)
      state.migrationManifest = manifest
      await processBrands(state, p, cfg, save)
      for (const job of state.jobs.filter((j) => j.step !== 'complete' && !j.failed))
        await provision(state, job, p, cfg, save)
      return
    }
    if (action === 'brand') {
      const row = state.shops.find((r) => r.config.slug === v.slug)
      const { displayName, branding } = JSON.parse(readFileSync(v.file, 'utf8'))
      if (
        !row ||
        requestBrand(state, {
          shopId: row.config.shopId,
          version: row.config.configVersion,
          displayName,
          branding,
        }) !== 202
      )
        throw Error('Check branding and pending changes')
      return publishBrand(state, row, p, cfg)
    }
    if (!['staging', 'production'].includes(cfg.stage)) throw Error('Release target')
    const preview = action === 'preview'
    const revision = stagingCheckoutRetry(state, cfg, env, action, commit)
    const retry = claim(state, action, revision, env.REQUEST_ID)
    const databaseOnly = action === 'database' || !!retry?.databaseOnly
    const enabled = (value) =>
      value === 'enabled' || (cfg.stage === 'staging' && value === 'staging')
    if (
      !preview &&
      !enabled(env.BEAUTYOS_RELEASES) &&
      !(databaseOnly && enabled(env.BEAUTYOS_DATABASE_RELEASES))
    )
      throw Error('Not enabled')
    const id = databaseOnly ? 'database-' + revision : revision
    if (!preview) assertReleaseAvailable(state, id)
    const base = state.lastRelease
    const dbBase = state.lastDatabaseRelease ?? base
    if (!preview && dbBase) changedFiles(dbBase, commit)
    const changes =
      retry?.changes ??
      (databaseOnly || preview
        ? affected(['supabase/migrations/'])
        : affected(
            base
              ? changedFiles(base, commit)
              : ['pnpm-lock.yaml', 'supabase/functions/', 'supabase/migrations/'],
          ))
    if (!changes.web && !changes.mobile && !changes.database && !changes.edge) {
      state.lastRelease = commit
      state.lastDatabaseRelease = commit
      return out({ publish: 'skipped' })
    }
    const providersForRelease = { ...p, ...delivery(env, cfg) }
    if (revision !== commit) {
      retry.verificationCommit = commit
      providersForRelease.migrate = async () => {
        throw Error('Release gate')
      }
    }
    if (cfg.stage === 'staging') {
      providersForRelease.stageAccounts = (rows) => stageAccounts(rows, env)
      providersForRelease.stageTest = (rows) => stageTest(rows, env)
    }
    try {
      const report = await coordinate(state, providersForRelease, cfg, save, {
        commit: revision,
        changes,
        canary: env.CANARY_REF,
        concurrency: env.MIGRATION_BATCH_SIZE,
        databaseOnly,
        preview,
        runPath: workflowRun(env),
      })
      if (revision !== commit && report.phase === 'complete' && report.staged) {
        state.lastDatabaseRelease = commit
        await save()
      }
      out({ release: report.id, phase: report.phase })
    } finally {
      if (env.GITHUB_STEP_SUMMARY)
        appendFileSync(
          env.GITHUB_STEP_SUMMARY,
          '## BeautyOS ' +
            cfg.stage +
            '\n\n    ' +
            JSON.stringify(
              workflowSummary(preview ? state.preview : state.releases[id]),
              null,
              2,
            ).replaceAll('\n', '\n    ') +
            '\n',
        )
    }
  })
}
main().catch((error) => {
  // Never log a stack, remote response, user input or environment value.
  const safe = new Set([
    'Not enabled',
    'Environment mismatch',
    'Unexpected commit',
    'Explicit opt-in required',
    'Missing SUPABASE_ORG',
    'Missing SUPABASE_ACCESS_TOKEN',
    'Missing OPS_REDIS_URL',
    'Missing OPS_REDIS_TOKEN',
    'Invalid operations store',
    'Store unavailable',
    'Store rejected operation',
    'Worker busy',
    'Release gate',
    'Lost lock',
    'git failed',
    'fetch failed',
    'Shop setup stopped at project',
    'Shop setup stopped at schema',
    'Shop setup stopped at services',
    'Shop setup stopped at access',
    'Shop setup stopped at invite',
    'Shop setup stopped at publish',
  ])
  if (safe.has(error?.message)) console.error('Worker check:', error.message)
  console.error(
    'Stopped. Check the environment, operator credentials, approvals and protected job status. No automatic rollback of shop data.',
  )
  process.exitCode = 1
})
