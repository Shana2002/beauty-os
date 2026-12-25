# BeautyOS multi-account database migrations

[සිංහල සැකසුම් මාර්ගෝපදේශය](multi-account-database-migrations-si.md) · [Release workflow](../.github/workflows/ci.yaml) · [Recovery drill](recovery.md)

This guide supersedes the migration credentials and release instructions in older shop setup notes. Leave the switches unset until the environment is ready. No hosted installation can be inferred from a local fixture.

## What runs on a push

The [CI workflow](../.github/workflows/ci.yaml) runs unprivileged checks on pushes and pull requests. Only the configured branch can call the [protected worker](../.github/workflows/deploy.yaml) for a release. The same entry point handles manual previews and retries. Vercel Git auto-deploy must stay off. Keep the separate development APK tag process independent of production.

1. CI checks the push range, append-only migration names, original SQL hashes, SQL syntax and safety, lint, types, Node tests and a disposable PostgreSQL suite. Pure migration pushes skip both app builds and their bundle scan. Mixed changes run those checks too.
2. The worker checks the checked-out SHA, environment and opt-ins, then takes the existing durable Redis lock. The operations document at `beautyos:<stage>` supplies the shops. The worker compares routing to the live Global Config snapshot. It rejects duplicates and wrong environments, skips inactive shops and stops on unresolved publishing/setup state.
3. For **every active project** it resolves a distinct scoped token by immutable project ref. It checks project identity, organization, region, installation shop ID/ref/stage, the ordered Supabase history prefix, registered schema, catalog fingerprints, RLS and grants, private receipts, service health and public-key access. It previews with CLI 3.6.0 using `db push --remote=<ref> --skip-vault --dry-run`. One failed preflight blocks all pushes. Preview runs write operational metadata only.
4. The [existing coordinator](../platform/release.mjs) runs the canary alone, then batches of 1–8. It rereads bindings, history, backup authorization and inventory before each necessary push. Each child uses a fresh home and working directory, explicit ref and a restricted environment. There is no CLI link, login command or shared process credential switch.
5. Each verified target advances independently. The worker rereads history and checks access, service health and anonymous denials. It never repairs unknown history. Remaining batches stop on failure and in-flight siblings finish. Stage tests exercise two designated synthetic shops before production. Only the full release path publishes affected web and mobile builds after the database gate. Edge changes deploy per target during a full rollout, so new functions must work with existing clients.
6. The public Actions summary shows the phase, target version and aggregate counts. Use the authenticated operator dashboard for per-shop details. Database-only IDs use `database-<sha>` and have a separate cursor so a database release cannot mark an app published. The operator sees the most recent preview and five releases. The CLI reads the retained history. Protect Redis backups and monitor the document size.

## First-time checklist

- [ ] Protect the release branch against force pushes. Require reviews of SQL, workflows, dependencies, permissions, worker code and the baseline. Make CI required. Restrict who can change variables and environments.
- [ ] Create separate GitHub Environments named **staging** and **production**. Allow deployments only from the exact trusted branch, deny untrusted tags and require production reviewers. Check that your GitHub plan supports the required environment protections before enabling live work.
- [ ] Use separate Supabase projects, Upstash stores, Global Config stores, operator hashes, secrets and domains per environment. Never reuse a live project for testing. Preserve the existing staging hosts `https://admin.beautyos.bytelooptechnologies.com` and `https://api.beautyos.bytelooptechnologies.com`, including `POST /api/mobile/resolve`.
- [ ] Confirm the directory, owner, ref, region, organization slug, activation code, installation row and schema for every active salon. Record a verified backup and test a private restore. Resolve unexplained differences before accepting the baseline.
- [ ] Configure the protected settings below. Deploy the operator UI through the reviewed web process once. No migration secret belongs in the web or mobile environment.
- [ ] Run a protected preview for each environment with automation off. Verify the expected pending list independently. Confirm the two staging test accounts, stock and canary.
- [ ] Enable staging, rehearse an additive change, stop/resume and verify the staging tests. Verify older clients, mobile activation, queued sales, reports, private receipts and RLS.
- [ ] Obtain production approval, enable the chosen production switch, monitor the canary and all remaining projects. Remove temporary approvals and review the summary. Record the last successful release and next recovery drill.

