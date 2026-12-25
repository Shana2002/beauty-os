import { randomUUID } from 'node:crypto'

export function latestRelease(state) {
  return Object.values(state.releases)
    .sort((a, b) => (a.attemptAt ?? '').localeCompare(b.attemptAt ?? ''))
    .at(-1)
}

export function enqueue(state, body) {
  const { migration, releaseId } = body
  if (
    !['preview', 'retry', 'resume'].includes(migration) ||
    Object.keys(body).some((key) => !['migration', 'releaseId'].includes(key))
  )
    return
  const release = latestRelease(state)
  if (
    migration !== 'preview' &&
    (!release?.id ||
      release.id !== releaseId ||
      !(migration === 'retry'
        ? release.phase === 'failed'
        : ['running', 'publishing'].includes(release.phase)))
  )
    return
  if (state.migrationRequest && Date.parse(state.migrationRequest.expiresAt) > Date.now()) return
  return (state.migrationRequest = {
    id: randomUUID(),
    action: migration,
    releaseId: migration === 'preview' ? undefined : releaseId,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  })
}

export function claim(state, task, commit, requestId) {
  const request = state.migrationRequest
  const release = latestRelease(state)
  if (
    task === 'retry' &&
    (!release?.id ||
      release.commit !== commit ||
      !['running', 'failed', 'publishing'].includes(release.phase))
  )
    throw Error('Wrong retry revision')
  const match =
    request &&
    (request.action === 'preview' ? 'preview' : 'retry') === task &&
    (task === 'preview' || request.releaseId === release?.id)
  if (
    requestId &&
    (!match || request.id !== requestId || Date.parse(request.expiresAt) <= Date.now())
  )
    throw Error('Stale request')
  if (match) delete state.migrationRequest
  return task === 'retry' ? release : undefined
}

// Optional. Without this server-only integration an operator drains via CI dispatch.
export async function dispatch(env, request) {
  if (!env.MIGRATION_DISPATCH_TOKEN || !env.BEAUTYOS_RELEASE_BRANCH) return false
  try {
    const response = await fetch(
      'https://api.github.com/repos/Shana2002/beauty-os/actions/workflows/ci.yaml/dispatches',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + env.MIGRATION_DISPATCH_TOKEN,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ref: env.BEAUTYOS_RELEASE_BRANCH,
          inputs: {
            stage: env.SHOP_ENV,
            mode: request.action === 'preview' ? 'preview' : 'retry',
            request_id: request.id,
          },
        }),
      },
    )
    return response.ok
  } catch {
    return false
  }
}
