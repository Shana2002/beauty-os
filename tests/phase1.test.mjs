import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatLkr,
  profile,
  readAccess,
  signIn,
  timeLabel,
  connect,
} from '../packages/shared/src/index.ts'
import { employeeEmail } from '../supabase/functions/invite-employee/handler.ts'

const id = '00000000-0000-4000-8000-000000000002'
const employee = {
  role: 'staff',
  name: 'Anu',
  job: 'Stylist',
  start: '10:00',
  end: '19:00',
  email: 'anu@example.test',
  active: true,
}

test('LKR uses integer cents and time labels distinguish noon from midnight', () => {
  assert.equal(formatLkr(390000), 'LKR 3,900')
  assert.equal(formatLkr(35), 'LKR 0.35')
  assert.throws(() => formatLkr(1.3))
  assert.equal(timeLabel('00:30'), '12:30 AM')
  assert.equal(timeLabel('12:00'), '12:00 PM')
})
test('profile separates scheduling from access', () => {
  assert(profile.safeParse(employee).success)
  assert(profile.safeParse({ ...employee, email: null, role: 'none' }).success)
  for (const changes of [
    { name: ' ' },
    { start: '24:00' },
    { end: '09:00' },
    { role: 'none' },
    { email: null },
    { role: 'owner' },
  ])
    assert(!profile.safeParse({ ...employee, ...changes }).success)
})
test('sign-in uses the live role and handles MFA and deactivation', async () => {
  let response = { ...employee, id }
  const client = {
    auth: {
      signInWithPassword: async ({ email }) => {
        assert.equal(email, employee.email)
        return { error: null }
      },
    },
    rpc: async (name) => {
      assert.equal(name, 'my_access')
      return { data: response }
    },
  }
  assert.equal((await signIn(client, ' ANU@example.test ', 'example')).role, 'staff')
  response = { role: 'mfa' }
  assert.deepEqual(await readAccess(client), response)
  response = null
  await assert.rejects(readAccess(client))
  assert.throws(() => connect({ supabaseUrl: 'http://localhost', environment: 'production' }))
  assert.throws(() =>
    connect({
      supabaseUrl: 'https://example.test',
      publishableKey: 'sb_secret_bad',
      environment: 'development',
    }),
  )
})
const origin = 'https://salon.example'
function emailService(roster = []) {
  const sent = []
  const service = {
    caller(token) {
      return {
        auth: {
          getUser: async () => ({ data: { user: token === 'invalid' ? null : { id } } }),
          async resetPasswordForEmail(email, { redirectTo }) {
            sent.push(['reset', email, redirectTo])
            return { error: service.resetError }
          },
        },
        async rpc(name, args) {
          if (token !== 'admin-mfa') return { error: { code: '42501' } }
          if (name === 'list_employees') return { data: roster, error: service.rosterError }
          assert.equal(name, 'invite_target')
          assert.deepEqual(args, { employee: id })
          return { data: employee.email }
        },
      }
    },
    async invite(...args) {
      sent.push(['invite', ...args])
      return true
    },
  }
  async function call(token, body, site = origin) {
    const response = await employeeEmail(
      new Request(origin, {
        method: 'POST',
        headers: { origin: site, authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
      }),
      origin,
      service,
    )
    assert.deepEqual(await response.json(), { sent: response.ok })
    return response.status
  }
  return { service, sent, call }
}
test('only the caller-authorized destination can receive an invitation', async () => {
  const { sent, call } = emailService()
  assert.equal(await call('', { employee: id }), 401)
  assert.equal(await call('staff', { employee: id }), 403)
  assert.equal(await call('admin-mfa', { employee: 'oops' }), 400)
  assert.equal(await call('admin-mfa', { employee: id }, 'https://other.example'), 403)
  assert.equal(
    await call('admin-mfa', { employee: id, email: 'other@example.test', role: 'admin' }),
    200,
  )
  assert.deepEqual(sent, [['invite', employee.email, origin + '/welcome']])
})

const reset = { action: 'reset-password', employee: id }
const linked = { ...employee, id, linked: true }
test('a verified administrator can send a staff reset only to the live profile and shop', async () => {
  const { sent, call } = emailService([linked])
  for (const token of ['invalid', 'staff', 'admin']) assert.equal(await call(token, reset), 403)
  assert.equal(await call('admin-mfa', reset, 'https://other.example'), 403)
  assert.equal(await call('admin-mfa', { ...reset, action: 'unknown' }), 400)
  assert.equal(
    await call('admin-mfa', {
      ...reset,
      email: 'other@example.test',
      redirectTo: 'https://other.example',
    }),
    200,
  )
  assert.deepEqual(sent, [['reset', employee.email, origin + '/welcome']])
})

test('password resets reject missing, inactive, unlinked and non-staff accounts', async () => {
  for (const changes of [
    { id: 'other' },
    { active: false },
    { linked: false },
    { linked: 'false' },
    { role: 'admin' },
    { role: 'none', email: null },
    { email: null },
  ]) {
    const { sent, call } = emailService([{ ...linked, ...changes }])
    assert.equal(await call('admin-mfa', { ...reset, ...linked }), 403)
    assert.deepEqual(sent, [])
  }
})

test('failed and rate-limited reset requests never report success or send invitations', async () => {
  const { service, sent, call } = emailService([linked])
  service.rosterError = { code: '08006' }
  assert.equal(await call('admin-mfa', reset), 502)
  assert.deepEqual(sent, [])
  service.rosterError = null
  service.resetError = { status: 429 }
  assert.equal(await call('admin-mfa', reset), 429)
  service.resetError = { status: 500 }
  assert.equal(await call('admin-mfa', reset), 502)
  assert.deepEqual(
    sent.map(([action]) => action),
    ['reset', 'reset'],
  )
})
