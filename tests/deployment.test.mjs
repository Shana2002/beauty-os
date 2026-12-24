import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

test('Vercel builds require production settings and reject shared development', () => {
  const settings = {
    VITE_ENVIRONMENT: 'production',
    VITE_SUPABASE_URL: 'https://production.example.org',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  }
  checkProduction(settings)
  for (const name of Object.keys(settings)) {
    assert.throws(() => checkProduction({ ...settings, [name]: '[SENSITIVE]' }), new RegExp(name))
  }
  for (const invalid of [
    { VITE_ENVIRONMENT: 'development' },
    { VITE_SUPABASE_URL: '' },
    { VITE_SUPABASE_URL: 'http://localhost:54321' },
    { VITE_SUPABASE_URL: ' https://production.example.org' },
    { VITE_SUPABASE_URL: 'https://ctrrbykwbsggdpcxbjjb.supabase.co/' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' },
  ]) {
    assert.throws(() => checkProduction({ ...settings, ...invalid }), /Configure the production/)
  }
})

test('shared testing requires explicit opt-in, the exact test project and a publishable key', () => {
  const settings = {
    VITE_ENVIRONMENT: 'development',
    VITE_SUPABASE_URL: 'https://ctrrbykwbsggdpcxbjjb.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  }
  assert.throws(() => checkProduction(settings))
  assert.throws(() => checkProduction(settings, 'unknown'))
  checkProduction(settings, 'shared-development')
  for (const invalid of [
    { VITE_ENVIRONMENT: 'production' },
    { VITE_SUPABASE_URL: 'https://production.example.org' },
    { VITE_SUPABASE_URL: settings.VITE_SUPABASE_URL + '.example.org' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: '[SENSITIVE]' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test' },
  ])
    assert.throws(() => checkProduction({ ...settings, ...invalid }, 'shared-development'))
})

test('both Vercel project roots check production settings and serve password links', () => {
  for (const root of ['.', 'apps/admin']) {
    const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'))
    const check = config.buildCommand.match(/^node (\S+) && pnpm build$/)
    assert.ok(check)
    assert.equal(resolve(root, check[1]), resolve('scripts/check-production.mjs'))
    assert.equal(resolve(root, config.outputDirectory), resolve('apps/admin/dist'))
    assert.equal(config.git.deploymentEnabled, false)
    assert.deepEqual(config.rewrites, [{ source: '/welcome', destination: '/index.html' }])
  }
})