## GitHub configuration

Set **repository variables** under Settings → Secrets and variables → Actions → Variables. The branch must be a name such as `main`, without `refs/heads/`. Do not shadow these controls with environment variables.

| Variable                     | Meaning                                                                                                                                                                            |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BEAUTYOS_RELEASE_BRANCH`    | The single trusted branch for CI, manual dispatch and onboarding.                                                                                                                  |
| `BEAUTYOS_DATABASE_RELEASES` | Unset disables the additional database-only route. `staging` enables staging on migration pushes. `enabled` adds production after staging.                                         |
| `BEAUTYOS_RELEASES`          | Existing full release switch. `staging` or `enabled` already includes migrations. SQL-only pushes still use the database path. For mixed changes full delivery wins where enabled. |
| `BEAUTYOS_ONBOARDING`        | Independent. `staging` permits manually dispatched staging setup. `enabled` also permits production setup and the existing schedule on the trusted default branch.                 |

For a database-only launch leave `BEAUTYOS_RELEASES` unset. Enabling either release switch for production allows live migrations. Turn **both** off to stop future automatic releases. An enabled full release initially assumes all clients changed if no successful application baseline exists. Prepare Vercel rollback and EAS configuration before enabling it.

Set these separately under Settings → Environments → **each environment**. Avoid repository or organization secrets with the same names. The reusable workflow uses the selected environment. No blanket secret inheritance is needed.

| Environment variables   | Value                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------- |
| `CONFIRM_SHOP_ENV`      | Exactly `staging` or `production`. Required by the protected worker, including persisted previews.        |
| `BASE_DOMAIN`           | The existing environment suffix without scheme, port or leading dot.                                      |
| `GLOBAL_CONFIG_ID`      | Existing directory store ID.                                                                              |
| `CANARY_REF`            | An active, bound project in this environment. Choose a representative low-impact project.                 |
| `MIGRATION_BATCH_SIZE`  | Start with `1`. Defaults to `2`, maximum `8`.                                                             |
| `BACKUP_PUBLIC_KEY`     | Base64 DER SPKI Ed25519 verification key for reviewed changes. Keep the private key on the recovery host. |
| `FRESH_SCHEMA_APPROVAL` | Exact reviewed SHA only for a blank installation containing review-required SQL. Remove after setup.      |

| Environment secrets                          | Purpose                                                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OPS_REDIS_URL`, `OPS_REDIS_TOKEN`           | Dedicated Upstash REST endpoint and credential with GET, SET, EVAL and lock operations. Match the existing operator backend.                     |
| `GLOBAL_CONFIG_WRITE_TOKEN`, `VERCEL_ORG_ID` | Existing Vercel directory API credential and team. The migration path reads the snapshot. Scope to this team and store as narrowly as supported. |
| `SHOP_MIGRATION_CREDENTIALS`                 | One protected map per environment, described below.                                                                                              |
| `STAGING_ACCOUNTS`                           | Staging only. Exactly two designated synthetic active projects with staff email and password.                                                    |
| `MIGRATION_APPROVALS`                        | Signed per-ref backup and review evidence, required for high-risk pending changes.                                                               |
| `RECOVERY_APPROVALS`                         | Temporary, reviewed post-interruption fingerprints only.                                                                                         |

Staging staff accounts must use the same fictional email and different passwords. Prepare a counted, active, stocked `STAGE-OIL` product on both. Close previous-day drawers. The staging test opens a drawer if needed, posts synthetic sales, checks idempotency, verifies inventory isolation and rejects foreign sessions. Additional staging databases still receive the normal checks. A preview never runs sales.

```json
{
  "STAGING_REF_A": { "email": "staff@example.invalid", "password": "<FIRST_TEST_PASSWORD>" },
  "STAGING_REF_B": { "email": "staff@example.invalid", "password": "<SECOND_TEST_PASSWORD>" }
}
```

For mixed releases preserve the existing variables `LEGACY_HOST`, `LEGACY_PROJECT_REF` when applicable, `EAS_PROJECT_ID`, `BEAUTYOS_IOS_BUNDLE_ID`, `INSTALLED_ANDROID_RUNTIME`, `INSTALLED_IOS_RUNTIME`, and secrets `VERCEL_PROJECT_ID`, `VERCEL_TOKEN`, `EXPO_TOKEN`, `MOBILE_RECOVERY` when needed. Keep the original mobile signing keys. See [deployment](deployment.md) for the separate development build. No Expo or deployment token is required for a database-only release.

