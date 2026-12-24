import { parseArgs } from 'node:util'
import { appendFileSync, readFileSync } from 'node:fs'
import { intent, fixtures, settings, plan } from '../platform/directory.mjs'
import { empty, reserve, status, store, requireValue } from '../platform/store.mjs'
import { provision, routing } from '../platform/onboard.mjs'
import { processBrands, publishBrand, requestBrand } from '../platform/branding.mjs'
import { coordinate, affected, workflowRun } from '../platform/release.mjs'
import { providers, command, latest, versions } from '../platform/providers.mjs'
import { delivery } from '../platform/delivery.mjs'
import { stageTest } from '../platform/stage.mjs'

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
      const provider = providers(env, cfg)
      await provider.ready({ ref: info.projectRef, info })
      return out({
        versions: await provider.history(info.projectRef),
        ...(await provider.inspect(info.projectRef)),
      })
    }
    if (dry) return out({ ...plan(info), dryRun: true, existingFixture: !!sample })
    return ops.exclusive(async (state) => out({ queued: reserve(state, info).id }))
  }
  if (action === 'migrate') {
    if (!dry || !v.all) throw Error('Use release workflow')
    const state = await ops.read()
    routing(state.shops, cfg)
    const provider = cfg.local ? null : providers(env, cfg)
    for (const row of state.shops)
      out({
        host: row.host,
        status: row.status,
        from: row.schema,
        pending: row.status === 'active' && provider ? await provider.plan(row) : [],
        target: latest,
      })
    return
  }
  if (dry || !['worker', 'release', 'brand'].includes(action))
    throw Error('Explicit opt-in required')
  const p = providers(env, cfg)
  const commit = env.GITHUB_SHA
  if (!/^[0-9a-f]{40}$/.test(commit) || command('git', ['rev-parse', 'HEAD']) !== commit)
    throw Error('Unexpected commit')
  await ops.exclusive(async (state, save) => {
    if (action === 'worker') {
      if (
        (state.lastRelease && state.lastRelease !== commit) ||
        Object.values(state.releases).some((r) => r.phase !== 'complete' && r.commit === commit)
      )
        throw Error('Release gate')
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
    const base = state.lastRelease
    const paths = base
      ? command('git', ['diff', '--name-only', base, commit]).split('\n')
      : ['pnpm-lock.yaml', 'supabase/functions/', 'supabase/migrations/']
    if (base) command('git', ['merge-base', '--is-ancestor', base, commit])
    if (
      base &&
      command('git', [
        'diff',
        '--name-only',
        '--diff-filter=MDTR',
        base,
        commit,
        '--',
        'supabase/migrations',
      ])
    )
      throw Error('Existing migrations are immutable')
    const changes = affected(paths)
    if (!changes.web && !changes.mobile && !changes.database && !changes.edge) {
      state.lastRelease = commit
      return out({ publish: 'skipped' })
    }
    const providersForRelease = { ...p, ...delivery(env, cfg) }
    if (cfg.stage === 'staging') providersForRelease.stageTest = (rows) => stageTest(rows, env)
    try {
      const report = await coordinate(state, providersForRelease, cfg, save, {
        commit,
        changes,
        canary: requireValue(env, 'CANARY_REF'),
        runPath: workflowRun(env),
      })
      out(report)
    } finally {
      if (env.GITHUB_STEP_SUMMARY)
        appendFileSync(
          env.GITHUB_STEP_SUMMARY,
          '## BeautyOS ' +
            cfg.stage +
            '\n\n    ' +
            JSON.stringify(state.releases[commit] ?? { blocked: true }, null, 2).replaceAll(
              '\n',
              '\n    ',
            ) +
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
