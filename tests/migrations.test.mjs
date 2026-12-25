import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createHash } from 'node:crypto'
import { existsSync, writeFileSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { environmentCredentials, isolatedCli, MigrationError } from '../platform/credentials.mjs'
import { providers, request } from '../platform/providers.mjs'
import { risk, immutable, manifest, verifyBackup, latest } from '../platform/migrations.mjs'
import { approval } from '../scripts/approve-backup.mjs'
import { releaseTasks } from '../scripts/check-release.mjs'
import { claim, enqueue, dispatch } from '../platform/queue.mjs'
import { stageAccounts } from '../platform/stage.mjs'
import { batchSize, coordinate, workflowSummary } from '../platform/release.mjs'
import { fixtures } from '../platform/directory.mjs'
import { empty, status, store } from '../platform/store.mjs'
import { service } from '../platform/http.mjs'

const cfg = { stage: 'staging', base: 'test.invalid' }
const commit = '7'.repeat(40)
function shop(slug) {
  const projectRef = slug[0].repeat(20)
  const config = {
    ...fixtures()[0].config,
    projectRef,
    slug,
    environment: 'staging',
    shopId: 'shop_' + slug,
    supabaseUrl: 'https://' + projectRef + '.supabase.co',
    publishableKey: 'sb_publishable_fixture_' + slug,
  }
  return {
    config,
    code: slug.toUpperCase() + '-TEST',
    host: slug + '.test.invalid',
    status: 'active',
    schema: '1',
    fingerprint: 'old',
  }
}
const rows = ['north', 'south', 'east', 'west'].map(shop)
const [a, b, c, d] = rows.map((r) => r.config.projectRef)
const mapping = Object.fromEntries(
  [a, b, c, d].map((ref, i) => [
    ref,
    {
      region: i === 1 ? 'us-east-1' : 'ap-south-1',
      environment: 'staging',
      organizationSlug: i === 1 ? 'second' : 'first',
      accessToken: 'sbp_fc' + ref,
      ...(i === 1 ? { databasePassword: 'synthetic-only-password' } : {}),
    },
  ]),
)
const save = async () => {}
const options = { commit, canary: b, changes: { web: true, mobile: true, database: true } }
function fixture() {
  const state = { ...empty(), shops: structuredClone(rows) }
  const writes = [],
    checks = [],
    publications = []
  const p = {
    snapshot: save,
    latest: '3',
    plan: async ({ config }, _, target) => {
      checks.push(config.projectRef)
      target.history = ['1']
      return ['2', '3']
    },
    migrate: async ({ config }) => writes.push(config.projectRef),
    verify: async () => '3',
    deploy: async () => {
      publications.push('web')
      return { url: 'new' }
    },
    promote: save,
    smoke: save,
    runtime: async () => ({}),
    mobile: async (os) => {
      publications.push(os)
      return os
    },
  }
  return {
    state,
    p,
    writes,
    checks,
    publications,
    run: (extra = {}) => coordinate(state, p, cfg, save, { ...options, ...extra }),
  }
}
test('mapping is scoped to one environment and ref, rotation cannot change its neighbours', () => {
  const lookup = (data, stage = 'staging') => environmentCredentials(JSON.stringify(data), stage)
  assert.throws(() => lookup(mapping, 'production').resolve(a), /invalid/)
  assert.throws(() => lookup({}).resolve(a), /missing/)
  assert.throws(() => lookup({ ...mapping, [b]: mapping[a] }).resolve(a), /reused/)
  assert.throws(
    () => lookup({ ...mapping, [a]: { ...mapping[a], accessToken: 'test' } }).resolve(a),
    /invalid/,
  )
  const next = lookup({
    ...mapping,
    [b]: { ...mapping[b], accessToken: 'sbp_fc' + 'z'.repeat(20) },
  })
  assert.deepEqual(next.resolve(a), mapping[a])
  assert.notEqual(next.resolve(b).accessToken, mapping[b].accessToken)
})
test('parallel CLI runs isolate every ref, home, password and working tree, even on rejection', async () => {
  const dirs = new Set()
  const before = process.env.SUPABASE_ACCESS_TOKEN
  await Promise.all(
    [a, b].map((ref) =>
      isolatedCli(
        ref,
        mapping[ref],
        ['db', 'push', '--skip-vault', '--dry-run'],
        async (tool, args, { env, cwd, timeout }) => {
          if (args.includes('--version')) return { stdout: '3.6.0' }
          assert.equal(tool, 'supabase')
          assert.equal(env.HOME, cwd)
          assert.equal(env.SHOP_MIGRATION_CREDENTIALS, undefined)
          assert.equal(env.SUPABASE_ACCESS_TOKEN, mapping[ref].accessToken)
          assert.equal(env.SUPABASE_DB_PASSWORD, mapping[ref].databasePassword)
          assert.ok(args.includes('--remote=' + ref))
          assert.ok(existsSync(join(cwd, 'supabase', 'migrations')))
          assert.ok(!existsSync(join(cwd, 'supabase', '.temp')))
          assert.ok(timeout > 0)
          dirs.add(cwd)
        },
      ),
    ),
  )
  assert.equal(dirs.size, 2)
  for (const dir of dirs) assert.equal(existsSync(dir), false)
  assert.equal(process.env.SUPABASE_ACCESS_TOKEN, before)
  await assert.rejects(
    isolatedCli(a, mapping[a], ['db', 'push'], async () => {
      throw { stderr: 'denied ' + mapping[a].accessToken }
    }),
    (e) => e.message === 'cli_failed' && !e.stack.includes(mapping[a].accessToken),
  )
})
test('preflight reports all missing, expired, denied and wrong-account credentials without fallback or disclosure', async (t) => {
  const { state, p, run, writes, publications } = fixture()
  const credentials = { ...mapping }
  delete credentials[c]
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const ref = url.split('/').at(-1)
    calls.push(ref)
    assert.equal(opts.headers.Authorization, 'Bearer ' + mapping[ref].accessToken)
    if (ref === d)
      return Response.json({ ref, organization_slug: 'wrong', region: mapping[d].region })
    return new Response('secret: ' + mapping[ref].accessToken, { status: ref === a ? 401 : 403 })
  })
  p.plan = providers(
    { SHOP_MIGRATION_CREDENTIALS: JSON.stringify(credentials), SUPABASE_ACCESS_TOKEN: 'unusable' },
    cfg,
  ).plan
  await assert.rejects(run())
  assert.deepEqual(calls, [b, a, d])
  const report = state.releases[commit]
  assert.deepEqual(
    [a, b, c, d].map((ref) => report.targets[ref].error),
    [
      'credentials_expired_or_revoked',
      'credentials_denied',
      'credentials_missing',
      'identity_mismatch',
    ],
  )
  assert.deepEqual([...writes, ...publications], [])
  assert.doesNotMatch(
    JSON.stringify(status(state)),
    /sbp_fc|synthetic-only-password|unusable|secret:/,
  )
})
test('wrong ref, region and installation, missing or unknown history fail before CLI', async (t) => {
  let response
  t.mock.method(globalThis, 'fetch', async (url) => Response.json(response(url)))
  const p = providers({ SHOP_MIGRATION_CREDENTIALS: JSON.stringify(mapping) }, cfg)
  const meta = { ref: a, organization_slug: 'first', region: 'ap-south-1' }
  for (const mismatch of [{ ref: b }, { region: 'us-east-1' }]) {
    response = () => ({ ...meta, ...mismatch })
    await assert.rejects(p.plan(rows[0]), /identity_mismatch/)
  }
  response = (url) =>
    url.endsWith(a) ? meta : [{ shop_id: 'shop_north', project_ref: a, environment: 'production' }]
  await assert.rejects(p.plan(rows[0]), /binding_mismatch/)
  response = () => [{ existing: true, present: false }]
  await assert.rejects(p.history(a), /history_drift/)
  let reads = 0
  response = () => (reads++ ? [{ version: '00000000000000' }] : [{ present: true }])
  await assert.rejects(p.history(a), /history_drift/)
})
test('only a matching fingerprint and interrupted push permit reconciling a changed catalog', async (t) => {
  const env = { SHOP_MIGRATION_CREDENTIALS: JSON.stringify(mapping) }
  const current = { ...rows[0], schema: latest }
  const p = providers(env, cfg, {
    cliRun: async (_, __, args) => assert.ok(args.includes('--dry-run')),
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith(a))
      return Response.json({ ref: a, organization_slug: 'first', region: 'ap-south-1' })
    if (url.includes('/health'))
      return Response.json(Array(5).fill({ healthy: true, status: 'ACTIVE_HEALTHY' }))
    if (!url.endsWith('/database/query/read-only'))
      return Response.json({}, { status: url.endsWith('/settings') ? 200 : 401 })
    const { query } = JSON.parse(options.body)
    if (query.includes('salon.installation'))
      return Response.json([{ shop_id: 'shop_north', project_ref: a, environment: 'staging' }])
    if (query.includes('to_regclass')) return Response.json([{ present: true }])
    if (query.startsWith('select version'))
      return Response.json(Object.keys(manifest).map((file) => ({ version: file.slice(0, 14) })))
    return Response.json([
      {
        exposed: 0,
        allowed: 4,
        policies: 2,
        private_receipts: true,
        fingerprint: 'new',
        structure: 'index',
      },
    ])
  })
  await assert.rejects(p.plan(current, true), /recovery_required/)
  env.RECOVERY_APPROVALS = JSON.stringify({ [a]: 'different' })
  await assert.rejects(p.plan(current, true), /recovery_required/)
  env.RECOVERY_APPROVALS = JSON.stringify({ [a]: 'new' })
  await assert.rejects(p.plan(current, false), /schema_drift/)
  assert.deepEqual(await p.plan(current, true), [])
  current.structure = 'old-index'
  await assert.rejects(p.plan(current, true), /recovery_required/)
  env.GITHUB_SHA = commit
  const approval = { environment: cfg.stage, commit, fingerprint: 'new', structure: 'index' }
  for (const mismatch of [
    { environment: 'production' },
    { commit: 'other' },
    { structure: 'other' },
  ]) {
    env.RECOVERY_APPROVALS = JSON.stringify({ [a]: { ...approval, ...mismatch } })
    await assert.rejects(p.plan(current, true), /recovery_required/)
  }
  env.RECOVERY_APPROVALS = JSON.stringify({ [a]: approval })
  assert.deepEqual(await p.plan(current, true), [])
})
test('legacy adoption credentials stay confined to explicitly single-account provisioning', async (t) => {
  const info = { action: 'adopt', slug: 'north', owner: 'owner@example.test' }
  const job = { ref: a, info, id: 'approved', shopId: rows[0].config.shopId }
  const versions = Object.keys(manifest)
    .slice(0, -1)
    .map((name) => name.slice(0, 14))
  const env = {
    SUPABASE_ORG: 'first',
    SUPABASE_ACCESS_TOKEN: 'legacy-account',
    SHOP_DATABASE_PASSWORDS: JSON.stringify({ north: 'only-this-legacy-shop' }),
    ADOPTION_APPROVALS: JSON.stringify({
      [a]: { slug: 'north', versions, fingerprint: 'approved', target: latest, requestId: job.id },
    }),
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/database/query/read-only'))
    const { query } = JSON.parse(options.body)
    if (query.includes('to_regclass')) return Response.json([{ present: true }])
    if (query.startsWith('select version'))
      return Response.json(versions.map((version) => ({ version })))
    if (query.includes('from salon.installation'))
      return Response.json([{ shop_id: job.shopId, project_ref: a, environment: cfg.stage }])
    if (query.includes('staff_accounts') && query.startsWith('select count'))
      return Response.json([{ matching: 1 }])
    return Response.json([
      {
        exposed: 0,
        allowed: 4,
        policies: 2,
        private_receipts: true,
        fingerprint: 'approved',
        structure: 'first',
      },
    ])
  })
  const attempts = []
  const cliRun = async (ref, credential, args) => {
    assert.equal(ref, a)
    assert.ok(args.includes('--dry-run'))
    attempts.push(credential)
    throw Error('stop after preview')
  }
  const legacy = providers(env, cfg, { onboarding: true, cliRun })
  await assert.rejects(legacy.schema({ ...job, id: 'another' }), /Unverified adoption/)
  await assert.rejects(legacy.schema({ ...job, shopId: 'shop_south' }), /binding_mismatch/)
  await assert.rejects(legacy.schema(job), /stop after preview/)
  const scoped = providers({ ...env, SHOP_ONBOARDING_CREDENTIALS: JSON.stringify(mapping) }, cfg, {
    onboarding: true,
    cliRun,
  })
  await assert.rejects(scoped.schema(job), /stop after preview/)
  assert.deepEqual(attempts, [
    {
      organizationSlug: 'first',
      accessToken: 'legacy-account',
      databasePassword: 'only-this-legacy-shop',
    },
    mapping[a],
  ])
  await assert.rejects(providers(env, cfg, { cliRun }).history(a), /credentials_missing/)
})