## Create and register a scoped token

1. In each owning Supabase account open [Access Tokens](https://supabase.com/dashboard/account/tokens). Generate a **scoped** token, choose one organization and only the intended project, select the permissions below, set an expiry and record the rotation owner. Use a dedicated account with the necessary role. Classic account-wide tokens are rejected by the map.
2. Match the project's immutable 20-letter reference, organization **slug** and exact region to the approved registry. A member's email, shop slug, display name, database password and publishable key are not access tokens.
3. Edit the complete environment secret in a restricted password manager, validate it locally without printing, and save it as `SHOP_MIGRATION_CREDENTIALS`. GitHub cannot return the previous value. Replace every placeholder, including the example keys. Use minified JSON and unique keys. Never commit the filled JSON, pass it on a command line, print it for debugging or upload it to artifacts.

```json
{
  "PROJECT_REF_A": {
    "environment": "staging",
    "organizationSlug": "<ORGANIZATION_A_SLUG>",
    "region": "ap-south-1",
    "accessToken": "<PROJECT_A_SCOPED_PAT>"
  },
  "PROJECT_REF_B": {
    "environment": "staging",
    "organizationSlug": "<ORGANIZATION_B_SLUG>",
    "region": "us-east-1",
    "accessToken": "<PROJECT_B_SCOPED_PAT>"
  }
}
```

Use `production` and a completely different map for production. To add another account, have its authorized admin create an independent project-scoped token. Add just its entry, preserve the other entries and run a preview. To rotate one shop, issue the new token, replace that entry, preview, then revoke the old token. Revoke immediately on suspected compromise. A leaked aggregate secret affects every entry, so rotate all affected tokens. A missing or denied active mapping blocks the entire release. Reused tokens and passwords are rejected.

### Supabase permissions

Use [Supabase's current scope table](https://supabase.com/docs/guides/platform/personal-access-tokens) and the pinned binary's `supabase db push --help`. CLI 3.6.0 accepts explicit `--remote=<ref>`. Direct project targeting avoids account discovery and linking.

| Operation                                          | Scoped permissions                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Routine migration and preview with temporary login | **Project settings** read only (identity and health), **Database** read and write (read-only SQL and creation of temporary database login), **Connection pooling** read only (pooler discovery). CLI names include `projects_read`, `database_write`, `database_pooling_config_read`.                                         |
| Branch resolution if the CLI requests it           | **Production branches** read only for a main branch or **Development branches** read only for a preview branch. Prefer direct project refs.                                                                                                                                                                                   |
| Exceptional password authentication                | Add `"databasePassword":"<UNIQUE_PASSWORD>"` only to that entry if temporary login cannot perform the approved DDL. Minimum 16 characters. The PAT still needs Project settings, Database and Connection pooling read only. The DB password grants independent database privileges outside PAT limits. No automatic fallback. |
| Full releases that also deploy Edge                | Add **Edge Functions** read and write and **Edge function secrets** read and write for function deployment and secret updates.                                                                                                                                                                                                |
| Manual onboarding                                  | Migration and Edge scopes plus **Auth config** read and write, **API keys** read only and **API key secrets** read only for key validation and authorized invitations. Database read and write is required for binding and owner bootstrap.                                                                                   |
| Automatic project creation                         | Dedicated creation credential with **Organization projects** read and write for listing/creating projects plus the onboarding permissions covering the newly created project. Restrict it to the creation organization.                                                                                                       |

The routine worker uses the registered publishable key for the public Auth settings probe and anonymous denial checks. It does not need the project's secret API key. Network ban management, billing, OAuth and account-wide project listing are unnecessary. Management API permissions cannot grant rights beyond the issuer's actual membership. Test network restrictions and any required DB role grants on synthetic projects first.

## Onboard a new shop or adopt an existing installation

Preserve the [shop setup workflow](shops.md). Set `SHOP_ONBOARDING_CREDENTIALS` as a separate protected environment secret with the same shape for manually connected projects requiring broader privileges. If configured, every manual target needs a matching entry. The explicit onboarding worker alone supports the original single-account path with `SUPABASE_ORG` (environment variable) and `SUPABASE_ACCESS_TOKEN` (environment secret) when the manual map is absent. These also serve the dedicated create-project path. A legacy single-account connection can still supply its own `SHOP_DATABASE_PASSWORDS` entry by slug when required. Scoped maps and release tasks never consult those passwords.

- **Create New Supabase Project** uses that creation identity, a unique secret `SHOP_DATABASE_PASSWORDS` entry keyed by slug and approved SMTP. Review charges. Register the new reference in the migration map once known. The next release will block if an active project is unregistered.
- **Connect Manually → Fresh Project** takes the exact hosted URL and publishable key. Supply protected `ADOPTION_APPROVALS` for the queued request. The worker checks zero migration history, absence of users, business tables, Storage objects/buckets, existing functions and conflicting Auth settings. It installs the chain, binds the shop, configures Auth/SMTP and Edge, checks permissions, verifies the welcome page and directory, then invites once before publishing. A partial installation or uncertain invite needs investigation.
- **Connect Manually → Existing Project** verifies the existing admin, approved history and inventory before any push. For an already bound database provide the original `shopId`, environment and `requestId` in the protected approval. The worker refuses another installation's binding. For an unbound legacy installation omit `shopId` and review the new reservation. Include `target` equal to the latest migration when approving pending work. The worker does not send a new owner invite. Do not re-register active shops or reset their codes.

Example `ADOPTION_APPROVALS` uses one entry per request. Replace the versions array with **all** applied versions in exact order. Obtain the fingerprint by reviewing the read-only [inventory](../platform/inventory.sql) and `pnpm shops:adopt --env staging --slug <SLUG> --name <NAME> --owner <OWNER> --region <REGION> --ref <REF> --inspect` in an authorized checkout. No schema changes are made by inspection.

```json
{
  "FRESH_REF": {
    "mode": "fresh",
    "environment": "staging",
    "requestId": "<REQUEST_ID>",
    "slug": "<SLUG>",
    "owner": "<OWNER_EMAIL>",
    "region": "ap-south-1"
  },
  "EXISTING_REF": {
    "mode": "adopt",
    "environment": "staging",
    "requestId": "<REQUEST_ID>",
    "shopId": "<ORIGINAL_SHOP_ID>",
    "slug": "<SLUG>",
    "versions": ["<APPLIED_VERSION>"],
    "fingerprint": "<VERIFIED_FINGERPRINT>",
    "target": "<LATEST_VERSION>"
  }
}
```

Keep `SHOP_SMTP` as the protected per-slug JSON map of host, port, user, password and sender. Preserve staging defaults `STAGING_SMTP_CONFIG` (variable) and `STAGING_SMTP_PASSWORD` (secret). Existing-project SMTP remains unchanged without an explicit override. Schedule setup on the approved release SHA. New active shops participate automatically on the next release.

## Create, preview and deploy

Use Node 24.19.0, pnpm 10.34.9 and Supabase CLI 3.6.0. In a feature branch run the following with a descriptive migration name. Author and review the generated SQL before testing.

```sh
pnpm install --frozen-lockfile
supabase migration new add_loyalty_points
# Edit the new file and add regression coverage.
node platform/migrations.mjs
pnpm lint
pnpm typecheck
pnpm test
pnpm test:db
pnpm build
pnpm build:mobile
pnpm scan
```

Use a later 14-digit timestamp and lowercase underscore-separated name. Never edit, rename, reorder or remove applied migrations. Supabase history must exactly match a prefix. The worker checks the original twelve hashes, the Git range and the persisted file manifest. PostgreSQL inventory includes function definitions by digest, RLS, grants, indexes, columns, policies, triggers, constraints and extensions. Legacy rows acquire the extended structure fingerprint after their first successful verification. Independently compare legacy indexes and grants before that first run.

Simple additions such as a nullable `text` column on a `salon` table or a plain nonunique B-tree index can proceed unattended. Conditional additions and `NOT NULL` columns without a non-null literal default require review. Review lock times and large tables even for unattended changes. Qualify new tables in the salon or public schema and explicitly enable RLS in the same file. Preserve grants, use an expand-and-contract sequence, backfill separately under supervision and keep older installed clients working. The PostgreSQL parser blocks top-level drops, column removal, truncation, DML, arbitrary execution blocks, disabling RLS and unrecognized operations. Other permitted schema changes, including functions, triggers, policies and grants, require signed review. Review function bodies, effective privileges and all side effects manually. Static classification cannot prove SQL safe. Destructive retirement belongs in a separate approved maintenance operation outside automation.

| Action                                     | How to run it                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------- |
| Validate routing                           | `pnpm shops:validate --env staging`                                                    |
| Read protected state                       | `pnpm shops:status --env staging` or `pnpm db:migrations:status --env staging`         |
| Inspect pending versions with no writes    | `pnpm db:migrations:plan --env staging` or `pnpm db:migrations:validate --env staging` |
| Inspect previous releases                  | `pnpm db:migrations:history --env staging`                                             |
| Identify retry candidates without applying | `pnpm db:migrations:retry --env staging`                                               |

Hosted CLI inspections need server-side settings from a secure session including matching `SHOP_ENV`. Use the protected workflow to avoid distributing credentials to laptops. `--env local` uses fixtures and reports no hosted validation. The optional `TEST_SUPABASE_CLI` absolute path enables actual CLI pushes to the disposable loopback cluster in `pnpm test:db`, as in CI. Set `PG_BIN` to the PostgreSQL binary directory if needed.

1. In Actions → **CI** → Run workflow choose the trusted branch, `preview` and `staging`. Leave request ID blank. Review every project and review-required version. Repeat separately for production. A preview lists backup requirements without consuming them.
2. For automatic database-only staging set `BEAUTYOS_DATABASE_RELEASES=staging`. Merge a reviewed migration into the trusted branch. To catch up without a new SQL commit, dispatch `database` for staging. This also handles initial setup. Verify the synthetic sales and authorization checks.
3. After review set `BEAUTYOS_DATABASE_RELEASES=enabled` for production. Dispatch `database` with production selected to catch up the current SHA. Subsequent trusted migration pushes run staging then production. Reviewers may need to approve GitHub deployments. If application publishing is also ready, use `BEAUTYOS_RELEASES=staging` then `enabled` for the existing full path. A manual `release` uses the full route. Keep unrelated automatic Vercel deployments off.

## Monitor, retry and resume

See the initial dashboard with local fixtures on [desktop](images/database-migrations-desktop.png) and [phone](images/database-migrations-phone.png). A dash means no verified value is available yet.

Sign in to **Database migrations** on the operator host. The server validates host, bearer digest, origin and rate limits. Ordinary shop portals cannot submit commands. Refresh reads Redis. **Validate & preview** queues a protected dry run. Search by shop, subdomain, project or region. **Details** shows actual reported versions, pending files, required reviews and per-attempt diagnostics. The previous verified registry version can differ from the observed current version after interruption. Unknown values stay blank. Follow **Workflow run** to the Actions summary.

The queue accepts a single pending request per environment under the same Redis lock, expires after 24 hours and rejects mismatched retry IDs. The request never supplies a branch, SQL, project target or secrets. A running coordinator holds the lock. Wait for it to finish before another operation.

- **Without GitHub dispatch credentials** run CI manually for that environment with `preview` or `retry` after queuing. A matching manual run consumes the queued request. Automatic push releases need no dispatch token.
- **Optional dashboard dispatch** uses a server-only Vercel secret `MIGRATION_DISPATCH_TOKEN` and server variable `BEAUTYOS_RELEASE_BRANCH`. Use a fine-grained GitHub token restricted to this repository with [Actions write](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event), limited lifetime and no contents write. This is broader than a single workflow permission, so prefer manual consumption where appropriate. The endpoint fixes the repository and workflow and passes only stage, mode and request ID. The workflow must exist on the default branch. If dispatch fails the queue remains available. Do not expose the token through Vite, Expo or Global Config.
- **Retry failed release** and **Resume release** reconfirm the revision and possible application publication. Dispatch `retry` only when the trusted branch still points at that exact SHA. Production retry checks the matching successful synthetic staging record first. If the branch moved, use **Re-run jobs** on the original trusted GitHub run. Never move a branch backwards to resume.

## Backup and recovery

Supabase [backup coverage](https://supabase.com/docs/guides/platform/backups) varies by plan. Do not assume PITR. Back up each project regularly, and take a coordinated recovery point before high-risk work. Pause writes and uploads for a consistent snapshot. Record counts, financial totals, Auth configuration, migration versions and current schema. Keep encryption keys separately, restrict recovery access and use immutable off-site retention.

On Free projects use the [Supabase CLI backup and restore procedure](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) with Docker and authorized credentials injected only on a private recovery host. Run on a restricted encrypted volume outside the checkout. Have the recovery operator supply the verified ref and private destination before running these commands.

```sh
set -eu
umask 077
: "${PROJECT_REF:?}" "${PRIVATE_DIR:?}"
mkdir "$PRIVATE_DIR"
supabase db dump --remote="$PROJECT_REF" --role-only -f "$PRIVATE_DIR/roles.sql"
supabase db dump --remote="$PROJECT_REF" -f "$PRIVATE_DIR/schema.sql"
supabase db dump --remote="$PROJECT_REF" --data-only --use-copy -f "$PRIVATE_DIR/data.sql"
supabase db dump --remote="$PROJECT_REF" --schema supabase_migrations -f "$PRIVATE_DIR/history.sql"
supabase db dump --remote="$PROJECT_REF" --schema supabase_migrations --data-only --use-copy -f "$PRIVATE_DIR/history-data.sql"
```

Confirm which managed schemas, roles, modifications and secrets your export covers. Capture any excluded customizations separately. Database backups contain Storage metadata only. Archive receipt bytes using [the existing receipt procedure](recovery.md) and include branding and other required buckets. On paid projects check the latest successful managed backup and retention as well. Verify recovery into an isolated target with outbound mail, integrations and clients disabled. Check the restored schema and bindings, Auth access, receipts, RLS, owner reports, account and stock totals. Encrypt and retain the verified archive. Never upload dumps or keys to GitHub.

### Authorize high-risk SQL

The worker checks a signed recovery operator attestation. It verifies the evidence and freshness offline, with no read access to backup bytes. A human is responsible for actually restoring and validating the archive. A provider backup listing alone is insufficient.

Generate a separate Ed25519 signing key for each environment once on the private recovery host. Keep the key file on the access-controlled encrypted volume. Store only the public output in GitHub variable `BACKUP_PUBLIC_KEY`.

```sh
umask 077
openssl genpkey -algorithm ED25519 -out "$PRIVATE_KEY_PATH"
openssl pkey -in "$PRIVATE_KEY_PATH" -pubout -outform DER | openssl base64 -A
```

After SQL review and the successful restore, use the exact reviewed checkout with its locked dependencies, on that recovery host. Replace placeholders below. The signing tool hashes the nonempty encrypted archive, binds the ref, environment, SHA, source and target versions and checks the signature before returning JSON.

```sh
export SHOP_ENV=staging PROJECT_REF='<REF>' FROM_VERSION='<CURRENT_VERSION>'
export GITHUB_SHA='<REVIEWED_COMMIT_SHA>' BACKUP_PUBLIC_KEY='<BASE64_PUBLIC_KEY>'
export BACKUP_ARCHIVE='<ABSOLUTE_ENCRYPTED_ARCHIVE_PATH>'
export BACKUP_SIGNING_KEY='<ABSOLUTE_PRIVATE_KEY_PATH>'
export BACKED_UP_AT='<ISO_UTC_SNAPSHOT_TIME>' RESTORE_VERIFIED_AT='<ISO_UTC_RESTORE_TEST_TIME>'
export CONFIRM_REVIEW="$PROJECT_REF@$GITHUB_SHA"
node scripts/approve-backup.mjs
```

Combine the output entries into the protected `MIGRATION_APPROVALS` object keyed by ref. Keep evidence property order intact. Each affected nonempty database needs its own signature. Evidence must be at most 24 hours old, including at the immediate pre-write recheck. Rehearse on staging, refresh expired evidence and remove approvals after completion. Empty installations with review-required files use the separate fresh SHA approval. There is no automatic rollback across databases.

### Partial release runbook

1. Stop dispatching. Check the Actions run, Redis report, per-ref `previous`, `current`, `target`, `applied`, `pending`, error category and timestamps. `inactive` means excluded. `blocked` means a gate failed. `skipped` means the batch was never started. `passed` means verification succeeded. A failed publication can follow successful database verification.
2. For a killed worker verify the old runner and database operations have fully stopped. Back up the operations document. A trusted Redis administrator may compare and delete **only** the matching value of `beautyos:<stage>:lock` atomically. Never delete the state key or expire an active lock. The workflow will not steal locks.
3. Reinspect Supabase history and inventory. If a push committed before verification, compare with the reviewed expected schema, constraints, access and totals. Only for an interrupted target set the temporary `RECOVERY_APPROVALS` secret to `{"PROJECT_REF":{"environment":"<STAGE>","commit":"<FULL_SHA>","fingerprint":"<VERIFIED_INVENTORY_FINGERPRINT>","structure":"<VERIFIED_STRUCTURE>"}}`. Use both digests from the reviewed inventory. Legacy fingerprint-only approvals cannot authorize changes to a previously recorded structure. Never approve unexplained differences. Renew signed evidence if the remaining high-risk changes start from a different version.
4. Rerun the same SHA. Each attempt revalidates the whole fleet. The CLI pushes only pending files. Already completed versions remain in place. If the canary fails again, stop. Do not edit applied SQL, use migration repair, reset databases or attempt cross-project rollback. Prefer reviewed forward fixes once the incident is reconciled. Escalate irreconcilable history to the database owner for approved isolated recovery and cutover. Reconcile ambiguous EAS or Vercel outcomes with the [existing procedure](shops.md#recovery).
5. Recheck every project, staging smoke results, old-client compatibility and application delivery. Remove approval entries and record the incident.

## Troubleshooting and limits

| Symptom                                                 | Check                                                                                                                                                                                   |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No deployment job                                       | Trusted branch, event, switches, environment deployment rules, required reviewers and CI results. Enabling a variable alone does not trigger a push.                                    |
| Credentials missing, invalid, reused, expired or denied | Ref spelling, exact stage, token scope, membership, expiry, region, password and map format. A 401 can mean expiration or revocation.                                                   |
| Identity or binding mismatch                            | Check the approved organization, region and single installation row. Never point a second shop at that project.                                                                         |
| History or schema drift                                 | Compare the registered schema, immutable Git chain and actual catalog with a clean compatible database. Investigate missing objects and extra versions before proceeding.               |
| CLI failure or timeout                                  | Check pinned binary, DB network restrictions, login permissions, DDL permissions and current history. Only safe reads receive bounded transient retries. Writes require reconciliation. |
| Backup review required                                  | Verify ref, stage, source version, target, SHA, archive digest, signing key, signature and age.                                                                                         |
| Routing or staging gate                                 | Compare Global Config with Redis. Check both synthetic projects, staff accounts, products and drawers. Do not use customer accounts.                                                    |
| Worker busy                                             | Wait for the active run or follow stale-lock recovery.                                                                                                                                  |

[GitHub secrets](https://docs.github.com/en/actions/reference/security/secrets) are limited to 48 KB per secret. Structured values may not be fully redacted. Never log the map, subprocess output or raw provider errors. Before reaching this limit implement a vault adapter behind `environmentCredentials().resolve(ref)` with environment isolation and an audited short-lived identity. Monitor Redis command, memory and payload limits as retained reports grow. Archive protected reports before capacity is exhausted, preserving release cursors, the immutable manifest and all unfinished work.

GitHub-hosted runners have [execution and usage limits](https://docs.github.com/en/actions/reference/limits). This worker caps a job at 240 minutes and a CLI operation at ten minutes. [Concurrency queues](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) have finite capacity. Monitor cancellations and rerun the trusted revision if necessary. Supabase Free may pause inactive databases and lacks guaranteed managed backups. Vercel Hobby has [usage limits](https://vercel.com/docs/plans/hobby) and [personal or non-commercial terms](https://vercel.com/legal/terms). Confirm commercial hosting eligibility and custom environment support separately. The migration worker itself runs on GitHub and adds no paid secret-manager dependency.
