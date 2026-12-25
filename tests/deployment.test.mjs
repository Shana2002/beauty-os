import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { invitationSmtp } from '../platform/providers.mjs'
import { checkProduction } from '../scripts/check-production.mjs'
import { appName } from '../packages/shared/src/display.ts'

test('the admin portal identifies BeautyOS and ships the matching browser icon sizes', () => {
  const html = readFileSync('apps/admin/index.html', 'utf8')
  assert.ok(html.includes(`<title>${appName} · Admin</title>`))
  const icons = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)]
  const widths = icons.map(([, href]) => {
    const png = readFileSync('apps/admin/public' + href)
    assert.equal(png.readUInt32BE(16), png.readUInt32BE(20))
    return png.readUInt32BE(16)
  })
  assert.deepEqual(
    widths.sort((a, b) => a - b),
    [16, 32, 180],
  )
})

test('production validates server routing and rejects legacy public keys, preview hosts and mixed stages', () => {
  const settings = {
    SHOP_ENV: 'production',
    BASE_DOMAIN: 'salons.example.org',
    VITE_ENVIRONMENT: 'production',
    GLOBAL_CONFIG: 'https://example.invalid/fixture',
    OPS_REDIS_URL: 'https://fixture.upstash.io',
    OPS_REDIS_TOKEN: 'test',
  }
  checkProduction(settings)
  for (const override of [
    { SHOP_ENV: 'local' },
    { BASE_DOMAIN: 'evil.vercel.app' },
    { BASE_DOMAIN: 'http://test' },
    { GLOBAL_CONFIG: '' },
    { VERCEL_ENV: 'preview' },
    { VITE_SUPABASE_URL: 'https://project.invalid' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'wrong' },
    { VITE_ENVIRONMENT: 'staging' },
    { LEGACY_HOST: 'old.example.org' },
    { EXPO_PUBLIC_TOKEN: 'wrong' },
  ])
    assert.throws(() => checkProduction({ ...settings, ...override }))
  assert.throws(() => checkProduction(settings, 'unknown'))
})
test('both Vercel project roots check production settings and serve password links', () => {
  for (const root of ['.', 'apps/admin']) {
    const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'))
    const expected =
      root === '.'
        ? 'bash -c \'unset "${!VITE_VERCEL_@}" && node scripts/check-production.mjs && pnpm build\''
        : 'node ../../scripts/check-production.mjs && pnpm build'
    assert.equal(config.buildCommand, expected)
    if (root === '.')
      assert.equal(config.functions['api/**/*.js'].includeFiles, 'packages/shared/src/**/*.ts')
    assert.equal(resolve(root, config.outputDirectory), resolve('apps/admin/dist'))
    assert.equal(config.git.deploymentEnabled, false)
    assert.deepEqual(config.rewrites, [{ source: '/welcome', destination: '/index.html' }])
  }
})

test('only new staging shops inherit SMTP and explicit shop settings take priority', () => {
  const sender = 'sender@example.com'
  const defaults = { host: 'mail.example.com', port: 465, user: sender, sender }
  const env = { STAGING_SMTP_CONFIG: JSON.stringify(defaults), STAGING_SMTP_PASSWORD: 'test-only' }
  const create = { action: 'create', slug: 'orchid' }
  const adopt = { ...create, action: 'adopt' }
  const expected = { ...defaults, password: 'test-only' }
  assert.deepEqual(invitationSmtp(env, 'staging', create), expected)
  assert.equal(invitationSmtp(env, 'staging', adopt), undefined)
  assert.throws(() => invitationSmtp(env, 'production', create), /Missing invitation/)
  const missing = { ...env, STAGING_SMTP_PASSWORD: '' }
  assert.throws(() => invitationSmtp(missing, 'staging', create), /Missing invitation/)

  const override = { ...expected, host: 'override.example.com' }
  const custom = { ...env, SHOP_SMTP: JSON.stringify({ orchid: override }) }
  assert.deepEqual(invitationSmtp(custom, 'staging', create), override)
  assert.deepEqual(invitationSmtp(custom, 'production', create), override)
  assert.deepEqual(invitationSmtp(custom, 'staging', adopt), override)
  assert.deepEqual(invitationSmtp(custom, 'staging', { ...create, slug: 'iris' }), expected)
})