test('only reads retry transient failures and writes never replay automatically', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () =>
    ++calls === 2 ? Response.json({ ok: true }) : new Response(null, { status: 503 }),
  )
  assert.ok((await request('https://example.invalid', 'fixture')).ok)
  await assert.rejects(request('https://example.invalid', 'fixture', 'POST', {}))
  assert.equal(calls, 3)
})
test('every target validates before the canary, verification failure blocks all publication', async () => {
  const { state, p, run, writes, checks, publications } = fixture()
  p.verify = async () => {
    throw Error('private SQL text')
  }
  await assert.rejects(run())
  assert.deepEqual(checks, [b, a, c, d])
  assert.deepEqual(writes, [b])
  assert.deepEqual(publications, [])
  assert.equal(state.shops[1].schema, '1')
  assert.equal(state.releases[commit].targets[a].status, 'skipped')
  assert.doesNotMatch(JSON.stringify(state), /private SQL/)
})
test('a failed batch drains its sibling, skips later shops, and cannot trigger a web or mobile release', async () => {
  const { state, p, run, writes, publications } = fixture()
  p.migrate = async ({ config }) => {
    writes.push(config.projectRef)
    if (config.projectRef === a) throw new MigrationError('cli_timeout')
    await new Promise((resolve) => setTimeout(resolve, 8))
  }
  await assert.rejects(run({ concurrency: '2' }))
  assert.deepEqual(writes, [b, a, c])
  assert.deepEqual(publications, [])
  assert.deepEqual(
    [a, b, c, d].map((ref) => state.releases[commit].targets[ref].status),
    ['failed', 'passed', 'passed', 'skipped'],
  )
  assert.throws(() => batchSize('0'))
  assert.throws(() => batchSize('9'))
})
test('ambiguous commit reconciles against observed history and requires approval before resume', async () => {
  const { state, p, run, writes } = fixture()
  state.shops = [state.shops[1]]
  p.manifest = { 1: 'a', 2: 'b', 3: 'c' }
  p.history = async () => ['1', '2', '3']
  p.migrate = async () => {
    writes.push(b)
    throw new MigrationError('cli_timeout')
  }
  await assert.rejects(run())
  const release = state.releases[commit]
  assert.equal(release.targets[b].status, 'recovery_required')
  assert.equal(release.targets[b].current, '3')
  assert.equal(state.shops[0].schema, '1')
  release.phase = 'running'
  await assert.rejects(run({ commit: 'different' }), /interrupted_release/)
  await assert.rejects(run({ canary: a }), /release_binding_changed/)
  await assert.rejects(
    coordinate(state, p, { ...cfg, stage: 'production' }, save, options),
    /release_binding_changed/,
  )
  assert.deepEqual(Object.keys(state.releases), [commit])
  const request = enqueue(state, { migration: 'resume', releaseId: commit })
  assert.equal(claim(state, 'retry', commit, request.id), release)
  let approved = false
  p.plan = async (_, interrupted, target) => {
    assert.ok(interrupted)
    if (!approved) throw new MigrationError('recovery_required')
    target.history = await p.history()
    return []
  }
  await assert.rejects(run())
  approved = true
  await run()
  await run()
  assert.deepEqual(writes, [b])
  assert.equal(release.targets[b].status, 'passed')
  assert.deepEqual(release.targets[b].applied, ['2', '3'])
  assert.equal(state.shops[0].schema, '3')
})
test('preview and disabled targets never mutate, the next release discovers additions, duplicate refs stop', async () => {
  const { state, run, writes, checks } = fixture()
  state.shops[0].status = 'disabled'
  state.shops[2].status = 'suspended'
  state.shops[3].status = 'deleted'
  await run({ preview: true })
  assert.deepEqual(checks, [b])
  assert.deepEqual(writes, [])
  assert.deepEqual(state.releases, {})
  state.shops.push(shop('other'))
  await run()
  assert.deepEqual(writes, [b, 'o'.repeat(20)])
  state.shops.push(shop('otherwise'))
  await assert.rejects(run({ commit: 'next' }))
  assert.equal(state.releases.next.error, 'duplicate_database')
})
test('database-only runs preserve application state and public summaries omit shop metadata', async () => {
  const { run, state, publications } = fixture()
  state.lastRelease = state.shops[0].lastRelease = 'previous'
  await assert.rejects(run({ databaseOnly: true }), /invalid_database_scope/)
  const report = await run({ databaseOnly: true, changes: { database: true } })
  assert.equal(state.lastRelease, 'previous')
  assert.equal(state.shops[0].lastRelease, 'previous')
  assert.equal(state.lastDatabaseRelease, commit)
  assert.deepEqual(publications, [])
  report.targets[a].error = 'private diagnostic'
  report.web = { url: 'private deployment' }
  report.target = latest
  assert.deepEqual(workflowSummary(report), {
    phase: 'complete',
    target: latest,
    counts: { passed: 4 },
  })
})

