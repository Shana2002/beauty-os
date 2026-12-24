import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { service, handler } from '../platform/http.mjs'
import { directory, fixtures, settings } from '../platform/directory.mjs'
import { validateShop, binding, apiOrigin, selector } from '../packages/shared/src/shop.ts'
import { database, pending, readBinding, verify, safeUpdate } from '../apps/staff/binding.ts'
import { scan } from '../scripts/scan.mjs'

test('closing a shop aborts its in-flight client calls and never retargets them', async (t) => {
  const { connect } = await import('../packages/shared/src/index.ts')
  const stop = new AbortController()
  const requested = []
  const started = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requested.push(String(url))
    started.resolve()
    await new Promise((_, reject) =>
      init.signal.addEventListener('abort', () =>
        reject(new DOMException('Stopped', 'AbortError')),
      ),
    )
  })
  const client = connect(rows[0].config, { signal: stop.signal })
  const call = Promise.resolve(client.rpc('my_access'))
  await started.promise
  stop.abort()
  assert.ok((await call).error)
  assert.equal(requested.length, 1)
  assert.ok(requested[0].startsWith(rows[0].config.supabaseUrl + '/'))
  await client.auth.stopAutoRefresh()
})
const env = { SHOP_ENV: 'local' }
const cfg = settings(env)
const web = (host, overrides = {}) => ({
  headers: { host, 'x-forwarded-host': 'flash.localhost', ...overrides },
  method: 'GET',
  path: '/api/shop-config',
})
const mobile = (code) => ({
  headers: { host: 'api.localhost' },
  method: 'POST',
  path: '/api/mobile/resolve',
  body: { code },
})
const rows = fixtures()
test('both hostnames and selectors resolve independent bindings with allowlisted responses', async () => {
  const resolve = service(env, async () =>
    rows.map((r) => ({ ...r, internal: 'private', config: { ...r.config, password: 'private' } })),
  )
  for (const row of rows) {
    const a = await resolve(web(row.host.toUpperCase() + ':5173'))
    const b = await resolve(mobile(row.code.toLowerCase()))
    assert.equal(a.status, 200)
    assert.deepEqual(a.data, b.data)
    assert.equal(a.data.projectRef, row.config.projectRef)
    assert.equal(a.data.password, undefined)
    assert.equal(a.data.code, undefined)
    assert.equal(a.data.internal, undefined)
  }
  assert.notEqual(binding(rows[0].config), binding(rows[1].config))
  const alias = service({
    ...env,
    LEGACY_HOST: 'old.example.org',
    LEGACY_SHOP_ID: 'shop_flash',
    LEGACY_PROJECT_REF: rows[0].config.projectRef,
  })
  assert.equal((await alias(web('old.example.org'))).data.legacy, true)
  assert.equal((await alias(web('other.example.org'))).status, 404)
})
test('forwarded hosts, unknown hosts, QR URLs, rate overflow and outages never fall back', async () => {
  const resolve = service(env)
  for (const host of [
    'localhost',
    'www.localhost',
    'admin.localhost',
    'api.localhost',
    'flash.localhost.test',
    'other.localhost',
    'a.flash.localhost',
    'flash.localhost:3443',
    'flash.localhost.',
    'flash.localhost@bad.org',
    'flash.localhost/path',
    'branch.vercel.app',
    'flash.localhost,neshe.localhost',
  ]) {
    assert.notEqual((await resolve(web(host))).status, 200)
  }
  for (const value of [
    'https://example.org/FLASH-DEMO',
    'FLASH-DEMO?url=evil',
    'unknown-xx',
    { code: 'FLASH-DEMO' },
    null,
  ])
    assert.notEqual((await resolve(mobile(value))).status, 200)
  const m = mobile('FLASH-DEMO')
  assert.equal((await resolve({ ...m, body: { ...m.body, url: 'https://evil' } })).status, 400)
  assert.equal((await resolve({ ...m, headers: { host: 'flash.localhost' } })).status, 404)
  assert.equal((await service(env, async () => null)(web(rows[0].host))).status, 503)
  assert.equal(
    (await service(env, async () => [{ ...rows[0], status: 'disabled' }])(m)).status,
    403,
  )
  for (let i = 0; i < 61; i++) await resolve(m)
  assert.equal((await resolve(m)).status, 429)
})
test('duplicate assignments, invalid credentials, project URLs, selectors, logo and stage are refused', () => {
  const a = rows[0].config
  for (const change of [
    { projectRef: 'x'.repeat(20), supabaseUrl: 'https://wrong.supabase.co' },
    { supabaseUrl: 'http://localhost:8888' },
    { publishableKey: 'sb_secret_ineligible' },
    { branding: { ...a.branding, logoUrl: 'https://example.org/photo' } },
    { environment: 'production' },
  ])
    assert.throws(() => validateShop({ ...a, ...change }, 'local'))
  for (const field of ['projectRef', 'publishableKey', 'shopId'])
    assert.throws(() =>
      directory([rows[0], { ...rows[1], config: { ...rows[1].config, [field]: a[field] } }], cfg),
    )
  assert.throws(() => directory([rows[0], { ...rows[1], code: rows[0].code }], cfg))
  assert.throws(() => apiOrigin('https://api.example.org/x', 'production'))
  assert.throws(() => selector.parse('https://evil.org'))
})
test('restart, revalidation, quarantine, pending cross-account writes and safe updates', () => {
  const a = rows[0].config,
    b = rows[1].config
  const saved = readBinding(JSON.stringify({ shop: a, code: rows[0].code }), 'local')
  assert.throws(() => readBinding(JSON.stringify(saved), 'staging'))
  assert.throws(() => verify(saved, b))
  assert.throws(() => verify(saved, { ...a, legacy: true }))
  const updated = verify(saved, { ...a, configVersion: 2 })
  assert.throws(() => verify(updated, a))
  assert.notEqual(database(a).file, database(b).file)
  assert.equal(database({ ...a, legacy: true }).file, 'flash-staff.db')
  const row = {
    owner: database(a).prefix + '|user|staff',
    draft: '{"lines":[]}',
    ledger: '{"queue":[{}]}',
  }
  assert.ok(pending([row], a))
  assert.ok(!pending([row], b))
  assert.ok(pending([{ ...row, ledger: '{"queue":[]}', draft: '{"lines":[{}]}' }], a))
  assert.ok(
    !safeUpdate(true, false, true) &&
      !safeUpdate(false, true, true) &&
      !safeUpdate(false, false, false),
  )
  assert.ok(safeUpdate(false, false, true))
})
test('operator requires a separate identity, exact origin, protected status and idempotent queue', async () => {
  const token = 'x'.repeat(48)
  const resolve = service({
    ...env,
    OPERATOR_SHA256: createHash('sha256').update(token).digest('hex'),
  })
  const req = { ...web('admin.localhost'), path: '/api/operator' }
  for (const authorization of ['Bearer cashier', 'Bearer owner', 'Bearer ' + 'y'.repeat(48)])
    assert.equal(
      (await resolve({ ...req, headers: { ...req.headers, authorization } })).status,
      403,
    )
  req.headers.authorization = 'Bearer ' + token
  const request = {
    name: 'New',
    slug: 'new',
    owner: 'test@example.test',
    action: 'create',
    region: 'ap-south-1',
    environment: 'local',
    host: 'new.localhost',
  }
  const post = { ...req, method: 'POST', body: { request, confirm: request.host } }
  assert.equal(
    (await resolve({ ...post, headers: { ...req.headers, origin: 'https://evil' } })).status,
    403,
  )
  assert.equal((await resolve(post)).status, 202)
  await resolve(post)
  const { data } = await resolve(req)
  assert.equal(data.jobs.length, 1)
  assert.ok(!JSON.stringify(data).includes(request.owner))
  assert.equal((await service(env)(req)).status, 403)
})
test('HTTP ignores query overrides, sets no-store, and scan rejects secrets', async () => {
  const headers = {}
  let output
  const req = { ...web(rows[0].host), url: '/api/shop-config?shop=neshe' }
  await handler(env)(req, {
    setHeader: (name, v) => (headers[name] = v),
    end: (x) => (output = JSON.parse(x)),
  })
  assert.equal(output.slug, 'flash')
  assert.match(headers['Cache-Control'], /no-store/)
  for (const secret of [
    'sb_secret_synthetic_only',
    'postgres://test:pass@internal',
    'sb_publishable_example_only',
  ])
    assert.throws(() => scan(secret))
})
