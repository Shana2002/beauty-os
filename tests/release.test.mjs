import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { versions } from '../platform/providers.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtures, settings, intent } from '../platform/directory.mjs'
import { empty, reserve, store } from '../platform/store.mjs'
import { provision } from '../platform/onboard.mjs'
import { coordinate, affected, mobileRoute, checkHistory } from '../platform/release.mjs'
test('the original migration chain is unchanged and new changes append to it', () => {
  const source = JSON.parse(readFileSync('platform/baseline.json', 'utf8'))
  const expected = Object.keys(source.migrations)
  assert.deepEqual(
    versions.slice(0, expected.length),
    expected.map((f) => f.slice(0, 14)),
  )
  for (const file of expected) {
    const hash = createHash('sha256')
      .update(readFileSync('supabase/migrations/' + file, 'utf8').replaceAll('\r\n', '\n'))
      .digest('hex')
    assert.equal(hash, source.migrations[file])
  }
})
const cfg = settings({ SHOP_ENV: 'local' })
const save = async () => {}
const info = intent(
  {
    name: 'Shop',
    action: 'create',
    environment: 'local',
    host: 'salon.localhost',
    slug: 'salon',
    owner: 'tester@example.test',
    region: 'ap-south-1',
  },
  cfg,
)
test('interrupted project creation and invitation are reconciled once, selector alone goes into QR', async () => {
  const state = empty(),
    job = reserve(state, info)
  assert.equal(job.id, reserve(state, info).id)
  assert.throws(() => reserve(state, { ...info, owner: 'different@example.test' }))
  let projects = [],
    invites = 0,
    created = 0
  const p = {
    find: async () => projects,
    credentials: save,
    create: async () => {
      created++
      projects = ['x'.repeat(20)]
      throw Error()
    },
    ready: save,
    schema: async () => '1',
    configure: save,
    verify: save,
    owner: async () => invites > 0,
    invite: async () => {
      invites++
      throw Error()
    },
    publishable: async () => 'sb_publishable_synthetic_only',
    publish: save,
  }
  await assert.rejects(provision(state, job, p, cfg, save))
  assert.equal(job.failed, 'project')
  await assert.rejects(provision(state, job, p, cfg, save))
  assert.equal(job.failed, 'invite')
  assert.equal(state.shops.length, 0)
  await provision(state, job, p, cfg, save)
  await provision(state, job, p, cfg, save)
  assert.equal(invites, 1)
  assert.equal(created, 1)
  assert.equal(state.shops.length, 1)
  assert.match(job.qr, /^data:image\/png/)
  assert.equal(job.code, state.shops[0].code)
})
test('coordination lock excludes competing onboarding', async () => {
  const db = store({}, empty())
  await db.exclusive(async () => {
    await assert.rejects(db.exclusive(save))
  })
})
test('migration batches stop after failure, canary first and successful changes never replay', async () => {
  const state = empty()
  state.shops = ['flash', 'neshe', 'third', 'fourth', 'fifth'].map((slug, i) => ({
    ...fixtures()[0],
    host: slug + '.localhost',
    code: slug.toUpperCase() + '-DEMO',
    status: i === 4 ? 'disabled' : 'active',
    schema: '1',
    config: {
      ...fixtures()[0].config,
      slug,
      shopId: 'shop_' + slug,
      projectRef: String.fromCharCode(97 + i).repeat(20),
      supabaseUrl: 'https://' + String.fromCharCode(97 + i).repeat(20) + '.supabase.co',
      publishableKey: 'sb_publishable_synthetic_' + slug,
    },
  }))
  const events = [],
    migrated = new Set()
  let fail = true
  const p = {
    snapshot: save,
    plan: async (row) => (migrated.has(row.host) ? [] : ['2']),
    migrate: async (r) => {
      events.push(r.host)
      if (fail && r.config.slug === 'neshe') throw Error()
      migrated.add(r.host)
    },
    verify: async () => '2',
    deploy: async () => ({ url: 'next', previous: 'old' }),
    promote: async (u) => events.push(u),
    smoke: save,
    runtime: async () => ({ runtime: 'a', installed: 'a' }),
    mobile: async (os, route) => {
      events.push(route)
      return os
    },
  }
  const run = () =>
    coordinate(state, p, cfg, save, {
      canary: 'a'.repeat(20),
      commit: 'sha',
      changes: affected(['packages/shared/src/index.ts']),
    })
  await assert.rejects(run())
  assert.deepEqual(events, ['flash.localhost', 'neshe.localhost', 'third.localhost'])
  assert.equal(state.releases.sha.targets['d'.repeat(20)].status, 'skipped')
  assert.equal(state.releases.sha.targets['e'.repeat(20)].status, 'inactive')
  fail = false
  await run()
  await run()
  assert.deepEqual(events.slice(3), [
    'neshe.localhost',
    'fourth.localhost',
    'next',
    'update',
    'update',
  ])
  assert.equal(state.shops[4].schema, '1')
})
test('web smoke failure restores previous deployment. Mobile retry keeps verified web and Android', async () => {
  const state = { ...empty(), shops: fixtures() }
  const events = []
  let web = true,
    ios = true
  const p = {
    snapshot: save,
    plan: async () => [],
    verify: async () => '1',
    deploy: async () => ({ url: 'new', previous: 'old' }),
    promote: async (url) => events.push(url),
    smoke: async () => {
      if (web) throw Error()
    },
    runtime: async () => ({}),
    mobile: async (os) => {
      events.push(os)
      if (ios && os === 'ios') throw Error()
      return os
    },
    reconcile: async () => 'retry',
  }
  const run = () =>
    coordinate(state, p, cfg, save, {
      canary: state.shops[0].config.projectRef,
      commit: 'sha',
      changes: affected(['pnpm-lock.yaml']),
    })
  await assert.rejects(run())
  assert.deepEqual(events, ['new', 'old'])
  web = false
  await assert.rejects(run())
  ios = false
  await run()
  assert.deepEqual(events, ['new', 'old', 'new', 'android', 'ios', 'ios'])
})
test('only matching runtime receives JS, unrelated changes skip and divergent history stops', () => {
  const js = affected(['apps/staff/App.tsx'])
  assert.equal(mobileRoute(js, 'a', 'a'), 'update')
  assert.equal(mobileRoute(js, 'x', 'a'), 'build')
  assert.equal(mobileRoute(js, null, null), 'build')
  assert.equal(mobileRoute(affected(['apps/staff/app.json']), 'a', 'a'), 'build')
  assert.equal(mobileRoute(affected(['docs/test.md']), 'a', 'a'), 'skip')
  assert.throws(() => checkHistory(['1', '2'], ['2']))
  assert.deepEqual(checkHistory(['1', '2'], ['1']), ['2'])
})
