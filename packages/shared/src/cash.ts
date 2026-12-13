import { z } from 'zod'
import type { Client } from './index.ts'

const movements = z.object({
  payments: z.int(),
  expenses: z.int(),
  reversals: z.int(),
  refunds: z.int(),
  deposits: z.int(),
})
const session = z.object({
  id: z.uuid(),
  business_date: z.string(),
  opened_by: z.string(),
  opened_at: z.string(),
  opening_cents: z.int().nonnegative(),
  expected_cents: z.int(),
  revision: z.int(),
  counting: z.boolean(),
  closed_at: z.string().nullable(),
  closed_by: z.string().nullable(),
  accepted_cents: z.int().nonnegative().nullable(),
  moves: movements,
  count: z
    .object({
      id: z.uuid(),
      actor: z.string(),
      attempt: z.int().positive(),
      counted_cents: z.int().nonnegative(),
      explanation: z.string().nullable(),
      submitted_at: z.string(),
    })
    .nullable(),
})
export type DrawerSession = z.infer<typeof session>
export const drawerStatus = z.object({
  opening_key: z.uuid(),
  previous_close_cents: z.int().nonnegative().nullable(),
  closed_today: z.boolean(),
  session: session.nullable(),
})
export type Drawer = z.infer<typeof drawerStatus>
export async function loadDrawer(client: Client) {
  const { data, error } = await client.rpc('drawer_status')
  if (error) throw error
  return drawerStatus.parse(data)
}

export const cashOverview = z.object({
  day: z.string(),
  today: z.string(),
  session: session.nullable(),
  previous_close_cents: z.int().nullable(),
  in_transit_cents: z.int(),
  bank: movements.extend({ opening: z.int().nullable(), balance: z.int().nullable() }),
  deposits: z.array(
    z.object({
      id: z.uuid(),
      slip: z.string(),
      amount_cents: z.int().positive(),
      dispatched_at: z.string(),
      sender: z.string(),
      confirmed_at: z.string().nullable(),
      reviewer: z.string().nullable(),
      bank_entry: z.string().nullable(),
    }),
  ),
})
export type CashOverview = z.infer<typeof cashOverview>
export function movementRows(m: z.infer<typeof movements>, bank = false): [string, number][] {
  const rows: [string, number][] = [
    [bank ? 'Verified transfers' : 'Cash payments', m.payments],
    [bank ? 'Expenses paid by bank' : 'Expenses paid in cash', m.expenses],
  ]
  if (m.reversals) rows.push(['Expense reversals', m.reversals])
  if (m.refunds) rows.push([bank ? 'Bank refunds' : 'Cash refunds', m.refunds])
  rows.push([bank ? 'Confirmed deposits' : 'Sent to bank', m.deposits])
  return rows
}
export function countReview(d: DrawerSession) {
  if (!d.count) return null
  const difference = d.count.counted_cents - d.expected_cents
  return {
    difference,
    needsRecount: difference !== 0 && (d.count.attempt < 2 || !d.count.explanation?.trim()),
  }
}

export type CashCommand =
  | {
      op: 'count_drawer'
      payload: {
        session_id: string
        revision: number
        action: 'start' | 'resume' | 'submit'
        counted_cents?: number
        explanation?: string
      }
    }
  | {
      op: 'close_drawer'
      payload: { session_id: string; count_id: string; approve_variance: boolean }
    }
  | { op: 'dispatch_deposit'; payload: { session_id: string; amount_cents: number; slip: string } }
  | {
      op: 'confirm_deposit'
      payload: { deposit_id: string; amount_cents: number; bank_entry: string }
    }
  | { op: 'set_bank_opening'; payload: { amount_cents: number } }
export type CashRequest = CashCommand & { key: string }
export class CashRejected extends Error {}
// A retry must use the original payload and key, including the observed count or revision.
export async function postCash(client: Client, request: CashRequest) {
  const result = await client
    .rpc(request.op, { request_key: request.key, payload: request.payload })
    .abortSignal(AbortSignal.timeout(15000))
  if (result.error) {
    if (result.error.code === 'P0001') throw new CashRejected(result.error.message)
    if (['22023', '23514', '42501', '55000', '23505', '40001'].includes(result.error.code))
      throw new CashRejected('Check your access and refresh the drawer before retrying.')
    throw result.error
  }
  if (!result.data) throw new Error('Missing confirmation')
  return result.data
}
