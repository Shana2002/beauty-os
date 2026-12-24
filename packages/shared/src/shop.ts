import { z } from 'zod'

export const environment = z.enum(['local', 'development', 'staging', 'production'])
export type Environment = z.infer<typeof environment>
export const reserved = ['admin', 'www', 'api', 'preview', 'localhost', 'staging', 'development']
export const slug = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/)
  .refine((v) => !reserved.includes(v) && !v.startsWith('xn--'))
export const selector = z
  .string()
  .max(64)
  .transform((s) => s.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{4,12}(?:-[A-Z0-9]{2,12}){1,3}$/))
export const shopName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\x00-\x1f<>]+$/)
export const branding = z.object({
  logoUrl: z.string().max(400).nullable(),
  accentColor: z.string().regex(/^#[\da-fA-F]{6}$/),
  receiptFooter: z
    .string()
    .max(200)
    .regex(/^[^\x00-\x1f<>]*$/)
    .default(''),
})
export const projectRef = z.string().regex(/^[a-z]{20}$/)
export const shopConfig = z
  .object({
    environment,
    legacy: z.boolean().default(false),
    shopId: z.string().regex(/^shop_[a-z0-9]{4,40}$/),
    slug,
    displayName: shopName,
    projectRef,
    supabaseUrl: z.string(),
    publishableKey: z.string().regex(/^sb_publishable_[A-Za-z0-9_-]{10,180}$/),
    configVersion: z.int().positive(),
    branding,
  })
  .refine((s) => {
    const origin = 'https://' + s.projectRef + '.supabase.co'
    const local =
      s.environment === 'local' &&
      /^http:\/\/(127\.0\.0\.1|10\.0\.2\.2):(54321|55321)$/.test(s.supabaseUrl)
    if (!local && s.supabaseUrl !== origin) return false
    const { logoUrl } = s.branding
    return (
      logoUrl === null ||
      (logoUrl.startsWith(origin + '/storage/v1/object/public/branding/') &&
        /^[a-zA-Z0-9_-]+\.(png|webp|jpg)$/.test(
          logoUrl.slice((origin + '/storage/v1/object/public/branding/').length),
        ))
    )
  })
export type Shop = z.infer<typeof shopConfig>
export function validateShop(raw: unknown, expected: unknown): Shop {
  const result = shopConfig.safeParse(raw)
  if (!result.success || result.data.environment !== expected)
    throw Error('Invalid shop configuration.')
  return result.data
}
export function binding(s: Shop) {
  return [s.environment, s.shopId, s.projectRef].join('.')
}
export function sameShop(old: Shop, next: Shop) {
  return (
    binding(old) === binding(next) &&
    old.slug === next.slug &&
    old.supabaseUrl === next.supabaseUrl &&
    next.configVersion >= old.configVersion
  )
}
export function apiOrigin(value: string | undefined, stage: unknown) {
  if (!value || !environment.safeParse(stage).success) throw Error('Configure the BeautyOS API.')
  const parsed = new URL(value)
  if (
    value !== parsed.origin ||
    !(stage === 'local'
      ? /^http:\/\/(127\.0\.0\.1|10\.0\.2\.2|api\.localhost):5173$/.test(value)
      : /^https:\/\/api\.[a-z0-9.-]+\.[a-z]{2,}$/.test(value))
  )
    throw Error('Invalid BeautyOS API origin.')
  return parsed.origin
}
export function publicError(status: number) {
  return status === 403
    ? 'Shop disabled. Contact the owner.'
    : status === 404 || status === 400
      ? 'Shop not found. Check the address or code.'
      : status === 429
        ? 'Too many attempts. Wait a minute and retry.'
        : 'Shop directory unavailable. Try again.'
}
