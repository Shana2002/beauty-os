import type { SupabaseClient } from '@supabase/supabase-js'

type Service = {
  caller(token: string): SupabaseClient
  invite(email: string, redirect: string): Promise<boolean>
}

export async function employeeEmail(request: Request, origin: string, service: Service) {
  const headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
  }
  const reply = (status: number) => Response.json({ sent: status === 200 }, { status, headers })
  if (request.headers.has('origin') && request.headers.get('origin') !== origin) return reply(403)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return reply(405)
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token) return reply(401)
  const body = await request.json().catch(() => null)
  if (
    !body ||
    (body.action !== undefined && body.action !== 'reset-password') ||
    typeof body.employee !== 'string' ||
    !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.employee)
  )
    return reply(400)
  try {
    const caller = service.caller(token)
    const { data, error } = await caller.auth.getUser(token)
    if (error || !data.user) return reply(403)
    const redirectTo = origin + '/welcome'
    if (body.action === 'reset-password') {
      // The live roster requires an active admin session with MFA. Never trust
      // a recipient, access level or redirect supplied by the browser.
      const roster = await caller.rpc('list_employees')
      if (roster.error) return reply(roster.error.code === '42501' ? 403 : 502)
      if (!Array.isArray(roster.data)) return reply(502)
      const staff = roster.data.find((row) => row.id === body.employee)
      if (
        staff?.active !== true ||
        staff.linked !== true ||
        staff.role !== 'staff' ||
        typeof staff.email !== 'string' ||
        !staff.email
      )
        return reply(403)
      const reset = await caller.auth.resetPasswordForEmail(staff.email, { redirectTo })
      if (reset.error?.status === 429) return reply(429)
      return reply(reset.error ? 502 : 200)
    }
    const target = await caller.rpc('invite_target', { employee: body.employee })
    if (target.error || !target.data) return reply(403)
    return reply((await service.invite(target.data, redirectTo)) ? 200 : 502)
  } catch {
    return reply(502)
  }
}
