import { z } from 'zod'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.ts'

import { binding, validateShop, type Shop } from './shop.ts'
export * from './shop.ts'
export type { Database }
export * from './catalog.ts'
export * from './cash.ts'
export * from './checkout.ts'
export * from './visits.ts'
export * from './display.ts'
export * from './reports.ts'
export type Client = SupabaseClient<Database>
export const businessTimeZone = 'Asia/Colombo'
export const idleMs = 12 * 60 * 60 * 1000
export function formatLkr(cents: number) {
  if (!Number.isSafeInteger(cents)) throw new TypeError('Expected integer cents')
  return (
    'LKR ' +
    (cents / 100).toLocaleString('en-US', {
      minimumFractionDigits: cents % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    })
  )
}
export const credentials = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1),
})
const shift = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const details = z.object({
  name: z.string().trim().min(1).max(100),
  job: z.string().trim().min(1).max(80),
  start: shift,
  end: shift,
})
export const profile = details
  .extend({
    id: z.uuid().optional(),
    revision: z.int().optional(),
    active: z.boolean(),
    email: z.email().max(254).toLowerCase().nullable(),
    role: z.enum(['admin', 'staff', 'none']),
  })
  .refine((p) => p.start < p.end, 'End time must be after start time.')
  .refine(
    (p) => (p.role === 'none') === (p.email === null),
    'Enter an email address for this account.',
  )
export type Profile = z.infer<typeof profile>
export const team = z.array(
  details.extend({
    id: z.uuid(),
    revision: z.int(),
    active: z.boolean(),
    linked: z.boolean(),
    role: z.enum(['admin', 'staff', 'none']),
    email: z.string().nullable(),
  }),
)
export type Employee = z.infer<typeof team>[number]
export const summary = z.object({ active: z.int(), accounts: z.int(), pending: z.int() })
const member = details.extend({ id: z.uuid(), role: z.enum(['staff', 'admin']) })
export type Member = z.infer<typeof member>
const access = z.union([member, z.object({ role: z.literal('mfa') })])

export function connect(value: Shop, options: { callback?: boolean; signal?: AbortSignal } = {}) {
  const shop = validateShop(value, value.environment)
  // Keep browser sessions in memory. The native adapter persists only a scoped refresh token.
  return createClient<Database>(shop.supabaseUrl, shop.publishableKey, {
    auth: {
      storageKey: binding(shop),
      persistSession: false,
      detectSessionInUrl: !!options.callback,
      autoRefreshToken: true,
    },
    global: {
      fetch: async (input, init) => {
        const parent = options.signal
        if (!parent) return fetch(input, init)
        const controller = new AbortController()
        const abort = () => controller.abort()
        if (parent.aborted || init?.signal?.aborted) abort()
        parent.addEventListener('abort', abort)
        init?.signal?.addEventListener('abort', abort)
        try {
          return await fetch(input, { ...init, signal: controller.signal })
        } finally {
          parent.removeEventListener('abort', abort)
          init?.signal?.removeEventListener('abort', abort)
        }
      },
    },
  })
}
export async function readAccess(client: Client) {
  const { data, error } = await client.rpc('my_access')
  if (error && !error.code) throw new ConnectionError()
  const parsed = access.safeParse(data)
  if (error || !parsed.success)
    throw new Error('Access unavailable. Sign in again or contact the owner.')
  return parsed.data
}
export class ConnectionError extends Error {}
export async function signIn(client: Client, email: string, password: string) {
  const parsed = credentials.safeParse({ email: email.trim(), password })
  if (!parsed.success) throw new Error('Enter your email and password.')
  const { error } = await client.auth.signInWithPassword(parsed.data)
  if (error) throw new Error('Sign-in failed. Check your details and connection.')
  return readAccess(client)
}
export async function endSession(client: Client) {
  await client.auth.stopAutoRefresh()
  await client.auth.signOut({ scope: 'local' })
}
export function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s.charAt(0))
    .join('')
    .toUpperCase()
}
export function timeLabel(clock: string) {
  const [h, m] = clock.split(':')
  return (Number(h) % 12 || 12) + ':' + m + (Number(h) < 12 ? ' AM' : ' PM')
}
