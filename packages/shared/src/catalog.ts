import { z } from 'zod'
import type { Client } from './index.ts'

export function parseLkr(text: string): number | null {
  const input = text.trim()
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(input)) return null
  const [whole, frac = ''] = input.replaceAll(',', '').split('.')
  const cents = Number(whole + frac.padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

const base = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9][A-Z0-9._-]{0,39}$/,
      'Use letters, numbers, periods, underscores or hyphens in the code.',
    ),
  name: z.string().trim().min(1).max(100),
  category: z.string().trim().min(1).max(70),
  price_cents: z.int().min(0).max(99999999999),
  quick_pick: z.boolean().default(true),
})
const units = z.int().min(0).max(2147483647)
export const itemData = z.discriminatedUnion('kind', [
  base.extend({
    kind: z.literal('service'),
    duration_min: z.int().min(1).max(1440),
    low_stock: z.null().default(null),
  }),
  base.extend({
    kind: z.literal('product'),
    duration_min: z.null().default(null),
    low_stock: units.default(0),
  }),
])
export const importRows = z
  .array(itemData)
  .min(1)
  .max(500)
  .refine(
    (rows) => new Set(rows.map((r) => r.code)).size === rows.length,
    'Each row needs a unique code.',
  )
export const sampleCatalog = importRows.parse([
  {
    code: 'SVC-WASH',
    kind: 'service',
    name: 'Wash & blow-dry',
    category: 'Cuts & styling',
    duration_min: 30,
    price_cents: 180000,
  },
  {
    code: 'PRD-OIL',
    kind: 'product',
    name: 'FLASH Hair Oil',
    category: 'Hair care',
    low_stock: 3,
    price_cents: 180000,
  },
])
const item = itemData.and(
  z.object({
    id: z.uuid(),
    revision: z.int().positive(),
    active: z.boolean(),
    units: units.nullable(),
  }),
)
export type CatalogItem = z.infer<typeof item>
export const catalogSnapshot = z.object({
  items: z.array(item),
  providers: z.array(z.object({ id: z.uuid(), name: z.string() })),
})
export type Catalog = z.infer<typeof catalogSnapshot>
export const stockHistory = z.array(
  z.object({
    id: z.uuid(),
    posted_at: z.string(),
    kind: z.enum(['opening', 'receipt', 'adjustment', 'sale']),
    units: z.int(),
    reason: z.string().nullable(),
    employee: z.string(),
  }),
)
export const drawerStatus = z.object({
  opening_key: z.uuid(),
  previous_close_cents: z.int().nonnegative().nullable(),
  session: z
    .object({
      id: z.uuid(),
      business_date: z.string(),
      opened_by: z.string(),
      opened_at: z.string(),
      opening_cents: z.int().nonnegative(),
      expected_cents: z.int(),
    })
    .nullable(),
})
export type Drawer = z.infer<typeof drawerStatus>
export async function loadCatalog(client: Client) {
  const { data, error } = await client.rpc('catalog_snapshot')
  if (error) throw error
  return catalogSnapshot.parse(data)
}
export async function loadDrawer(client: Client) {
  const { data, error } = await client.rpc('drawer_status')
  if (error) throw error
  return drawerStatus.parse(data)
}

export function findItems(items: CatalogItem[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return items.filter((i) =>
    terms.every((word) => (i.name + ' ' + i.code + ' ' + i.category).toLowerCase().includes(word)),
  )
}

// A walk-in exists only in memory. Retain the quoted price, flag any catalog
// changes on refresh, and never reserve units by editing the draft.
export type DraftLine = {
  item: CatalogItem
  quantity: number
  provider: string | null
  adjustment?: { cents: number; reason: string }
}
export function unitPrice(line: DraftLine) {
  return line.adjustment?.cents ?? line.item.price_cents
}
export function adjustPrice(line: DraftLine, price: string, reason: string): DraftLine {
  const cents = parseLkr(price)
  if (cents === null || cents > 99999999999) throw Error('Enter a valid unit price.')
  if (cents === line.item.price_cents) return { ...line, adjustment: undefined }
  if (!reason.trim() || reason.trim().length > 300)
    throw Error('Give a reason for the price change.')
  return { ...line, adjustment: { cents, reason: reason.trim() } }
}
export function addItem(lines: DraftLine[], item: CatalogItem, provider: string): DraftLine[] {
  if (!item.active) return lines
  if (item.kind === 'service') return provider ? [...lines, { item, quantity: 1, provider }] : lines
  if (!item.units) return lines
  const found = lines.find((line) => line.item.id === item.id)
  if (!found) return [...lines, { item, quantity: 1, provider: null }]
  if (found.quantity >= item.units) return lines
  return lines.map((l) => (l === found ? { ...l, quantity: l.quantity + 1 } : l))
}
export function lineIssue(line: DraftLine, catalog: Catalog) {
  const current = catalog.items.find((i) => i.id === line.item.id && i.active)
  if (!current) return 'No longer available. Remove this item.'
  if (current.price_cents !== line.item.price_cents) return 'Price changed. Remove and add again.'
  if (current.kind === 'product' && line.quantity > (current.units ?? 0))
    return 'Only ' + (current.units ?? 0) + ' in stock.'
  if (current.kind === 'service' && !catalog.providers.some((p) => p.id === line.provider))
    return 'Choose an available provider.'
  return null
}
export function draftTotal(lines: DraftLine[]) {
  const total = lines.reduce((sum, line) => sum + unitPrice(line) * line.quantity, 0)
  return Number.isSafeInteger(total) ? total : null
}
