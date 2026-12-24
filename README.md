<img src="apps/staff/assets/flash-salon.png" alt="Flash Salon Studio logo" width="88" />

# Flash Salon Studio

[![CI on main](https://github.com/Shana2002/flash-salon-app/actions/workflows/ci.yaml/badge.svg?branch=main)](https://github.com/Shana2002/flash-salon-app/actions/workflows/ci.yaml)

Flash Salon Studio manages appointments, checkout, stock and daily cash reconciliation for a salon in Kochchikade, Sri Lanka. The Android staff app and web admin portal share a Supabase backend. Both use LKR and the Asia/Colombo business day.

**[Download the latest Android APK](https://github.com/Shana2002/flash-salon-app/releases/latest/download/app.apk)** · [Release notes](https://github.com/Shana2002/flash-salon-app/releases/latest) · [SHA-256 checksum](https://github.com/Shana2002/flash-salon-app/releases/latest/download/app.apk.sha256)

> [!IMPORTANT]
> This APK is a **development build**. It connects to the shared development database. Use a test staff account and fictional customer details. Other testers can see changes you make.

[Install the APK](#install-the-android-app) · [Run locally](#run-locally) · [Try the workflows](#development-walkthroughs) · [Run checks](#check-the-implementation) · [Deploy](#builds-and-releases)

| Component | What you can do |
| --- | --- |
| [Android staff app](apps/staff) · Expo and React Native | Book visits, take payments, record expenses and submit drawer counts on a phone or tablet. |
| [Admin portal](apps/admin) · React and Vite | Manage employees, prices and stock, verify transfers, issue refunds, close drawers and export reports. |
| [Shared package](packages/shared) · TypeScript | Validate data and share checkout, scheduling, cash and reporting logic between clients. |
| [Supabase backend](supabase) | Enforce access, store transactions and private receipts, and send employee invitations. |

## Install the Android app

1. Download the APK and checksum above. In PowerShell, run `Get-FileHash .\app.apk -Algorithm SHA256` in the download folder and compare the result with the checksum.
2. Open the APK on an Android 7.0 or newer device. Choose **Install** on a new device or **Update** over the previous development build.
3. Sign in with an invited staff account. The APK runs without Expo Go or a local development server. To use your own local database, [run from source](#run-locally).

**Updating without losing saved work.** Install [1.1.3](release-notes/1.1.3.md) or later once using the link above. Future releases appear in the app. Save open forms and sync if possible, then tap **Update**. Allow installation from Flash Salon Studio if prompted and confirm **Update** in Android. Tap **Later** to postpone. You can check again on the sign-in screen or under **Account**.

**Do not uninstall or clear storage.** If Android rejects the update, keep the existing installation and contact the developer. The installer must recognize the same package and signing certificate to preserve local records.

Developed by [bytelooptechnologies.com](https://bytelooptechnologies.com).

## Offline work in Android 1.1.0

Use a build of [1.1.0](release-notes/1.1.0.md) or later. Sign in online and let the app load the catalog, employee roster, current drawer, categories, recent customers and seven days of appointments. Open or refresh today's drawer online before taking payments. Search for other customer profiles and open other calendar dates online to cache them.

The same staff member can reopen the app offline for up to 12 hours of inactivity. A new login, account switch or expired session needs internet. The app saves the open bill, submitted payments, customer edits, bookings, visit changes and expenses with receipt attachments in private SQLite storage on that device. Unsubmitted forms other than the bill are temporary. The customer list includes up to 500 recent or previously loaded profiles. A date without a downloaded schedule uses the saved roster for tentative bookings.

Tap the status banner or open **Account → Sync status**. Keep the app open with the original staff account when internet returns. After access is verified, the app sends pending entries automatically. An interruption keeps the same request ID for retry. Check **My bills & payments** for a confirmed receipt. Transfers still need admin verification.

**Needs attention** means the server rejected an entry. Check the reason and linked entries, then use **Retry original request** if the issue has been fixed. For a permanent conflict such as a closed drawer or a taken slot, reconcile the records and any money with the owner. **Reconciled with owner** archives the rejected entry and its listed dependents locally and stops retries. It does not create a server record. Do not collect a payment twice.

Cash shows an estimate during an outage, using the last drawer snapshot plus this account's unsynced cash sales and expenses. Opening or counting requires internet and a refreshed drawer. Sync all staff devices before closing the shared drawer. Signing out retains unsynced work for the original account. Uninstalling or clearing app data removes that local copy.

## Run locally

Use Node.js 24, pnpm 10.34.9, Supabase CLI 3, Docker and an Android emulator or device. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
supabase start
supabase status
```

New local projects apply the [database migrations](supabase/migrations) on startup. For an existing local stack, run `supabase migration up --local` to apply pending migrations.

### Configure both clients

Copy each example to the indicated path if the file is missing. Use the **publishable key** from `supabase status` in both files. Keep `.env` files out of Git.

| Client | Example | Local file | Default API URL |
| --- | --- | --- | --- |
| Admin | [Admin template](apps/admin/.env.example) | `apps/admin/.env` | `http://127.0.0.1:54321` |
| Staff | [Staff template](apps/staff/.env.example) | `apps/staff/.env` | `http://10.0.2.2:54321` |

The staff URL reaches the host from the Android emulator. For a physical device, set `EXPO_PUBLIC_SUPABASE_URL` to a development URL reachable from the device.

### Start the apps and invite the first users

1. Open the local Studio URL from `supabase status`. If the project has no owner, paste [bootstrap.sql](supabase/bootstrap.sql) into the SQL editor, replace the sample address there and run it once. This reserves the first owner profile.
2. In three separate terminals, run `supabase functions serve invite-employee`, `pnpm admin` and `pnpm staff`. Open [the local admin portal](http://localhost:5173) and use the Expo terminal to launch Android.
3. In Studio, choose **Authentication → Users → Invite user** and invite the reserved address. Open the link in the local email inbox on the admin computer. Set a password of at least 12 characters, scan the setup QR code with an authenticator app and verify the code to finish administrator sign-in.
4. In the portal, choose **Employees → Invite employee**. Choose **Staff** and enter the employee’s email. For a scheduling-only profile, choose **No login**.
5. Open the staff invitation in the local inbox and set the password on the portal’s `/welcome` page. Staff sign in on Android. Administrators sign in on the web with MFA.

## Builds and releases

| Workflow | Trigger | Result |
| --- | --- | --- |
| [CI](.github/workflows/ci.yaml) | Branch pushes, pull requests and manual runs | Checks types, runs unit and database tests, builds the portal and bundles the Android app. |
| [Vercel deployment](.github/workflows/deploy.yaml) | Successful CI on `main` | Builds the portal with production settings and deploys `apps/admin/dist`. |
| [Android development APK](.github/workflows/android.yaml) | Version tag, published release or manual run on `main` | Tests, builds and signs the APK. Tagged builds publish the APK, checksum and update manifest to GitHub Releases. |

**Vercel setup.** Add `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` as GitHub repository secrets. Configure the production Supabase URL, publishable key and environment in Vercel. When all three secrets are absent, CI can pass with deployment skipped. Check the deployment job for the published URL.

**Android releases.** Increment both versions in `apps/staff/app.json`, add matching release notes and push a `vX.Y.Z` tag from tested `main`. The workflow publishes the [GitHub release](https://github.com/Shana2002/flash-salon-app/releases). A manual run on `main` only builds a test artifact.

See [deployment and signing instructions](docs/deployment.md) for the full configuration. Before launch, complete the [hosted recovery drill](docs/recovery.md) and [device pilot](Flash-Salon-Phase-Plan.md#phase-8).

## Development walkthroughs

Use disposable data for these checks. The examples use different opening balances and stock counts. Start each scenario with the stated values. See the [delivery plan](Flash-Salon-Phase-Plan.md) and [screen reference](Flash-Salon-UI.pdf) for the full sequence.

[Catalog and stock](#catalog-and-stock) · [Cash checkout](#cash-checkout) · [Appointments](#customers-and-appointments) · [Transfers and refunds](#transfers-and-refunds) · [Drawer closing](#deposits-and-drawer-closing) · [Owner reports](#owner-reports)

<a id="phase-35-screen-layouts"></a>

Staff screens show a list and a detail pane at widths of 760 dp or more. On phones, tap a row to open the next step and use the back arrow to return. Open the staff avatar for account controls and receipt history.

<a id="try-phase-2-in-development"></a>

### Catalog and stock

An open drawer blocks additional openings, including the next day. Use the [closing workflow](#deposits-and-drawer-closing) to close it.

1. As an admin, choose **Catalog → Import → Use two sample items → Import new codes**. New codes start inactive. Repeating an import skips existing codes and preserves prices, activation and stock.
2. Open **Services → Wash & blow-dry**. Review the LKR 1,800 price and sample duration of 30 minutes. Check **Active at checkout** and save. Under **Products**, open **FLASH Hair Oil** and review the LKR 1,800 price. Enter an opening count of 2 for this test, activate and save.
3. Open the counted product again and choose **Manage stock & history** to receive units or record a signed adjustment with a reason. Clear **Active at checkout** to retire an item and keep its history.
4. As staff on Android, choose **New bill** and add one of each sample item. Check for **LKR 3,600** in the tablet bill or tap **View bill** on a phone. Edit the provider and product quantity, then clear the draft. The stock count must stay the same. The draft survives a restart and is visible only to the original account.
5. In **Cash**, enter the counted opening float. A difference from the last accepted close requires a note. Open from two devices and confirm both show one session. Refresh **Cash & bank** in the admin portal to verify the amount. Opening a drawer records the starting balance and creates no sale.

<a id="try-phase-3-in-development"></a>

### Cash checkout

The drawer must be open for the current Colombo date. Staff can count an earlier day's open drawer and an admin can close it before the next opening.

1. Activate both sample items, starting with 12 bottles. In **Cash**, open with LKR 5,000. In **New bill**, tap the wash and choose the employee who performed it. Each walk-in service has its own employee selection. Tap the oil to add it directly. On a phone, select **View bill**.
2. Tap the wash to edit it. You can change **Employee** here before payment. Enter 2,100 and “Extra styling time”, then choose **Apply changes**. Check the total of LKR 3,900. Staff can apply price increases and discounts without admin approval.
3. Select **Take payment**, enter 4,000 in cash and confirm. Expect LKR 100 change.
4. In the admin portal, open **Bills & payments** and check the cashier, performer, original price, charged price and reason. On Android, reopen the receipt under **Today → staff avatar → My bills & payments** and compare the receipt number with the portal. Check 11 remaining units in **Catalog** and LKR 8,900 in **Cash & bank**.
5. In **Expenses → Add expense**, record LKR 2,500 from the drawer for supplies. On Android [1.1.2](release-notes/1.1.2.md) or later, tap **Take photo**, allow camera access and photograph the bill. Check the preview before saving. You can **Retake photo**, **Remove**, or **Choose file** for an existing JPEG, PNG or PDF up to 5 MB. Review the receipt in admin **Expenses**. Expected cash stays at LKR 6,400 after review. A reversal requires a reason and adds an offsetting movement to the original source. Bank expenses affect only the bank ledger.
6. Disconnect with an open bill, save a cash payment and restart offline. Verify the payment in **Sync status**, the estimated balance in **Cash** and the disabled count. Reconnect, verify sync, and compare the single receipt and expected balance with the admin portal.

<a id="try-phase-4-in-development"></a>

### Customers and appointments

Use a test project with today's drawer open for payment checks. The calendar uses Asia/Colombo time. Supabase Realtime publishes a counter from `public.calendar_revision`. A change prompts both apps to fetch the selected day with their own access checks. The calendar also checks once a minute.

1. Open **Customers** on either app and save a name and mobile. Try searching by local number and +94 number. A second profile on the same mobile requires explicit confirmation. The portal groups matching numbers under **Shared mobiles**.
2. Enter a birthday manually or leave it blank. With permission, use the on-device suggestion. A legacy V/X number suggests a year in the 1900s. Confirm the century, correct the date if needed and save. The NIC is cleared after the suggestion. Only profile fields go to Supabase. A 29 February birthday shows the next actual leap day.
3. In admin **Customers → Birthdays**, open a profile to correct or remove the date. Clear the marketing checkbox to withdraw consent and save. The two preferences are independent.
4. In admin **Appointments**, select a date, then open **Staff availability** and select an employee to override the usual shift, set leave or block time. Reset a shift to use the employee profile again. Release a block when the time becomes available.
5. From Android **Today → New appointment** (**Book** on phones) or admin **Appointments → New appointment**, choose the customer, start time and a service with a performer. Add more services in the order they will run. Each performer is reserved for their own service duration. Confirm the other device updates. Check that a 10:00–10:45 slot blocks 10:30 for the same employee and allows 10:45.
6. Reschedule a booked visit or mark it cancelled or a no-show. For a visit that goes ahead, use **Check in → Start service → Complete**. Completion alone does not take payment.
7. In **Today**, choose **Create bill** on the completed visit, add any products and use cash checkout. Reopening the visit uses the same bill ID. Only the booked services and performers are restored across devices. Product additions and price edits stay in the current device's draft until posting. Check that one receipt appears on both calendars. Use **Customers → Add to bill** for a customer-linked walk-in or **New bill** for a walk-in without a profile.

<a id="try-phase-5-in-development"></a>

### Transfers and refunds

Use disposable test data with today's drawer open. The app records transactions manually and never initiates a bank transfer.

1. Build the LKR 3,900 mixed bill from [cash checkout](#cash-checkout). Choose **Bank transfer** on Android, enter the reference, check the full amount and today's Colombo time, then choose **Record transfer**. Expect one fewer bottle, an outstanding bill and no collection. Repeat with a completed appointment and check that the calendar shows **Awaiting verification**.
2. In admin **Bills & payments**, select **Awaiting verification** to see pending bills across dates. Open the bill. If the credit is missing from the studio account, choose **Leave pending**. To verify a matching credit, enter the unique bank statement transaction ID and credited amount and choose **Confirm payment**. A screenshot alone is insufficient. Refresh **My bills & payments** on Android to see the receipt. Reusing the same bank entry on another bill must fail.
3. On another transfer, choose **Reject transfer** and enter a reason. The original cashier can reopen today's bill under **My bills & payments** and take cash or report a replacement transfer. An admin can record replacement cash on the original bill across dates. Check that the original bill number and inventory stay unchanged.
4. On a paid receipt, choose **Issue refund**. Set the units to credit on each line, using zero for excluded lines. Only enter sellable product units actually received back. Enter a reason. Choose **Credit only** if the customer is still owed money, then use **Record payout** when paid. Choose cash or bank immediately only if already paid. A LKR 2,000 service refund should produce one credit and one withdrawal without any restock.

<a id="try-phase-6-in-development"></a>

### Deposits and drawer closing

Use a disposable database for the [sample balances](Flash-Salon-Phase-Plan.md#phase-6). Refresh each screen after changes on another device.

1. In admin **Cash & bank**, use **Set opening balance** once with the studio bank balance immediately before the first bank movement recorded in the app. Existing bank movements are included in the calculated balance. Until setup, bank totals stay blank.
2. When cash leaves today's open drawer, choose **Record deposit**, enter the amount and unique slip reference, then **Mark cash in transit**. Check that expected cash decreases and the bank balance stays the same. Deposits in transit remain visible across dates and after closing.
3. Once the bank statement shows the credit, choose **Match bank credit**. Enter the full amount and unique statement transaction ID. Confirmation credits the bank on the confirmation date. A statement entry already used for a customer transfer or deposit cannot be reused.
4. On Android, open **Cash → Start count**. Checkout and cash movements pause across devices. Submit the physical count. If it differs from expected cash, recount and explain any remaining shortage or overage. Before submitting, staff can cancel counting. After submission only an admin can unlock the drawer, which invalidates the count.
5. In admin **Cash & bank**, refresh and check who counted, the amount and the explanation. Approve any remaining difference and choose **Close drawer → Confirm close**. The difference posts separately. A closed day cannot reopen. The next opening compares the physical float with the last accepted count and requires a note for a difference.
6. If the connection drops, use **Check and retry** to resend the original request. After restarting or leaving the screen, refresh the drawer and deposit list before entering anything again.

### Owner reports

Sign in as an administrator with MFA. **Overview** opens on the current Colombo business day. Choose **View report** for a daily summary or **Monthly** for a calendar month through its last available day. Select sales, collections, expenses, cash and bank, employees or products. Use **CSV** or **Print / PDF** to export the selected view. Save exports to protected storage.

Run `pnpm test:db` to check the month boundary with [sample transactions](tests/phase7.sql). A bill issued on 31 January and paid on 1 February appears in January sales and unpaid balances, then in February collections. [Both reconciliation examples](Flash-Salon-Phase-Plan.md#phase-7) yield LKR 28,500 in collections less expenses.

- Sales and credits use posting dates. Collections use settlement dates and deduct payouts when paid.
- Unpaid bills and deposits in transit use the period cutoff. Opening a source record shows its latest status.
- Categories, stock thresholds and booking statuses use the current catalog or calendar.
- Employee completion is completed bookings divided by all bookings assigned to that person. Service revenue follows the performer on each line. The cashier is tracked separately.
- Collections less expenses excludes product costs and other adjustments needed to calculate profit.

## Catalog import format

In **Catalog → Import**, paste a JSON array or select a JSON file with up to 500 items. Each code must be unique after trimming and uppercasing. Use integer cents for prices, minutes for services and a low-stock threshold for products. The import ignores activation and unit counts. Review these separately in the editor.

```json
[
  {"kind":"service","code":"SVC-WASH","name":"Wash & blow-dry","category":"Cuts & styling","price_cents":180000,"duration_min":30},
  {"kind":"product","code":"PRD-OIL","name":"FLASH Hair Oil","category":"Hair care","price_cents":180000,"low_stock":3}
]
```

## Environments

Use a different Supabase project for development, staging and production. Both clients for a given environment use the same project. Keep each environment's values in its own build configuration. Only the project URL, environment name and **publishable** key belong in client builds.

| Setting | Development | Staging | Production |
| --- | --- | --- | --- |
| `VITE_ENVIRONMENT` and `EXPO_PUBLIC_ENVIRONMENT` | development | staging | production |
| `VITE_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_URL` | Local API | Staging HTTPS API | Live HTTPS API |
| `VITE_SUPABASE_PUBLISHABLE_KEY` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Local key | Staging key | Live key |
| Edge Function `ADMIN_ORIGIN` | http://localhost:5173 | Staging web origin | Live web origin |

Set `ADMIN_ORIGIN` without a trailing slash. Serve the Vite entry point for `/welcome` and keep the invitation fragment intact. Keep privileged keys confined to the Edge runtime and the separate backup runner.

Test the migrations in staging before production. After checking the selected project, apply migrations, deploy `invite-employee` and bootstrap an owner independently in each project. The two invitation transport migrations record a temporary setup step on the initial hosted project. Fresh projects skip it before an owner exists. Neither migration sends mail.

### Hosted Auth settings

- Disable anonymous sign-in. Enable email and password sign-in, email confirmation, and TOTP enrollment and verification. Set a minimum password length of 12 characters and configure SMTP.
- In **Authentication → Sign In / Providers**, turn off **Allow new users to sign up**. The local config does not control this hosted setting. The database separately rejects Auth users without a matching active reservation and rejects unconfirmed, uninvited registrations at commit.
- In the email provider settings, enable leaked-password protection if the project plan supports it. In **URL Configuration**, set the site URL to the actual admin origin and allow its `/welcome` URL. For a development browser on the same computer use `http://localhost:5173` and `http://localhost:5173/welcome`. Remote recipients need a reachable HTTPS admin site.
- Public API functions execute as the caller. Only private implementations elevate privileges. The private tables intentionally have no client policies. Direct access is denied and all app access goes through the checked functions.

## Check the implementation

| Command | Scope |
| --- | --- |
| `pnpm typecheck` | Shared code, both clients and the function |
| `pnpm test` | Unit tests for access, checkout, appointments, payments, cash, reports, exports, receipt archives and production settings |
| `pnpm test:db` | Applies all migrations and checks access, concurrency, retries, payments, inventory, reporting cutoffs and isolated recovery |
| `pnpm db:types` | Regenerates public RPC signatures from the migrated database. Zod validates each JSON response. |
| `pnpm build` | Admin production build in `apps/admin/dist` |
| `pnpm build:android` | Expo bundle in `apps/staff/dist`. For an installable APK, use the [Android workflow](.github/workflows/android.yaml). |

Database tests need PostgreSQL binaries on PATH or `PG_BIN` set to their directory. On Windows the default is PostgreSQL 18 under Program Files. Tests use minimal Auth and Storage fixtures and never connect to an existing database. The [recovery drill](docs/recovery.md) compares the restored database and separately archived test receipts with the originals.

### Staging acceptance

- Confirm a public registration fails. Verify a password-only admin session cannot call `owner_summary` or `owner_report` until TOTP verification.
- Invite a staff member, accept the email and sign in on Android. Confirm staff cannot call `owner_summary`, `owner_report`, `save_employee` or `invite_target`. Check that scheduling-only employees have no login.
- Send a password reset email from Supabase Auth to a test account. Open the link at the portal root or `/welcome`, verify the existing authenticator if prompted, and save a new password. Confirm the portal returns to sign-in, the new password works, and reopening the used link shows an error.
- Switch accounts and confirm the previous user's details disappear. Both signed-in admins and staff should be logged out after 12 hours of inactivity. Unfinished admin verification, invitation setup and password resets time out after five minutes of inactivity. Background the staff app and confirm it rechecks access on return.
- Deactivate the staff profile while signed in. The existing session must lose database and receipt access. Re-enable the employee and require a fresh login. Earlier references must remain intact.
- Save an employee twice with the same request key and identical input. Confirm one record and one creation event. Repeat with changed input and confirm rejection.

## Access model

Private tables live in `salon`. Client writes go through named functions. PostgreSQL verifies the session ID, active employee and role on every protected operation. The admin check also requires AAL2. The [Edge handler](supabase/functions/invite-employee/index.ts) verifies the bearer token and calls `invite_target` under the caller's identity before the privileged invitation. An Auth trigger links the reserved email to the invited user. The account email stays fixed after reservation.

Employee saves compare revisions and keep an input hash and resulting ID for retries. Role or active-status changes revoke sessions. The receipt bucket accepts new files under the caller's Auth user ID. Active staff can read their own files and verified admins can review them. The web client keeps sessions in memory. Android uses SecureStore for the refresh token, staff identity and activity time. It rechecks access every 30 seconds while active and online, and before syncing after reconnection. A confirmed access failure returns to sign-in. Offline devices learn about revocations when they reconnect.

Future financial migrations should keep writes private, calculate totals in integer cents on the server, lock affected rows and record movements, audit events and retry results in the same transaction. Timestamps use `timestamptz` and the salon business timezone is Asia/Colombo.
