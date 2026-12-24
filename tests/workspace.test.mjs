import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import root from '../package.json' with { type: 'json' }
import shared from '../packages/shared/package.json' with { type: 'json' }

test('BeautyOS commands target the local apps and both apps resolve the shared workspace', () => {
  assert.equal(shared.name, '@beautyos/shared')
  const entry = realpathSync(new URL('../packages/shared/src/index.ts', import.meta.url))
  for (const [app, commands] of Object.entries({
    admin: ['admin', 'build'],
    staff: ['staff', 'build:android', 'build:mobile'],
  })) {
    const fromApp = createRequire(new URL(`../apps/${app}/package.json`, import.meta.url))
    const { name, dependencies } = fromApp('./package.json')
    assert.equal(name, `@beautyos/${app}`)
    for (const command of commands) {
      assert.ok(root.scripts[command].includes(`--filter ${name} `), command)
    }
    assert.equal(dependencies[shared.name], 'workspace:*')
    assert.equal(realpathSync(fromApp.resolve(shared.name)), entry)
  }
})
