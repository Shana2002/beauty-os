import { appendFileSync } from 'node:fs'
import { command } from '../platform/providers.mjs'
import { affected } from '../platform/release.mjs'

export function releaseTasks(env, paths) {
  const push = env.GITHUB_EVENT_NAME === 'push'
  const changes = affected(paths)
  const sqlOnly = changes.database && !changes.edge && !changes.mobile && !changes.web
  const output = { stage: 'skip', production: 'skip', build: !sqlOnly }
  if (
    !['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) ||
    env.GITHUB_REF_TYPE !== 'branch' ||
    !env.BEAUTYOS_RELEASE_BRANCH ||
    env.GITHUB_REF_NAME !== env.BEAUTYOS_RELEASE_BRANCH
  )
    return output

  const mode = push ? 'auto' : env.MODE
  if (
    !push &&
    (!['preview', 'retry', 'release', 'database'].includes(mode) ||
      !['staging', 'production'].includes(env.STAGE))
  )
    throw Error('Invalid dispatch')
  const prod = push || env.STAGE === 'production'
  const full = env.BEAUTYOS_RELEASES
  const database = env.BEAUTYOS_DATABASE_RELEASES
  if (
    ['database', 'preview'].includes(mode) ||
    (mode === 'retry' && full !== 'enabled' && (prod || full !== 'staging'))
  )
    output.build = false
  if (mode === 'preview') {
    output[prod ? 'production' : 'stage'] = 'preview'
    return output
  }
  if (mode === 'retry') {
    if (![full, database].some((value) => value === 'enabled' || (!prod && value === 'staging')))
      throw Error('Retry disabled')
    output.stage = prod ? 'attest' : 'retry'
    if (prod) output.production = 'retry'
    return output
  }
  for (const key of prod ? ['stage', 'production'] : ['stage']) {
    const enabled = (value) => value === 'enabled' || (key === 'stage' && value === 'staging')
    if (enabled(full) && mode !== 'database' && !sqlOnly) output[key] = 'release'
    else if ((enabled(database) || enabled(full)) && (mode === 'database' || changes.database))
      output[key] = 'database'
  }
  if (!push && output[prod ? 'production' : 'stage'] === 'skip') throw Error('Release disabled')
  return output
}

export function changedFiles(base, commit) {
  if (!/^[a-f0-9]{40}$/.test(base) || !/^[a-f0-9]{40}$/.test(commit))
    throw Error('Invalid git base')
  command('git', ['merge-base', '--is-ancestor', base, commit])
  if (
    command('git', [
      'diff',
      '--name-only',
      '--no-renames',
      '--diff-filter=MDT',
      base,
      commit,
      '--',
      'supabase/migrations',
    ])
  )
    throw Error('Existing migrations are immutable')
  const before = command('git', ['ls-tree', '-r', '--name-only', base, '--', 'supabase/migrations'])
    .split('\n')
    .at(-1)
  const paths = command('git', ['diff', '--name-only', '--no-renames', base, commit]).split('\n')
  if (paths.some((p) => p.startsWith('supabase/migrations/') && p <= before))
    throw Error('Append migrations in order')
  return paths
}

if (import.meta.main) {
  const env = process.env
  const base = env.BEFORE
  const paths = base && !/^0+$/.test(base) ? changedFiles(base, env.GITHUB_SHA) : []
  const tasks = releaseTasks(env, paths)
  for (const [key, value] of Object.entries(tasks))
    appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n')
}
