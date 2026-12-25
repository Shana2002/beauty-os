import { enqueue, dispatch } from './queue.mjs'
import { createHash, timingSafeEqual } from 'node:crypto'
import QRCode from 'qrcode'
import { requestBrand, publishBrand } from './branding.mjs'
import { createClient } from '@vercel/global-config'
import { selector } from '../packages/shared/src/shop.ts'
import { settings, directory, fixtures, requestHost, intent, plan } from './directory.mjs'
import { redis, requireValue, store, reserve, status, empty } from './store.mjs'

const digest = (value) => createHash('sha256').update(value).digest()
function authorized(header, env) {
  const value = header?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1]
  return (
    !!value &&
    /^[a-f0-9]{64}$/.test(env.OPERATOR_SHA256) &&
    timingSafeEqual(digest(value), Buffer.from(env.OPERATOR_SHA256, 'hex'))
  )
}
export function service(env, source) {
  const rates = new Map(),
    localState = empty()
  function localDirectory(cfg) {
    if (!localState.shops.length) {
      const rows = directory(env.LOCAL_SHOPS ? JSON.parse(env.LOCAL_SHOPS) : fixtures(), cfg)
      if (rows.some((row) => !row.config.supabaseUrl.startsWith('http://')))
        throw Error('Expected local fixtures')
      localState.shops = rows
    }
    return localState.shops
  }
  async function limit(ip, local) {
    const epoch = Math.floor(Date.now() / 60000),
      id = digest(ip).toString('hex')
    if (local) {
      if (rates.get(id)?.epoch !== epoch) rates.set(id, { epoch, count: 0 })
      return ++rates.get(id).count <= 60
    }
    const count = await redis(
      env,
      'EVAL',
      "local n=redis.call('incr',KEYS[1]); redis.call('expire',KEYS[1],120); return n",
      1,
      'rate:' + env.SHOP_ENV + ':' + id + ':' + epoch,
    )
    return Number.isInteger(count) && count <= 60
  }
  return async function resolve({ path, method, headers, ip, body }) {
    const reject = (status) => ({ status, data: { error: status } })
    try {
      const cfg = settings(env)
      const host = requestHost(headers.host, cfg)
      if (!host) return reject(400)
      if (!cfg.local && env.VERCEL !== '1') return reject(503)
      if (
        !(await limit(
          cfg.local ? ip || 'local' : headers['x-vercel-forwarded-for'] || ip || 'unknown',
          cfg.local,
        ))
      )
        return reject(429)
      if (path === '/api/operator') {
        if (host !== 'admin.' + cfg.base || !authorized(headers.authorization, env))
          return reject(403)
        if (cfg.local) localDirectory(cfg)
        const ops = store(env, cfg.local ? localState : null)
        if (method === 'GET')
          return {
            status: 200,
            data: { ...status(await ops.read()), environment: cfg.stage, base: cfg.base },
          }
        if (method !== 'POST') return reject(405)
        if (
          headers.origin &&
          headers.origin !== (cfg.local ? 'http://admin.localhost:5173' : 'https://' + host)
        )
          return reject(403)
        if (body?.migration) {
          if (!['staging', 'production'].includes(cfg.stage)) return reject(403)
          const request = await ops.exclusive(async (state) => enqueue(state, body))
          if (!request) return reject(409)
          const dispatched = await dispatch(env, request)
          return { status: 202, data: { queued: true, dispatched } }
        }
        if (body?.activation) {
          const shop = (await ops.read()).shops.find((r) => r.config.shopId === body.activation)
          if (!shop || shop.status !== 'active') return reject(404)
          const code = selector.parse(shop.code)
          return {
            status: 200,
            data: { code, qr: await QRCode.toDataURL(code, { margin: 4, width: 480 }) },
          }
        }
        if (body?.brand) {
          return await ops.exclusive(async (state) => {
            const result = requestBrand(state, body.brand)
            if (result !== 202) return reject(result)
            if (cfg.local) {
              const row = state.shops.find((s) => s.config.shopId === body.brand.shopId)
              await publishBrand(state, row, { publish: async () => {} }, cfg)
            }
            return { status: cfg.local ? 200 : 202, data: { queued: !cfg.local } }
          })
        }
        if (body?.retryBrand) {
          return await ops.exclusive(async (state) => {
            const row = state.shops.find((s) => s.config.shopId === body.retryBrand)
            if (!row?.pendingBrand?.failed) return reject(409)
            delete row.pendingBrand.failed
            return { status: 202, data: { queued: true } }
          })
        }
        if (body?.cancel) {
          return await ops.exclusive(async (state) => {
            const job = state.jobs.find((j) => j.id === body.cancel)
            if (!job || job.step !== 'queued' || job.requested || job.done.length)
              return reject(409)
            state.jobs = state.jobs.filter((j) => j !== job)
            return { status: 200, data: { cancelled: true } }
          })
        }
        if (body?.retry) {
          return await ops.exclusive(async (state) => {
            const job = state.jobs.find((j) => j.id === body.retry)
            if (!job?.failed) return reject(409)
            delete job.failed
            return { status: 202, data: { id: job.id } }
          })
        }
        let info
        try {
          info = intent(body?.request, cfg)
        } catch {
          return reject(400)
        }
        if (body?.confirm !== info.host) {
          const snapshot = await ops.read()
          if (
            snapshot.jobs.some(
              (j) => j.info.slug === info.slug || (info.projectRef && j.ref === info.projectRef),
            ) ||
            snapshot.shops.some(
              (s) =>
                s.config.slug === info.slug ||
                (info.projectRef && s.config.projectRef === info.projectRef),
            )
          )
            return reject(409)
          const review = plan(info)
          if (cfg.local)
            review.cost =
              'Local preview only. This request stays queued until the demo server restarts. No project is created and no email is sent.'
          return { status: 200, data: review }
        }
        return await ops.exclusive(async (state) => {
          try {
            return { status: 202, data: { id: reserve(state, info).id } }
          } catch {
            return reject(409)
          }
        })
      }
      const mobile = path === '/api/mobile/resolve'
      if (!mobile && path !== '/api/shop-config') return reject(404)
      if (method !== (mobile ? 'POST' : 'GET')) return reject(405)
      if (
        mobile &&
        host !== 'api.' + cfg.base &&
        !(cfg.local && ['127.0.0.1', '10.0.2.2'].includes(host))
      )
        return reject(404)
      if (
        !mobile &&
        host !== cfg.alias &&
        (!host.endsWith('.' + cfg.base) ||
          host.split('.').length !== cfg.base.split('.').length + 1)
      )
        return reject(404)
      const code = selector.safeParse(body?.code)
      if (mobile && (!code.success || Object.keys(body).length !== 1)) return reject(400)
      const raw = source
        ? await source()
        : cfg.local
          ? localDirectory(cfg)
          : await createClient(requireValue(env, 'GLOBAL_CONFIG')).get('shops')
      const rows = directory(raw, cfg)
      if (cfg.local && rows.some((r) => !r.config.supabaseUrl.startsWith('http://')))
        return reject(503)
      const entry = rows.find((r) =>
        mobile
          ? r.code === code.data
          : host === cfg.alias
            ? r.config.shopId === cfg.legacyId && r.config.projectRef === env.LEGACY_PROJECT_REF
            : r.host === host,
      )
      if (!entry) return reject(404)
      if (entry.status !== 'active') return reject(403)
      const data = {
        ...entry.config,
        legacy:
          entry.config.shopId === cfg.legacyId &&
          entry.config.projectRef === env.LEGACY_PROJECT_REF,
      }
      if (mobile && cfg.local && host === '10.0.2.2')
        data.supabaseUrl = data.supabaseUrl.replace('127.0.0.1', '10.0.2.2')
      return { status: 200, data }
    } catch {
      return reject(503)
    }
  }
}
export function handler(env) {
  const resolve = service(env)
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Vercel-CDN-Cache-Control', 'no-store')
    if (env.BEAUTYOS_COMMIT && /^[a-f0-9]{40}$/.test(env.BEAUTYOS_COMMIT))
      res.setHeader('X-BeautyOS-Commit', env.BEAUTYOS_COMMIT)
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      let body
      if (req.method === 'POST') {
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw Error()
        let raw = req.body
        if (raw === undefined) {
          raw = ''
          for await (const chunk of req) {
            raw += chunk
            if (raw.length > 4096) throw Error()
          }
        }
        if (typeof raw !== 'string') raw = JSON.stringify(raw)
        if (raw.length > 4096) throw Error()
        body = JSON.parse(raw)
      }
      const { status, data } = await resolve({
        path: req.url.split('?')[0],
        method: req.method,
        headers: req.headers,
        body,
        ip: req.socket?.remoteAddress,
      })
      res.statusCode = status
      res.end(JSON.stringify(data))
    } catch {
      res.statusCode = 400
      res.end('{"error":400}')
    }
  }
}
export default handler(process.env)
