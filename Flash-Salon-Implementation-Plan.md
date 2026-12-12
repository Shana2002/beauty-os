# Flash Salon Studio | Application architecture and implementation plan

Kochchikade, Sri Lanka · 12 December 2026

## 01. Architecture

Build the Android staff app and the admin website in TypeScript. Use one Supabase project for the live salon so both screens show the same bookings, bills and balances.

| Component | Role |
| --- | --- |
| Staff | Expo on Android |
| Admin | React on the web |
| Supabase | Auth, database functions and access policies |
| PostgreSQL | Appointments, sales, stock and cash movements |

### Technology choices

| Layer | Recommendation | Why it fits Flash |
| --- | --- | --- |
| Staff app | React Native with Expo | Use a two-column checkout on tablets and a step-by-step checkout on phones. |
| Admin web | React with Vite | A private dashboard for calendars, stock, reports and approval queues. |
| Shared code | TypeScript, Zod and generated database types | Reuse price display, input validation, NIC parsing and tests across both apps. |
| Backend | Supabase Auth and PostgreSQL with SQL functions | Keep the final price, stock change and payment consistent in one transaction. |
| Supporting services | Supabase Storage, Realtime and Edge Functions | Keep receipts private, refresh calendars and handle privileged staff invitations. |

### What to build first

Start with one complete sale. A staff member opens the drawer, bills a service and a product, records cash and issues a receipt. The admin sees the same sale, one stock deduction and the expected drawer balance.

> **Proposed launch scope**
>
> One Kochchikade location, one shared cash drawer, one bank account and LKR. The apps need a connection to post transactions. Staff record payments manually. The app never initiates a bank transfer.

