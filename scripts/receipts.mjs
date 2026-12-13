// Server-only. Object names are metadata and never used as filesystem paths.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { createClient } from '@supabase/supabase-js'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const write = (file, bytes) => writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })

async function* files(bucket, prefix = '') {
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await bucket.list(prefix, {
      limit: 100,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    })
    if (error) throw new Error('Receipt listing failed')
    for (const item of data) {
      const path = prefix ? prefix + '/' + item.name : item.name
      if (item.id === null) yield* files(bucket, path)
      else yield path
    }
    if (data.length < 100) return
  }
}

export async function archiveReceipts(bucket, destination) {
  mkdirSync(destination, { mode: 0o700 })
  const entries = []
  const seen = new Set()
  for await (const name of files(bucket)) {
    if (seen.has(name)) throw new Error('Receipt listing changed during copy')
    seen.add(name)
    const { data, error } = await bucket.download(name)
    if (error) throw new Error('Receipt download failed')
    const bytes = Buffer.from(await data.arrayBuffer())
    write(join(destination, entries.length + '.bin'), bytes)
    entries.push({ name, type: data.type, sha256: digest(bytes) })
  }
  // Publish the manifest only after the last object succeeded.
  write(join(destination, 'manifest.json'), JSON.stringify(entries))
  verifyReceipts(destination)
  return entries.length
}

export function verifyReceipts(source, restoreTo) {
  const manifest = readFileSync(join(source, 'manifest.json'))
  const entries = JSON.parse(manifest)
  if (!Array.isArray(entries)) throw new Error('Invalid receipt manifest')
  if (restoreTo) mkdirSync(restoreTo, { mode: 0o700 })
  for (const [index, entry] of entries.entries()) {
    const file = index + '.bin'
    const bytes = readFileSync(join(source, file))
    if (digest(bytes) !== entry.sha256) throw new Error('Receipt checksum mismatch')
    if (restoreTo) write(join(restoreTo, file), bytes)
  }
  if (restoreTo) write(join(restoreTo, 'manifest.json'), manifest)
  return entries
}

if (import.meta.main) {
  const [action, path, dest] = process.argv.slice(2)
  if (!path || !isAbsolute(path))
    throw new Error('Supply an absolute archive path on protected storage')
  if (action === 'copy') {
    const { BACKUP_PROJECT_REF: ref, BACKUP_SERVICE_KEY: key } = process.env
    if (!key || !ref || !/^[a-z0-9]{20}$/.test(ref))
      throw new Error('Missing project ref or backup secret')
    const client = createClient('https://' + ref + '.supabase.co', key, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    console.log('Archived receipts', await archiveReceipts(client.storage.from('receipts'), path))
  } else if (action === 'restore' && dest && isAbsolute(dest)) {
    verifyReceipts(path, dest)
    console.log('Restored and verified receipts', verifyReceipts(dest).length)
  } else
    throw new Error('Expected copy <new archive> or restore <archive> <new isolated directory>')
}
