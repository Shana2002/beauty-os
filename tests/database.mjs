import { fleet } from './fleet.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { ownerReport, reportTotals, reportCsv, topics } from '../packages/shared/src/reports.ts'
import { archiveReceipts, verifyReceipts } from '../scripts/receipts.mjs'
import { openSync, closeSync, cpSync, chmodSync } from 'node:fs'
import { randomBytes, randomInt } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'

const bin =
  process.env.PG_BIN ?? (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/18/bin' : '')
const port = String(randomInt(49152, 64000))
mkdirSync('.local', { recursive: true })
const dir = mkdtempSync(resolve('.local/test-'))
let db = join(dir, 'pg')
const password = randomBytes(24).toString('hex')
let server
const pwfile = join(dir, 'password')
writeFileSync(pwfile, password + '\n', { mode: 0o600 })
function run(name, ...args) {
  const output = join(dir, 'result')
  const fd = openSync(output, 'w')
  try {
    execFileSync(join(bin, name), args, {
      stdio: ['ignore', fd, 'inherit'],
      windowsHide: true,
      env: { ...process.env, PGPASSWORD: password },
    })
  } finally {
    closeSync(fd)
  }
  return readFileSync(output, 'utf8').replaceAll('\r\n', '\n')
}
const sql = (...args) =>
  run(
    'psql',
    '-X',
    '-qAt',
    '-h',
    '127.0.0.1',
    '-p',
    port,
    '-U',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    ...args,
  )
async function startServer() {
  // All test clients use loopback TCP. The runner cannot write to the
  // system PostgreSQL socket directory on Linux.
  const args = ['-D', db, '-F', '-h', '127.0.0.1', '-p', port]
  if (process.platform !== 'win32') args.push('-k', '')
  server = spawn(join(bin, 'postgres'), args, {
    stdio: 'inherit',
    windowsHide: true,
  })
  for (let i = 0; i < 100; i++) {
    await delay(100)
    if (server.exitCode !== null) throw new Error('Test database failed to start')
    if (
      existsSync(join(db, 'postmaster.pid')) &&
      readFileSync(join(db, 'postmaster.pid'), 'utf8').includes('ready')
    )
      break
  }
}

function snapshot() {
  return sql(
    '-c',
    `set role authenticated;
    set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
    select public.owner_report('2024-01-01',true)-'as_of';
    reset role;
    select md5(string_agg(salon.receipt(id)::text,'|' order by number)) from salon.invoices;
    select item_id,sum(units) from salon.stock_moves group by item_id order by item_id;
    select business_date,salon.expected_cash(id),accepted_cents from salon.drawer_sessions order by business_date;
    select account,sum(amount_cents) from salon.money_moves group by account order by account;
    select name from storage.objects where bucket_id='receipts' order by name`,
  )
}

async function recoveryDrill() {
  const original = snapshot()
  const names = sql(
    '-c',
    "select name from storage.objects where bucket_id='receipts' order by name",
  )
    .trim()
    .split('\n')
  assert(names[0])
  // The local Supabase fixture stores metadata only. Supply deterministic
  // private bytes separately using the same archive code as the hosted job.
  const bytes = (name) => Buffer.from('Private test receipt ' + name)
  const archive = join(dir, 'archive')
  const restored = join(dir, 'restored-files')
  const count = await archiveReceipts(
    {
      list: async () => ({ data: names.map((name) => ({ name, id: name })) }),
      download: async (name) => ({ data: new Blob([bytes(name)]) }),
    },
    archive,
  )
  assert.equal(count, names.length)
  const stopped = new Promise((resolve) => server.once('exit', resolve))
  run('pg_ctl', '-D', db, '-m', 'fast', '-w', 'stop')
  await stopped
  const backup = join(dir, 'cold-copy')
  cpSync(db, backup, { recursive: true })
  db = join(dir, 'restored-db')
  cpSync(backup, db, { recursive: true })
  if (process.platform !== 'win32') chmodSync(db, 0o700)
  await startServer()
  assert.equal(snapshot(), original)
  verifyReceipts(archive, restored)
  const entries = verifyReceipts(restored)
  assert.deepEqual(
    entries.map((e) => e.name),
    names,
  )
  for (const [i, name] of names.entries())
    assert.deepEqual(readFileSync(join(restored, i + '.bin')), bytes(name))
  console.log(
    'Isolated recovery matched reports, receipts, stock, drawer balances and private file bytes.',
  )
}
try {
  run(
    'initdb',
    '-D',
    db,
    '-U',
    'postgres',
    '-E',
    'UTF8',
    '--locale=C',
    '--no-sync',
    '-A',
    'scram-sha-256',
    '--pwfile=' + pwfile,
  )
  await startServer()
  sql('-f', 'tests/supabase-fixture.sql')
  const migrations = readdirSync('supabase/migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort()
  const previous = '20261213130344'
  const migrate = (database, files) => {
    for (const f of files) sql('-d', database, '-f', 'supabase/migrations/' + f)
  }
  migrate(
    'postgres',
    migrations.filter((f) => f.slice(0, 14) <= previous),
  )
  const pending = migrations.filter((f) => f.slice(0, 14) > previous)
  sql('-c', 'create database neshe template postgres')
  migrate('neshe', pending)
  const inventory = JSON.parse(
    sql(
      '-d',
      'neshe',
      '-c',
      'select row_to_json(report) from (' +
        readFileSync('platform/inventory.sql', 'utf8') +
        ') report',
    ),
  )
  assert.equal(inventory.allowed, 4)
  assert.equal(inventory.exposed, 0)
  assert.equal(inventory.private_receipts, true)
  await fleet({ dir, sql, port, password })
  const second = (...args) => sql('-d', 'neshe', ...args)
  assert.equal(second('-c', 'select count(*) from salon.employees').trim(), '0')
  second('-f', 'tests/access.sql')
  second('-f', 'tests/phase2.sql')
  sql('-f', 'tests/access.sql')
  sql('-f', 'tests/phase2.sql')
  // Move the synthetic open session to an earlier business day, then run
  // two independent connections against a fresh opening for today.
  sql(
    '-c',
    'update salon.drawer_sessions set closed_at=now(),accepted_cents=opening_cents,business_date=business_date-2 where closed_at is null',
  )
  const raceFile = join(dir, 'open.sql')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role authenticated;
    set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
    do $$ begin
      perform public.open_drawer(gen_random_uuid(),'{"opening_cents":490000}');
      perform pg_sleep(0.3);
    exception when sqlstate '55000' then null;
    end $$;
    commit;`,
  )
  function device(file = raceFile) {
    return new Promise((resolve, reject) => {
      const child = spawn(
        join(bin, 'psql'),
        [
          '-X',
          '-q',
          '-h',
          '127.0.0.1',
          '-p',
          port,
          '-U',
          'postgres',
          '-v',
          'ON_ERROR_STOP=1',
          '-f',
          file,
        ],
        { stdio: 'inherit', windowsHide: true, env: { ...process.env, PGPASSWORD: password } },
      )
      child.on('error', reject)
      child.on('exit', resolve)
    })
  }
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql('-c', 'select count(*) from salon.drawer_sessions where closed_at is null').trim(),
    '1',
  )
  console.log('Concurrent drawer opening passed.')
  sql('-f', 'tests/phase3.sql')
  const stats =
    "select count(*),sum(amount_cents) from salon.payments; select md5(string_agg(id::text||email,',' order by id)) from auth.users; select sum(units) from salon.stock_moves;select count(*) from storage.objects"
  const before = sql('-c', stats)
  migrate('postgres', pending)
  assert.equal(sql('-c', stats), before)
  assert.equal(second('-c', 'select count(*) from salon.payments').trim(), '0')
  second('-f', 'tests/phase3.sql')
  second('-c', "update salon.employees set name='Second salon' where name='Anu'")
  second('-f', 'tests/issuer.sql')
  assert.equal(sql('-c', stats), before)
  assert.equal(
    sql('-c', "select count(*) from salon.employees where name='Second salon'").trim(),
    '0',
  )
  console.log(
    'Two databases, matching users and checkout keys, old-client upgrade and issuer policies passed.',
  )
  writeFileSync(
    raceFile,
    `
    begin;
    set local role authenticated;
    set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
    do $$ begin
      perform public.issue_invoice(gen_random_uuid(),jsonb_build_object(
        'bill',jsonb_build_object('session_id',public.drawer_status()->'session'->'id',
        'version',gen_random_uuid(),'lines',jsonb_build_array(jsonb_build_object(
          'item_id',public.catalog_snapshot()->'items'->0->'id','quantity',1,
          'list_cents',180000,'unit_cents',180000))), 'tendered_cents',180000));
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Insufficient stock%';
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql(
      '-c',
      `select (select sum(units) from salon.stock_moves),
    (select count(*) from salon.invoices),(select count(*) from salon.payments),
    (select count(*) from salon.money_moves where payment_id is not null)`,
    ).trim(),
    '0|7|7|7',
  )
  console.log(
    'Cash sales, staff price adjustments, expenses, retries and concurrent last unit passed.',
  )
  console.log('Catalog, stock and drawer checks passed.')
  console.log('Database access, storage, invitation, replay and revocation tests passed.')
  sql('-f', 'tests/phase4.sql')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role authenticated;
    set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';
    do $$ declare
      key uuid:=gen_random_uuid();
      payload jsonb:=jsonb_build_object(
        'day',public.checkout_settings()->'today','start','15:00',
        'customer_id',public.find_customers('Maya','search')->0->'id',
        'lines',jsonb_build_array(jsonb_build_object('item_id',public.catalog_snapshot()->'items'->1->'id',
          'employee_id',public.my_access()->'id')));
    begin
      begin
        perform public.book_visit(key,payload);
      exception when deadlock_detected then
        perform public.book_visit(key,payload);
      end;
      perform pg_sleep(0.3);
    exception when exclusion_violation then null;
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql('-c', "select count(*) from salon.appointments where status='booked'").trim(),
    '1',
  )
  console.log('Customers, shifts, concurrent bookings and appointment billing passed.')
  sql('-f', 'tests/phase5.sql')
  writeFileSync(
    raceFile,
    `
    begin;
    set local role authenticated;
    set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
    do $$
    declare bill jsonb:=public.transaction_history('bills','RACE')->0;
    begin
      perform public.verify_transfer(gen_random_uuid(),jsonb_build_object(
        'invoice_id',bill->'id','transfer_id',bill#>'{transfer,id}','action','verify',
        'amount_cents',200000,'bank_entry',gen_random_uuid()));
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Transfer no longer%';
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(), device()]), [0, 0])
  assert.equal(
    sql(
      '-c',
      `select count(*),sum(m.amount_cents) from salon.transfers t
      join salon.payments p on p.transfer_id=t.id join salon.money_moves m on m.payment_id=p.id
      where t.reference='RACE' and m.account='bank'`,
    ).trim(),
    '1|200000',
  )
  console.log(
    'Transfers, concurrent verification, replacements, credits, returns and payouts passed.',
  )
  sql('-f', 'tests/phase6.sql')
  const countFile = join(dir, 'count.sql')
  const raceSession = sql(
    '-c',
    'select id from salon.drawer_sessions where closed_at is null',
  ).trim()
  const staffTransaction = `
    begin;
    set local role authenticated;
    set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000004","aal":"aal1"}';`
  writeFileSync(
    countFile,
    staffTransaction +
      `
    do $$ begin
      perform public.count_drawer(gen_random_uuid(),'{"session_id":"${raceSession}","action":"start","revision":0}');
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Drawer changed%';
    end $$;
    commit;`,
  )
  writeFileSync(
    raceFile,
    staffTransaction +
      `
    do $$ begin
      perform public.issue_invoice(gen_random_uuid(),jsonb_build_object(
        'bill',jsonb_build_object('session_id','${raceSession}','version',gen_random_uuid(),
        'lines',jsonb_build_array(jsonb_build_object('item_id',public.catalog_snapshot()#>'{items,1,id}',
        'provider',public.my_access()->'id','quantity',1,'list_cents',180000,'unit_cents',180000))),
        'tendered_cents',180000));
      perform pg_sleep(0.3);
    exception when raise_exception then assert sqlerrm like 'Cash count%';
    end $$;
    commit;`,
  )
  assert.deepEqual(await Promise.all([device(countFile), device()]), [0, 0])
  assert.equal(
    sql(
      '-c',
      `select revision from salon.drawer_sessions where id='${raceSession}'
    and ((count_cycle is null and salon.expected_cash(id)=710000)
      or (count_cycle is not null and salon.expected_cash(id)=530000))`,
    ).trim(),
    '1',
  )
  console.log(
    'Deposits, balances, recounts, closed sessions, carry-forward and count vs sale passed.',
  )
  sql('-f', 'tests/phase7.sql')
  console.log('Both owner examples, Colombo settlement cutoff, reversal and lost device passed.')
  const report = ownerReport.parse(
    JSON.parse(
      sql(
        '-c',
        `set role authenticated;
      set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001","aal":"aal2"}';
      select public.owner_report('2024-01-31',true)`,
      ),
    ),
  )
  assert.equal(reportTotals(report).remaining, 2850000)
  for (const topic of topics) assert(reportCsv(report, topic, true).includes('2024-01-31'))
  await recoveryDrill()
  const rows = sql(
    '-c',
    `select json_build_array(p.proname,coalesce(p.proargnames,'{}'),p.proargtypes::regtype[],p.prorettype::regtype)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f' order by p.proname`,
  )
    .trim()
    .split('\n')
  const ts = (t) => {
    const out = { uuid: 'string', text: 'string', jsonb: 'Json', boolean: 'boolean' }[t]
    assert(out, t)
    return out
  }
  const signatures = rows.map((row) => {
    const [name, args, types, ret] = JSON.parse(row)
    const params = args.length
      ? '{ ' + args.map((a, i) => a + ': ' + ts(types[i])).join(', ') + ' }'
      : 'never'
    return '      ' + name + ': { Args: ' + params + ', Returns: ' + ts(ret) + ' }'
  })
  const source = `// Generated by pnpm db:types from the migrated public schema.
export type Json = null | string | number | boolean | Json[] | { [key: string]: Json | undefined }
export type Database = {
  public: {
    Tables: Record<never, never>
    Views: Record<never, never>
    Functions: {
${signatures.join('\n')}
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
`
  const path = 'packages/shared/src/database.ts'
  if (process.argv.includes('--types')) {
    mkdirSync('packages/shared/src', { recursive: true })
    writeFileSync(path, source)
  } else
    assert.equal(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'), source, 'Run pnpm db:types')
} finally {
  if (server && server.exitCode === null) {
    const stopped = new Promise((resolve) => server.once('exit', resolve))
    server.kill('SIGTERM')
    await stopped
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
