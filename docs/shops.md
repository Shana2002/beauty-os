# BeautyOS shop operations

## Current state

The shared portal and Expo app select one independent Supabase project per salon. A code selects a shop. It grants no role. Clients get the environment, immutable shop ID, slug, display name, project reference, exact API URL, publishable key, revision, branding and a verified legacy-storage flag. Sales, employee accounts, sessions, attachments and all POS tables stay in that project's Auth, Postgres and Storage. Branch IDs, LKR amounts, Colombo business dates and existing receipt numbers are unchanged.

**Hosted baseline unverified.** [baseline.json](../platform/baseline.json) records the original 11 SQL files at `d0bbb9d` and the development project reference `ctrrbykwbsggdpcxbjjb` identified in the old validator and local settings. Never use that test reference in production. No hosted project, domain, token, subscription, release or store entry was changed. A real production reference, owner approval and hosted inventory are still required. The Android application remains `lk.flashsalon.staff`. No prior iOS identifier, EAS project, native directories, push service, mobile deep links, service worker or scheduled shop jobs were found.

| Progress                          | Evidence                                                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [x] Record original behavior      | Vite 7.3.7, React Native 0.88.1, Expo 58.1.1, pnpm 10.34.9, Node 24.19.0. Baseline had 55 passing tests, clean types, web and Android builds.                                                                                                                |
| [x] Replace build-time clients    | [Shared contract](../packages/shared/src/shop.ts), [routes](../platform/http.mjs), web startup, mobile activation and scoped storage. Both Vercel roots forward to the same handlers.                                                                        |
| [x] Verify locally                | 74 Node tests, local PostgreSQL 18.3 with synthetic Auth and Storage schemas, two databases, upgrade, parallel checkouts, cold-copy restore and deterministic file bytes. Tested browser hosts and Expo Go selector, switching and restart on Medium_Tablet. |
| [x] Prepare deployment            | Pinned CLI flags checked, both mobile platforms exported, bundle scan and workflow lint passed. Provisioning and release failure tests use provider doubles.                                                                                                 |
| [ ] Hosted rehearsal              | Independently verify the baseline, test real Auth, Storage, Edge, two staging projects, wildcard TLS and managed provisioning. Docker was offline during local checks.                                                                                       |
| [ ] Device and production rollout | Test QR camera permission denial, offline upgrade of a signed copy with synthetic work, both EAS channels, store signing, rollback and owner approval.                                                                                                       |

## Operator panel

