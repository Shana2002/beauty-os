import { z } from 'zod'
import { branding, shopConfig, shopName } from '../packages/shared/src/shop.ts'
import { routing } from './onboard.mjs'

const change = z.strictObject({
  shopId: z.string(),
  version: z.int().positive(),
  displayName: shopName,
  branding: branding.strict(),
})

// The web runtime can only request a revision. It never receives the directory write token.
export function requestBrand(state, input) {
  const result = change.safeParse(input)
  if (!result.success) return 400
  const { shopId, version, displayName, branding } = result.data
  const row = state.shops.find((r) => r.config.shopId === shopId)
  if (!row) return 404
  if (row.pendingBrand || row.config.configVersion !== version) return 409
  const updated = shopConfig.safeParse({ ...row.config, displayName, branding })
  if (!updated.success) return 400
  row.pendingBrand = { version, displayName, branding }
  return 202
}

export async function publishBrand(state, row, provider, cfg) {
  const { version, displayName, branding } = row.pendingBrand
  if (row.config.configVersion !== version) throw Error('Branding revision changed')
  const config = shopConfig.parse({
    ...row.config,
    displayName,
    branding,
    configVersion: version + 1,
  })
  const revised = state.shops.map((s) => (s === row ? { ...s, config } : s))
  await provider.publish(routing(revised, cfg))
  row.config = config
  delete row.pendingBrand
}

export async function processBrands(state, provider, cfg, save) {
  for (const row of state.shops) {
    if (!row.pendingBrand || row.pendingBrand.failed) continue
    try {
      await publishBrand(state, row, provider, cfg)
    } catch {
      row.pendingBrand.failed = true
      await save()
      throw Error('Branding publication needs review')
    }
    await save()
  }
}
