import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
import { directory, intent } from './directory.mjs'
import { projectRef } from '../packages/shared/src/shop.ts'
export function routing(shops, cfg) {
  return directory(
    shops
      .filter((row) => !['deleted', 'incomplete'].includes(row.status))
      .map(({ config, host, status, code }) => ({
        config,
        host,
        status: status === 'suspended' ? 'disabled' : status,
        code,
      })),
    cfg,
  )
}
export async function provision(state, job, provider, cfg, save) {
  if (job.step === 'complete') return
  let info = intent(job.info, cfg)
  const name = 'beautyos-' + cfg.stage + '-' + job.id
  async function step(key, action) {
    job.step = key
    await save()
    await action()
    if (!job.done.includes(key)) job.done.push(key)
    await save()
  }
  try {
    // Only an explicit approval bound to this queued request may change a legacy manual job.
    if (
      info.action === 'adopt' &&
      info.publishableKey &&
      job.step === 'queued' &&
      !job.done.length &&
      !job.requested &&
      job.ref === info.projectRef &&
      provider.approvedFresh?.(job, true)
    ) {
      info = intent({ ...info, action: 'fresh' }, cfg)
      job.info = info
    }
    await step('project', async () => {
      if (info.action !== 'create' && job.ref !== info.projectRef)
        throw Error('Existing project mismatch')
      if (info.action === 'fresh' && !provider.approvedFresh(job))
        throw Error('Missing fresh project approval')
      if (!job.ref) {
        const matches = await provider.find(name)
        if (matches.length > 1 || (!matches.length && job.requested))
          throw Error('Reconcile creation first')
        if (matches.length === 1) {
          if (!job.requested) throw Error('Unexpected match')
          job.ref = projectRef.parse(matches[0])
        } else {
          await provider.credentials(info)
          job.requested = true
          await save()
          job.ref = projectRef.parse(await provider.create(name, info))
        }
        await save()
      }
      if (
        state.shops.some(
          (row) => row.config.projectRef === job.ref && row.config.shopId !== job.shopId,
        ) ||
        state.jobs.some((j) => j.id !== job.id && j.ref === job.ref)
      )
        throw Error('Duplicate reference')
      const preserved = provider.approvedShopId?.(job)
      if (preserved) {
        if (
          state.shops.some((row) => row.config.shopId === preserved) ||
          state.jobs.some((j) => j !== job && j.shopId === preserved)
        )
          throw Error('Duplicate reference')
        job.shopId = preserved
      }
      const verified = await provider.ready(job)
      if (verified?.organizationSlug) job.organizationSlug = verified.organizationSlug
    })
    await step('schema', async () => {
      job.schema = await provider.schema(job)
    })
    await step('services', async () => {
      await provider.configure(job)
    })
    await step('access', async () => {
      await provider.verify(job)
    })
    if (info.action === 'fresh' && !job.done.includes('invite')) {
      const hold = await provider.launchCheck(job, routing(state.shops, cfg))
      if (hold) {
        job.step = hold
        await save()
        return
      }
    }
    if (info.action !== 'adopt' && !job.done.includes('invite')) {
      await step('invite', async () => {
        const invited = await provider.owner(job)
        if (invited) return
        if (job.inviting) throw Error('Verify owner invite delivery')
        job.inviting = true
        await save()
        await provider.invite(job)
      })
    }
    await step('publish', async () => {
      job.code ??=
        randomBytes(5).toString('hex').toUpperCase() +
        '-' +
        randomBytes(5).toString('hex').toUpperCase()
      await save()
      const shop = {
        code: job.code,
        host: info.host,
        status: 'active',
        schema: job.schema,
        fingerprint: job.fingerprint,
        structure: job.structure,
        region: info.region,
        organizationSlug: job.organizationSlug,
        lastRelease: provider.commit,
        capabilities: ['checkout', 'receipts', 'invite-employee'],
        config: {
          shopId: job.shopId,
          slug: info.slug,
          environment: info.environment,
          displayName: info.name,
          configVersion: 1,
          projectRef: job.ref,
          supabaseUrl: 'https://' + job.ref + '.supabase.co',
          publishableKey: await provider.publishable(job.ref, info.publishableKey),
          branding: { accentColor: '#633D50', logoUrl: null, receiptFooter: '' },
        },
      }
      const next = [...state.shops.filter((s) => s.config.shopId !== job.shopId), shop]
      const qr = await QRCode.toDataURL(job.code, { margin: 3, width: 280 })
      await provider.publish(routing(next, cfg))
      state.shops = next
      job.qr = qr
      job.step = 'complete'
      delete job.failed
    })
  } catch (error) {
    const checks = new Set([
      'Missing SHOP_DATABASE_PASSWORDS',
      'Missing database password',
      'Missing invitation settings',
      'Missing fresh project approval',
      'Missing history',
      'Unverified adoption',
      'Review partial installation',
      'Fresh project is not empty',
      'Review existing functions',
      'Review existing Auth configuration',
      'Unexpected Supabase CLI',
      'Missing migrations',
      'Binding mismatch',
      'Access postconditions',
      'Owner mismatch',
      'Invitation failed',
      'Provider rejected operation',
      'Review existing redirects',
      'Missing invite credential',
      'Anonymous access gate',
      'Routing drift',
      'Routing mismatch',
      'Key drift',
      'Invalid ID',
      'Missing GLOBAL_CONFIG_ID',
      'Missing VERCEL_ORG_ID',
      'Wrong organization or region',
      'Missing publishable key',
      'Verify owner invite delivery',
      'Fresh project drift',
      'Verify existing owner',
      'Baseline mismatch',
      'fetch failed',
      'supabase failed',
    ])
    if (checks.has(error?.message)) console.error('Onboarding check:', error.message)
    job.failed = job.step
    await save()
    throw Error('Shop setup stopped at ' + job.failed)
  }
}
