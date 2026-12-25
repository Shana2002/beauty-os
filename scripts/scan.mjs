import { readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
export function scan(text) {
  if (
    /sb_(?:secret|publishable)_[\w-]{8,}|sbp_[a-zA-Z0-9_-]{18,}|SHOP_MIGRATION_CREDENTIALS|SHOP_ONBOARDING_CREDENTIALS|MIGRATION_DISPATCH_TOKEN|postgres(?:ql)?:\/\/\S+:\S+@|https:\/\/[a-z]{20}\.supabase\.co|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}/.test(
      text,
    )
  )
    throw Error('Client bundle contains credentials or a fixed project')
  for (const [, body] of text.matchAll(/eyJ[\w-]+\.([\w-]+)\.[\w-]+/g))
    if (Buffer.from(body, 'base64url').toString().includes('service_role'))
      throw Error('Privileged token')
}
if (import.meta.main) {
  for (const dir of ['apps/admin/dist', 'apps/staff/dist']) {
    const files = readdirSync(dir, { recursive: true }).filter((x) =>
      /\.(js|hbc|json|html|map)$/.test(x),
    )
    if (!files.length) throw Error('Build clients first')
    for (const file of files) {
      const path = join(dir, file)
      // Hermes packs unrelated strings together. Inspect the decoded string table with the matching compiler.
      if (file.endsWith('.hbc')) {
        const compiler =
          process.platform === 'win32'
            ? 'win64-bin/hermesc.exe'
            : process.platform === 'darwin'
              ? 'osx-bin/hermesc'
              : 'linux64-bin/hermesc'
        const decoded = execFileSync(
          'node_modules/hermes-compiler/hermesc/' + compiler,
          ['-dump-bytecode', path],
          { encoding: 'utf8', maxBuffer: 200 * 1024 * 1024, windowsHide: true },
        )
        if (!decoded.includes('Global String Table')) throw Error('No Hermes string table')
        scan(decoded)
      } else scan(readFileSync(path, 'latin1'))
    }
  }
  console.log('Public bundle scan passed.')
}
