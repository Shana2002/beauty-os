// Imported only by the Vite development server. The sample workspace has no provider credentials.
import { createHash, randomBytes } from 'node:crypto'
import { handler } from './http.mjs'

export function localPanel(env) {
  const demo =
    env.NODE_ENV !== 'production' && !env.OPERATOR_SHA256 && !env.LOCAL_SHOPS && !env.VERCEL
  const key = randomBytes(32).toString('base64url')
  const route = handler(
    demo
      ? { SHOP_ENV: 'local', OPERATOR_SHA256: createHash('sha256').update(key).digest('hex') }
      : { ...env, SHOP_ENV: 'local' },
  )
  return (req, res, next) => {
    if (!req.url?.startsWith('/api/')) return next()
    if (req.url === '/api/operator-demo') {
      if (
        !demo ||
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        req.headers.host !== 'admin.localhost:5173' ||
        req.headers['x-beautyos-preview'] !== 'fixtures' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        (req.headers.origin && req.headers.origin !== 'http://admin.localhost:5173')
      ) {
        res.statusCode = 404
        res.setHeader('Cache-Control', 'no-store')
        return res.end()
      }
      req.url = '/api/operator'
      req.headers.authorization = 'Bearer ' + key
    }
    return route(req, res)
  }
}
