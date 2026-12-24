import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import QRCode from 'qrcode'
import { processBrands, requestBrand } from '../platform/branding.mjs'
import { fixtures, settings } from '../platform/directory.mjs'
import { service } from '../platform/http.mjs'
import { localPanel } from '../platform/local-panel.mjs'
import { providers } from '../platform/providers.mjs'
import { affected, workflowRun } from '../platform/release.mjs'
import { empty, status } from '../platform/store.mjs'

const origin = 'http://admin.localhost:5173'
const local = { SHOP_ENV: 'local' }
const token = 'p'.repeat(48)
const env = { ...local, OPERATOR_SHA256: createHash('sha256').update(token).digest('hex') }
function panel(shops = fixtures()) {
  const run = service({ ...env, LOCAL_SHOPS: JSON.stringify(shops) })
  const op = (body) =>
    run({
      path: '/api/operator',
      method: body ? 'POST' : 'GET',
      headers: { host: 'admin.localhost:5173', origin, authorization: 'Bearer ' + token },
      body,
    })
  return { run, op }
}
const [flash, neshe] = fixtures()
const brand = {
  shopId: flash.config.shopId,
  version: 1,
  displayName: 'Flash Studio',
  branding: { ...flash.config.branding, accentColor: '#214365', receiptFooter: 'Come again' },
}
test('only the isolated Vite sample directory accepts local preview requests', async () => {
  const headers = {
    host: 'admin.localhost:5173',
    origin,
    'sec-fetch-site': 'same-origin',
    'x-beautyos-preview': 'fixtures',
  }
  async function request(
    keys = {},
    extra = {},
    remoteAddress = '127.0.0.1',
    url = '/api/operator-demo',
  ) {
    const res = { setHeader() {}, end() {} }
    await localPanel(keys)(
      { method: 'GET', headers: { ...headers, ...extra }, url, socket: { remoteAddress } },
      res,
    )
    return res.statusCode
  }
  assert.equal(await request(), 200)
  assert.equal(await request({}, {}, '127.0.0.1', '/api/operator'), 403)
  for (const extra of [
    { host: 'flash.localhost:5173' },
    { origin: 'https://external.example' },
    { 'sec-fetch-site': 'cross-site' },
    { 'x-beautyos-preview': '' },
  ])
    assert.equal(await request({}, extra), 404)
  assert.equal(await request({}, {}, '192.0.2.1'), 404)
  for (const keys of [env, { VERCEL: '1' }, { NODE_ENV: 'production' }, { LOCAL_SHOPS: '[]' }])
    assert.equal(await request(keys), 404)
  assert.equal(
    (await service(local)({ path: '/api/operator-demo', method: 'GET', headers })).status,
    404,
  )
})
test('operator directory omits owner and activation data, QR contains only the chosen active selector', async () => {
  const { op } = panel([flash, { ...neshe, status: 'disabled' }])
  const summary = (await op()).data
  assert.equal(summary.shops.length, 2)
  assert.equal(summary.shops[0].displayName, 'Flash Salon')
  assert.doesNotMatch(
    JSON.stringify(summary),
    /FLASH-DEMO|NESHE-DEMO|publishableKey|supabaseUrl|data:image/,
  )
  const { data } = await op({ activation: flash.config.shopId })
  assert.equal(data.code, flash.code)
  assert.equal(data.qr, await QRCode.toDataURL(flash.code, { margin: 4, width: 480 }))
  for (const activation of [neshe.config.shopId, 'shop_unknown'])
    assert.equal((await op({ activation })).status, 404)
})
test('branding is revision checked and cannot remap shops or use another project’s logo', async () => {
  const { op, run } = panel()
  for (const invalid of [
    { ...brand, projectRef: neshe.config.projectRef },
    {
      ...brand,
      branding: {
        ...brand.branding,
        logoUrl:
          'https://' +
          neshe.config.projectRef +
          '.supabase.co/storage/v1/object/public/branding/logo.png',
      },
    },
    { ...brand, branding: { ...brand.branding, accentColor: 'red' } },
    { ...brand, branding: { ...brand.branding, receiptFooter: '<markup>' } },
    { ...brand, branding: { ...brand.branding, code: 'OTHER-TEST' } },
  ])
    assert.equal((await op({ brand: invalid })).status, 400)
  assert.equal((await op({ brand: { ...brand, shopId: 'shop_unknown' } })).status, 404)
  assert.equal((await op({ brand })).status, 200)
  assert.equal((await op({ brand })).status, 409)
  const expected = {
    ...flash.config,
    configVersion: 2,
    displayName: brand.displayName,
    branding: brand.branding,
  }
  for (const [shop, config] of [
    [flash, expected],
    [neshe, neshe.config],
  ]) {
    const web = await run({ path: '/api/shop-config', method: 'GET', headers: { host: shop.host } })
    const mobile = await run({
      path: '/api/mobile/resolve',
      method: 'POST',
      headers: { host: 'api.localhost' },
      body: { code: shop.code },
    })
    assert.deepEqual(web.data, config)
    assert.deepEqual(mobile.data, config)
  }
})
test('brand changes are pending until published, a failed revision requires explicit retry', async () => {
  const state = { ...empty(), shops: fixtures() }
  const cfg = settings(local)
  const shop = state.shops[0]
  const save = async () => {}
  assert.equal(requestBrand(state, brand), 202)
  assert.equal(requestBrand(state, brand), 409)
  assert.deepEqual(shop.config, flash.config)
  await assert.rejects(
    processBrands(
      state,
      {
        publish: async () => {
          throw Error('offline')
        },
      },
      cfg,
      save,
    ),
  )
  assert.ok(status(state).shops[0].pendingBrand.failed)
  assert.deepEqual(shop.config, flash.config)
  const published = []
  const provider = { publish: async (rows) => published.push(rows) }
  await processBrands(state, provider, cfg, save)
  assert.equal(published.length, 0)
  delete shop.pendingBrand.failed
  await processBrands(state, provider, cfg, save)
  assert.equal(published.length, 1)
  assert.equal(published[0][0].config.configVersion, 2)
  assert.deepEqual(published[0][0].config.branding, brand.branding)
  assert.deepEqual(published[0][1], neshe)
  assert.equal(shop.pendingBrand, undefined)
  assert.deepEqual(shop.config, published[0][0].config)
})
test('request review checks assignments before a queue confirmation and cancellation releases a reservation', async () => {
  const { op } = panel()
  const request = {
    action: 'adopt',
    name: 'Orchid',
    environment: 'local',
    slug: 'orchid',
    host: 'orchid.localhost',
    owner: 'owner@example.test',
    region: 'ap-south-1',
    projectRef: 'c'.repeat(20),
  }
  assert.equal(
    (await op({ request: { ...request, projectRef: flash.config.projectRef } })).status,
    409,
  )
  assert.equal((await op({ request: { ...request, slug: 'neshe', host: neshe.host } })).status, 409)
  assert.match((await op({ request })).data.cost, /Local preview/)
  assert.equal((await op()).data.jobs.length, 0)
  const result = await op({ request, confirm: request.host })
  assert.equal(result.status, 202)
  assert.equal((await op({ request })).status, 409)
  const { data } = await op()
  assert.equal(data.jobs[0].action, 'adopt')
  assert.ok(!JSON.stringify(data).includes(request.owner))
  assert.equal((await op({ cancel: result.data.id })).status, 200)
  assert.equal((await op({ cancel: result.data.id })).status, 409)
  assert.equal((await op({ request })).status, 200)
})
test('manual connection queues an existing project without exposing the key in status', async () => {
  const { op } = panel()
  const projectRef = 'c'.repeat(20)
  const request = {
    action: 'adopt',
    name: 'Orchid',
    environment: 'local',
    slug: 'orchid',
    host: 'orchid.localhost',
    owner: 'owner@example.test',
    region: 'ap-south-1',
    projectRef,
    supabaseUrl: 'https://' + projectRef + '.supabase.co',
    publishableKey: 'sb_publishable_fixture_only_orchid',
  }
  for (const invalid of [
    { action: 'create', projectRef: undefined },
    { supabaseUrl: 'https://' + 'd'.repeat(20) + '.supabase.co' },
    { supabaseUrl: request.supabaseUrl + '.example.org' },
    { supabaseUrl: undefined },
    { publishableKey: undefined },
    { publishableKey: 'sb_secret_example_only' },
  ])
    assert.equal((await op({ request: { ...request, ...invalid } })).status, 400)
  assert.equal((await op({ request })).status, 200)
  assert.equal((await op()).data.jobs.length, 0)
  assert.equal((await op({ request, confirm: request.host })).status, 202)
  const { data } = await op()
  assert.equal(data.jobs[0].action, 'adopt')
  assert.equal(data.jobs[0].projectRef, projectRef)
  assert.ok(!JSON.stringify(data).includes(request.publishableKey))
  assert.equal((await op({ request })).status, 409)
})

