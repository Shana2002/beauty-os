import { requireValue } from './store.mjs'
import { command, request } from './providers.mjs'
import { validateShop, apiOrigin } from '../packages/shared/src/shop.ts'
export function delivery(env, cfg) {
  const get = (k) => requireValue(env, k)
  const production = cfg.stage === 'production'
  const channel = production ? 'production' : 'preview'
  const vercel = (...args) =>
    command('vercel', [...args, '--token=' + get('VERCEL_TOKEN')], {
      VERCEL_ORG_ID: get('VERCEL_ORG_ID'),
      VERCEL_PROJECT_ID: get('VERCEL_PROJECT_ID'),
      VERCEL_TELEMETRY_DISABLED: '1',
    })
  function mobileEnv() {
    return {
      EXPO_PUBLIC_ENVIRONMENT: cfg.stage,
      EXPO_PUBLIC_API_ORIGIN: apiOrigin('https://api.' + cfg.base, cfg.stage),
      EAS_PROJECT_ID: get('EAS_PROJECT_ID'),
      BEAUTYOS_IOS_BUNDLE_ID: get('BEAUTYOS_IOS_BUNDLE_ID'),
      EXPO_NO_DOTENV: '1',
    }
  }
  const deployment = async (host) =>
    request(
      'https://api.vercel.com/v4/aliases/' +
        host +
        '?teamId=' +
        encodeURIComponent(get('VERCEL_ORG_ID')),
      get('VERCEL_TOKEN'),
    )
  return {
    async deploy(commit) {
      const before = await deployment('api.' + cfg.base)
      if (
        before.projectId !== get('VERCEL_PROJECT_ID') ||
        !/^dpl_[a-zA-Z0-9]+$/.test(before.deploymentId)
      )
        throw Error('Cannot identify previous deployment')
      const url = vercel(
        'deploy',
        '--yes',
        ...(production ? ['--prod', '--skip-domain'] : ['--environment', 'staging']),
        '--meta',
        'beautyosCommit=' + commit,
        '--env',
        'BEAUTYOS_COMMIT=' + commit,
        '--build-env',
        'ADMIN_DEPLOYMENT_TARGET=' + cfg.stage,
      )
      if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(url)) throw Error('Unverified deployment URL')
      return { url, previous: before.deploymentId }
    },
    async promote(url) {
      if (production) vercel('promote', url, '--yes')
    },
    async smoke(rows, commit) {
      for (const row of rows.slice(0, 2)) {
        const base = 'https://' + row.host
        const r = await fetch(base + '/api/shop-config', {
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(20000),
        })
        if (
          !r.ok ||
          r.headers.get('x-beautyos-commit') !== commit ||
          validateShop(await r.json(), cfg.stage).projectRef !== row.config.projectRef
        )
          throw Error('Alias mismatch')
        const page = await fetch(base, { redirect: 'error', signal: AbortSignal.timeout(20000) })
        if (!page.ok || !(await page.text()).includes('BeautyOS')) throw Error('Web failure')
        const mobile = await fetch('https://api.' + cfg.base + '/api/mobile/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: row.code }),
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
        if (!mobile.ok || validateShop(await mobile.json(), cfg.stage).shopId !== row.config.shopId)
          throw Error('Activation failed')
      }
    },
    async runtime(platform) {
      const result = JSON.parse(
        command(
          'node',
          [
            '../../node_modules/expo-updates/bin/cli.js',
            'runtimeversion:resolve',
            '--platform',
            platform,
          ],
          mobileEnv(),
          'apps/staff',
        ),
      )
      return {
        runtime: result.runtimeVersion,
        installed: env['INSTALLED_' + platform.toUpperCase() + '_RUNTIME'],
      }
    },
    async reconcile(platform, commit) {
      return JSON.parse(env.MOBILE_RECOVERY || '{}')[commit]?.[platform]
    },
    async mobile(platform, route, commit) {
      const args =
        route === 'update'
          ? ['update', '--environment', channel, '--channel', channel]
          : ['build', '--profile', channel, '--freeze-credentials', '--wait']
      const result = JSON.parse(
        command(
          'eas',
          [...args, '--platform', platform, '--message', commit, '--non-interactive', '--json'],
          { ...mobileEnv(), EXPO_TOKEN: get('EXPO_TOKEN') },
          'apps/staff',
        ),
      )
      const entry = Array.isArray(result) ? result[0] : result
      if (route === 'build' && entry?.status !== 'FINISHED') throw Error('Check EAS Build')
      return route === 'build' ? entry.id : (entry.group ?? entry.groupId)
    },
  }
}
