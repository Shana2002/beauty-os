// Run only on the isolated recovery host after an encrypted archive restore and SQL review.
import { createHash, sign } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { verifyBackup, latest } from '../platform/migrations.mjs'

export async function approval(env) {
  const {
    SHOP_ENV,
    PROJECT_REF,
    GITHUB_SHA,
    FROM_VERSION,
    BACKUP_ARCHIVE,
    BACKUP_SIGNING_KEY,
    BACKED_UP_AT,
    RESTORE_VERIFIED_AT,
    CONFIRM_REVIEW,
  } = env
  if (
    !['staging', 'production'].includes(SHOP_ENV) ||
    !/^[a-z]{20}$/.test(PROJECT_REF) ||
    !/^\d{14}$/.test(FROM_VERSION) ||
    CONFIRM_REVIEW !== PROJECT_REF + '@' + GITHUB_SHA
  )
    throw Error('Missing reviewed identity')
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(BACKUP_ARCHIVE)) {
    hash.update(chunk)
    bytes += chunk.length
  }
  if (!bytes) throw Error('Empty archive')
  const evidence = {
    projectRef: PROJECT_REF,
    environment: SHOP_ENV,
    commit: GITHUB_SHA,
    from: FROM_VERSION,
    target: latest,
    archiveSha256: hash.digest('hex'),
    backedUpAt: BACKED_UP_AT,
    restoreVerifiedAt: RESTORE_VERIFIED_AT,
    reviewed: true,
  }
  const signature = sign(
    null,
    Buffer.from(JSON.stringify(evidence)),
    readFileSync(BACKUP_SIGNING_KEY),
  ).toString('base64')
  const result = JSON.stringify({ [PROJECT_REF]: { evidence, signature } })
  verifyBackup({ ...env, MIGRATION_APPROVALS: result }, PROJECT_REF, SHOP_ENV, FROM_VERSION)
  return result
}
if (import.meta.main) {
  try {
    console.log(await approval(process.env))
  } catch {
    console.error('Unable to sign or verify recovery evidence.')
    process.exitCode = 1
  }
}
