import { settings } from '../platform/directory.mjs'
import { apiOrigin } from '../packages/shared/src/shop.ts'
export function checkProduction(env, target = 'production') {
  if (!['production', 'staging', 'development'].includes(target)) throw Error('Unknown deployment')
  const cfg = settings(env)
  if (
    cfg.stage !== target ||
    env.VITE_ENVIRONMENT !== target ||
    !env.GLOBAL_CONFIG ||
    env.GLOBAL_CONFIG === '[SENSITIVE]' ||
    !env.OPS_REDIS_URL ||
    !env.OPS_REDIS_TOKEN ||
    !!cfg.alias !== !!cfg.legacyId ||
    !!cfg.alias !== !!env.LEGACY_PROJECT_REF ||
    !/^https:\/\/[a-z0-9-]+\.upstash\.io$/.test(env.OPS_REDIS_URL) ||
    !env.GLOBAL_CONFIG.startsWith('https://') ||
    (env.OPERATOR_SHA256 && !/^[a-f0-9]{64}$/.test(env.OPERATOR_SHA256))
  )
    throw Error('Invalid routing settings')
  for (const key of Object.keys(env))
    if (
      /^(VITE_|EXPO_PUBLIC_)/.test(key) &&
      !['VITE_ENVIRONMENT', 'EXPO_PUBLIC_ENVIRONMENT', 'EXPO_PUBLIC_API_ORIGIN'].includes(key)
    )
      throw Error('Unexpected public setting')
}
export function checkMobile(env, stage) {
  if (stage !== env.EXPO_PUBLIC_ENVIRONMENT || stage === 'local')
    throw Error('Wrong mobile environment')
  apiOrigin(env.EXPO_PUBLIC_API_ORIGIN, stage)
  if (
    Object.keys(env).some(
      (k) =>
        k.startsWith('EXPO_PUBLIC_') &&
        !['EXPO_PUBLIC_ENVIRONMENT', 'EXPO_PUBLIC_API_ORIGIN'].includes(k),
    )
  )
    throw Error('Unexpected public setting')
}
if (import.meta.main) checkProduction(process.env, process.env.ADMIN_DEPLOYMENT_TARGET)
