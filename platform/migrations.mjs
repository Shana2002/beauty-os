import { createHash, createPublicKey, verify } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { parse } from 'libpg-query'
import { MigrationError } from './credentials.mjs'

const historical = {
  ...JSON.parse(readFileSync('platform/baseline.json', 'utf8')).migrations,
  '20261224075929_project_binding.sql':
    '146d8f9db825c411127d1d6adf8fe0660ac343c3def32f4c95c62638fc226f50',
}
const sha = (text) => createHash('sha256').update(text).digest('hex')
const files = readdirSync('supabase/migrations', { withFileTypes: true }).sort((a, b) =>
  a.name.localeCompare(b.name),
)
const chain = files.map(({ name }, index) => {
  if (!files[index].isFile() || !/^\d{14}_[a-z0-9_]+\.sql$/.test(name))
    throw Error('Invalid migration file')
  const sql = readFileSync('supabase/migrations/' + name, 'utf8').replaceAll('\r\n', '\n')
  return { name, version: name.slice(0, 14), sql, digest: sha(sql) }
})
export const versions = chain.map((file) => file.version)
export const latest = versions.at(-1)
export const manifest = Object.fromEntries(chain.map((f) => [f.name, f.digest]))
export function immutable(previous, next = manifest) {
  if (
    Object.entries(previous).some(
      ([name, digest], i) => Object.keys(next)[i] !== name || next[name] !== digest,
    )
  )
    throw new MigrationError('modified_history')
}
immutable(historical)
if (new Set(versions).size !== versions.length) throw Error('Duplicate migration version')

// Only a small grammar of additive statements qualifies for unattended deployment.
function simpleColumn(column) {
  const constraints = (column?.constraints ?? []).map((item) => item.Constraint)
  if (
    constraints.some((c) => c.contype === 'CONSTR_NOTNULL') &&
    !constraints.some(
      (c) => c.contype === 'CONSTR_DEFAULT' && c.raw_expr?.A_Const && !c.raw_expr.A_Const.isnull,
    )
  )
    return false
  const names = column?.typeName?.names?.map((n) => n.String.sval) ?? []
  return (
    (names.length === 1 || (names.length === 2 && names[0] === 'pg_catalog')) &&
    [
      'text',
      'bool',
      'int2',
      'int4',
      'int8',
      'date',
      'timestamp',
      'timestamptz',
      'numeric',
      'uuid',
      'jsonb',
    ].includes(names.at(-1)) &&
    !column.typeName.typmods &&
    !column.collClause &&
    !column.typeName.arrayBounds &&
    constraints.every(
      (c) =>
        c.contype === 'CONSTR_NULL' ||
        c.contype === 'CONSTR_NOTNULL' ||
        (c.contype === 'CONSTR_DEFAULT' && c.raw_expr?.A_Const),
    )
  )
}
export async function risk(sql) {
  let parsed
  try {
    parsed = await parse(sql)
  } catch {
    throw new MigrationError('invalid_sql')
  }
  if (!parsed.stmts.length) throw new MigrationError('invalid_sql')
  const tables = new Set()
  const key = (relation) => JSON.stringify([relation.schemaname, relation.relname])
  let review = false
  for (const { stmt } of parsed.stmts) {
    const { AlterTableStmt: alter, IndexStmt: index, TransactionStmt: tx } = stmt
    if (tx && ['TRANS_STMT_BEGIN', 'TRANS_STMT_COMMIT'].includes(tx.kind)) {
      if (tables.size) throw new MigrationError('rls_required')
      continue
    }
    if (stmt.CreateStmt) {
      const table = stmt.CreateStmt.relation
      if (!['salon', 'public'].includes(table.schemaname)) throw new MigrationError('unsafe_sql')
      tables.add(key(table))
    }
    if (alter) {
      for (const { AlterTableCmd: c } of alter.cmds) {
        if (c.subtype === 'AT_EnableRowSecurity') tables.delete(key(alter.relation))
        if (
          ![
            'AT_AddColumn',
            'AT_AddConstraint',
            'AT_ValidateConstraint',
            'AT_EnableRowSecurity',
            'AT_ForceRowSecurity',
            'AT_ColumnDefault',
            'AT_SetNotNull',
          ].includes(c.subtype)
        )
          throw new MigrationError('unsafe_sql')
        if (
          alter.relation.schemaname !== 'salon' ||
          alter.missing_ok ||
          c.missing_ok ||
          c.subtype !== 'AT_AddColumn' ||
          !simpleColumn(c.def.ColumnDef)
        )
          review = true
      }
      continue
    }
    if (
      index &&
      index.relation.schemaname === 'salon' &&
      !index.if_not_exists &&
      !index.unique &&
      !index.whereClause &&
      index.accessMethod === 'btree' &&
      !index.options &&
      index.indexParams.every((p) => p.IndexElem.name && !p.IndexElem.opclass)
    )
      continue
    // Explicitly reviewed schema expansions only. No top-level DML, dynamic DO, DROP, COPY or resets.
    if (
      ![
        'IndexStmt',
        'CreateStmt',
        'CreateFunctionStmt',
        'CreatePolicyStmt',
        'ViewStmt',
        'CreateTrigStmt',
        'CreateEnumStmt',
        'AlterEnumStmt',
        'GrantStmt',
        'CommentStmt',
        'CreateSeqStmt',
      ].includes(Object.keys(stmt)[0])
    )
      throw new MigrationError('unsafe_sql')
    review = true
  }
  if (tables.size) throw new MigrationError('rls_required')
  return review
}
export async function reviewedVersions(pending) {
  const result = []
  for (const file of chain) {
    if (!pending.includes(file.version) || historical[file.name]) continue
    file.review ??= await risk(file.sql)
    if (file.review) result.push(file.version)
  }
  return result
}

// A separate recovery operator signs the evidence after verifying an encrypted restore.
export function verifyBackup(env, ref, stage, from, now = Date.now()) {
  try {
    const { evidence, signature } = JSON.parse(env.MIGRATION_APPROVALS)[ref]
    const key = createPublicKey({
      key: Buffer.from(env.BACKUP_PUBLIC_KEY, 'base64'),
      type: 'spki',
      format: 'der',
    })
    const created = Date.parse(evidence.backedUpAt)
    const tested = Date.parse(evidence.restoreVerifiedAt)
    if (
      key.asymmetricKeyType === 'ed25519' &&
      verify(null, Buffer.from(JSON.stringify(evidence)), key, Buffer.from(signature, 'base64')) &&
      evidence.environment === stage &&
      evidence.projectRef === ref &&
      evidence.commit === env.GITHUB_SHA &&
      /^[a-f0-9]{40}$/.test(evidence.commit) &&
      evidence.from === from &&
      evidence.target === latest &&
      evidence.reviewed === true &&
      /^[a-f0-9]{64}$/.test(evidence.archiveSha256) &&
      now - created <= 86400000 &&
      created <= tested &&
      tested <= now
    )
      return
  } catch {
    /* Keep secrets and parser diagnostics out of all reports. */
  }
  throw new MigrationError('backup_review_required')
}

export async function safeguard(env, ref, stage, applied, pending) {
  const review = await reviewedVersions(pending)
  if (review.length && applied.length) verifyBackup(env, ref, stage, applied.at(-1))
  if (
    review.length &&
    !applied.length &&
    (!env.GITHUB_SHA || env.FRESH_SCHEMA_APPROVAL !== env.GITHUB_SHA)
  )
    throw new MigrationError('schema_review_required')
  return review
}

if (import.meta.main)
  console.log(JSON.stringify({ latest, review: await reviewedVersions(versions) }))
