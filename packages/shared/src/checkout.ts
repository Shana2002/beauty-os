import { z } from 'zod'
import type { BillCustomer } from './visits.ts'
import type { Client } from './index.ts'
import { unitPrice, type DraftLine } from './catalog.ts'

export function billVersion(
  lines: DraftLine[],
  session_id: string,
  version: string,
  customer?: BillCustomer,
) {
  return {
    version,
    session_id,
    ...(customer
      ? {
          customer_id: customer.customer_id,
          appointment_id: customer.appointment_id,
          bill_id: customer.bill_id,
        }
      : {}),
    lines: lines.map((line) => ({
      item_id: line.item.id,
      list_cents: line.item.price_cents,
      unit_cents: unitPrice(line),
      reason: line.adjustment?.reason ?? null,
      quantity: line.quantity,
      provider: line.provider,
    })),
  }
}

export function adjustmentAmount(lines: DraftLine[]) {
  return lines.reduce((sum, l) => sum + Math.abs(unitPrice(l) - l.item.price_cents) * l.quantity, 0)
}

const line = z.object({
  name: z.string(),
  quantity: z.int(),
  provider_name: z.string().nullable(),
  unit_cents: z.int(),
  list_cents: z.int(),
  reason: z.string().nullable(),
})
const summary = z.object({
  id: z.uuid(),
  cashier: z.string(),
  lines: z.array(line),
  total_cents: z.int(),
  posted_at: z.string(),
})
export const receipt = summary.extend({
  customer: z.string().nullable().optional(),
  number: z.int(),
  tendered_cents: z.int(),
  change_cents: z.int(),
})
export type Receipt = z.infer<typeof receipt>
export const bills = z.array(receipt)
export const approvals = z.array(summary.extend({ approved: z.boolean() }))
export const settings = z.object({
  limit_cents: z.int(),
  today: z.string(),
  categories: z.array(z.object({ id: z.uuid(), name: z.string(), active: z.boolean() })),
})
export const expenseEntry = z.object({
  id: z.uuid(),
  amount_cents: z.int(),
  category: z.string(),
  source: z.enum(['drawer', 'bank']),
  paid_on: z.string(),
  posted_at: z.string().optional(),
  note: z.string().nullable(),
  actor: z.string(),
  evidence: z.string().nullable(),
  reviewed_by: z.string().nullable(),
  reversal_reason: z.string().nullable(),
})
export const expenses = z.array(expenseEntry)
export type Expense = z.infer<typeof expenseEntry>

export type Posting =
  | {
      op: 'issue_invoice'
      key: string
      payload: { bill: ReturnType<typeof billVersion>; tendered_cents: number }
    }
  | {
      op: 'record_expense'
      key: string
      payload: {
        category_id: string
        amount_cents: number
        paid_on: string
        source: 'drawer' | 'bank'
        session_id: string | null
        note: string
        evidence: string | null
      }
    }

export class PostingRejected extends Error {}
export async function post(client: Client, request: Posting, retry: boolean) {
  const { key, op, payload } = request
  if (retry) {
    const prior = await client
      .rpc('posting_result', { request_key: key, operation: op, payload })
      .abortSignal(AbortSignal.timeout(15000))
    if (prior.error) throw prior.error
    if (prior.data) return prior.data
  }
  const response = await client
    .rpc(op, { request_key: key, payload })
    .abortSignal(AbortSignal.timeout(15000))
  if (!response.error) return response.data
  // Only a definitive database rejection permits editing and using a new key.
  if (['22023', '23514', '55000', 'P0001', '42501', '40001'].includes(response.error.code))
    throw new PostingRejected(
      response.error.code === 'P0001'
        ? response.error.message
        : 'Could not post. Check the drawer, details and your access.',
    )
  throw response.error
}
