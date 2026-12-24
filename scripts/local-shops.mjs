import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fixtures } from '../platform/directory.mjs'

// Generate two independent Docker workdirs. Never touch a linked or previously prepared stack.
for (const [i, row] of fixtures().entries()) {
  const root = '.local/stack-' + row.config.slug + '/supabase'
  if (existsSync(root)) {
    console.log('Already prepared', root)
    continue
  }
  mkdirSync(root, { recursive: true })
  const origin = 'http://' + row.host + ':5173'
  const config = readFileSync('supabase/config.toml', 'utf8')
    .replace('project_id = "flash-salon"', 'project_id = "beautyos-local-' + row.config.slug + '"')
    .replaceAll('http://localhost:5173', origin)
    .replace(/port = (5432\d)/g, (_, n) => 'port = ' + (Number(n) + i * 1000))
  writeFileSync(
    root + '/config.toml',
    config +
      '\n[analytics]\nenabled = false\n[edge_runtime]\ninspector_port = ' +
      (8089 + i) +
      '\n',
  )
  cpSync('supabase/migrations', root + '/migrations', { recursive: true })
  cpSync('supabase/functions', root + '/functions', {
    recursive: true,
    filter: (path) =>
      !path
        .split(/[\\/]/)
        .some((segment) => segment.startsWith('.env') || segment === 'node_modules'),
  })
  writeFileSync(root + '/functions/.env', 'ADMIN_ORIGIN=' + origin + '\n')
  console.log('Prepared', root)
}
