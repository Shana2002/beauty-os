import assert from 'node:assert/strict'
import test from 'node:test'
import { checkPasswordLink, passwordLink } from '../apps/admin/src/passwordLink.ts'

test('callback credentials stay with their issuing project', () => {
  const origin = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co'
  const token = Buffer.from(JSON.stringify({ iss: origin + '/auth/v1' })).toString('base64url')
  const url = new URL('https://flash.localhost/welcome#access_token=a.' + token + '.c&type=invite')
  assert.equal(passwordLink(url, origin), 'invite')
  assert.equal(passwordLink(url, 'https://bbbbbbbbbbbbbbbbbbbb.supabase.co'), 'invalid')
})
const link = (path) => passwordLink(new URL(path, 'https://salon.example'))

test('a recovery email opens password reset at the site root or the invitation URL', () => {
  for (const path of ['/', '/welcome']) {
    assert.equal(link(path + '#access_token=example&token_type=bearer&type=recovery'), 'recovery')
    assert.equal(link(path + '#access_token=example&type=invite'), 'invite')
  }
  assert.equal(link('/welcome'), 'invite')
  assert.equal(link('/'), null)
  assert.equal(link('/#access_token=example&type=magiclink'), null)
})

test('failed email callbacks cannot open a password form', async () => {
  assert.equal(link('/#error=access_denied&error_code=otp_expired'), 'invalid')
  assert.equal(link('/welcome?error_code=otp_expired#type=recovery'), 'invalid')
  assert.equal(await checkPasswordLink({}, 'invalid'), null)
  const client = {
    auth: { mfa: { listFactors: async () => ({ error: new Error('Missing session') }) } },
  }
  assert.equal(await checkPasswordLink(client, 'recovery'), null)
})

test('recovery prompts for an existing authenticator without enrolling a new one', async () => {
  const totp = []
  const client = { auth: { mfa: { listFactors: async () => ({ data: { totp } }) } } }
  assert.deepEqual(await checkPasswordLink(client, 'recovery'), { factor: undefined })
  totp.push({ id: 'verified-factor' })
  assert.deepEqual(await checkPasswordLink(client, 'recovery'), {
    factor: { id: 'verified-factor' },
  })
})
