import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { createAppSession } from "./app-auth-crypto";
import User from "../models/AppUser";
import Entry from "../models/LedgerTransaction";
import type { Line, Summary } from "./ledger";
import Report from "../models/DailyHisabReport";
import { indiaDate, shiftDate, type Dashboard } from "./dashboard";

// Only the isolated replica-set runner supplies this port. Never use the app database.
const port = process.env.LEDGER_TEST_PORT;
test("MongoDB ledger API with real indexes, transactions and signed sessions", { skip: !port }, async t => {
  assert.match(port!, /^\d{4,5}$/);
  process.env.MONGODB_URI = "mongodb://127.0.0.1:" + port + "/ledger_" + randomUUID().replaceAll("-", "") + "?replicaSet=ledgerTest";
  process.env.APP_ACCESS_TOKEN = randomUUID();
  const api = await import("./ledger-api");
  const { APP_SESSION_COOKIE } = await import("./app-auth");
  await (await import("./mongodb")).default();
  t.after(async () => { await mongoose.disconnect(); });
  const users = await Promise.all(["alice","bob","root"].map(name => User.create({
    name, nameKey: name, passwordHash: "unused", role: name === "root" ? "superadmin" : "admin",
  })));
  const [alice, bob, root] = users;
  await t.test("only superadmin can reset admin passwords and old credentials stop working", async () => {
    const { requireSuperAdmin } = await import("./app-auth");
    const { updateAdminPassword, authenticateAppUser } = await import("./app-users");
    for (const actor of [alice, root]) {
      const token = createAppSession({ role: actor.role, userId: actor.id, name: actor.name });
      const request = new NextRequest("http://localhost/api/users/" + alice.id, {
        method: "PATCH", headers: { cookie: APP_SESSION_COOKIE + "=" + token, origin: "http://localhost" },
      });
      assert.equal(requireSuperAdmin(request, true)?.status, actor === root ? undefined : 403);
    }
    const oldPassword = randomUUID(), newPassword = randomUUID();
    assert.equal((await updateAdminPassword(root.id, newPassword))?.status, 404);
    assert.equal((await updateAdminPassword(alice.id, "short"))?.status, 400);
    assert.equal(await updateAdminPassword(alice.id, oldPassword), null);
    assert.ok(await authenticateAppUser(alice.name, oldPassword));
    assert.equal(await updateAdminPassword(alice.id, newPassword), null);
    assert.equal(await authenticateAppUser(alice.name, oldPassword), null);
    assert.ok(await authenticateAppUser(alice.name, newPassword));
  });
  type Action = Parameters<typeof api.endpoint>[0];
  async function call(user: typeof alice, action: Action, method = "GET", body?: unknown, id = "", admin = "", status = method === "POST" ? 201 : 200) {
    const cookie = createAppSession({ role: user.role, userId: String(user._id), name: user.name });
    const path = [api.parties, api.saveParty, api.removeParty].includes(action as typeof api.parties) ? "parties" : "ledger-transactions";
    const req = new NextRequest("http://localhost/api/" + path + "?admin=" + admin, {
      method, body: body ? JSON.stringify(body) : undefined,
      headers: { cookie: APP_SESSION_COOKIE + "=" + cookie, origin: "http://localhost" },
    });
    const response = await api.endpoint(action)(req, { params: Promise.resolve({ id }) });
    const json = await response.json();
    assert.equal(response.status, status, method + " " + action.name + " " + JSON.stringify(json));
    return json.data;
  }
  const create = async (user: typeof alice, name: string) => (await call(user, api.saveParty, "POST", { name })).id as string;
  const sandy = await create(alice, "  Sandy ");
  const yogesh = await create(alice, "Yogesh   GT");
  const other = await create(bob, "sandy");
  const read = (id: string): Promise<Line[]> => call(alice, api.ledger, "GET", undefined, id);
  const base = { partyId: sandy, counterpartyId: yogesh, transactionDate: "2026-12-19", debit: "5000", idempotencyKey: randomUUID() };
  const post = (body: unknown, status = 201) => call(alice, api.changeEntry, "POST", body, "", "", status);

  await t.test("party uniqueness is case-insensitive within an owner and new balance is zero", async () => {
    await call(alice, api.saveParty, "POST", { name: "sAnDy" }, "", "", 409);
    const accounts = await call(alice, api.parties);
    assert.equal(accounts.length, 2);
    assert.equal(accounts[0].balance, "0");
    assert.equal(accounts[1].name, "YOGESH GT");
    assert.equal((await call(bob, api.parties)).length, 1);
    const empty = await create(alice, "empty");
    await call(alice, api.saveParty, "PATCH", { name: "renamed" }, empty);
    await call(alice, api.removeParty, "DELETE", undefined, empty);
  });
  await t.test("invalid counterparty, forged ownership and cross-admin reads/writes are rejected", async () => {
    await post({ ...base, counterpartyId: other }, 404);
    await post({ ...base, counterpartyId: "a".repeat(24) }, 404);
    await post({ ...base, ownerAdminId: bob.id }, 403);
    await call(bob, api.ledger, "GET", undefined, sandy, "", 404);
    await call(bob, api.parties, "GET", undefined, "", alice.id, 403);
    await call(root, api.saveParty, "POST", { name: "x" }, "", alice.id, 403);
  });
  const { balanceSheet } = await import("./balance-sheet-api");
  async function sheet(user: typeof alice, date: string, owner = "", status = 200) {
    const cookie = createAppSession({ role: user.role, userId: user.id, name: user.name });
    const query = new URLSearchParams({ asOfDate: date, admin: owner });
    const req = new NextRequest("http://localhost/api/balance-sheet?" + query, {
      headers: { cookie: APP_SESSION_COOKIE + "=" + cookie },
    });
    const res = await api.endpoint(balanceSheet)(req);
    assert.equal(res.status, status);
    return (await res.json()).data as Awaited<ReturnType<typeof balanceSheet>>;
  }
  const first = await post(base);
  await t.test("repeated submission has one canonical effect, used accounts cannot be removed", async () => {
    await post(base, 409);
    assert.equal(await Entry.countDocuments(), 1);
    assert.equal((await read(sandy))[0].balance, "-500000");
    assert.equal((await read(yogesh))[0].balance, "500000");
    await call(alice, api.removeParty, "DELETE", undefined, sandy, "", 409);
  });
  const second = await post({ ...base, debit: "", credit: "2000", transactionDate: "2026-12-18", idempotencyKey: randomUUID() });
  await t.test("balance sheet nets both sides through the cutoff and isolates workspaces", async () => {
    await sheet(alice, "2026-02-30", "", 400);
    await sheet(alice, "2026-12-20", bob.id, 403);
    assert.equal((await sheet(alice, "2026-12-17")).summary.counts.zero, 2);
    const early = await sheet(alice, "2026-12-18");
    assert.equal(early.accounts.find(a => a.id === sandy)?.balance, "200000");
    assert.equal(early.admins.length, 1);
    const mine = await sheet(root, "2026-12-20", alice.id);
    assert.deepEqual(mine.summary, { counts: { credit: 1, debit: 1, zero: 0 }, total: 2,
      credit: "300000", debit: "-300000", difference: "0" });
    assert.equal(mine.accounts.find(a => a.id === sandy)?.side, "debit");
    const all = await sheet(root, "2026-12-20");
    assert.equal(all.accounts.filter(a => a.name === "SANDY").length, 2);
    assert.equal(all.accounts.find(a => a.id === other)?.side, "zero");
    assert.equal(all.admins.some(a => a.id === root.id), true);
    assert.equal((await sheet(root, "2026-12-20", root.id)).summary.total, 0);
  });
  await t.test("backdated running balances, admin statistics, super admin read and balanced totals", async () => {
    const a = await read(sandy);
    const b = await read(yogesh);
    assert.deepEqual(a.map(r => r.balance), ["200000", "-300000"]);
    assert.deepEqual(b.map(r => r.balance), ["-200000", "300000"]);
    const rows = [...a,...b];
    const sum = (field: "credit" | "debit") => rows.reduce((n,r) => n + BigInt(r[field] || 0), BigInt(0));
    assert.equal(sum("credit"), sum("debit"));
    assert.equal(sum("credit"), BigInt(700000));
    assert.deepEqual(await call(root, api.ledger, "GET", undefined, sandy, alice.id), a);
    const { admins } = await call(root, api.summary) as { admins: Summary[] };
    assert.equal(admins.find(x => x.id === alice.id)?.count, 2);
    assert.equal(admins.find(x => x.id === bob.id)?.count, 0);
    assert.equal(admins.find(x => x.id === alice.id)?.total, "700000");
  });
  await t.test("editing, stale versions, soft deletion and audit affect both sides", async () => {
    await call(bob, api.changeEntry, "DELETE", { version: 0 }, first.id, "", 404);
    await call(alice, api.changeEntry, "PATCH", { ...base, debit: "1.01", version: 0 }, first.id);
    await call(alice, api.changeEntry, "PATCH", { ...base, version: 0 }, first.id, "", 409);
    assert.equal((await read(sandy))[1].balance, "199899");
    assert.equal((await read(yogesh))[1].balance, "-199899");
    await call(alice, api.changeEntry, "DELETE", { version: 0 }, second.id);
    assert.equal((await read(sandy))[0].balance, "-101");
    assert.equal((await read(yogesh))[0].balance, "101");
    const edited = await Entry.findById(first.id);
    assert.equal(edited?.audit[0].before.amountInPaise, 500000);
    assert.equal(edited?.audit[0].after.amountInPaise, 101);
    const deleted = await Entry.findById(second.id);
    assert.equal(deleted?.deletedBy, alice.id);
    assert.ok(deleted?.deletedAt);
  });
  await t.test("concurrent retries and counterparty changes preserve one balanced movement", async () => {
    const third = await create(alice, "THIRD");
    const payload = { ...base, idempotencyKey: randomUUID(), debit: "0.10" };
    const attempts = await Promise.allSettled([post(payload), post(payload)]);
    assert.equal(attempts.filter(r => r.status === "fulfilled").length, 1);
    const rejected = attempts.find(r => r.status === "rejected");
    assert.match(String(rejected?.reason), /Transaction already submitted/);
    const row = await Entry.findOne({ idempotencyKey: payload.idempotencyKey });
    assert.ok(row);
    await call(alice, api.changeEntry, "PATCH", { ...payload, counterpartyId: third, version: 0 }, row.id);
    assert.equal((await read(third))[0].balance, "10");
    assert.equal((await read(yogesh)).length, 1);
    const balances = (await call(alice, api.parties)) as { balance: string }[];
    assert.equal(balances.reduce((sum, a) => sum + BigInt(a.balance), BigInt(0)), BigInt(0));
    await call(alice, api.changeEntry, "DELETE", { version: 1 }, row.id);
    assert.equal((await read(third)).length, 0);
    await call(alice, api.removeParty, "DELETE", {}, third);
    await call(alice, api.parties, "GET", undefined, third, "", 404);
    assert.ok((await Entry.findById(row.id))?.deletedAt);
  });

  await t.test("dashboard scopes lifetime, today, deleted movements, recent rows and unassigned invoices", async () => {
    const { overview } = await import("./dashboard-api");
    const { invoiceScope } = await import("./app-auth");
    const today = indiaDate();
    const yesterday = shiftDate(today, -1);
    await Entry.updateMany({ ownerAdminId: alice.id }, { transactionDate: yesterday });
    const bobParty = await create(bob, "BOB ONLY");
    await call(bob, api.changeEntry, "POST", {
      partyId: other, counterpartyId: bobParty, credit: "50.09", transactionDate: today,
      narration: "private to Bob", idempotencyKey: randomUUID(),
    });
    await Report.create({ title: "Legacy", reportDate: today });
    await Report.create({ title: "Bob invoice", reportDate: today, ownerAdminId: bob.id });
    await Report.create({ title: "Alice invoice", reportDate: yesterday, ownerAdminId: alice.id });
    const dashboard = async (user: typeof alice, query = "", status = 200): Promise<Dashboard> => {
      const token = createAppSession({ userId: user.id, role: user.role, name: user.name });
      const req = new NextRequest("http://localhost/api/dashboard?" + query, { headers: { cookie: APP_SESSION_COOKIE + "=" + token } });
      if (user.role === "admin") {
        const visible = await Report.find(invoiceScope(req)).lean();
        assert.equal(visible.length, 1);
        assert.equal(visible[0].ownerAdminId, user.id);
      }
      const response = await api.endpoint(overview)(req);
      assert.equal(response.status, status);
      return (await response.json()).data;
    };
    const global = await dashboard(root);
    assert.deepEqual(global.totals, { admins: 2, active: 2, accounts: 4, transactions: 2, today: 1,
      invoices: 3, unassigned: 1, positive: "5110", negative: "-5110" });
    assert.equal(global.chart.reduce((sum, point) => sum + point.count, 0), 2);
    assert.equal(global.overview.find(a => a.name === "alice")?.invoices, 1);
    assert.equal(global.entries[0].admin, "bob");
    const filtered = await dashboard(root, "admin=" + alice.id);
    assert.equal(filtered.totals.transactions, 1);
    assert.equal(filtered.totals.today, 0);
    assert.equal(filtered.totals.active, 1);
    assert.equal(filtered.totals.positive, "101");
    assert.equal(filtered.totals.negative, "-101");
    assert.equal(filtered.overview.length, 1);
    assert.equal(filtered.invoices[0].title, "Alice invoice");
    const mine = await dashboard(alice);
    assert.equal(mine.entries.length, 1);
    assert.equal(mine.invoices.length, 1);
    assert.deepEqual(mine.overview, []);
    assert.deepEqual(mine.options, []);
    assert.doesNotMatch(JSON.stringify(mine), /bob|legacy/i);
    await dashboard(alice, "admin=" + bob.id, 403);
    const day = await dashboard(alice, "range=today");
    assert.deepEqual(day.totals, mine.totals);
    assert.deepEqual(day.entries, []);
    assert.deepEqual(day.invoices, []);
    await dashboard(alice, "range=custom&from=invalid", 400);
    await Entry.collection.updateMany({ ownerAdminId: bob.id }, { $set: { createdAt: new Date(yesterday + "T23:59:59+05:30") } });
    await Entry.collection.updateMany({ ownerAdminId: alice.id, deletedAt: null }, { $set: { createdAt: new Date(today + "T00:00:00+05:30") } });
    const boundary = await dashboard(root, "range=today");
    assert.equal(boundary.totals.active, 1);
    assert.equal(boundary.entries[0].admin, "bob");
    assert.equal((await dashboard(root, "admin=" + bob.id)).totals.active, 0);
    assert.equal((await dashboard(root, "admin=" + alice.id)).totals.active, 1);
  });

  await t.test("atomic invoice posting, reversal, edits, duplicate rollback and protected deletion", async () => {
    const { persistInvoice, removeInvoice } = await import("./invoice-posting");
    const { normalizeReportRows, makeReportSnapshot } = await import("./daily-hisab");
    const account = await create(alice, "Manoj");
    const counter = await create(alice, "Lalan");
    const fields = { partyAccountId: account, counterpartyAccountId: counter, settlementDate: "2026-12-18", settlementNarration: "ID HISAB" };
    const rows = (amount: string) => normalizeReportRows([{ idName: "PLAYER", sourceClientPL: amount,
      percentage: "100", commissionPercent: 0, verified: true, settlementAmount: "999" }]).rows!;
    const invoice = (amount: string) => new Report({ title: "untrusted", clientName: "MANOJ", reportDate: "2026-12-19",
      ownerAdminId: alice.id, rows: rows(amount), numberOfIDs: 1, status: "finalized" });
    const invalid = invoice("12");
    invalid.clientName = "UNKNOWN";
    await assert.rejects(persistInvoice(invalid, alice.id, fields), /does not exist/);
    await assert.rejects(persistInvoice(invoice("12"), alice.id, { ...fields, counterpartyAccountId: other }), /does not exist/);
    await assert.rejects(persistInvoice(invoice("12"), alice.id, { ...fields, counterpartyAccountId: account }), /different/);
    await assert.rejects(persistInvoice(invoice("12"), alice.id, { ...fields, counterpartyAccountId: null }), /counterparty/);
    await assert.rejects(persistInvoice(invoice("12"), root.id, fields), /read only/);
    const report = invoice("-15939.98");
    report.auditHistory.push({ action: "report-created", createdAt: new Date(), before: null, after: makeReportSnapshot(report) });
    await persistInvoice(report, alice.id, { ...fields, settlementAmount: "9000" });
    assert.equal(report.title, "MANOJ JI DAILY ID HISAB 19-12-2026 (SAT)");
    const entryId = report.ledgerTransactionId!;
    const original = (await read(account))[0];
    assert.equal(original.sourceReportId, report.id);
    assert.equal(original.narration, "ID HISAB");
    assert.equal(original.transactionDate, fields.settlementDate);
    assert.equal(original.balance, "-1593998");
    assert.equal((await sheet(alice, fields.settlementDate)).accounts.find(a => a.id === account)?.balance, "-1593998");
    assert.equal((await read(counter))[0].balance, "1593998");
    await call(alice, api.changeEntry, "DELETE", { version: 0 }, entryId, "", 403);
    await call(alice, api.changeEntry, "PATCH", { ...base, version: 0 }, entryId, "", 403);
    await assert.rejects(persistInvoice(invoice("12"), alice.id, fields), /duplicate key/i);
    assert.equal(await Entry.countDocuments({ sourceType: "INVOICE" }), 1);
    assert.equal(await Report.countDocuments({ partyAccountId: account }), 1);
    async function edit(amount: string) {
      const doc = (await Report.findById(report.id))!;
      const before = makeReportSnapshot(doc);
      doc.rows = rows(amount);
      doc.auditHistory.push({ action: "finalized-report-edited", createdAt: new Date(), before, after: makeReportSnapshot(doc) });
      return persistInvoice(doc, alice.id, fields);
    }
    assert.equal((await edit("0.11")).ledgerTransactionId, entryId);
    assert.equal((await read(account))[0].balance, "11");
    assert.equal((await read(counter))[0].balance, "-11");
    assert.equal((await edit("0")).ledgerTransactionId, undefined);
    assert.deepEqual(await read(account), []);
    assert.deepEqual(await read(counter), []);
    const updated = await edit("-1.01");
    assert.equal(updated.ledgerTransactionId, entryId);
    assert.equal((await read(account))[0].balance, "-101");
    assert.equal((await read(counter))[0].balance, "101");
    await assert.rejects(removeInvoice(updated, root.id), /read only/);
    await removeInvoice(updated, alice.id);
    assert.equal((await sheet(alice, "2099-01-01")).accounts.find(a => a.id === account)?.balance, "0");
    assert.deepEqual(await read(account), []);
    assert.deepEqual(await read(counter), []);
    assert.equal(await Report.findById(report.id), null);
    const archived = (await Entry.findById(entryId))!;
    assert.equal(archived.audit.length, 4);
    assert.equal(archived.deletedBy, alice.id);
    const zero = invoice("0");
    await persistInvoice(zero, alice.id, { ...fields, counterpartyAccountId: null });
    assert.equal(zero.ledgerTransactionId, undefined);
    assert.equal(await Entry.countDocuments({ sourceReportId: zero.id }), 0);
    await call(alice, api.removeParty, "DELETE", undefined, account, "", 409);
    const legacy = (await Report.findOne({ title: "Legacy" }))!;
    await persistInvoice(legacy, root.id, fields);
    assert.equal(legacy.partyAccountId, undefined);
    assert.equal(await Entry.countDocuments({ sourceReportId: legacy.id }), 0);
  });
});
