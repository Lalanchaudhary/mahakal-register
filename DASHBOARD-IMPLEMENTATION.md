# Role-based accounting dashboard

Implemented at / and linked from the existing sidebar. The dashboard uses the signed-in user's database name and a private, uncached API response.

## Access and accounting

- Super Admin starts in All Admins. The totals include every workspace, including Super Admin's own. Total Admins, Active Admins Today and the overview rows count normal admins only. View Details selects a workspace and provides links to its Party Master and Settling Entry pages. Other admins' ledgers remain read-only.
- A normal admin gets six cards, a chart and recent records for their workspace. The server restricts database queries before aggregation and rejects another owner's ID with HTTP 403. Admin lists and other users' names are omitted.
- Each active canonical transaction counts once. Balance aggregation expands the two sides, sums integer paise by party with MongoDB Decimal128 and then groups positive and negative closing balances. Deleted entries are excluded. There is no net balance card.
- Today's Transactions uses the business transaction date. Active Admins Today counts distinct normal admins who created a still-active entry during the IST day, including backdated entries. Last activity uses the latest update to an active movement.
- Quick actions open Party Master, Settling Entry, Upload Screenshot and Invoices. Dashboard filters apply to dashboard data. Quick actions open the existing operational pages.

## Invoice ownership

Historical invoices lacked a reliable owner field. New reports receive an immutable ownerAdminId from the signed session. Existing unassigned invoices remain available to Super Admin and count in the system-wide total only. No backfill was run. Normal admins now see only their own records on invoice, report and PDF endpoints, including direct reads, edits, deletes and duplicate-date counts. The existing global title/date uniqueness rule remains. Invoice totals include drafts and finalized records, consistent with the Invoices page. Invoice settlement math is unchanged.

## API

GET /api/dashboard accepts an optional admin ID and range, from and to parameters. Range supports today, yesterday, 7, 30, 90, month and custom. The default is the last seven calendar days. Custom dates use inclusive YYYY-MM-DD boundaries. Asia/Kolkata determines today and the month start.

The response includes lifetime and today metrics, permitted workspace options, a normal-admin breakdown for Super Admin, chart counts, at most eight recent ledger entries and six recent invoices. Activity uses transactionDate and reportDate. Custom periods longer than 90 days use grouped chart buckets. Aggregation runs on the server. The browser receives summary data and the limited recent lists.

## Files

Created lib/dashboard.ts, lib/dashboard-api.ts, lib/dashboard.test.ts and this report.

Modified for the dashboard and navigation

- app/page.tsx and app/api/dashboard/route.ts
- components/Sidebar.tsx and components/LedgerWorkspace.tsx
- app/party-master/page.tsx and app/settling-entry/page.tsx
- lib/ledger-api.ts and models/LedgerTransaction.ts

Modified for invoice ownership and tests

- lib/app-auth.ts and models/DailyHisabReport.ts
- app/api/reports/route.ts, app/api/reports/[id]/route.ts and app/api/reports/[id]/pdf/route.ts
- lib/ledger.integration.test.ts

Added indexes for owner and invoice date, active ledger dates and creation activity. No additional packages or environment variables are required.

## Verification

| Check | Result |
| --- | --- |
| TypeScript no-emit check | Passed |
| Production build | Passed |
| Full suite with isolated local MongoDB replica set | 56 counted, 48 passed, 8 previously failing, 0 skipped |
| Full ESLint | Existing Upload page error at line 180 and nine warnings. No other files reported |
| Git whitespace check on tracked dashboard and report changes | Passed |

New tests passed for IST turnover, custom ranges, INR precision, role isolation, workspace selection, unassigned invoices, soft deletion, single transaction counts, signed balances and activity on either side of IST midnight. The existing eight failures cover Daily Hisab (3), financial calculations (4) and Excel export (1).

The database tests exercised signed requests through the shared dashboard handler and the invoice ownership filter on an isolated replica set. Browser layout, deployed HTTP routes, complete invoice/PDF/OCR flows and live production data were not independently tested.
