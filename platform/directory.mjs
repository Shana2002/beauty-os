import { z } from 'zod'
import {
  environment,
  projectRef,
  selector,
  shopConfig,
  shopName,
  slug,
} from '../packages/shared/src/shop.ts'

export const originalDevelopmentRef = 'ctrrbykwbsggdpcxbjjb'
export const domain = z
  .string()
  .max(200)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/)
export function settings(env) {
  const stage = environment.parse(env.SHOP_ENV)
  const local = stage === 'local'
  if (local && (env.VERCEL || env.NODE_ENV === 'production')) throw Error('Local only')
  const base = local ? 'localhost' : domain.parse(env.BASE_DOMAIN)
  if (
    !local &&
    (base.endsWith('.vercel.app') ||
      base.endsWith('.localhost') ||
      (env.VERCEL_ENV === 'preview' && stage === 'production'))
  )
    throw Error('Untrusted deployment')
  const alias = env.LEGACY_HOST ? domain.parse(env.LEGACY_HOST) : null
  if (alias && (alias === base || alias.endsWith('.' + base) || alias.startsWith('preview.')))
    throw Error('Invalid alias')
  return { stage, base, alias, legacyId: env.LEGACY_SHOP_ID, local }
}
export function requestHost(raw, { local }) {
  if (typeof raw !== 'string' || !/^[a-zA-Z0-9.-]+(?::\d+)?$/.test(raw)) return ''
  try {
    const url = new URL('https://' + raw)
    if (url.host !== raw.toLowerCase() || (url.port && (!local || url.port !== '5173'))) return ''
    return url.hostname
  } catch {
    return ''
  }
}
export function directory(input, cfg) {
  const rows = z
    .array(
      z.object({
        host: z.string(),
        code: selector,
        status: z.enum(['active', 'disabled']),
        config: shopConfig,
      }),
    )
    .parse(input)
  for (const { host, config: s } of rows) {
    if (
      s.environment !== cfg.stage ||
      host !== s.slug + '.' + cfg.base ||
      (!cfg.local && s.projectRef === originalDevelopmentRef && cfg.stage !== 'development')
    )
      throw Error('Wrong directory')
  }
  for (const field of [
    'slug',
    'shopId',
    'projectRef',
    'supabaseUrl',
    'publishableKey',
    'code',
    'host',
  ]) {
    if (new Set(rows.map((r) => r.config[field] ?? r[field])).size !== rows.length)
      throw Error('Duplicate assignment')
  }
  return rows
}
export function fixtures() {
  return ['flash', 'neshe'].map((slug, i) => {
    const projectRef = (i ? 'b' : 'a').repeat(20)
    return {
      host: slug + '.localhost',
      code: slug.toUpperCase() + '-DEMO',
      status: 'active',
      config: {
        environment: 'local',
        legacy: false,
        slug,
        shopId: 'shop_' + slug,
        displayName: i ? 'Neshe Salon' : 'Flash Salon',
        projectRef,
        supabaseUrl: 'http://127.0.0.1:' + (i ? 55321 : 54321),
        publishableKey: 'sb_publishable_fixture_only_' + slug,
        configVersion: 1,
        branding: {
          logoUrl: null,
          accentColor: i ? '#3d6050' : '#633d50',
          receiptFooter: 'Thank you for visiting ' + (i ? 'Neshe' : 'Flash') + '.',
        },
      },
    }
  })
}
export function intent(input, cfg) {
  const info = z
    .strictObject({
      action: z.enum(['create', 'adopt', 'fresh']),
      environment,
      slug,
      name: shopName,
      region: z.enum(['ap-south-1', 'ap-southeast-1', 'us-east-1', 'eu-west-1', 'eu-central-1']),
      owner: z.email().max(254).toLowerCase(),
      host: z.string(),
      projectRef: projectRef.optional(),
      supabaseUrl: z.string().optional(),
      publishableKey: shopConfig.shape.publishableKey.optional(),
    })
    .parse(input)
  if (
    info.environment !== cfg.stage ||
    info.host !== info.slug + '.' + cfg.base ||
    (info.action !== 'create') !== !!info.projectRef ||
    ((info.action === 'fresh' ||
      info.supabaseUrl !== undefined ||
      info.publishableKey !== undefined) &&
      (info.action === 'create' ||
        !info.publishableKey ||
        info.supabaseUrl !== 'https://' + info.projectRef + '.supabase.co'))
  )
    throw Error('Invalid request')
  if (info.projectRef === originalDevelopmentRef && cfg.stage !== 'development' && !cfg.local)
    throw Error('Development only')
  return info
}
export function plan(info) {
  return {
    hostname: info.host,
    region: info.region,
    action: info.action,
    environment: info.environment,
    cost:
      info.action === 'create'
        ? 'One new Supabase project. Compute, storage and network charges may apply.'
        : info.action === 'fresh'
          ? 'Install BeautyOS on this empty project and invite the owner after approval. No new project will be created.'
          : 'Use an existing verified project in place. No new compute.',
  }
}
