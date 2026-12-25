import { createClient } from '@supabase/supabase-js'
import { employeeEmail } from './handler.ts'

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
  const allowed = legacy && legacy === req.headers.get('origin') ? legacy : origin
  return employeeEmail(req, allowed, {
    caller(token) {
      return createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
        // Staff open the recovery link on their own device, without a server-side PKCE verifier.
        auth: { ...options, flowType: 'implicit' },
        global: { headers: { Authorization: 'Bearer ' + token } },
      })
    },
    async invite(email, redirectTo) {
      const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: options })
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo })
      return !error
    },
  })
})
