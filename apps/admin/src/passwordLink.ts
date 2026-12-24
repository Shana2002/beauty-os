import type { Client } from '@beautyos/shared'

type PasswordLink = 'recovery' | 'invite' | 'invalid'

// Read the callback before Supabase consumes the fragment. Either kind of email
// can redirect to the site root, and recovery links can also land on /welcome.
export function passwordLink(
  { pathname, hash, search }: Pick<Location, 'pathname' | 'hash' | 'search'>,
  project?: string,
): PasswordLink | null {
  const fragment = new URLSearchParams(hash.slice(1))
  const query = new URLSearchParams(search)
  const param = (key: string) => query.get(key) ?? fragment.get(key)
  if (param('error') || param('error_code') || param('error_description')) return 'invalid'
  // Reject a callback for a different origin before the SDK can consume its refresh token.
  // The matching project's Auth server still authenticates the token.
  if (project && param('access_token')) {
    try {
      const token = param('access_token')!.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
      if (JSON.parse(atob(token)).iss !== project + '/auth/v1') return 'invalid'
    } catch {
      return 'invalid'
    }
  }
  const type = param('type')
  if (type === 'recovery' || type === 'invite') return type
  return pathname === '/welcome' && !type ? 'invite' : null
}

export async function checkPasswordLink(client: Client, link: PasswordLink) {
  if (link === 'invalid') return null
  // listFactors waits for URL sign-in and checks the user with Auth. Never
  // enroll or replace an authenticator during password recovery.
  const { data, error } = await client.auth.mfa.listFactors()
  if (error) return null
  const factor = data.totp[0]
  return { factor: factor && { id: factor.id } }
}