**References**  [Supabase · Expo](https://supabase.com/docs/guides/getting-started/quickstarts/expo-react-native) · [React + Vite](https://supabase.com/docs/guides/getting-started/quickstarts/reactjs) · [Functions](https://supabase.com/docs/guides/database/functions) · [Realtime](https://supabase.com/docs/guides/realtime/postgres-changes)

## 02. From booking to bill

Staff start on Today, which lists appointments and open bills. Keep New bill, Customers, Expenses and Cash count one tap away on both tablet and phone.

### Who can do what

| Area | Staff on Android | Admin on the web |
| --- | --- | --- |
| Appointments | Book, move, check in, complete, cancel or mark a no-show. | Manage the full calendar, opening hours, leave and blocked times. |
| Customers | Search by phone, add or edit a profile and view relevant visits. | Correct records, review duplicates and manage data removal requests. |
| Products and services | Find active items, see availability and add them to a bill. | Create, edit or retire items. Set prices, durations and stock levels. |
| Billing and payments | Adjust a line with a reason, take cash or record an online transfer. | Set adjustment limits, approve exceptions, verify transfers and issue refunds. |
| Expenses | Record a paid expense with category, amount, payment source and receipt. | Review evidence, manage categories and reverse mistakes. |
| Cash and reporting | Open the drawer, submit a count and view own transactions for the day. | Post deposits, resolve differences, close days and export reports. |
| Employees | See working hours and assigned appointments. | Invite staff, assign roles, edit working hours and deactivate access. |

### Appointment rules

Select a customer, service, employee and start time. Derive the end time from the service duration. Check the roster and leave before saving. A walk-in can start directly at New bill.

Move a visit from booked to checked in, in service and completed. Keep payment status separate. Convert the visit to a bill once, copy each service and performer, then allow retail items to be added.

> **Prevent two bookings for the same stylist**
>
> Reserve a time range for each assigned employee. A 10:00 to 10:45 booking allows a 10:45 start. Reject a competing 10:30 start even when two devices save at once. Cancelling releases the slot and keeps the visit history.

**References**  [PostgreSQL · ranges and exclusion constraints](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT)

## 03. Optional NIC and birthday

Require a name and mobile number for a saved customer. Offer a birthday field with three choices. Staff can enter it manually, suggest it from a Sri Lankan NIC or leave it blank.

### At the counter

Normalize Sri Lankan mobile numbers to +94 format before searching. Warn about matching profiles and let staff check the name. Relatives may share a number. Use a separate customer ID for bookings and bills.

If the customer agrees, enter the NIC and show the suggested date for confirmation. Let staff correct or skip it. A format check cannot establish someone’s identity. Keep the birthday independent of any marketing preference.

### How the date suggestion works

| Input or check | Implementation |
| --- | --- |
| Legacy NIC | Accept nine digits followed by V or X, ignoring letter case. Read digits 1–2 as the proposed 19YY year and 3–5 as the day code. Confirm the century. |
| 12-digit NIC | Read digits 1–4 as the year and 5–7 as the day code. Keep input as text so leading zeroes survive. |
| Day code | Use 001–366 directly. For 501–866 subtract 500. Reject all other codes. Map the result using a calendar with 29 days in February. |
| Calendar checks | Reject future dates and 29 February in a non-leap year. Test 2000 + 060 as 29 February, 1999 + 060 as invalid and 1999 + 561 as 1 March. |

> **Keep the NIC optional at every step**
>
> By default, calculate on the device and save only the confirmed birthday. Clear the raw input. If Flash chooses to keep an NIC, store it separately with encryption, restricted admin access, a recorded purpose and a deletion date. Exclude it from receipts, exports and logs.

### A useful follow-up

Show upcoming birthdays to the admin and the next birthday on a returning customer’s profile. Keep promotional messaging off until the customer opts in. Support correction, withdrawal and removal of the date.

**References**  [Sri Lanka LIFe · NIC format](https://life.gov.lk/index.php?Itemid=128&id=14&lang=en&option=com_content&view=article) · [SAP · validation rules](https://help.sap.com/docs/successfactors-employee-central/countryregion-specifics/validation-rules-sri-lanka) · [ShortMe · day mapping](https://shortme.lk/tools/nic-decoder)

## 04. Flexible pricing and payments

A cashier can change an agreed price for the current bill. The catalog keeps its normal price, and the owner can see who made each adjustment and why.

### Example bill in LKR

| Item | List price | Charged | Recorded detail |
| --- | ---: | ---: | --- |
| Wash & blow-dry | 1,800 | 2,100 | Extra styling time |
| FLASH Hair Oil × 1 | 1,800 | 1,800 | One unit sold |
| Total | 3,600 | 3,900 | LKR 300 adjustment |

These prices illustrate the workflow. Store the item name, quantity, list price, actual unit price, reason, cashier and service provider on the sale. Changes above the owner’s limit need admin approval of that exact bill version.

### Taking payment

| Payment step | What happens at checkout |
| --- | --- |
| Cash | Show the total, cash tendered and change. For LKR 4,000 tendered, return LKR 100 and post LKR 3,900 to the open drawer. Issue a numbered receipt. |
| Online bank transfer | Staff enter the amount, bank reference and time. Show “Pending verification” until an admin matches the credit to the bank account. A screenshot alone cannot settle a bill. |
| Admin review | Link the confirmed bank entry to the invoice and issue a paid receipt. Reject duplicate matches. If rejected, leave the invoice unpaid so staff can record a replacement payment. |

### Posting and corrections

For the first release, use one full payment per bill. Finalize the sale and reduce product stock once when goods are handed over. A pending transfer leaves the balance outstanding. Confirming it later must never deduct stock a second time.

> **Keep the receipt history intact**
>
> Staff can edit a draft. Once issued, lock the invoice lines. An admin corrects a posted bill with a linked credit or reversal and a reason. Return cash or bank funds only when paid out, and restock only the units actually returned in sellable condition.

## 05. Closing the drawer

Customer bank payments, cash sales and cash taken to the bank are different events. Record each once so the owner can reconcile the drawer without counting a deposit as another sale.

### Illustrative day in LKR

| Entry | Drawer | Bank | Sales |
| --- | ---: | ---: | ---: |
| Opening balances | 5,000 | 20,000 | 0 |
| Cash sales | +24,000 | 0 | +24,000 |
| Verified customer transfers | 0 | +8,000 | +8,000 |
| Supplies paid in cash | -2,500 | 0 | 0 |
| Utility expense paid by bank | 0 | -1,000 | 0 |
| Cash deposited and confirmed | -20,000 | +20,000 | 0 |
| Expected closing totals | 6,500 | 47,000 | 32,000 |

The salon recorded LKR 32,000 in sales and LKR 3,500 in expenses. The difference of LKR 28,500 is a simple operating summary. Calculating profit also requires product costs and other adjustments.

### Daily procedure

**Open.** Count the opening float and compare it with the last accepted close. A discrepancy needs a note. Carry the opening money forward once. It creates no new sales.

**Pay expenses.** Staff record the actual amount paid, category, source, date, note and optional receipt. Deduct it from that source immediately. An admin review adds no second deduction.

**Deposit.** When cash leaves, move it from the drawer to cash in transit. On bank confirmation, move it from transit to bank. Keep one deposit ID and slip reference. List unmatched deposits until resolved.

> **Example of a shortage**
>
> If staff count LKR 6,300, the variance is 6,300 − 6,500 = −200. Recount, record the reason and require admin approval. Post any accepted difference separately. Carry LKR 6,300 into the next opening and lock the closed day.

## 06. What the owner sees

Open the dashboard on today’s sales, cash expected, bank receipts, unpaid bills and upcoming bookings. Each figure should open the transactions that explain it.

### Daily and monthly reports

| Report | Daily view | Monthly view |
| --- | --- | --- |
| Sales | Bills issued, product and service totals, credits, net sales and unpaid invoices. | Daily sales trend, category totals, average bill, price changes and credits. |
| Collections | Cash received, verified transfers, refunds by method and transfers still pending. | Receipts by payment date, unmatched references and outstanding amounts at month end. |
| Expenses | Amount by category, payment source, staff member and receipt status. | Spend by category, comparison with the prior month and missing receipts. |
| Cash and bank | Opening, movements, deposits in transit, counted cash and approved differences. | First opening and last close, total movements, unresolved deposits and bank reconciliation. |
| Employees | Services completed by performer, bookings, cancellations and no-shows. | Service sales per employee, visits served and appointment completion rate. |
| Products | Units sold, returns, adjustments and low stock. | Opening units plus receipts and returns less sales, with adjustments and closing units. |

### Timing and reconciliation

Group by Asia/Colombo business date. Store event times in UTC. Count issued sales less credits on their posting dates and receipts on settlement dates. A sale on 31 January paid on 1 February belongs to January sales and February collections.

Calculate expected cash as opening float plus cash received and other cash in, less cash refunds, cash expenses and deposits dispatched. Compare the bank ledger with the statement. Export filtered CSV and printable PDF summaries for the owner.

> **Keep staff performance accurate**
>
> Credit service revenue to the employee who performed each line. Keep the cashier separately for payment accountability. When two people work on one visit, assign separate service lines. Never credit the whole invoice to both staff members.

## 07. One record for each event

Keep business rules in PostgreSQL. Both apps call the same operations, so a second device cannot bypass appointment, stock, payment or drawer checks.

### Core tables and relationships

| Table groups | Key fields and rules |
| --- | --- |
| employees, staff_accounts, shifts, time_off | Link each login to one employee and role. Keep a separate active flag. An employee can be scheduled without a login. |
| customers, customer_private | Store name, normalized mobile and optional birthday. Keep any retained NIC in a restricted table keyed by customer ID. |
| catalog_items, stock_moves | Unique code, kind, category, name, price and active flag. Services require duration. Products track opening, received, sold, returned and adjusted units. |
| appointments, appointment_slots | Link customer and status to timed service slots. Use a PostgreSQL exclusion constraint for overlapping active slots per employee, with an exclusive end. |
| invoices, invoice_lines, credits | Unique receipt number and optional unique appointment link. Freeze unit prices, adjustment, reason and performer. Link credits to original lines. |
| payments, expenses, deposits | Record amount, method, account, actor, status and reference. Match each bank statement entry once. Track who verified it and when. |
| accounts, money_moves, drawer_sessions | Record transfers with source and destination. Link movements to the originating event. Allow one open session per drawer. Store count, variance and approval. |
| audit_events, request_keys | Record actor, action, time and record ID. Save a unique request key, input hash and result for safe retries. Exclude sensitive fields. |

### Write operations

Use SQL functions for book_visit, issue_invoice, verify_transfer, record_expense, dispatch_deposit, confirm_deposit, refund_sale and close_drawer. Lock affected rows, validate permissions and totals, then commit all related changes together.

> **Money and retries**
>
> Store LKR amounts as integer cents. Recalculate totals on the server. Reusing a request key with the same input returns the original result. Reject changed input, duplicate settlements and stock below zero.

**References**  [Supabase · database functions](https://supabase.com/docs/guides/database/functions) · [PostgreSQL · constraints](https://www.postgresql.org/docs/current/rangetypes.html#RANGETYPES-CONSTRAINT)

## 08. Protect the shared tablet

Use individual staff accounts, even when the team shares one Android tablet. Record who took a payment, changed a price, logged an expense or counted cash.

### How to implement access

**Sign-in.** Disable public signup. Send invitations through a protected Supabase Edge Function. Enforce multi-factor authentication for admins. Lock the tablet after inactivity, require reauthentication to switch users and clear private data on logout.

**Database.** Apply row-level security to exposed tables and private file policies to receipts. Check the active employee and role in the database on every sensitive operation. Deny direct client writes to financial tables. Never ship a secret or service-role key to either app.

**Functions.** Restrict execution grants. Use invoker permissions where possible. For elevated writes, use a narrowly privileged owner, fixed search path, qualified table names and explicit caller checks. Keep admin reports and NIC decryption behind separate permissions.

### When something goes wrong

| Situation | Required behavior |
| --- | --- |
| Connection drops | Keep an unsent cart in memory. Disable new postings while offline. After a timeout, query the original request key before retrying. Show a paid receipt only after server confirmation. |
| Two tablets compete | One stylist slot or the last bottle can go to one transaction only. Roll back the losing request and refresh availability. |
| Cashier posts during close | Lock the drawer session while counting. Require a new count after any change. Reject further entries against a closed session. |
| Lost device or departure | Deactivate the account, revoke sessions and block access through the active-account check. Preserve historical staff references. |

**Deployment.** Use separate development, staging and production environments. Test migrations in staging. Distribute a signed Android build to salon devices and deploy the Vite dashboard on an HTTPS host.

> **Recovery rehearsal**
>
> Configure daily database backups and a separate copy of private receipt files. Restore both in isolation before launch and repeat quarterly. Match test receipts, stock and drawer totals after restoration.

**References**  [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [API keys](https://supabase.com/docs/guides/getting-started/api-keys) · [MFA](https://supabase.com/docs/guides/auth/auth-mfa) · [Storage](https://supabase.com/docs/guides/storage/security/access-control) · [Backups](https://supabase.com/docs/guides/platform/backups) · [Edge Functions](https://supabase.com/docs/guides/functions)

## 09. Build and rollout

Allow six weeks for development and up to two for rollout. This estimate assumes one full-time developer, regular feedback, manual bank matching, existing devices and no historical data migration.

### Milestones and acceptance checks

| Target | Build | Ready when |
| --- | --- | --- |
| Week 1 | Set up the shared TypeScript repository, Supabase migrations, staff logins and roles. | An admin invites a staff member. A staff token fails direct requests for owner reports or role changes. |
| Weeks 2–3 | Build the catalog, stock, mixed checkout, cash sessions, expenses and receipts. | The LKR 3,900 example issues one receipt and removes one bottle, even after a retry. The list price stays unchanged. |
| Week 4 | Add customers, birthday suggestions, shifts, appointments and walk-ins. | Booking clashes fail. Both NIC formats pass date tests. A customer can check out without giving an NIC. |
| Week 5 | Add transfer verification, deposits, refunds and daily close. | Reproduce the LKR 6,500 drawer and LKR 47,000 bank example. A pending deposit remains in transit overnight. |
| Week 6 | Deliver reports, exports, security tests and recovery checks. | Monthly totals match the daily records. Next-month settlements and same-day reversals reconcile. |
| Weeks 7–8 | Allow for device testing, staff training, pilot shifts and fixes. | Compare three consecutive closes against manual records. Explain every difference before switching over. |

### Prepare the catalog

The draft JSON contains 39 service entries in eight categories from Flash’s demo price book and one sample retail product. Review prices, confirm durations and count opening units. All items start inactive. Import by code so rerunning a setup cannot duplicate stock.

### Project structure

Keep apps/staff and apps/admin separate. Share validation and types in packages/shared. Store database changes in supabase/migrations, privileged invitations in supabase/functions and checkout, access and calendar tests in tests/.

> **Decisions for the owner before launch**
>
> Confirm who can verify transfers during salon hours, set the price override limit and decide whether to retain any NICs. Defer payroll, commissions, automated promotions, direct bank integration and offline checkout until the core records reconcile.

