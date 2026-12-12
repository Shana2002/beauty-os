type Service = {
  target(token: string, employee: string): Promise<string | null>
  send(email: string, redirect: string): Promise<boolean>
}

export async function invite(request: Request, origin: string, service: Service) {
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
    typeof body.employee !== 'string' ||
    !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(body.employee)
  )
    return reply(400)
  try {
    const email = await service.target(token, body.employee)
    if (!email) return reply(403)
    return reply((await service.send(email, origin + '/welcome')) ? 200 : 502)
  } catch {
    return reply(502)
  }
}
