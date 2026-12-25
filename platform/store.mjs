import { randomUUID } from 'node:crypto'
export function requireValue(env, name) {
  if (!env[name] || env[name] === '[SENSITIVE]') throw Error('Missing ' + name)
  return env[name]
}
export async function redis(env, ...args) {
  const url = requireValue(env, 'OPS_REDIS_URL')
  if (!/^https:\/\/[a-z0-9-]+\.upstash\.io$/.test(url)) throw Error('Invalid operations store')
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + requireValue(env, 'OPS_REDIS_TOKEN'),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  })
  if (!response.ok) throw Error('Store unavailable')
  const { result, error } = await response.json()
  if (error) throw Error('Store rejected operation')
  return result
}
export function empty() {
  return { shops: [], jobs: [], releases: {} }
}
// The lock persists through worker crashes. Explicit recovery requires verifying that the old worker stopped.
export function store(env, local) {
  const key = 'beautyos:' + env.SHOP_ENV
  const run = (...args) => redis(env, ...args)
  return {
    async read() {
      return local
        ? structuredClone(local)
        : (JSON.parse((await run('GET', key)) ?? 'null') ?? empty())
    },
    async exclusive(fn) {
      const id = randomUUID(),
        lock = key + ':lock'
      if (local ? local.lock : (await run('SET', lock, id, 'NX')) !== 'OK')
        throw Error('Worker busy')
      if (local) local.lock = true
      try {
        const value = await this.read()
        delete value.lock
        let saving = Promise.resolve()
        const save = () =>
          (saving = saving.then(async () => {
            if (local) {
              Object.assign(local, structuredClone(value))
              return
            }
            if (
              (await run(
                'EVAL',
                "if redis.call('get',KEYS[1])==ARGV[1] then redis.call('set',KEYS[2],ARGV[2]); return 1 end return 0",
                2,
                lock,
                key,
                id,
                JSON.stringify(value),
              )) !== 1
            )
              throw Error('Lost lock')
          }))
        const result = await fn(value, save)
        await save()
        return result
      } finally {
        if (local) delete local.lock
        else
          await run(
            'EVAL',
            "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) end",
            1,
            lock,
            id,
          )
      }
    },
  }
}
export function reserve(state, info) {
  const existing = state.jobs.find((j) => j.info.slug === info.slug)
  if (existing) {
    if (JSON.stringify(existing.info) !== JSON.stringify(info)) throw Error('Different request')
    return existing
  }
  if (
    state.shops.some((s) => s.config.slug === info.slug) ||
    (info.projectRef &&
      [...state.shops.map((s) => s.config.projectRef), ...state.jobs.map((j) => j.ref)].includes(
        info.projectRef,
      ))
  )
    throw Error('Already assigned')
  const job = {
    id: randomUUID(),
    info,
    shopId: 'shop_' + randomUUID().replaceAll('-', ''),
    ref: info.projectRef,
    step: 'queued',
    done: [],
  }
  state.jobs.push(job)
  return job
}
export function status(state) {
  return {
    shops: state.shops.map(
      ({ host, config, status, schema, region, lastRelease, capabilities, pendingBrand }) => ({
        displayName: config.displayName,
        branding: config.branding,
        version: config.configVersion,
        pendingBrand,
        host,
        slug: config.slug,
        shopId: config.shopId,
        projectRef: config.projectRef,
        schema,
        region: region ?? state.jobs.find((j) => j.shopId === config.shopId)?.info.region,
        lastRelease,
        status,
        capabilities,
      }),
    ),
    jobs: state.jobs.map(({ id, shopId, info, ref, step, failed, done }) => ({
      id,
      shopId,
      host: info.host,
      name: info.name,
      action: info.action,
      region: info.region,
      done,
      projectRef: ref,
      step,
      failed,
    })),
    releases: Object.values(state.releases)
      .sort((a, b) => (a.attemptAt ?? '').localeCompare(b.attemptAt ?? ''))
      .slice(-5),
    preview: state.preview,
    migrationRequest:
      state.migrationRequest && Date.parse(state.migrationRequest.expiresAt) > Date.now()
        ? { action: state.migrationRequest.action, expiresAt: state.migrationRequest.expiresAt }
        : undefined,
    lastDeployment: Object.values(state.releases)
      .filter((r) => r.phase === 'complete' && r.completedAt)
      .map((r) => r.completedAt)
      .sort()
      .at(-1),
  }
}
