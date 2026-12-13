# Flash Salon Studio | Phase-by-phase delivery plan

**First working milestone, end of week 3.** A staff member opens the drawer, sells a service and a bottle of hair oil, takes cash and issues a receipt. The owner can find the same bill, see one fewer bottle and explain the drawer balance. Run this on both a tablet and a phone before adding appointment billing.

This breakdown follows the [implementation plan, especially section 09](Flash-Salon-Implementation-Plan.md) and maps the [104-page UI prototype](Flash-Salon-UI.pdf) to work a developer can build and test. The estimate assumes one full-time developer, regular owner feedback, existing devices and no historical migration. Weeks 2–3 and 5 each contain two phases. The split within those weeks is proposed.

| Phase | Target | What to demonstrate | Depends on |
| --- | --- | --- | --- |
| [1](#phase-1) | Week 1 | An admin invites staff and the two roles have different access | Project setup |
| [2](#phase-2) | Early week 2 | Staff open the drawer and build a walk-in bill from active items | 1 |
| [3](#phase-3) | Rest of weeks 2–3 | A cash sale, receipt, stock deduction and expense agree across devices | 2 |
| [4](#phase-4) | Week 4 | A customer books a stylist and the visit becomes one bill | 1–3 |
| [5](#phase-5) | Week 5, first part | An admin verifies a transfer or records a refund | 3 and the appointment flow in 4 |
| [6](#phase-6) | Week 5, second part | Staff count cash and the owner reconciles deposits and closes the day | 3 and 5 |
| [7](#phase-7) | Week 6 | The owner traces report totals to transactions and the team proves recovery | 1–6 |
| [8](#phase-8) | Weeks 7–8 | The salon completes three consecutive reconciled pilot closes | 7 |

**Launch scope.** One location in Kochchikade, one shared drawer, one bank account and LKR. Require a connection to post. Record one full payment per bill. Staff enter bank details manually and the app never initiates a transfer. Defer payroll, commissions, automated promotions, direct banking and offline checkout.

## How to read the UI

Page 1 is the prototype launcher. Omit its workspace chooser, PDF navigation and Figma links from production. Staff land on **Today** with appointments and open bills. Keep New bill, Today, Customers, Expenses and Cash one tap away. Admins land on **Overview**.

Use one Expo app with a tablet sidebar and a two-column checkout, plus phone tabs and separate select, review and pay steps. Both layouts share one cart and payment model. Vary the data to test different totals. The page map assigns each page to the phase that first delivers its main workflow.

| Phase and workflow | Android tablet | Android phone | Admin web |
| --- | --- | --- | --- |
| 1 · Employees and access | — | — | [98–100](Flash-Salon-UI.pdf#page=98) |
| 2 · Catalog, quick picks and draft bill | [2–4](Flash-Salon-UI.pdf#page=2), [11–12](Flash-Salon-UI.pdf#page=11), [21](Flash-Salon-UI.pdf#page=21) | [44–47](Flash-Salon-UI.pdf#page=44), [54–55](Flash-Salon-UI.pdf#page=54), [60](Flash-Salon-UI.pdf#page=60) | [94–97](Flash-Salon-UI.pdf#page=94) |
| 3 · Adjusted price, cash, receipts and bill history | [5–8](Flash-Salon-UI.pdf#page=5), [13–14](Flash-Salon-UI.pdf#page=13), [17–18](Flash-Salon-UI.pdf#page=17), [22–23](Flash-Salon-UI.pdf#page=22) | [48–51](Flash-Salon-UI.pdf#page=48), [56–57](Flash-Salon-UI.pdf#page=56), [61–62](Flash-Salon-UI.pdf#page=61) | [80](Flash-Salon-UI.pdf#page=80), [83](Flash-Salon-UI.pdf#page=83) |
| 3 · Paid expenses | [40–41](Flash-Salon-UI.pdf#page=40) | [74–76](Flash-Salon-UI.pdf#page=74) | [92–93](Flash-Salon-UI.pdf#page=92) |
| 4 · Customer profiles and birthdays | [38–39](Flash-Salon-UI.pdf#page=38) | [71–73](Flash-Salon-UI.pdf#page=71) | [101–102](Flash-Salon-UI.pdf#page=101) |
| 4 · Calendar, appointment bill and cash | [26–30](Flash-Salon-UI.pdf#page=26), [33–35](Flash-Salon-UI.pdf#page=33) | [65–69](Flash-Salon-UI.pdf#page=65) | [103–104](Flash-Salon-UI.pdf#page=103) |
| 5 · Transfer, verification and refund | [9–10](Flash-Salon-UI.pdf#page=9), [15–16](Flash-Salon-UI.pdf#page=15), [19–20](Flash-Salon-UI.pdf#page=19), [24–25](Flash-Salon-UI.pdf#page=24), [31–32](Flash-Salon-UI.pdf#page=31), [36–37](Flash-Salon-UI.pdf#page=36) | [52–53](Flash-Salon-UI.pdf#page=52), [58–59](Flash-Salon-UI.pdf#page=58), [63–64](Flash-Salon-UI.pdf#page=63), [70](Flash-Salon-UI.pdf#page=70) | [81–82](Flash-Salon-UI.pdf#page=81), [84–85](Flash-Salon-UI.pdf#page=84) |
| 6 · Count, deposit and close | [42–43](Flash-Salon-UI.pdf#page=42) | [77–78](Flash-Salon-UI.pdf#page=77) | [88–91](Flash-Salon-UI.pdf#page=88) |
| 7 · Owner overview and reports | — | — | [79](Flash-Salon-UI.pdf#page=79), [86–87](Flash-Salon-UI.pdf#page=86) |

<a id="phase-1"></a>
## Phase 1 · Project setup and staff access · Complete

- [x] Set up TypeScript in `apps/staff` (Expo), `apps/admin` (React and Vite) and `packages/shared` (Zod schemas, generated database types and LKR formatting). Add `supabase/migrations`, `supabase/functions` and `tests/`. Separate development, staging and production.
- [x] Build navigation, sign-in, admin MFA, inactivity lock, account switching with reauthentication and logout that clears private data. Disable public signup. Use a protected Edge Function for invitations.
- [x] Let admins manage employees, roles and active status. Allow scheduled employees without a login. Preserve historical records when revoking sessions and deactivating access.
- [x] Apply row-level security and private file policies. Check active role on sensitive operations, restrict function grants and deny direct financial writes. Keep privileged keys out of both clients.
- [x] Establish a pattern for every write. PostgreSQL validates permissions and totals, locks affected rows and commits related changes together. Log actor, action, record and time without sensitive data. Store integer cents, UTC timestamps and a request key with input hash and result.

**Pass when** an invited user can sign in, a staff token fails direct attempts to change roles or read owner reports, and a deactivated account loses access even with an existing session. Replaying an identical request returns its result. Changing the input under that key fails.

<a id="phase-2"></a>
## Phase 2 · Catalog, opening stock and drawer · Complete

- [x] Let admins create, edit and retire services and products by unique code. Require service duration. Track product receipts, opening counts and adjustments as stock movements.
- [x] Import inactive items by code. Review prices, durations and counted units before activation. Start development with Wash & blow-dry and FLASH Hair Oil at LKR 1,800 each.
- [x] Create drawer, bank and cash-in-transit accounts. Record the opening float once, compare it with the last accepted close and require a note for differences. Add an opening screen to the Cash area.
- [x] Build walk-in drafts with search, quick picks, service provider, product quantity, availability and totals. Support editing and clearing the draft. Disable payment for an empty bill.

**Pass when** two devices cannot open a second session for the same drawer. Repeating setup leaves stock unchanged. Both layouts show LKR 3,600 for the two items, with no stock or money movement from editing the cart.

<a id="phase-3"></a>
## Phase 3 · Cash checkout and expenses · In progress

The checkout migration is applied to the shared development database. The phone and tablet walkthroughs below, including private receipt upload and recovery after a dropped connection, remain to be verified.

- [x] Edit one line with a reason. Save the list price, charged price, quantity, item name, cashier and each service performer. Add an admin approval view for changes over the owner's limit. A subsequent bill edit invalidates that approval.
- [x] Implement `issue_invoice`. Recalculate totals, validate the open drawer and stock, post the sale, deduct products and record the cash collected in one transaction. Lock issued lines. Show change and a numbered paid receipt only after confirmation.
- [x] Let staff see their own transactions for the day. Let admins search bills, open a receipt and check stock and expected cash. Add transfer filters in phase 5.
- [x] Implement `record_expense` for amount, category, date, source, note and optional private receipt. Deduct from cash or bank immediately. Let admins manage categories, review evidence and reverse errors with a linked entry.
- [x] Keep an unsent cart in memory while offline. Disable posting. After a timeout, check the original request key before retrying.

**Pass the first sale demo** with the following checks on each layout using fresh test data.

| Action | Expected outcome |
| --- | --- |
| Open with LKR 5,000 and 12 bottles in stock. Change the service to LKR 2,100 for extra styling time. | Bill totals LKR 3,900. The catalog still shows LKR 1,800 for the service. |
| Tender LKR 4,000, then retry after a simulated timeout. | LKR 100 change, one receipt, 11 bottles and LKR 8,900 expected cash. Admin sees that same bill. |
| Record LKR 2,500 of cash supplies, then review the expense. | The drawer stays at LKR 6,400 after review. |
| Start a separate test with one bottle and two simultaneous checkouts. | One succeeds. The other refreshes availability without creating a payment or receipt. |

Also test the LKR 1,800 service-only and product-only paths, the LKR 3,600 standard mixed bill and an approval for an outdated bill version.

<a id="phase-4"></a>
## Phase 4 · Customers, scheduling and appointment checkout · In progress

The migration is applied to the shared development project. Local database checks cover booking conflicts and appointment checkout. The signed-in phone, tablet and admin calendar walkthrough remains open.

- [x] Require a name and mobile for saved profiles. Search by name or normalized +94 number, warn about matches and allow relatives to share a number. Link visits and bills by customer ID. Keep walk-in checkout available without a profile.
- [x] Offer manual birthday entry, an optional on-device Sri Lankan NIC suggestion or skip. Support legacy V/X and 12-digit formats using section 03 of the plan. Allow correction and confirmation, then clear the NIC. Keep marketing consent separate. Show the next birthday on the profile and upcoming birthdays to admins.
- [x] Give admins tools to review duplicates, correct records and handle withdrawal and removal requests. Show staff relevant visit history.
- [x] Connect employee profiles to working hours, shifts, leave and blocked times. Use service duration to derive the end time. In `book_visit`, enforce availability with a PostgreSQL exclusion constraint for each employee's active time ranges. Refresh calendars across devices with Realtime.
- [x] Support booking, rescheduling, check-in, service, completion, cancellation and no-show. Keep payment status separate. From Today, create one bill per appointment, copying services and performers. Allow retail additions and reuse cash checkout.

**Pass when** a 10:00–10:45 visit blocks a 10:30 start for that stylist and allows 10:45. Two simultaneous requests for one slot yield one booking. Cancellation releases it. Tapping Create bill twice returns one bill. Two performers retain their own lines.

**Birthday checks.** Test both NIC formats, skip, correction, invalid codes and future dates. Year 2000 with code 060 gives 29 February. Year 1999 with 060 fails and 561 gives 1 March. Verify raw input never appears in storage, logs, receipts or exports.

<a id="phase-5"></a>
## Phase 5 · Bank transfers, credits and refunds · In progress

The shared development database has both the screen details and transfer migrations. Local tests cover concurrent verification, rejected transfers, replacement cash, linked credits, delayed payout and sellable returns. The signed-in phone, tablet and admin walkthroughs remain open.

- [x] Reuse checkout for walk-ins and appointments. Capture the reported amount, reference and time. Issue the invoice and deduct stock once at handover. Show **Awaiting verification** with an outstanding balance. Disable line editing after issue, including on the pending screen illustrated on page 10.
- [x] Add the admin verification queue to Bills & payments. In `verify_transfer`, match a bank entry once, record who verified it and when, post the bank collection and release the paid receipt. A screenshot alone cannot settle a bill.
- [x] Support leaving a payment pending or rejecting it. After rejection, accept a replacement payment against the original outstanding invoice.
- [x] Use `refund_sale` to link a credit or reversal to the original lines with a reason. Record money leaving cash or bank only on payout. Separately record sellable units actually returned.

**Pass when** a pending LKR 3,900 sale produces one stock deduction and zero collections. Verification adds LKR 3,900 to bank exactly once. Reject duplicate matches, including attempts on another invoice. In a separate run, reject the transfer and collect cash against the same bill. Refund the LKR 2,000 service bill from page 84 and verify one credit, one cash payout and no stock change.

<a id="phase-6"></a>
## Phase 6 · Deposits, counting and day close · In progress

The migration is applied to shared development. Local tests cover the sample balances, deposit matching, overnight confirmation, a sale racing a count, variance approval and the next opening. The signed-in staff and admin walkthrough on phone and tablet remains open.

- [x] Use `dispatch_deposit` to move money from drawer to transit under one deposit ID and slip reference. Keep unmatched deposits visible overnight. Use `confirm_deposit` to move the same amount from transit to bank after matching the credit.
- [x] Show the expected cash breakdown. Let staff submit a count and let admins review the difference. Lock the drawer during counting and invalidate the count if a movement changes it.
- [x] Add recount, explanation and admin approval for variances. Post an accepted difference separately. Use `close_drawer` to lock the session and carry the accepted amount into the next opening once.

**Reconcile a fresh sample day** using section 05 and pages 88–91. All amounts are LKR.

| Checkpoint | Drawer | In transit | Bank |
| --- | ---: | ---: | ---: |
| Opening balances | 5,000 | 0 | 20,000 |
| Receive 24,000 cash and verify 8,000 in customer transfers | 29,000 | 0 | 28,000 |
| Pay 2,500 in cash and 1,000 by bank | 26,500 | 0 | 27,000 |
| Dispatch 20,000 to the bank | 6,500 | 20,000 | 27,000 |
| Confirm the bank deposit | 6,500 | 0 | 47,000 |

**Pass when** a deposit changes neither sales nor customer collections. A count of 6,300 against 6,500 shows a shortage of 200. After approval, the next opening carries 6,300. Reject postings to the closed session and prevent a simultaneous sale from bypassing the count.

<a id="phase-7"></a>
## Phase 7 · Reports, access tests and recovery

- [x] Build Overview with sales, expected cash, bank receipts, unpaid bills and upcoming bookings. Link each figure to its underlying records.
- [x] Deliver daily and monthly views for sales, collections, expenses, cash and bank, employee activity and product movements. Include filtered CSV and printable PDF exports. Attribute service revenue per performer and track the cashier separately.
- [x] Group by Asia/Colombo business date. Use posting dates for sales and credits and settlement dates for collections. Check a 31 January sale settled on 1 February, same-day reversals and outstanding balances at month end.
- [ ] Repeat access, concurrency, retry and lost-device tests against staging. Verify private receipt access. Configure daily database backups and a separate copy of private files. Restore both in isolation and compare receipts, stock and cash with the originals. Repeat the exercise quarterly.

**Shared development.** The [owner reporting migration](supabase/migrations/20261213091509_owner_reports.sql) is applied. Both example days reconciled locally. The disposable PostgreSQL drill covers roles, lost sessions, receipt policies, races, retries and recovery of database records and synthetic private files. Follow the [hosted backup and recovery runbook](docs/recovery.md) to complete the staging and quarterly checks.

**Use two reporting examples.** The plan and prototype illustrate different points in the day. Treat the pending bill as an additional test transaction.

| Example | Issued sales | Collections | Unpaid | Expenses | Collections less expenses |
| --- | ---: | ---: | ---: | ---: | ---: |
| Plan section 05, settled sales only | 32,000 | 32,000 | 0 | 3,500 | 28,500 |
| PDF pages 79 and 86, with an extra pending transfer | 35,900 | 32,000 | 3,900 | 3,500 | 28,500 |

**Pass when** both examples reconcile, monthly movements sum to the daily records, exports agree with the chosen filters and the restored data passes the same checks. Label the LKR 28,500 as collections less expenses. Profit requires product costs and other adjustments.

<a id="phase-8"></a>
## Phase 8 · Device pilot and launch

- [ ] Test migrations in staging. Install a signed Android build on the salon's tablet and phone and deploy the admin app over HTTPS. Check small screens, keyboard behavior, device locking, interrupted requests and receipt access.
- [ ] Confirm staff access, active prices, service durations, opening stock, drawer float and starting bank balance. Keep demo transactions out of production.
- [ ] Train staff on a walk-in, an appointment with retail, a rejected transfer, a paid expense and a count. Train the owner on approvals, refunds, deposit confirmation, closing and report review.
- [ ] Run alongside the manual records. For each shift, record sales, collections by method, expenses, deposits in transit, cash counted, expected balances and the reason for any difference.

**Go live after three consecutive closes agree with the manual records or have every difference explained.** Resolve unexplained discrepancies and repeat the affected checks before switching over.

## Inputs and owner decisions

| Needed for | Decision or input | How work can proceed |
| --- | --- | --- |
| Phase 2 | The plan mentions a draft JSON with 39 services in eight categories and one sample product. It is absent from the supplied files. | Use the two example items for development. Obtain the full catalog, verify prices and durations, and count actual units before activation. |
| Phase 3 | Set the adjustment limit and who approves exceptions. | Test below, at and above a configurable limit. Keep the example LKR 300 adjustment separate from the policy. |
| Phase 4 | Decide whether any NIC retention is needed. | Default to discarding the NIC. If retention is chosen, plan restricted encrypted storage, recorded purpose and deletion dates separately. |
| Phase 5 | Name an admin who can verify bank credits during salon hours. | Keep unmatched payments pending until an authorized admin confirms them. |
