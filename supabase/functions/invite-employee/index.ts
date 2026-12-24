import { createClient } from '@supabase/supabase-js'
import { invite } from './handler.ts'

declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (req: Request) => Promise<Response>): void
}
const url = Deno.env.get('SUPABASE_URL')!
const options = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const ref = Deno.env.get('SHOP_PROJECT_REF')
const local = url.startsWith('http://kong:') || url.startsWith('http://127.0.0.1:')
const origin = Deno.env.get('ADMIN_ORIGIN') || (local ? 'http://localhost:5173' : '')
const legacy = Deno.env.get('LEGACY_ORIGIN')
Deno.serve(async (req) => {
  if (
    !local &&
    (!ref || url !== 'https://' + ref + '.supabase.co' || !/^https:\/\/[a-z0-9.-]+$/.test(origin))
  )
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: options })
  const allowed = legacy && legacy === req.headers.get('origin') ? legacy : origin
  return invite(req, allowed, {
    async target(token, employee) {
      const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
        auth: options,
        global: { headers: { Authorization: 'Bearer ' + token } },
      })
      const { data, error } = await caller.auth.getUser(token)
      if (error || !data.user) return null
      const result = await caller.rpc('invite_target', { employee })
      return result.error ? null : result.data
    },
    async send(email, redirectTo) {
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo })
      return !error
    },
  })
})
