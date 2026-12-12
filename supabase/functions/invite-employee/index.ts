import { createClient } from '@supabase/supabase-js'
import { invite } from './handler.ts'

declare const Deno: {
  env: { get(name: string): string | undefined }
  serve(handler: (req: Request) => Promise<Response>): void
}
const url = Deno.env.get('SUPABASE_URL')!
const options = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: options })
const origin = Deno.env.get('ADMIN_ORIGIN') || 'http://localhost:5173'

Deno.serve((req) =>
  invite(req, origin, {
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
  }),
)