test('repeated failures during publication keep the original release recoverable', async () => {
  const { run, p, state } = fixture()
  p.deploy = async () => {
    throw Error('publication')
  }
  await assert.rejects(run())
  p.plan = async () => {
    throw Error('preflight')
  }
  await assert.rejects(run())
  await assert.rejects(run({ commit: 'new' }), /interrupted_release/)
  assert.deepEqual(Object.keys(state.releases), [commit])
})

test('interrupted targets with no remaining files must still match the approved catalog', async () => {
  const { run, p, state } = fixture()
  p.migrate = async () => {
    throw Error('timeout')
  }
  await assert.rejects(run())
  p.plan = async (_, __, result) => {
    result.observedFingerprint = 'approved'
    result.observedStructure = 'approved'
    return []
  }
  await assert.rejects(run())
  assert.equal(state.releases[commit].targets[b].error, 'schema_drift')
  assert.equal(state.shops[1].schema, '1')
})

test('only the two explicitly configured synthetic accounts may run the staging smoke test', () => {
  const email = 'synthetic@example.test'
  const accounts = { [a]: { email, password: 'first' }, [b]: { email, password: 'second' } }
  const env = { SHOP_ENV: 'staging', STAGING_ACCOUNTS: JSON.stringify(accounts) }
  assert.equal(stageAccounts(rows, env).rows.length, 2)
  assert.throws(() => stageAccounts(rows, { ...env, SHOP_ENV: 'production' }))
  assert.throws(() =>
    stageAccounts(rows.slice(0, 2), {
      ...env,
      STAGING_ACCOUNTS: JSON.stringify({ ...accounts, [c]: accounts[a] }),
    }),
  )
})

