import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkProduction } from '../scripts/check-production.mjs'

test('Vercel builds require production settings and reject shared development', () => {
  const settings = {
    VITE_ENVIRONMENT: 'production',
    VITE_SUPABASE_URL: 'https://production.example.org',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  }
  checkProduction(settings)
  for (const invalid of [
    { VITE_ENVIRONMENT: 'development' },
    { VITE_SUPABASE_URL: '' },
    { VITE_SUPABASE_URL: 'http://localhost:54321' },
    { VITE_SUPABASE_URL: 'https://ctrrbykwbsggdpcxbjjb.supabase.co/' },
    { VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test' },
  ]) {
    assert.throws(() => checkProduction({ ...settings, ...invalid }), /Configure the production/)
  }
})
