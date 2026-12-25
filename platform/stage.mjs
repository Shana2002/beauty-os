import { randomUUID } from 'node:crypto'
import { connect, signIn } from '../packages/shared/src/index.ts'
import { requireValue } from './store.mjs'

// Use only the two explicitly designated synthetic projects. Never run a sale in production.
export function stageAccounts(rows, env) {
  const accounts = JSON.parse(requireValue(env, 'STAGING_ACCOUNTS'))
  rows = rows.filter((row) => Object.hasOwn(accounts, row.config.projectRef))
  if (
    env.SHOP_ENV !== 'staging' ||
    Object.keys(accounts).length !== 2 ||
    rows.length !== 2 ||
    rows.some(({ config: s }) => s.environment !== 'staging' || !accounts[s.projectRef])
  )
    throw Error('Two synthetic staging targets required')
  const [left, right] = rows.map((row) => accounts[row.config.projectRef])
  if (
    !left.email ||
    left.email !== right.email ||
    !left.password ||
    !right.password ||
    left.password === right.password
  )
    throw Error('Use matching synthetic email and distinct passwords')
  return { rows, accounts }
}

async function foreignSessionDenied(path, response) {
  if (response.status === 401 || response.status === 403) return true
  if (path !== 'storage/v1/object/list/receipts' || response.status !== 400) return false

  // Storage can wrap an authorization failure in an HTTP 400 response.
  const body = await response.json().catch(() => null)
  if (!body || Array.isArray(body) || typeof body !== 'object') return false
  if (body.statusCode !== 403 && body.statusCode !== '403') return false
  if ('data' in body || 'objects' in body || 'items' in body) return false
  if (body.code != null && body.code !== 'AccessDenied') return false
  return (
    body.error === 'Unauthorized' || body.error === 'AccessDenied' || body.code === 'AccessDenied'
  )
}

export async function stageTest(targets, env) {
  const { rows, accounts } = stageAccounts(targets, env)
  const clients = rows.map(({ config }) => connect(config))
  const key = randomUUID()
  try {
    for (const [i, { config }] of rows.entries()) {
      const credentials = accounts[config.projectRef]
      const user = await signIn(clients[i], credentials.email, credentials.password)
      if (user.role !== 'staff' || !(await clients[i].rpc('owner_summary')).error)
        throw Error('Staff permission gate')
    }
    const rpc = async (i, name, args) => {
      const { data, error } = await clients[i].rpc(name, args)
      if (error) throw Error('Synthetic RPC failed')
      return data
    }
    // Verify both projects reject foreign sessions before recording either sale.
    for (const [i, { config }] of rows.entries()) {
      const token = (await clients[1 - i].auth.getSession()).data.session.access_token
      for (const [path, method, body] of [
        ['rest/v1/rpc/my_access', 'POST', {}],
        ['rest/v1/calendar_revision', 'GET'],
        ['storage/v1/object/list/receipts', 'POST', { prefix: '' }],
        ['functions/v1/invite-employee', 'POST', { employee: randomUUID() }],
      ]) {
        const res = await fetch(config.supabaseUrl + '/' + path, {
          method,
          headers: {
            apikey: config.publishableKey,
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
        if (!(await foreignSessionDenied(path, res))) throw Error('Foreign session gate')
      }
    }
    const before = await rpc(1, 'catalog_snapshot')
    for (const i of rows.keys()) {
      const catalog = await rpc(i, 'catalog_snapshot')
      const product = catalog.items.find((p) => p.code === 'STAGE-OIL' && p.active && p.units > 0)
      const cash = await rpc(i, 'drawer_status')
      const session_id =
        cash.session?.id ??
        (await rpc(i, 'open_drawer', {
          request_key: randomUUID(),
          opening: { opening_cents: 0, note: 'Synthetic staging' },
        }))
      const payload = {
        bill: {
          version: randomUUID(),
          session_id,
          lines: [
            {
              item_id: product.id,
              quantity: 1,
              unit_cents: product.price_cents,
              list_cents: product.price_cents,
            },
          ],
        },
        tendered_cents: product.price_cents,
      }
      const args = { request_key: key, payload }
      const sale = await rpc(i, 'issue_invoice', args)
      const again = await rpc(i, 'issue_invoice', args)
      if (sale.id !== again.id || sale.total_cents !== product.price_cents || !sale.number)
        throw Error('Receipt retry')
      if (
        (await rpc(i, 'catalog_snapshot')).items.find((p) => p.id === product.id).units !==
        product.units - 1
      )
        throw Error('Stock mismatch')
      if (
        !i &&
        JSON.stringify((await rpc(1, 'catalog_snapshot')).items) !== JSON.stringify(before.items)
      )
        throw Error('Stock crossed projects')
    }
  } finally {
    await Promise.allSettled(clients.map((c) => c.auth.signOut({ scope: 'local' })))
  }
}