test('offline SQL policy rejects destructive syntax and changed historical bytes', async () => {
  assert.equal(
    await risk('alter table salon.customers add column points integer default 0;'),
    false,
  )
  assert.equal(
    await risk(
      'create table salon.new_table(id integer); alter table salon.new_table enable row level security;',
    ),
    true,
  )
  for (const sql of [
    'begin; create table public.no_rls(id integer); commit; alter table public.no_rls enable row level security;',
    'drop /*review*/ table salon.customers',
    'alter table salon.customers drop column name',
    'create table public.no_rls(id integer)',
    'truncate salon.customers',
    'update salon.customers set name=null',
    'do $$begin end$$',
    'alter table salon.customers disable row level security',
    'delete from salon.employees',
    'not sql',
  ])
    await assert.rejects(risk(sql))
  for (const sql of [
    'alter table salon.customers add column points integer not null',
    'alter table salon.customers add column points integer not null default null',
    'alter table salon.customers add column if not exists points integer',
    'alter table if exists salon.customers add column points integer',
    'create index if not exists names on salon.customers(name)',
  ])
    assert.equal(await risk(sql), true, sql)
  assert.equal(
    await risk('alter table salon.customers add column points integer not null default 0'),
    false,
  )
  assert.throws(() => immutable({ ...manifest, [Object.keys(manifest)[0]]: 'changed' }))
})
test('only a recent signed, restore-tested backup for this project, revision and schema is accepted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'backup-test-'))
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const env = {
      SHOP_ENV: 'staging',
      PROJECT_REF: a,
      GITHUB_SHA: commit,
      FROM_VERSION: latest,
      BACKUP_ARCHIVE: join(dir, 'fixture'),
      BACKUP_SIGNING_KEY: join(dir, 'key'),
      BACKED_UP_AT: new Date(Date.now() - 1000).toISOString(),
      RESTORE_VERIFIED_AT: new Date().toISOString(),
      CONFIRM_REVIEW: a + '@' + commit,
      BACKUP_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    }
    writeFileSync(env.BACKUP_ARCHIVE, 'synthetic encrypted archive')
    writeFileSync(env.BACKUP_SIGNING_KEY, privateKey.export({ type: 'pkcs8', format: 'pem' }))
    assert.throws(() => verifyBackup(env, a, 'staging', latest))
    env.MIGRATION_APPROVALS = await approval(env)
    verifyBackup(env, a, 'staging', latest)
    assert.throws(() => verifyBackup(env, b, 'staging', latest))
    assert.throws(() => verifyBackup(env, a, 'production', latest))
    assert.throws(() => verifyBackup(env, a, 'staging', latest, Date.now() + 86400000))
    assert.throws(() => verifyBackup({ ...env, GITHUB_SHA: '0'.repeat(40) }, a, 'staging', latest))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('only trusted opt-in pushes release, SQL avoids app builds and production always follows staging', () => {
  const env = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF_TYPE: 'branch',
    GITHUB_REF_NAME: 'main',
    BEAUTYOS_RELEASE_BRANCH: 'main',
  }
  const paths = ['supabase/migrations/change.sql']
  assert.equal(releaseTasks(env, paths).stage, 'skip')
  env.BEAUTYOS_DATABASE_RELEASES = 'staging'
  assert.deepEqual(releaseTasks(env, paths), {
    stage: 'database',
    production: 'skip',
    build: false,
  })
  env.BEAUTYOS_DATABASE_RELEASES = 'enabled'
  assert.equal(releaseTasks(env, paths).production, 'database')
  assert.equal(releaseTasks(env, ['apps/admin/src/example.tsx']).production, 'skip')
  env.BEAUTYOS_RELEASES = 'enabled'
  assert.deepEqual(releaseTasks(env, [...paths, 'apps/staff/App.tsx']), {
    stage: 'release',
    production: 'release',
    build: true,
  })
  for (const extra of [
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_REF_NAME: 'feature' },
    { GITHUB_REF_TYPE: 'tag' },
  ])
    assert.equal(releaseTasks({ ...env, ...extra }, paths).stage, 'skip')
  const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', STAGE: 'production' }
  assert.equal(releaseTasks({ ...manual, MODE: 'preview' }, []).production, 'preview')
  assert.equal(releaseTasks({ ...manual, MODE: 'retry' }, []).stage, 'attest')
  for (const mode of ['database', 'preview'])
    assert.equal(releaseTasks({ ...manual, MODE: mode }, []).build, false)
  assert.equal(releaseTasks({ ...manual, MODE: 'release' }, []).build, true)
  const ci = readFileSync('.github/workflows/ci.yaml', 'utf8')
  assert.match(ci, /needs.stage.result == 'success'/)
  assert.doesNotMatch(ci, /secrets: inherit/)
})
test('queue only accepts operator requests, serializes claims and binds retries to the exact revision', async (t) => {
  const state = empty()
  state.releases[commit] = { id: commit, commit, phase: 'failed' }
  assert.equal(enqueue(state, { migration: 'retry', releaseId: 'wrong' }), undefined)
  const req = enqueue(state, { migration: 'retry', releaseId: commit })
  assert.equal(enqueue(state, { migration: 'preview' }), undefined)
  assert.throws(() => claim(state, 'retry', 'other', req.id))
  assert.throws(() => claim(state, 'retry', commit, 'wrong'))
  assert.equal(claim(state, 'retry', commit, req.id).commit, commit)
  assert.throws(() => claim(state, 'retry', commit, req.id))
  const db = store({}, state)
  await db.exclusive(async () => assert.rejects(db.exclusive(save), /busy/))
  const token = 't'.repeat(48)
  const local = service({
    SHOP_ENV: 'local',
    OPERATOR_SHA256: createHash('sha256').update(token).digest('hex'),
  })
  for (const authorization of [undefined, 'Bearer ' + token]) {
    assert.equal(
      (
        await local({
          path: '/api/operator',
          method: 'POST',
          headers: { host: 'admin.localhost:5173', authorization },
          body: { migration: 'preview' },
        })
      ).status,
      403,
    )
  }
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.ok(url.endsWith('/workflows/ci.yaml/dispatches'))
    assert.deepEqual(JSON.parse(opts.body).inputs, {
      stage: 'staging',
      mode: 'retry',
      request_id: req.id,
    })
    assert.doesNotMatch(opts.body, /dispatch-secret/)
    return new Response(null, { status: 204 })
  })
  assert.ok(
    await dispatch(
      {
        BEAUTYOS_RELEASE_BRANCH: 'main',
        SHOP_ENV: 'staging',
        MIGRATION_DISPATCH_TOKEN: 'dispatch-secret',
      },
      req,
    ),
  )
})
