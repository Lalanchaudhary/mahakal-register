# Party Master and Settling Entry

**19 December 2026** · Implemented in the existing Next.js application. The sidebar exposes both pages to Admin and Super Admin. The new modules have no dependency on invoice percentages, Client P/L or commission calculations.

## Using the register

1. On **Party Master**, enter a name. The application trims and collapses whitespace, converts to uppercase and creates a zero-balance account. Search, rename or remove unused accounts here. The server retains accounts with transaction history, including deleted entries.
2. On **Settling Entry**, enter a party name. Tab completes a unique prefix. With multiple matches, Tab cycles and Enter accepts the highlighted name. Arrow keys change the highlight and Escape closes suggestions. Unknown names cannot create accounts.
3. Enter the date, counterparty and either credit or debit. Enter in Narration saves. The register keeps the date and selected party, clears entry fields and returns focus to the counterparty. Edit updates both ledgers. Delete asks for confirmation and removes both effects.
4. Super Admin can select a workspace on either page, inspect balances, view transaction counts and see credit and debit totals. Other workspaces are read-only.

## Accounting and storage

Each account starts at zero. One document contains both party IDs and one strictly positive safe integer in paise. The ledger adds credits and subtracts debits in transaction date, creation time and document ID order. Running totals use BigInt and API balance strings represent paise. The UI displays two decimals. A debit of 5,000.00 followed by a credit of 2,000.00 produces −3,000.00 for SANDY and +3,000.00 for YOGESH GT. Each workspace counts these as two transactions, with 7,000.00 on each side.

- **PartyAccount** stores names, owner, creator and timestamps. The unique index covers ownerAdminId and normalizedName. Balances are derived from active ledger transactions.
- **LedgerTransaction** stores credit and debit parties, owner, amount, date, narration, creator, updater, timestamps, submission key, version, audit snapshots and soft-deletion metadata. Indexes cover each party's dated history and workspace history. The owner and submission key combination is unique.

**Deployment requirement** — Use MongoDB Atlas, a replica set or a sharded cluster supporting multi-document transactions. Account deletion and transaction writes use MongoDB transactions to prevent concurrent account removal from leaving orphan entries. The database account needs permission to create the new collections and indexes. No new production environment variables or npm dependencies were added.

## Authorization

Handlers validate the existing signed session, check the active database user and role, and check request origin on writes. The server assigns ownership and audit identity. The admin query parameter permits Super Admin inspection only. Both existing and replacement accounts are checked within the owner scope. Stale versions and duplicate submission keys return HTTP 409. Deletes retain actor, time and snapshots. Audit data is stored in MongoDB and has no separate audit viewer.

## New API routes

| Route | Methods | Purpose |
| --- | --- | --- |
| /api/parties | GET, POST | List or prefix search and create accounts |
| /api/parties/[id] | GET, PATCH, DELETE | Read, rename and delete unused accounts |
| /api/parties/[id]/ledger | GET | Ordered active entries and running balances |
| /api/ledger-transactions | GET, POST | List active transactions and post a movement |
| /api/ledger-transactions/[id] | PATCH, DELETE | Correct or soft-delete a versioned movement |
| /api/ledger-summary | GET | Workspace statistics and permitted admin options |

Amounts in write requests are decimal strings in rupees. Supply partyId, counterpartyId, transactionDate, credit or debit, optional narration, and a unique idempotencyKey for creation. Send the current version for updates and deletion. Reads accept admin for workspace selection and the party list accepts q for prefix search.

## File inventory

**Modified for this request** — components/Sidebar.tsx.

**Created**

- app/party-master/page.tsx and app/settling-entry/page.tsx
- components/LedgerWorkspace.tsx
- models/PartyAccount.ts and models/LedgerTransaction.ts
- lib/ledger.ts and lib/ledger-api.ts
- app/api/parties/route.ts, app/api/parties/[id]/route.ts and app/api/parties/[id]/ledger/route.ts
- app/api/ledger-transactions/route.ts, app/api/ledger-transactions/[id]/route.ts and app/api/ledger-summary/route.ts
- lib/ledger.test.ts, lib/ledger.integration.test.ts and scripts/test-ledger.mjs
- LEDGER-IMPLEMENTATION.md

The existing invoice and dashboard work in the working tree predates this request.

## Verification

| Check | Result |
| --- | --- |
| node scripts/test-ledger.mjs | 53 tests counted, 45 passed, 8 existing failures, 0 skipped |
| New ledger checks | All 12 passed, including the MongoDB parent test and six subtests |
| TypeScript with --noEmit --incremental false | Passed |
| ESLint on the changed source and tests | Passed |
| npm run lint | Existing app/upload/page.tsx error at line 180 and nine warnings |
| npm run build | Passed, 29 static pages generated and all six API route paths registered |

The isolated test runner requires mongod on PATH. It starts a temporary local replica set and runs the complete test suite with signed test sessions. Ordinary npm test skips the database integration test without the local runner. Tests exercised the shared API handlers, database indexes, duplicate and cross-owner requests, dated running balances, same-key concurrency, counterparty changes, audit history and balance equality. Keyboard decisions were unit tested. Browser rendering, focus behavior, end-to-end HTTP requests and the live database were not tested.

The eight original failures remain in daily-hisab (3), financial-calculations (4) and report-exports (1). The existing invoice commission rules and tests were left unchanged. Large histories are scrollable and loaded in full. Workspace statistics currently scan active movements, so performance at high volume remains unmeasured.
