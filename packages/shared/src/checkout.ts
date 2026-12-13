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
const issuedBill = summary.extend({
  customer: z.string().nullable().optional(),
  number: z.int(),
  lines: z.array(line.extend({ id: z.uuid() })),
  status: z.enum(['pending', 'rejected', 'paid']),
  method: z.enum(['cash', 'bank']),
  paid_at: z.string().nullable(),
  outstanding_cents: z.int(),
  tendered_cents: z.int().nullable(),
  change_cents: z.int().nullable(),
  transfer: z
    .object({
      id: z.uuid(),
      reference: z.string(),
      amount_cents: z.int(),
      reported_at: z.string(),
      rejection: z.string().nullable(),
      reviewer: z.string().nullable(),
      decided_at: z.string().nullable(),
      bank_entry: z.string().nullable(),
    })
    .nullable(),
  credits: z.array(
    z.object({
      id: z.uuid(),
      reason: z.string(),
      amount_cents: z.int(),
      posted_at: z.string(),
      source: z.enum(['drawer', 'bank']).nullable(),
      paid_at: z.string().nullable(),
      lines: z.array(z.object({ line_id: z.uuid(), quantity: z.int(), returned: z.int() })),
    }),
  ),
})
// A client can be updated before its development database. Only accept the old
// shape for confirmed cash bills with both tender and change present.
export const receipt = z.preprocess((value) => {
  if (
    value &&
    typeof value === 'object' &&
    !('status' in value) &&
    'posted_at' in value &&
    'tendered_cents' in value &&
    typeof value.tendered_cents === 'number' &&
    'change_cents' in value &&
    typeof value.change_cents === 'number' &&
    !('transfer' in value)
  ) {
    return {
      ...value,
      status: 'paid',
      method: 'cash',
      paid_at: value.posted_at,
      outstanding_cents: 0,
      transfer: null,
      credits: [],
    }
  }
  return value
}, issuedBill)
export type Receipt = z.infer<typeof receipt>
export function paymentStatus(bill: Receipt) {
  if (bill.status === 'pending') return 'Awaiting verification'
  if (bill.status === 'rejected') return 'Transfer rejected'
  if (!bill.credits.length) return 'Paid'
  if (bill.credits.some((c) => !c.source)) return 'Payout due'
  return bill.credits.reduce((sum, c) => sum + c.amount_cents, 0) === bill.total_cents
    ? 'Refunded'
    : 'Partly refunded'
}
export function remainingLines(bill: Receipt) {
  const credits = bill.credits.flatMap((c) => c.lines)
  return bill.lines
    .map((l) => ({
      ...l,
      quantity:
        l.quantity - credits.filter((c) => c.line_id === l.id).reduce((n, c) => n + c.quantity, 0),
    }))
    .filter((l) => l.quantity > 0)
}

export type PaymentInput =
  | { tendered_cents: number }
  | { transfer: { amount_cents: number; reference: string; time: string } }
export function transferInput(
  total: number,
  amount: number | null,
  reference: string,
  time: string,
): PaymentInput | null {
  if (
    amount !== total ||
    !reference.trim() ||
    reference.length > 100 ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    return null
  return { transfer: { amount_cents: amount, reference: reference.trim(), time } }
}
export const bills = z.array(receipt)
export const approvals = z.array(summary.extend({ approved: z.boolean() }))
export const settings = z.object({
  transfers_enabled: z.boolean().default(false),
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
      payload: { bill: ReturnType<typeof billVersion> } & PaymentInput
    }
  | {
      op: 'replace_payment'
      key: string
      payload: { invoice_id: string; transfer_id: string; session_id: string } & PaymentInput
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
