# Daily backups and quarterly recovery

## What has been exercised

Run `pnpm test:db` with PostgreSQL tools on PATH or set `PG_BIN` to their directory. This creates a disposable cluster on loopback under `.local`, applies every migration, and tests role restrictions, receipt policies, stale sessions, retries and simultaneous writes. It stops that cluster, copies it, boots an isolated restore and compares the January report, receipt fingerprints, per-product units, drawer balances and account movements. The separate archive uses synthetic private bytes corresponding to the fixture's Storage metadata. `pnpm test` also checks pagination and corrupt files.

This drill has no connection to a hosted project. Hosted backup scheduling, Storage API recovery and the staging access exercise remain launch checks.

## Prepare the hosted jobs

1. Confirm the project reference with the owner. In Supabase check **Database → Backups** for daily database coverage, retention and the latest completed backup. Record the restore time and alert if the latest successful backup is more than a day old. If daily coverage is unavailable, arrange a supported backup plan before launch. See [Supabase database backups](https://supabase.com/docs/guides/platform/backups). Database backups include Storage metadata only.
2. Provision an encrypted, access-controlled off-site volume with versioning or immutable snapshots. Keep the manifest and files together. Agree on retention and a recovery owner. Keep the volume outside the repository, client apps and web roots.
3. On a dedicated Node 24 runner, install the locked dependencies. Inject `BACKUP_PROJECT_REF` and `BACKUP_SERVICE_KEY` through its secret manager only. The key has privileged access. Keep it out of client configuration, shell history and logs. Give the runner write access to new archive directories only, plus read access for verification.
4. Schedule the following daily after close, after the database backup, with receipt uploads paused during the copy. The example assumes a Linux runner with the repository as its working directory and the protected volume mounted at `/mnt/flash-private`. Use a unique directory for each run.

```sh
node scripts/receipts.mjs copy "/mnt/flash-private/$(date -u +%Y%m%dT%H%M%SZ)"
```

Require exit code zero and a complete manifest. Monitor the count against Storage and investigate missing, empty or partial runs. Retain the last verified pair if either job fails. Each manifest entry maps its zero-based index to a numbered binary file, object name, media type and SHA-256 checksum. Never serve these files publicly.

## Restore before launch and every quarter

- Pick a matching database and file archive. Record the snapshot time, expected invoice numbers, line totals, stock by product, cash counts, bank balance and deposits in transit. Disable outbound mail, webhooks and other live integrations in an isolated target. Keep live clients disconnected.
- Restore the database into a fresh isolated project using the provider's supported recovery process. Check schema versions, roles, Auth configuration and private bucket policies. Never run the disposable fixture against a hosted database.
- Verify the archive into a new private directory on the recovery host.

```sh
node scripts/receipts.mjs restore /mnt/flash-private/ARCHIVE_ID /mnt/isolated/DRILL_ID
```

- Compare the manifest names with the restored database's receipt objects and every non-null expense evidence path. Investigate any mismatch before opening access. Using the isolated project's Storage API, restore the numbered files at their manifest names with their recorded media types. Re-download and compare checksums. Keep the bucket private.
- With dedicated staging accounts verify an administrator with MFA can open reports and receipts, staff can read only their own receipts, and anonymous and revoked sessions cannot read them. Revoke a test device and repeat with its original token. Exercise simultaneous booking, drawer opening, last-unit checkout, transfer verification, a count during a sale, and retries after connection loss. Check that only one posting survives each race.
- Compare receipt history, daily and monthly exports, stock, drawer and bank totals with the baseline. Record the date, snapshot IDs, elapsed recovery time, discrepancies, reviewer and next quarterly date. Restrict and retire the drill environment under the agreed retention policy.
