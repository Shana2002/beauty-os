import type { SQLiteDatabase } from 'expo-sqlite'
import { emptyLedger, type Ledger } from './offline.ts'

// Store attachments separately so reading a draft or changing tabs never loads a PDF.
export function device(
  db: Pick<SQLiteDatabase, 'execSync' | 'getFirstSync' | 'runSync' | 'withTransactionSync'>,
  owner: string,
) {
  db.execSync(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS work(owner TEXT PRIMARY KEY, ledger TEXT NOT NULL, draft TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS evidence(owner TEXT, id TEXT, bytes BLOB NOT NULL, PRIMARY KEY(owner,id));
    CREATE TABLE IF NOT EXISTS reconciled(owner TEXT, id TEXT, entry TEXT NOT NULL, PRIMARY KEY(owner,id));
  `)
  return {
    read(): Ledger {
      const row = db.getFirstSync<{ ledger: string; draft: string }>(
        'SELECT ledger,draft FROM work WHERE owner=?',
        owner,
      )
      return row ? { ...JSON.parse(row.ledger), draft: JSON.parse(row.draft) } : emptyLedger()
    },
    draft(next: Ledger['draft']) {
      db.runSync(
        'INSERT INTO work VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET draft=excluded.draft',
        owner,
        JSON.stringify(emptyLedger()),
        JSON.stringify(next),
      )
    },
    bytes(key: string) {
      return db.getFirstSync<{ bytes: Uint8Array }>(
        'SELECT bytes FROM evidence WHERE owner=? AND id=?',
        owner,
        key,
      )?.bytes
    },
    save(
      next: Ledger,
      options?: {
        attach?: { key: string; bytes: ArrayBuffer }
        confirmed?: string
        archive?: Ledger['queue']
      },
    ) {
      const { draft, ...rest } = next
      db.withTransactionSync(() => {
        if (options?.attach)
          db.runSync(
            'INSERT INTO evidence VALUES(?,?,?)',
            owner,
            options.attach.key,
            new Uint8Array(options.attach.bytes),
          )
        if (options?.confirmed)
          db.runSync('DELETE FROM evidence WHERE owner=? AND id=?', owner, options.confirmed)
        for (const entry of options?.archive ?? [])
          db.runSync(
            'INSERT INTO reconciled VALUES(?,?,?)',
            owner,
            entry.change.key,
            JSON.stringify(entry),
          )
        db.runSync(
          'INSERT OR REPLACE INTO work VALUES(?,?,?)',
          owner,
          JSON.stringify(rest),
          JSON.stringify(draft),
        )
      })
    },
  }
}
export type Device = ReturnType<typeof device>