Run `pnpm admin` and open [admin.localhost:5173](http://admin.localhost:5173). With the built-in demo shops and no operator token configured, the Vite server allows a preview only on this computer. Branding changes affect the local directory immediately. Setup requests stay in the queue. Restarting Vite clears all demo changes. Use sample details only. The preview creates no cloud projects, sends no mail and publishes no releases.

For hosted access open `https://admin.<BASE_DOMAIN>` for the intended environment and sign in with the operator token described in [One-time setup](#one-time-setup). Verify the environment in the top bar. The operator token stays in memory until sign-out or reload. A salon owner or cashier account cannot sign in here. A custom `LOCAL_SHOPS` directory also requires an operator token and a configured digest.

1. **Shops** lists every registered salon in this environment. Search by name, host, shop ID or project reference. Select the salon to check its status, open its portal or view its schema and most recent release.
2. **Add shop** creates a request. Choose a new project or an independently verified existing project. Prepare the worker credentials first. Check the address, owner, region and cost before choosing **Confirm and queue**. The **Setup queue** shows each step. Only untouched requests can be cancelled. For failures, check the request ID in the worker logs, resolve the problem and then choose **Retry setup**.
3. **Edit branding** changes the display name, accent color and receipt footer. For a custom logo, first place a versioned PNG, JPG or WEBP in the shop’s public `branding` bucket. Enter only the filename, such as `logo-v2.png`. Leave it blank to restore the BeautyOS default. Hosted edits wait for **Process shop requests**. Refresh the directory to verify the result. A failed revision can be retried under **View branding**. Open the shop again to pick up the published revision.
4. **Mobile activation** shows the selected active shop’s code. Use **Download QR** or copy the code, then scan or enter it in the staff app for the same environment. Confirm the displayed salon and sign in. The code selects a shop and grants no access to sales or customer data.
5. **Releases** shows current shop versions and the last five release reports. Select a commit to check each database, web verification or rollback, and Android and iOS publication. A published update still needs installation on devices. Use **Open GitHub Actions run** on new workflow reports to review logs and manage retries under the existing approval rules. Resolve the cause of a failure before rerunning the same commit.

Use the refresh button to check worker progress. The question mark opens the in-app guide. Sign out when finished.

## Local checks

Use PowerShell in the repository root. The fixture commands contact no provider. Both sample slugs already exist in the local routing demonstration. A dry run describes the requested operation and flags this fact.

```powershell
pnpm install --frozen-lockfile
pnpm shops:validate --env local
pnpm shops:adopt --slug flash --env local --dry-run
pnpm shops:create --slug neshe --name "Neshe Salon" --env local --dry-run
pnpm shops:migrate --env local --all --dry-run
pnpm shops:status --env local
pnpm lint
pnpm typecheck
pnpm test
pnpm test:isolation
pnpm test:release
$env:PG_BIN = 'C:\Program Files\PostgreSQL\18\bin'
pnpm test:db
$env:EXPO_NO_DOTENV='1'
$env:EXPO_PUBLIC_ENVIRONMENT='local'
$env:EXPO_PUBLIC_API_ORIGIN='http://127.0.0.1:5173'
$env:VITE_ENVIRONMENT='local'
pnpm build
pnpm build:mobile
pnpm scan
pnpm admin
```

On this workstation the tested portable PG_BIN is `$PWD\.local\pg18\pgsql\bin`. Use a PostgreSQL distribution with btree_gist. The test runner starts and removes its own temporary cluster. The two synthetic databases reuse user IDs, email, session IDs and the same invoice request key. One takes the new migration after financial activity. Tests verify preservation, idempotency, file policy, role, issuer, inventory and recovery. They exercise actual SQL policies, with simulated JWT claims. The existing type generator inspects public RPCs. No public signature changed.

Open [Flash](http://flash.localhost:5173), [Neshe](http://neshe.localhost:5173) and [operations](http://admin.localhost:5173). A naked localhost or unregistered name deliberately fails. For the emulator, in a second terminal run the following. Local fixtures support routing, confirmation and switching only until the services below are started.

```powershell
$adb="$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
foreach ($port in 5173,54321,55321) { & $adb -s emulator-5554 reverse "tcp:$port" "tcp:$port" }
$env:EXPO_NO_DOTENV='1'
$env:EXPO_PUBLIC_ENVIRONMENT='local'
$env:EXPO_PUBLIC_API_ORIGIN='http://127.0.0.1:5173'
pnpm staff
```

Use `FLASH-DEMO` or `NESHE-DEMO`. The checked-in templates contain no project credentials. Development Metro defaults to local fixtures if the API origin is absent. Existing ignored .env files are untouched. Remove obsolete VITE_SUPABASE_* and EXPO_PUBLIC_SUPABASE_* entries from provider settings before building. Never copy a staff .env into the portal.

### Optional full local Supabase stacks

With Docker Desktop running and Supabase CLI 3.6.0 on PATH, prepare new local work directories. The helper copies only application migrations, functions and local configuration. It skips an existing stack to protect data. Keep its migration files synchronized for subsequent work. Do not link either stack. Start with fresh empty fixture projects only. Run in a separate terminal with the Vite server stopped.

```powershell
node scripts/local-shops.mjs
$rows = node --input-type=module -e "import {fixtures} from './platform/directory.mjs';console.log(JSON.stringify(fixtures()))" | ConvertFrom-Json
foreach ($row in $rows) {
  $dir = ".local/stack-" + $row.config.slug
  supabase start --workdir $dir *> $null
  if ($LASTEXITCODE) { throw 'Check Docker and the local port range' }
  $status = supabase status --workdir $dir -o json 2>$null | ConvertFrom-Json
  if ($status.PUBLISHABLE_KEY -notlike 'sb_publishable_*') { throw 'Check the local publishable key in Studio' }
  $row.config.publishableKey = $status.PUBLISHABLE_KEY
}
$env:LOCAL_SHOPS = ConvertTo-Json -InputObject $rows -Depth 6 -Compress
pnpm admin
```

Use Studio ports 54323 and 55323, mail ports 54324 and 55324. Follow the [owner setup](../README.md#start-the-apps-and-invite-the-first-users) independently. If necessary run `supabase functions serve invite-employee --workdir .local/stack-flash` and the equivalent for `stack-neshe`. Keep each invitation on its exact local origin. The mock references are for loopback routing only. Do not insert hosted installation rows in these Docker fixtures. Use the disposable SQL suite to exercise issuer enforcement. Stop with `supabase stop --workdir .local/stack-flash` and the corresponding Neshe command. Do not use a reset or no-backup flag.

## One-time setup

Use the [server setting names](../platform/.env.example) as a checklist. Split them between runtimes. Never load this entire file into a client. Use separate org credentials, Redis databases, Global Config stores, domains, project lists and mobile channels per environment. Protect the release branch, require review of workflows, restrict each GitHub environment to that branch and require a production reviewer.

| Location                     | Settings and purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel project               | Prefer repository root, Node 24 and the checked-in vercel.json. Disable Git production deployments and additional deploy hooks. Set `SHOP_ENV`, `VITE_ENVIRONMENT` and `ADMIN_DEPLOYMENT_TARGET` to the same stage. `BASE_DOMAIN` is a lowercase DNS suffix without protocol or port. Assign a custom staging environment. Keep branch previews isolated and free of production secrets.                                                                                                              |
| Vercel Functions only        | `GLOBAL_CONFIG` is the read connection. Connect a dedicated [Vercel Global Config](https://vercel.com/docs/global-config) store. Seed the item `shops` as an empty JSON array. Set `OPS_REDIS_URL`, `OPS_REDIS_TOKEN` for a protected, single-primary, persistent, non-evicting Upstash REST database. Use strong primary reads, TLS, backups and scoped access. No Supabase management or write-to-directory token goes to Vercel.                                                                   |
| Operator identity            | Generate a unique random 32-byte base64url bearer token in a password manager. Give it to the named platform operator. Put only its lowercase SHA-256 hex digest in `OPERATOR_SHA256`. Rotate on staff change and protect the admin host with MFA at the perimeter. No digest means denied. Enter the token on the admin origin only. A local digest requires a token for the in-memory test directory.                                                                                               |
| GitHub environment variables | `CONFIRM_SHOP_ENV` equals the protected environment name only when enabling mutations. Also set `BASE_DOMAIN`, `SUPABASE_ORG` (slug), `GLOBAL_CONFIG_ID`, `CANARY_REF`, `EAS_PROJECT_ID`, `BEAUTYOS_IOS_BUNDLE_ID`. Set `INSTALLED_ANDROID_RUNTIME` and `INSTALLED_IOS_RUNTIME` only from verified installed builds. Leave unknown fingerprints unset.                                                                                                                                                |
| GitHub environment secrets   | Separate restricted `SUPABASE_ACCESS_TOKEN`, `GLOBAL_CONFIG_WRITE_TOKEN`, `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`, `EXPO_TOKEN` and matching protected Redis settings. Supply `SHOP_DATABASE_PASSWORDS` as a JSON object keyed by slug with a distinct random database password per project, minimum 16 characters. `SHOP_SMTP` maps new slugs to objects with host, port, user, password and sender. Reserve both secrets before queuing a paid create. Do not store either in routing. |
| Expo / EAS                   | One BeautyOS project, one verified iOS bundle identifier and the existing Android package and signing key. Set `EAS_PROJECT_ID`, `BEAUTYOS_IOS_BUNDLE_ID`, `EXPO_PUBLIC_ENVIRONMENT` and `EXPO_PUBLIC_API_ORIGIN` in each EAS environment. Preview targets staging only. Production targets production only. Use the exact HTTPS api subdomain. Configure preview and production channel-to-branch mappings and signing credentials before using noninteractive builds.                               |
| Per-project Edge Function    | The worker sets SHOP_PROJECT_REF, ADMIN_ORIGIN and optional LEGACY_ORIGIN. The function uses Supabase-provided local project keys and validates the caller with Auth and the privileged invite_target RPC. Keep service credentials in the project's Edge runtime. No platform access comes from a salon role.                                                                                                                                                                                        |

For `BASE_DOMAIN=example.com` the examples are `flash.example.com` and `neshe.example.com`. Add the wildcard to the single Vercel project and follow [Vercel domain validation](https://vercel.com/docs/domains/working-with-domains). Inventory existing MX, TXT, CAA and other records first. Use a delegated suffix if needed, preserve unrelated records, complete DNS ownership and wildcard certificate validation, then test TLS and exact hostnames. Keep root, www and preview hosts outside shop routing. Reserve admin for the operator and api for mobile. Do not add a proxy that rewrites Host from arbitrary forwarding headers. Public routes use 60 requests per minute per trusted client address and no-store. There is no shop list, shared cookie or cached current shop.

## Adopt the original salon

1. Get the verified project reference from the owner. Confirm the org, region, old hostname, actual Auth issuer and owner account. Use the default Supabase project origin. A custom Auth issuer needs explicit engineering review. Preserve independent JWT signing keys. Verify a recent database backup, archive private Storage bytes and rehearse on a disposable copy using [recovery.md](recovery.md). Record counts and sums for users, customers, invoice and payment numbers, totals, stock and receipt hashes. Never put production data into fixtures or the repository.
2. In a protected operator shell, inject read-only Management API access and the matching organization, environment and base domain. Use the following PowerShell commands after setting the owner-approved variables. The inspection uses read-only queries and records only catalog identifiers and digests. Keep the output private.

```powershell
$env:SHOP_ENV='development'
$env:BASE_DOMAIN='dev.example.invalid'
$ref='ctrrbykwbsggdpcxbjjb'
supabase migration list --remote=$ref
pnpm shops:adopt --slug flash --name "Flash Salon" --owner $owner --region $region --ref $ref --env development --inspect --dry-run
```

3. Compare all versions and the [catalog inventory](../platform/inventory.sql) with a clean application of the matching [migrations](../supabase/migrations). Review private salon tables, public RPC signatures, sequences, views, extensions, constraints, grants, RLS, auth triggers and calendar publication. Inspect Auth settings, MFA, SMTP, redirect URLs, Storage buckets and policies, Edge secrets by name, webhooks, cron and external jobs separately. Existing roles are admin with MFA and staff, plus scheduling-only profiles. No new manager or platform role is implied. The original temporary HTTP setup migrations do not send mail or create an owner on an empty project. Do not replay schema creation, reset production or repair history by assumption.
4. Only after equivalent history and a successful restore rehearsal, store `ADOPTION_APPROVALS` keyed by reference with `slug`, reviewed `fingerprint` and the exact ordered string array `versions`. A different baseline must be reconciled manually. Use **Existing** in operations or repeat the matching CLI command with `--apply` replacing both inspection flags in the protected environment. Approved writes also require matching CONFIRM_SHOP_ENV. A queued request has a generated immutable shop ID. Configure LEGACY_HOST, LEGACY_SHOP_ID and LEGACY_PROJECT_REF together in Vercel for the original shop only. Set the host and reference on the worker too. Keep the old exact origin and its /welcome redirect in Auth. Users sign in again on a new origin.
5. Run the protected onboarding worker. It validates the project before targeting pending versions. New migration 20261224075929 adds private installation metadata, an issuer guard on top of existing session checks, and a separate public branding bucket. Only upload reviewed public graphics there. The receipts bucket stays private. No login, password, sequence or business row is copied. Recompare counts, totals, receipt download and appointment updates. Test an old client before continuing.

**Register recovery.** Finish checkouts and sync all accounts before installation. Upgrade in place with the original certificate. Never uninstall or clear storage. Old flash-staff.db records are addressable only for the operator-verified legacy mapping and exact original environment, URL, Auth UUID and employee ID. The previous refresh credential is ignored. Unmatched work stays quarantined. Preserve the device, record its original project and account, and reconcile receipt request IDs against that project with the owner. Reopen with the exact verified binding or a compatible signed recovery build. Do not edit ledger owners or attach a new project to recover a queue.

## Onboard and release

- Start on an isolated staging suffix. Prepare a working initial Vercel deployment and a verified rollback deployment in each environment before using automatic promotion. Protect production and leave automation disabled. Use `BEAUTYOS_RELEASE_BRANCH` for the approved branch. With `BEAUTYOS_ONBOARDING=staging`, manually dispatch **Process shop requests** for staging. With `enabled`, the scheduled worker also processes production on the default branch. A different release branch needs manual dispatch. The CLI equivalent in an approved checkout is `pnpm shops:worker --env staging --apply` with GITHUB_SHA equal to HEAD and the pinned tools on PATH.
- On the reserved admin host review the exact hostname, owner, region and costs. Confirm once. The worker creates via the [Management API](https://supabase.com/docs/guides/integrations/supabase-for-platforms), stores the returned reference, waits for healthy services, dry-runs and applies the reviewed chain, configures Auth and the employee function, tests anonymous denial, reserves and invites one owner, then publishes routing and a selector-only QR. A new project contains schema defaults only. Use **Retry** after correcting a failed step. If creation timed out, reconcile by the recorded job UUID in the project name. An unresolved creation or invitation is blocked until independently verified. Never delete a project or blindly resend an invitation.
- For a no-build change, copy [brand.example.json](../platform/brand.example.json) to a protected local file. Use a versioned PNG, WEBP or JPG in the same project's public branding bucket or null. Run `pnpm shops:brand --slug neshe --file .local/brand.json --env staging --apply` in the approved worker shell. The revision increases. Reopen the portal or allow the register's next verified refresh. Keep the ledger's original financial data unchanged.
- Designate exactly two synthetic staging projects. Set STAGING_ACCOUNTS as a protected reference-to-email/password object for two active staff accounts with matching fictional emails and different passwords. Stock and activate a counted product with code STAGE-OIL in each. Close any prior-day drawers and replenish test stock. The staging gate opens a test drawer if needed, posts a cash sale per project, retries the same keys, compares stock, verifies receipt totals and tests foreign tokens against REST, RPCs, files and Edge. These steps write synthetic staging data. Do not reuse production credentials.
- Set `BEAUTYOS_RELEASES=staging` first. Inspect the CI summary and verify both web hosts, mobile code confirmation, camera and receipt retrieval. After a successful rehearsal and approval set `enabled`. Branch checks run without secrets. Protected jobs use the same SHA and compare against the last successful release. The durable store serializes provisioning and release work. Vercel Global Config holds only routing. It never serves as a lock.
- Every active reference is checked against its own installation row, inventory, credentials and history. Supabase CLI 3.6.0 uses explicit `--remote=<ref>`, dry-run and `--skip-vault`. Canary first, then batches of two. Failures block dependent publication. Disabled entries keep their versions. A directory disable blocks resolution only. **No suspension service is offered.** Existing sessions and direct clients may continue under project policies. Drain and reconcile offline work before any planned disable, independently revoke access at the project if required, then catch up and reverify before reactivation.
- Vercel CLI 69.1.0 stages a production deployment with `--skip-domain`, promotes once, checks the commit header and shop identity on up to two active hosts and checks mobile resolution. Staging uses its isolated custom environment. EAS CLI 28.5.0 compares each installed runtime with the [fingerprint policy](https://docs.expo.dev/eas-update/runtime-versions/). Matched JS changes go to EAS Update. Native or uncertain changes request signed builds. Submit reviewed binaries through the store process. A group or build ID does not prove installation. The [development APK channel](deployment.md) remains separate. Updates download when signed out with no queued work and take effect on a subsequent cold launch. There is no forced register reload.

## Recovery

Read the protected status, record project, commit and failed step, then rerun the same SHA after fixing the cause. Successful versions remain in place. Unknown migrations, stopped workers or a changed inventory block progress. For a crash, verify the prior runner is dead and back up the protected state before an operator compares and clears only its matching `beautyos:<environment>:lock` value. Do not clear the state key. Inspect interrupted database history and verify its fingerprint. If needed, authorize that specific post-interruption fingerprint in RECOVERY_APPROVALS keyed by project and remove it after reconciliation. Prefer additive fixes, small backfills and a later retirement once installed clients permit it.

Production web smoke failure triggers promotion of the saved previous deployment and blocks mobile. If automatic recovery fails, verify the recorded ID and run `vercel promote $previousDeployment --yes` with the correct team and project. For compatible mobile rollback use EAS dashboard Republish on the known-good update group for the matching runtime and branch. Halt native rollout in App Store Connect or Play Console and ship a new signed compatible build. Keep the working web release after mobile failures. Reconcile ambiguous mobile results in EAS, set MOBILE_RECOVERY for that commit and platform to a verified group/build ID or `retry` only after checking no publish succeeded, and rerun. Never downgrade the database to match a client.

See [Supabase migration management](https://supabase.com/docs/guides/deployment/managing-environments), [publishable keys](https://supabase.com/docs/guides/getting-started/api-keys), [Vercel promotion](https://vercel.com/docs/deployments/promoting-a-deployment), [Expo update delivery](https://docs.expo.dev/eas-update/how-it-works/) and [GitHub environment secrets](https://docs.github.com/en/actions/concepts/security/secrets).
