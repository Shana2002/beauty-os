import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { projectRef } from '../packages/shared/src/shop.ts'

export class MigrationError extends Error {}
const credential = z.strictObject({
  environment: z.enum(['staging', 'production']),
  organizationSlug: z.string().regex(/^[a-z0-9-]{1,80}$/),
  region: z.string().regex(/^[a-z]+(?:-[a-z]+)+-\d+$/),
  accessToken: z.string().regex(/^sbp_fc[A-Za-z0-9_-]{16,500}$/),
  databasePassword: z
    .string()
    .min(16)
    .max(512)
    .regex(/^[^\0\r\n]+$/)
    .optional(),
})

// Only resolve a validated project ref. A replacement provider can fetch from a vault here.
export function environmentCredentials(raw, stage) {
  let records
  try {
    records = JSON.parse(raw || '{}')
    if (
      !records ||
      Array.isArray(records) ||
      typeof records !== 'object' ||
      Object.keys(records).some((key) => !projectRef.safeParse(key).success)
    )
      records = null
  } catch {
    records = null
  }
  return {
    resolve(ref) {
      if (!records || !projectRef.safeParse(ref).success)
        throw new MigrationError('credentials_invalid')
      if (!Object.hasOwn(records, ref)) throw new MigrationError('credentials_missing')
      const parsed = credential.safeParse(records[ref])
      if (!parsed.success || parsed.data.environment !== stage)
        throw new MigrationError('credentials_invalid')
      const value = parsed.data
      if (
        Object.entries(records).some(
          ([other, c]) =>
            other !== ref &&
            (c?.accessToken === value.accessToken ||
              (value.databasePassword && c?.databasePassword === value.databasePassword)),
        )
      )
        throw new MigrationError('credentials_reused')
      return value
    },
  }
}

// No shared link, profile, .env, other project's credentials, or inherited CI secrets.
export async function isolatedCli(ref, auth, args, run = promisify(execFile)) {
  projectRef.parse(ref)
  const dir = await mkdtemp(join(tmpdir(), 'beautyos-'))
  try {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => /^(PATH|SYSTEMROOT|LANG|PATHEXT)$/i.test(key)),
    )
    Object.assign(env, {
      HOME: dir,
      USERPROFILE: dir,
      TMP: dir,
      TEMP: dir,
      TMPDIR: dir,
      CI: '1',
      DO_NOT_TRACK: '1',
    })
    const options = { cwd: dir, env, timeout: 30000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
    if ((await run('supabase', ['--version'], options)).stdout.trim() !== '3.6.0')
      throw new MigrationError('cli_version')
    await mkdir(join(dir, 'supabase'))
    for (const item of ['config.toml', args[0] === 'db' ? 'migrations' : 'functions']) {
      await cp(join('supabase', item), join(dir, 'supabase', item), {
        recursive: true,
        filter: (src, dest) => !/(^|[\\/])\./.test(dest.slice(dir.length)),
      })
    }
    await run('supabase', [...args, '--remote=' + ref, '--workdir', dir, '--yes'], {
      ...options,
      timeout: 600000,
      killSignal: 'SIGKILL',
      env: {
        ...env,
        SUPABASE_ACCESS_TOKEN: auth.accessToken,
        ...(args[0] === 'db' && auth.databasePassword
          ? { SUPABASE_DB_PASSWORD: auth.databasePassword }
          : {}),
      },
    })
  } catch (error) {
    if (error instanceof MigrationError) throw error
    const detail = String(error?.stderr ?? '') + ' ' + String(error?.stdout ?? '')
    throw new MigrationError(
      error.killed
        ? 'cli_timeout'
        : /permission denied|unauthorized|forbidden|insufficient|401|403|authentication failed|invalid password/i.test(
              detail,
            )
          ? 'credentials_denied'
          : 'cli_failed',
    )
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
