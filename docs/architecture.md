# BeautyOS application architecture

**24 December 2026 · Current workspace, including the operator panel**

BeautyOS shares one web application and one staff app across salons. **Each salon has its own Supabase project** for accounts, appointments, sales and files. The BeautyOS operator manages which shop connects to which project. A salon administrator manages the business inside that project.

> **Current state** — Flash Salon and Neshe Salon are local examples. The repository includes hosted provisioning and release workflows. Live domains, production shop projects, signed store builds and a production rollout remain unverified.

## 1. Who uses what

| User                | Where they enter                                                                           | What they can do                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| BeautyOS operator   | [Operator panel](http://admin.localhost:5173)                                              | Register shops, review setup, edit branding, download activation QR codes and inspect releases for one environment. |
| Salon administrator | [Flash portal](http://flash.localhost:5173) or [Neshe portal](http://neshe.localhost:5173) | Manage that salon’s appointments, customers, employees, catalog, bills, cash, expenses and reports.                 |
| Staff member        | BeautyOS staff app on a tablet or phone                                                    | Confirm the shop, sign in, take bookings, prepare bills, record payments and expenses, and check pending work.      |

The operator panel and salon portal are two views of the same React and Vite application. The hostname selects the view. The server checks access separately. The Expo and React Native app uses the same TypeScript shop validation and business rules as the web app.

## 2. How a shop connects

The diagram shows one hosted environment. Solid arrows trace salon operations. Dotted arrows show the directory lookup. Each client opens a connection to **one** selected project.

```mermaid
flowchart TB
    Web["Salon web portal"] --> W["Web Supabase client"]
    Web -. "Hostname" .-> API["Routing API on Vercel"]
    App["Staff app"] -. "Shop code" .-> API
    App --> M["Mobile Supabase client"]
    API -. "Read directory" .-> Config["Vercel Global Config"]
    W --> Shop["This salon's Supabase project"]
    M --> Shop
    Shop --> Auth["Auth and sessions"]
    Shop --> DB["PostgreSQL and Realtime"]
    Shop --> Files["Storage"]
    Shop --> Edge["Employee invitation function"]
```

The routing API returns the selected shop’s ID, slug, environment, project reference, Supabase URL, publishable key, display name, branding and configuration revision. The client validates the result before connecting. Normal salon traffic then goes directly to that salon’s Supabase project. Customer records and sales do not pass through the operator panel.

| Hosted endpoint                                     | How it works                                                                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET https://<shop>.<BASE_DOMAIN>/api/shop-config`  | Resolves the exact registered hostname. An optional legacy hostname must match a specific shop and project.                                             |
| `POST https://api.<BASE_DOMAIN>/api/mobile/resolve` | Resolves a typed or scanned shop code. The user confirms the returned salon name before signing in.                                                     |
| `GET /api/operator` on `admin.<BASE_DOMAIN>`        | Checks the operator bearer token and returns the shop list, setup jobs and five most recent release reports.                                            |
| `POST /api/operator` on the same admin host         | Reviews or queues setup, cancels untouched requests, retries failed steps, requests branding changes or retrieves a selected active shop’s code and QR. |

**Example** — On the local demo, `flash.localhost` and `FLASH-DEMO` select Flash. `neshe.localhost` and `NESHE-DEMO` select Neshe. An unknown host or code fails. The QR contains only the code. A staff member still needs a valid account in the selected project.

## 3. Where data and permissions live

| Location                   | Responsibility                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel Global Config       | Published routing records, activation codes, status and branding. The API returns only the selected client configuration.                                                             |
| Upstash Redis              | Protected shop inventory, reservations, setup progress, pending branding, release reports, rate counters and a lock per environment.                                                  |
| Each salon’s Supabase Auth | User identities and sessions. The web portal requires administrator access and authenticator verification. The staff app requires the staff role.                                     |
| Each salon’s PostgreSQL    | Employees, visits, customers, invoices, payments, stock, drawer sessions, deposits, reports and audit history. Money uses integer LKR cents and the business day uses `Asia/Colombo`. |
| Each salon’s Storage       | Private expense evidence in `receipts` and approved public logo files in `branding`.                                                                                                  |
| Staff device               | SecureStore holds the confirmed shop and scoped session details. SQLite holds cached records, open bills, queued changes and receipt attachments.                                     |

Both clients call database functions such as `my_access`, `book_visit` and `issue_invoice`. Database permissions, row-level security and function checks enforce access. For a bound project, `salon.installation` records the shop ID, environment and project reference. The session check verifies the token issuer against that project.

Calendar views listen for changes to `public.calendar_revision` and periodically refresh. The `invite-employee` Edge Function checks the caller and invitation target before using its server-side credentials to send the invitation.

**Two access limits matter.** A salon admin account cannot authorize operator requests. Marking a shop disabled blocks new directory lookups, but revoking existing sessions also requires action within the shop’s project.

## 4. What happens when a tablet goes offline

An already activated tablet can use a verified saved shop and an unexpired staff session during a temporary connection failure. First activation and a new sign-in need connectivity. A rejected or mismatched shop identity stops access and preserves saved work.

```mermaid
sequenceDiagram
    actor Staff
    participant App as Staff app
    participant Local as Device SQLite
    participant API as BeautyOS directory
    participant Shop as Salon Supabase
    Staff->>App: Submit a bill
    App->>Local: Save the change and its request key
    App-->>Staff: Show pending work while offline
    Note over App,Shop: Connection returns
    App->>API: Recheck the saved shop code
    API-->>App: Return the current shop identity and revision
    App->>Shop: Verify session and staff access
    App->>Shop: Check prior result and post if needed
    alt Sale confirmed
        Shop-->>App: Return the confirmed receipt
        App->>Local: Acknowledge the queued change
    else Business rule rejects the sale
        App->>Local: Keep the change for review
        App-->>Staff: Show the issue in Sync status
    end
```

The queue sends changes in dependency order. Retrying uses the original request key so an interrupted response can be reconciled without duplicating a sale. New installations separate local databases by environment, shop ID and project reference. Within a database, each account’s work also carries its Auth user and employee IDs.

To switch shops, sign out and finish or clear open bills and sync pending work across accounts. The app checks for updates when online, signed out and free of pending work.

## 5. How operators add shops and change branding

```mermaid
flowchart TD
    Panel["BeautyOS operator panel"] -->|"Operator token"| Ops["Operator API"]
    Ops <-->|"Requests and status"| Store["Protected Redis state"]
    Worker["Protected GitHub Actions worker"] <-->|"Read jobs and save progress"| Store
    Worker -->|"Create or verify project"| Project["Salon Supabase project"]
    Worker -->|"Publish verified routing and branding"| Directory["Vercel Global Config"]
    Directory -->|"Next lookup via routing API"| Clients["Salon portal and staff app"]
```

- **Add a shop.** The operator reviews the hostname, owner, region and cost before confirming. The worker creates a project or verifies an existing one, applies migrations, configures services and checks access. For a new project it invites the owner. It then publishes the shop and its activation code.
- **Recover a failed setup.** The worker saves progress by step. The operator can see the failure, reconcile any uncertain creation or invitation, and retry. Only untouched queued requests can be cancelled.
- **Change branding.** The operator submits the name, accent color, logo filename and receipt footer against the current revision. The worker publishes a higher revision. The portal picks it up on reopening and the staff app on a verified refresh. No app rebuild is needed.
- **Protect credentials.** The operator token stays in browser memory. The server compares it with a configured digest. The protected worker holds provisioning and directory publishing credentials. The public web runtime can queue requests without those credentials.

## 6. How one release reaches multiple salons

The release coordinator tracks a single Git commit across projects and platforms. Production requires the configured release branch, enabled workflows and protected environment settings.

1. **Validate the commit.** CI runs formatting, type, application and disposable database checks, builds the clients and scans the bundles. The staging workflow runs before production.
2. **Check all active shops.** The coordinator checks the published directory, project identities and migration histories before changing any project. Inactive shops retain their recorded versions.
3. **Roll out database and function changes.** A designated shop goes first. The remaining shops run in batches of up to two. A failure stops later batches and blocks dependent publication.
4. **Publish the shared web app when changed.** The workflow verifies shop resolution and the deployed commit. A failed production smoke test triggers an attempt to restore the previous web deployment.
5. **Deliver mobile changes.** A compatible JavaScript change can use EAS Update. Native changes or an unknown or mismatched runtime require a build. Android development APK delivery has a separate workflow. A build or update ID does not confirm installation on a device.

Use **Releases** to review shop results, web verification, Android and iOS outcomes, and the linked GitHub Actions run. Approvals and reruns happen in GitHub Actions.

## 7. Where to find the implementation

| Area                               | Source                                                                                                                                                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web entry and salon administration | [Host selection and sign-in](../apps/admin/src/main.tsx), [salon workspace](../apps/admin/src/Workspace.tsx)                                                                                          |
| Operator panel                     | [Navigation and sign-in](../apps/admin/src/Operator.tsx), [shops and QR codes](../apps/admin/src/ShopDirectory.tsx), [setup and releases](../apps/admin/src/OperatorWorkflows.tsx)                    |
| Staff app                          | [Activation](../apps/staff/Activation.tsx), [session and switching](../apps/staff/App.tsx), [local storage](../apps/staff/Work.tsx), [sync](../apps/staff/sync.ts)                                    |
| Shared TypeScript                  | [Shop identity](../packages/shared/src/shop.ts), [Supabase client](../packages/shared/src/index.ts), [checkout](../packages/shared/src/checkout.ts), [calendar](../packages/shared/src/visits.ts)     |
| Routing and operations             | [Request handler](../platform/http.mjs), [directory](../platform/directory.mjs), [operations store](../platform/store.mjs), [local preview](../platform/local-panel.mjs)                              |
| Salon backend                      | [SQL migrations](../supabase/migrations/), [project binding](../supabase/migrations/20261224075929_project_binding.sql), [employee invitations](../supabase/functions/invite-employee/)               |
| Protected jobs                     | [Worker entry](../scripts/shops.mjs), [onboarding](../platform/onboard.mjs), [branding](../platform/branding.mjs), [release coordinator](../platform/release.mjs), [workflows](../.github/workflows/) |

## 8. Explore it locally

From the repository root, run `pnpm admin` and open [the operator panel](http://admin.localhost:5173). Select Flash, change its receipt footer, then select Neshe to see its separate configuration. Use `pnpm staff` to start Expo and try a demo code in a locally configured app.

The built-in Vite demo keeps the directory in memory. Restarting Vite resets it. New setup requests remain queued and do not create projects or send mail. Real sign-in and checkout need running Supabase services for each shop.

See [local setup and hosted configuration](shops.md), [Android distribution](deployment.md) and [data recovery](recovery.md).
