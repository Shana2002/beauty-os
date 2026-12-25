import type { Shop } from '@flash/shared'

export type ShopEntry = Pick<
  Shop,
  'shopId' | 'displayName' | 'projectRef' | 'slug' | 'branding'
> & {
  status: 'active' | 'disabled' | 'suspended' | 'deleted' | 'incomplete'
  region?: string
  host: string
  version: number
  pendingBrand?: Pick<Shop, 'displayName' | 'branding'> & { failed?: boolean }
  schema?: string
  lastRelease?: string
}
export type Setup = {
  id: string
  shopId: string
  name: string
  host: string
  action: 'adopt' | 'create' | 'fresh'
  region: string
  done: string[]
  step: string
  failed?: string
  projectRef?: string
}
export type MigrationTarget = {
  host: string
  schema?: string
  previous?: string
  current?: string
  region?: string
  credential?: string
  status: string
  error?: string
  applied?: string[]
  history?: string[]
  pending?: string[]
  review?: string[]
  updatedAt?: string
  durationMs?: number
}
export type Release = {
  id?: string
  attemptAt?: string
  completedAt?: string
  target?: string
  error?: string
  preview?: boolean
  commit: string
  runPath?: string
  phase: 'running' | 'publishing' | 'complete' | 'failed' | 'previewed'
  failedAt?: string
  changes: { web: boolean; mobile: boolean }
  web?: { verified?: boolean; rollback?: string; url?: string }
  mobile: Partial<
    Record<'android' | 'ios', { route: 'build' | 'update'; id?: string; action: string }>
  >
  targets: Record<string, MigrationTarget>
}
export type Directory = {
  environment: Shop['environment']
  base: string
  shops: ShopEntry[]
  jobs: Setup[]
  releases: Release[]
  preview?: Release
  lastDeployment?: string
  migrationRequest?: { action: string; expiresAt: string }
}
export type Session = {
  demo: boolean
  read: () => Promise<Directory>
  post: <T>(body: object) => Promise<T>
}
export type Update = (body: object, success: string) => Promise<void>

export function operatorSession(token?: string): Session {
  const demo = import.meta.env.DEV && token === undefined
  async function request<T>(body?: object): Promise<T> {
    const response = await fetch(demo ? '/api/operator-demo' : '/api/operator', {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(demo ? { 'X-BeautyOS-Preview': 'fixtures' } : { Authorization: 'Bearer ' + token }),
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw Error('Could not reach BeautyOS. Check your connection and refresh.')
    })
    if (!response.ok) {
      const errors: Record<number, string> = {
        400: 'Check the details and try again.',
        403: 'Operator access denied. Check your token and admin address.',
        404: 'This shop is unavailable. Refresh the directory.',
        409:
          body && 'request' in body
            ? 'This subdomain or project is already assigned. Check Shops and Setup queue.'
            : 'This record has changed. Refresh before trying again.',
        429: 'Too many requests. Wait a minute and try again.',
      }
      throw Error(
        errors[response.status] ??
          'The directory is busy or unavailable. Refresh before trying again.',
      )
    }
    return response.json()
  }
  return { demo, read: () => request<Directory>(), post: request }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Refresh the directory.'
}
export const localDemo = import.meta.env.DEV && location.host === 'admin.localhost:5173'
