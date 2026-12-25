import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fixtures } from '../platform/directory.mjs'
import { isolatedCli } from '../platform/credentials.mjs'

// The test runner owns the loopback cluster. Only the hosting/Management APIs are simulated.
export async function fleet({ dir, sql, port, password }) {
  const root = process.cwd()
  const cwd = join(dir, 'fleet')
  mkdirSync(cwd)
  for (const path of [
    'platform/baseline.json',
    'platform/inventory.sql',
    'supabase/config.toml',
    'supabase/migrations',
  ])
    cpSync(path, join(cwd, path), { recursive: true })
  cpSync('tests/migrations', join(cwd, 'supabase/migrations'), { recursive: true })
  const original = globalThis.fetch
  try {
    process.chdir(cwd)
    const { providers, versions } = await import('../platform/providers.mjs')
    const { coordinate } = await import('../platform/release.mjs')
    const { routing } = await import('../platform/onboard.mjs')
    const { manifest } = await import('../platform/migrations.mjs')
    const files = Object.keys(manifest)
    const cfg = { stage: 'staging', base: 'test.invalid' }
    const state = { shops: [], jobs: [], releases: {} }
    const credentials = {}
    const databases = {}
    const records = []
    const seen = []
    const query = (db, sqlText) => sql('-d', db, '-c', sqlText).trim()
    const rowData = (db) =>
      query(
        db,
        'select id,name,job,shift_start,shift_end,active,revision,created_at from salon.employees order by id',
      )
    for (const [i, slug] of ['north', 'south', 'east'].entries()) {
      const ref = slug[0].repeat(20)
      const config = {
        ...fixtures()[0].config,
        environment: cfg.stage,
        shopId: 'shop_' + slug,
        slug,
        projectRef: ref,
        displayName: slug,
        supabaseUrl: 'https://' + ref + '.supabase.co',
        publishableKey: 'sb_publishable_synthetic_' + slug,
      }
      const region = i === 1 ? 'us-east-1' : 'ap-south-1'
      const organizationSlug = i === 1 ? 'other' : 'group'
      credentials[ref] = {
        environment: cfg.stage,
        accessToken: 'sbp_fc' + ref,
        organizationSlug,
        region,
      }
      databases[ref] = slug
      sql('-c', 'create database ' + slug + ' template neshe')
      query(
        slug,
        `create schema supabase_migrations;
        create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
        insert into salon.installation(shop_id,environment,project_ref) values ('${config.shopId}','staging','${ref}');
        insert into salon.employees(name,job,shift_start,shift_end) values ('${slug}','Stylist','09:00','17:00');`,
      )
      const count = versions.length - 2 + i
      for (const [j, file] of files.slice(0, count).entries()) {
        if (j >= versions.length - 2) sql('-d', slug, '-f', 'supabase/migrations/' + file)
        query(
          slug,
          "insert into supabase_migrations.schema_migrations(version,name) values ('" +
            versions[j] +
            "','" +
            file.slice(15, -4) +
            "')",
        )
      }
      const { fingerprint, structure } = JSON.parse(
        query(
          slug,
          'select row_to_json(t) from (' + readFileSync('platform/inventory.sql', 'utf8') + ') t',
        ),
      )
      records.push(rowData(slug))
      state.shops.push({
        config,
        status: 'active',
        host: slug + '.test.invalid',
        code: slug.toUpperCase() + '-TEST',
        schema: versions[count - 1],
        region,
        organizationSlug,
        fingerprint,
        structure,
      })
    }
    globalThis.fetch = async (url, options) => {
      const { hostname, pathname } = new URL(url)
      if (hostname === 'api.vercel.com')
        return Response.json([{ key: 'shops', value: routing(state.shops, cfg) }])
      if (hostname !== 'api.supabase.com') {
        const shop = state.shops.find((s) => s.config.projectRef === hostname.split('.')[0])
        assert.equal(options.headers.apikey, shop.config.publishableKey)
        return Response.json({}, { status: pathname === '/auth/v1/settings' ? 200 : 401 })
      }
      const ref = pathname.split('/')[3]
      const { accessToken, organizationSlug, region } = credentials[ref]
      assert.equal(options.headers.Authorization, 'Bearer ' + accessToken)
      if (pathname.endsWith('/health'))
        return Response.json(Array(5).fill({ healthy: true, status: 'ACTIVE_HEALTHY' }))
      if (pathname.endsWith('/database/query/read-only')) {
        const text = JSON.parse(options.body).query
        return Response.json(
          JSON.parse(
            query(
              databases[ref],
              "begin read only; select coalesce(json_agg(t),'[]') from (" + text + ') t;commit',
            ),
          ),
        )
      }
      assert.equal(pathname, '/v1/projects/' + ref)
      return Response.json({ ref, organization_slug: organizationSlug, region })
    }
    const cliRun = async (ref, auth, args) => {
      const db = databases[ref]
      assert.deepEqual(auth, credentials[ref])
      assert.ok(args.includes('--skip-vault'))
      if (!args.includes('--dry-run')) seen.push(db)
      if (process.env.TEST_SUPABASE_CLI) {
        // Replace the remote selector inside this fixture only, before launching any real CLI.
        return isolatedCli(ref, auth, args, async (_, flags, options) => {
          const local = flags.map((flag) =>
            flag.startsWith('--remote=')
              ? '--remote=postgresql://postgres:' +
                password +
                '@127.0.0.1:' +
                port +
                '/' +
                db +
                '?sslmode=disable'
              : flag,
          )
          delete options.env.SUPABASE_ACCESS_TOKEN
          return promisify(execFile)(process.env.TEST_SUPABASE_CLI, local, options)
        })
      }
      if (args.includes('--dry-run')) return
      for (const file of files.slice(
        Number(query(db, 'select count(*) from supabase_migrations.schema_migrations')),
      )) {
        sql('-d', db, '-f', 'supabase/migrations/' + file)
        query(
          db,
          "insert into supabase_migrations.schema_migrations(version,name) values ('" +
            file.slice(0, 14) +
            "','" +
            file.slice(15, -4) +
            "')",
        )
      }
    }
    const p = providers(
      {
        GLOBAL_CONFIG_ID: 'test',
        VERCEL_ORG_ID: 'test',
        GLOBAL_CONFIG_WRITE_TOKEN: 'test',
        SHOP_MIGRATION_CREDENTIALS: JSON.stringify(credentials),
      },
      cfg,
      { cliRun },
    )
    const run = (commit, preview = false) =>
      coordinate(state, p, cfg, async () => {}, {
        commit,
        changes: { database: true },
        databaseOnly: true,
        preview,
        canary: state.shops[0].config.projectRef,
      })
    await run('fleet', true)
    assert.deepEqual(seen, [])
    const report = await run('fleet')
    assert.deepEqual(seen, ['north', 'south'])
    assert.deepEqual(
      Object.values(report.targets).map((t) => t.applied.length),
      [2, 1, 0],
    )
    await run('next')
    assert.deepEqual(seen, ['north', 'south'])
    assert.deepEqual(Object.values(databases).map(rowData), records)
    for (const db of Object.values(databases))
      assert.equal(query(db, 'select fixture_points from salon.employees'), '0')
    query('east', 'create index unexpected_idx on salon.employees(name)')
    await assert.rejects(run('drift'))
    assert.equal(state.releases['database-drift'].targets['e'.repeat(20)].error, 'schema_drift')
    console.log(
      'Three isolated salon databases across two organizations preserved independent data. CLI enabled:',
      !!process.env.TEST_SUPABASE_CLI,
    )
  } finally {
    globalThis.fetch = original
    process.chdir(root)
  }
}