test('worker checks the selected publishable key and rejects a mismatch before setup', async (t) => {
  const ref = 'c'.repeat(20)
  const env = { SUPABASE_ACCESS_TOKEN: 'test', SUPABASE_ORG: 'test' }
  const p = providers(env, { stage: 'staging' })
  const key = 'sb_publishable_fixture_selected'
  t.mock.method(globalThis, 'fetch', async (url) => {
    const result = url.endsWith('/api-keys?reveal=true')
      ? [
          { type: 'publishable', api_key: 'sb_publishable_fixture_first' },
          { type: 'publishable', api_key: key },
        ]
      : { ref, organization_slug: 'test' }
    return Response.json(result)
  })
  assert.equal(await p.publishable(ref, key), key)
  await assert.rejects(p.ready({ ref, info: { publishableKey: key + 'x' } }), /publishable key/)
})

test('release links point to the protected workflow run and operator logic triggers a web build', () => {
  const run = { GITHUB_REPOSITORY: 'example/beautyos', GITHUB_RUN_ID: '124' }
  assert.equal(workflowRun(run), 'example/beautyos/actions/runs/124')
  assert.equal(workflowRun({ ...run, GITHUB_REPOSITORY: 'https://other.test' }), undefined)
  assert.equal(workflowRun({ ...run, GITHUB_RUN_ID: '124?param' }), undefined)
  assert.ok(affected(['platform/branding.mjs']).web)
})
