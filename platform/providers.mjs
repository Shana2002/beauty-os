import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { checkHistory } from './release.mjs'
import { directory } from './directory.mjs'
import { requireValue } from './store.mjs'
import { projectRef } from '../packages/shared/src/shop.ts'
export const versions = readdirSync('supabase/migrations')
  .filter((p) => p.endsWith('.sql'))
  .sort()
  .map((p) => p.slice(0, 14))
if (new Set(versions).size !== versions.length || versions.some((v) => !/^\d{14}$/.test(v)))
  throw Error('Invalid migration names')
export const latest = versions.at(-1)
export function command(tool, args, values = {}, cwd = '.') {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(PATH|HOME|USERPROFILE|SYSTEMROOT|TMP|TEMP|LANG|CI|RUNNER_TEMP)$/i.test(k),
    ),
  )
  try {
    return execFileSync(tool, args, {
      cwd,
      env: { ...env, DO_NOT_TRACK: '1', EXPO_NO_TELEMETRY: '1', ...values },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    }).trim()
  } catch (error) {
    if (tool === 'supabase') {
      // Never forward CLI output, commands, connection details or error objects.
      const detail = String(error?.stderr ?? '') + ' ' + String(error?.stdout ?? '')
      const reason =
        [
          [/unknown (flag|command|option)|unrecognized option/i, 'option'],
          [
            /permission denied|forbidden|unauthorized|not authorized|insufficient|privilege|status (401|403)/i,
            'permissions',
          ],
          [/password|SASL|authentication failed/i, 'login'],
          [/timeout|timed out|connection refused|connect to|network is unreachable/i, 'connection'],
          [/does not exist|not found|no such file/i, 'missing object'],
          [/already exists|duplicate key/i, 'conflict'],
          [/syntax error/i, 'syntax'],
          [/migration/i, 'migration'],
        ].find(([pattern]) => pattern.test(detail))?.[1] ?? 'other'
      const part = ['db', 'secrets', 'functions', '--version'].includes(args[0]) ? args[0] : 'other'
      console.error('Supabase CLI:', part, args.includes('--dry-run') ? 'preview' : 'run', reason)
    }
    throw Error(tool + ' failed')
  }
}
export async function request(url, token, method = 'GET', data) {
  const response = await fetch(url, {
    method,
    body: JSON.stringify(data),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(60000),
    redirect: 'error',
  })
  if (!response.ok) {
    const path = new URL(url).pathname
    const scope =
      [
        '/database/query/read-only',
        '/database/query',
        '/api-keys',
        '/functions',
        '/config/auth',
        '/items',
        '/health',
      ].find((p) => path.endsWith(p)) ?? 'other'
    console.error('Worker provider:', scope, method, response.status)
    throw Error('Provider rejected operation')
  }
  const raw = await response.text()
  return raw ? JSON.parse(raw) : null
}
export function invitationSmtp(env, stage, { slug, action }) {
  const overrides = JSON.parse(env.SHOP_SMTP || '{}')
  const hasOverride = Object.hasOwn(overrides, slug)
  let smtp = hasOverride ? overrides[slug] : undefined
  if (action !== 'create' && action !== 'fresh') return smtp

  if (!hasOverride && stage === 'staging' && env.STAGING_SMTP_CONFIG) {
    const defaults = JSON.parse(env.STAGING_SMTP_CONFIG)
    smtp = { ...defaults, password: env.STAGING_SMTP_PASSWORD }
  }
  if (!smtp?.host || !smtp.port || !smtp.user || !smtp.sender || !smtp.password)
    throw Error('Missing invitation settings')
  return smtp
}
export function providers(env, cfg) {
  const get = (key) => requireValue(env, key)
  const token = get('SUPABASE_ACCESS_TOKEN')
  const org = get('SUPABASE_ORG')
  const management = (path, method, data) =>
    request('https://api.supabase.com/v1/' + path, token, method, data)
  const api = (ref, path = '', method, data) =>
    management('projects/' + projectRef.parse(ref) + path, method, data)
  const sql = (ref, query, write = false) =>
    api(ref, '/database/query' + (write ? '' : '/read-only'), 'POST', { query })
  const history = async (ref) => {
    const [row] = await sql(
      ref,
      "select to_regclass('supabase_migrations.schema_migrations') is not null as present, to_regnamespace('salon') is not null as existing",
    )
    if (!row.present) {
      if (row.existing) throw Error('Missing history')
      return []
    }
    return (
      await sql(ref, 'select version from supabase_migrations.schema_migrations order by version')
    ).map((r) => r.version)
  }
  const inspect = async (ref) => (await sql(ref, readFileSync('platform/inventory.sql', 'utf8')))[0]
  const access = async (ref) => {
    const report = await inspect(ref)
    if (
      Number(report.exposed) !== 0 ||
      Number(report.allowed) !== 4 ||
      Number(report.policies) !== 2 ||
      !report.private_receipts
    )
      throw Error('Access postconditions')
    return report.fingerprint
  }
  const credentials = ({ slug, action }) => {
    if (action === 'create' || action === 'fresh') invitationSmtp(env, cfg.stage, { slug, action })
    // Approved blank projects use the scoped token's short-lived database login.
    if (action === 'fresh') return undefined
    const pass = JSON.parse(get('SHOP_DATABASE_PASSWORDS'))[slug]
    if (typeof pass !== 'string' || pass.length < 16) throw Error('Missing database password')
    return pass
  }
  const cli = (ref, info, args) => {
    if (command('supabase', ['--version']) !== '3.6.0') throw Error('Unexpected Supabase CLI')
    const password = credentials(info)
    return command('supabase', [...args, '--remote=' + projectRef.parse(ref), '--yes'], {
      SUPABASE_ACCESS_TOKEN: token,
      ...(password ? { SUPABASE_DB_PASSWORD: password } : {}),
    })
  }
  async function push(ref, info, dry) {
    cli(ref, info, ['db', 'push', '--skip-vault', ...(dry ? ['--dry-run'] : [])])
  }
  async function identity(ref, info) {
    const meta = await api(ref)
    if (
      (meta.ref ?? meta.id) !== ref ||
      (meta.organization_slug ?? meta.organization_id) !== org ||
      (info.region && meta.region !== info.region)
    )
      throw Error('Wrong organization or region')
  }
  function approvedFresh({ id, ref, info }, convert = false) {
    const review = JSON.parse(env.ADOPTION_APPROVALS || '{}')[ref]
    return Boolean(
      review?.mode === 'fresh' &&
      info.projectRef === ref &&
      info.supabaseUrl === 'https://' + ref + '.supabase.co' &&
      info.publishableKey &&
      review.environment === cfg.stage &&
      review.slug === info.slug &&
      review.region === info.region &&
      review.owner === info.owner &&
      (!convert || (id && review.requestId === id)) &&
      (review.requestId === undefined || review.requestId === id),
    )
  }
  async function checkEmpty(ref) {
    const [row] = await sql(
      ref,
      `select to_regnamespace('salon') is null
        and not exists (select from auth.users)
        and not exists (select from storage.objects)
        and not exists (select from storage.buckets)
        and not exists (
          select from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where c.relkind in ('r','p','v','m','S','f')
            and n.nspname !~ '^pg_' and n.nspname not in (
              'information_schema','auth','storage','extensions','vault','supabase_migrations',
              'realtime','_realtime','graphql','graphql_public','supabase_functions','net',
              'cron','pgsodium','pgsodium_masks','pgbouncer','pgmq','pgmq_public'
            )
            and not exists (select from pg_depend d where d.classid = 'pg_class'::regclass
              and d.objid = c.oid and d.deptype = 'e')
        )
        and not exists (
          select from pg_proc p where p.pronamespace = 'public'::regnamespace
            and not exists (select from pg_depend d where d.classid = 'pg_proc'::regclass
              and d.objid = p.oid and d.deptype = 'e')
        ) as clean`,
    )
    if (row?.clean !== true) throw Error('Fresh project is not empty')
    const functions = await api(ref, '/functions')
    if (!Array.isArray(functions) || functions.length) throw Error('Review existing functions')
    const auth = await api(ref, '/config/auth')
    if (auth.uri_allow_list || auth.smtp_host) throw Error('Review existing Auth configuration')
  }
  async function ready({ ref, info }) {
    await identity(ref, info)
    if (info.publishableKey) await publishable(ref, info.publishableKey)
    for (let step = 0; step < 40; step++) {
      const services = await api(ref, '/health?services=auth,db,rest,storage,realtime')
      if (services.length >= 5 && services.every((s) => s.healthy && s.status === 'ACTIVE_HEALTHY'))
        return
      await delay(15000)
    }
    throw Error('Health timeout')
  }
  const keys = (ref) => api(ref, '/api-keys?reveal=true')
  async function publishable(ref, expected) {
    const key = (await keys(ref)).find(
      (k) => k.type === 'publishable' && (expected === undefined || k.api_key === expected),
    )?.api_key
    if (!key?.startsWith('sb_publishable_')) throw Error('Missing publishable key')
    return key
  }
  async function deployEdge(ref, info) {
    const legacy = ref === env.LEGACY_PROJECT_REF && cfg.alias ? 'https://' + cfg.alias : ''
    cli(ref, info, [
      'secrets',
      'set',
      'SHOP_PROJECT_REF=' + ref,
      'ADMIN_ORIGIN=https://' + info.host,
      'LEGACY_ORIGIN=' + legacy,
    ])
    cli(ref, info, ['functions', 'deploy', 'invite-employee', '--use-api'])
  }
  async function verifyBinding(ref, shopId) {
    const rows = await sql(ref, 'select shop_id,project_ref,environment from salon.installation')
    if (
      rows.length !== 1 ||
      rows[0].shop_id !== shopId ||
      rows[0].project_ref !== ref ||
      rows[0].environment !== cfg.stage
    )
      throw Error('Binding mismatch')
  }
  const global = (method, data) =>
    request(
      'https://api.vercel.com/v1/global-config/' +
        encodeURIComponent(get('GLOBAL_CONFIG_ID')) +
        '/items?teamId=' +
        encodeURIComponent(get('VERCEL_ORG_ID')),
      get('GLOBAL_CONFIG_WRITE_TOKEN'),
      method,
      data,
    )
  async function live() {
    const data = await global('GET')
    return directory(data.find((item) => item.key === 'shops')?.value ?? [], cfg)
  }
  async function snapshot(wanted) {
    const sort = (rows) => rows.toSorted((a, b) => a.host.localeCompare(b.host))
    if (JSON.stringify(sort(await live())) !== JSON.stringify(sort(wanted)))
      throw Error('Routing drift')
  }
  return {
    commit: env.GITHUB_SHA,
    history,
    inspect,
    credentials,
    approvedFresh,
    ready,
    publishable,
    snapshot,
    async find(name) {
      const matches = []
      for (let offset = 0; ;) {
        const { projects, pagination } = await management(
          'organizations/' + encodeURIComponent(org) + '/projects?limit=50&offset=' + offset,
        )
        matches.push(...projects.filter((p) => p.name === name).map((p) => p.ref))
        offset += projects.length
        if (offset >= pagination.count) return matches
        if (!projects.length) throw Error('Incomplete organization inventory')
      }
    },
    async create(name, info) {
      const result = await management('projects', 'POST', {
        name,
        organization_slug: org,
        region_selection: { type: 'specific', code: info.region },
        db_pass: credentials(info),
        auth_site_url: 'https://' + info.host,
      })
      return result.ref
    },
    async schema(job) {
      const { ref, info, shopId } = job
      console.info('Setup mode:', info.action)
      credentials(info)
      const applied = await history(ref)
      const pending = checkHistory(versions, applied)
      if (info.action === 'fresh') {
        if (!approvedFresh(job)) throw Error('Missing fresh project approval')
        if (!applied.length && !job.baseline) {
          await checkEmpty(ref)
        } else {
          if (!job.baseline || pending.length) throw Error('Review partial installation')
          await verifyBinding(ref, shopId)
          if ((await access(ref)) !== job.baseline) throw Error('Fresh project drift')
        }
      }
      if (info.action === 'adopt') {
        const review = JSON.parse(get('ADOPTION_APPROVALS'))[ref]
        if (!review || review.mode === 'fresh' || review.slug !== info.slug || !applied.length)
          throw Error('Unverified adoption')
        const [owners] = await sql(
          ref,
          "select count(*) as matching from salon.staff_accounts where role='admin' and email='" +
            info.owner.replaceAll("'", "''") +
            "'",
        )
        if (Number(owners.matching) !== 1) throw Error('Verify existing owner')
        if (!job.baseline) {
          if (
            review.fingerprint !== (await access(ref)) ||
            JSON.stringify(applied) !== JSON.stringify(review.versions)
          )
            throw Error('Baseline mismatch')
        }
      }
      if (!applied.length && info.action !== 'fresh') {
        const [row] = await sql(
          ref,
          "select to_regnamespace('salon') is null and not exists(select from auth.users) and not exists(select from storage.objects) as clean",
        )
        if (!row.clean || info.action !== 'create') throw Error('Not a new project')
      }
      if (pending.length) {
        await push(ref, info, true)
        await push(ref, info, false)
      }
      if (checkHistory(versions, await history(ref)).length) throw Error('Missing migrations')
      if (!/^shop_[a-z0-9]{4,40}$/.test(shopId)) throw Error('Invalid ID')
      await sql(
        ref,
        "insert into salon.installation(shop_id,environment,project_ref) values ('" +
          shopId +
          "','" +
          cfg.stage +
          "','" +
          ref +
          "') on conflict do nothing",
        true,
      )
      await verifyBinding(ref, shopId)
      job.baseline = await access(ref)
      return latest
    },
    async configure({ ref, info }) {
      const site = 'https://' + info.host
      const urls = [site, site + '/welcome']
      if (ref === env.LEGACY_PROJECT_REF && cfg.alias)
        urls.push('https://' + cfg.alias, 'https://' + cfg.alias + '/welcome')
      const prior = await api(ref, '/config/auth')
      if (
        info.action !== 'create' &&
        (prior.uri_allow_list || '').split(',').some((u) => u && !urls.includes(u))
      )
        throw Error('Review existing redirects')
      const smtp = invitationSmtp(env, cfg.stage, info)
      await api(ref, '/config/auth', 'PATCH', {
        ...(smtp
          ? {
              smtp_host: smtp.host,
              smtp_port: String(smtp.port),
              smtp_admin_email: smtp.sender,
              smtp_user: smtp.user,
              smtp_pass: smtp.password,
              smtp_sender_name: info.name,
            }
          : {}),
        mfa_totp_verify_enabled: true,
        mfa_totp_enroll_enabled: true,
        external_anonymous_users_enabled: false,
        external_email_enabled: true,
        mailer_autoconfirm: false,
        password_min_length: Math.max(prior.password_min_length || 0, 12),
        site_url: site,
        uri_allow_list: urls.join(','),
        disable_signup: true,
      })
      await deployEdge(ref, info)
    },
    async launchCheck({ info }, rows) {
      // Never invite an owner to an unverified, redirected or protected site.
      const response = await fetch('https://' + info.host + '/welcome', {
        headers: { Accept: 'text/html' },
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
      }).catch((error) => {
        const reason = ['ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'CERT_HAS_EXPIRED']
        console.info(
          'Welcome check:',
          reason.includes(error?.cause?.code) ? error.cause.code : 'network',
        )
        return null
      })
      if (!response) return 'Awaiting shop domain'
      if (!response.ok || !(await response.text()).includes('BeautyOS')) {
        console.info(
          'Welcome check:',
          response.status,
          response.ok ? 'unrecognized page' : 'blocked',
        )
        return 'Awaiting shop domain'
      }
      if (!env.GLOBAL_CONFIG_WRITE_TOKEN) return 'Awaiting directory access'
      await snapshot(rows)
      return null
    },
    async owner({ ref, info }) {
      const [owner] = await sql(
        ref,
        "select a.email,a.user_id is not null as linked from salon.staff_accounts a where role='admin'",
      )
      if (owner) {
        if (owner.email !== info.owner) throw Error('Owner mismatch')
        return owner.linked
      }
      const bootstrap = readFileSync('supabase/bootstrap.sql', 'utf8').replace(
        'replace-with-owner@example.invalid',
        () => info.owner.replaceAll("'", "''"),
      )
      await sql(ref, bootstrap, true)
      return false
    },
    async invite({ ref, info }) {
      const secret = (await keys(ref)).find((k) => k.type === 'secret')?.api_key
      if (!secret?.startsWith('sb_secret_')) throw Error('Missing invite credential')
      const res = await fetch(
        'https://' +
          ref +
          '.supabase.co/auth/v1/invite?redirect_to=' +
          encodeURIComponent('https://' + info.host + '/welcome'),
        {
          method: 'POST',
          headers: { apikey: secret, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: info.owner }),
          signal: AbortSignal.timeout(30000),
          redirect: 'error',
        },
      )
      if (!res.ok) {
        console.error('Worker provider: invite', res.status)
        throw Error('Invitation failed')
      }
    },
    async publish(rows) {
      const prior = await live()
      for (const old of prior) {
        const next = rows.find((r) => r.config.shopId === old.config.shopId)
        if (
          !next ||
          old.config.projectRef !== next.config.projectRef ||
          old.host !== next.host ||
          old.code !== next.code ||
          old.status !== next.status ||
          next.config.configVersion < old.config.configVersion ||
          (old.config.configVersion === next.config.configVersion &&
            JSON.stringify(old) !== JSON.stringify(next))
        )
          throw Error('Routing mismatch')
      }
      await global('PATCH', { items: [{ operation: 'upsert', key: 'shops', value: rows }] })
      await snapshot(rows)
    },
    async plan(row, interrupted) {
      const { config: s } = row
      credentials(s)
      await identity(s.projectRef, s)
      await verifyBinding(s.projectRef, s.shopId)
      const applied = await history(s.projectRef)
      const changed =
        row.schema !== applied.at(-1) || row.fingerprint !== (await access(s.projectRef))
      if (changed) {
        const approved = JSON.parse(env.RECOVERY_APPROVALS || '{}')[s.projectRef]
        if (!interrupted || !approved || approved !== (await access(s.projectRef)))
          throw Error('Schema drift')
      }
      const pending = checkHistory(versions, applied)
      if (pending.length) await push(s.projectRef, s, true)
      return pending
    },
    async migrate(row) {
      await push(row.config.projectRef, row.config, false)
    },
    async edge(row) {
      await deployEdge(row.config.projectRef, { ...row.config, host: row.host })
    },
    async verify(row) {
      const { projectRef: ref, shopId } = row.config ?? row
      const target = ref ?? row.ref
      await verifyBinding(target, shopId)
      if (checkHistory(versions, await history(target)).length) throw Error('Migration incomplete')
      const fingerprint = await access(target)
      const selected = row.config?.publishableKey ?? row.info?.publishableKey
      const key = await publishable(target, selected)
      if (row.config && row.config.publishableKey !== key) throw Error('Key drift')
      for (const path of ['rest/v1/rpc/my_access', 'functions/v1/invite-employee']) {
        const result = await fetch('https://' + target + '.supabase.co/' + path, {
          method: 'POST',
          headers: { apikey: key, 'Content-Type': 'application/json' },
          body: '{}',
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
        if (![401, 403].includes(result.status)) throw Error('Anonymous access gate')
      }
      row.fingerprint = fingerprint
      return latest
    },
  }
}
