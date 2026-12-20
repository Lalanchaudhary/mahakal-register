import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import mongoose from "mongoose";
import { NextRequest } from "next/server";
import { normalizeReportRows } from "./daily-hisab";
import { calculateFinancialRow } from "./financial-calculations";
import { checkedTotal, settlementSides } from "./invoice-settlement";
import { invoiceTotals } from "./invoice-totals";
import type { Line } from "./ledger";
import Report from "../models/DailyHisabReport";
import Entry from "../models/LedgerTransaction";
import Account from "../models/PartyAccount";
import User from "../models/AppUser";

// Compare calculation paths without choosing a new commission policy.
test("normalization, invoice totals and settlement sides agree with calculated rows", t => {
  for (const [value, rate] of [["10000",7], ["-10000",7], ["10000",5], ["-10000",10],
    ["-10000",8], ["0.05",7], ["-0.05",7], ["0",7], ["-200",0], ["-200",100]] as const) {
    const calc = calculateFinancialRow({ srNo: 1, idName: "ID", sourceClientPL: value, idPercentage: 50, commissionPercent: rate })!;
    const rows = normalizeReportRows([{ idName: "ID", sourceClientPL: value, percentage: "50", commissionPercent: rate, verified: true }]).rows!;
    assert.equal(rows[0].commissionAmount, calc.commissionAmount);
    assert.equal(rows[0].settlementAmount, calc.settlementAmount);
    assert.equal(invoiceTotals(rows).commissionAmount, calc.commissionAmount);
    assert.equal(checkedTotal(rows), calc.settlementAmount);
    const sides = settlementSides(checkedTotal(rows));
    const cents = (n: string) => BigInt(n.replace(".", ""));
    assert.equal(cents(sides.credit) - cents(sides.debit), cents(calc.settlementAmount));
    t.diagnostic([value, rate, calc.afterPercentage, calc.commissionAmount, calc.settlementAmount].join(" / "));
  }
  for (const commissionPercent of [-1, 101]) {
    assert.match(normalizeReportRows([{ idName: "ID", sourceClientPL: "100", percentage: "50", commissionPercent }]).error ?? "", /commission/i);
  }
});

const port = process.env.LEDGER_TEST_PORT;
test("isolated deployment checks", { skip: !port }, async t => {
  assert.match(port!, /^\d{4,5}$/);
  process.env.MONGODB_URI = "mongodb://127.0.0.1:" + port + "/ready_" + randomUUID() + "?replicaSet=ledgerTest";
  process.env.APP_ACCESS_TOKEN = randomUUID();
  const api = await import("./ledger-api");
  const auth = await import("./app-auth");
  await (await import("./mongodb")).default();
  t.after(async () => { await mongoose.disconnect(); });
  await Promise.all([User.init(), Report.init(), Entry.init(), Account.init()]);

  await t.test("user management requires superadmin, valid session and same-origin writes", () => {
    const origin = "http://localhost";
    for (const role of ["admin", "superadmin"] as const) {
      const token = auth.createAppSession({ role, name: "Operator", userId: new mongoose.Types.ObjectId().toString() });
      const cookie = auth.APP_SESSION_COOKIE + "=" + token;
      for (const method of ["GET", "POST", "DELETE"]) {
        const req = new NextRequest(origin + "/api/users", { method, headers: { cookie, origin } });
        assert.equal(auth.requireSuperAdmin(req, method !== "GET")?.status ?? 200, role === "superadmin" ? 200 : 403);
      }
      const crossSite = new NextRequest(origin + "/api/users", { method: "POST", headers: { cookie, origin: "http://other.invalid" } });
      assert.equal(auth.requireSuperAdmin(crossSite, true)?.status, 403);
    }
    assert.equal(auth.requireSuperAdmin(new NextRequest(origin + "/api/users"))?.status, 401);
  });

  await t.test("additive report index rollout preserves existing indexes and documents on retry", async () => {
    const db = mongoose.connection.db!;
    const collection = db.collection("report_rollout");
    const additions = ["ownerAdminId_1_updatedAt_-1__id_-1", "updatedAt_-1__id_-1", "reportDate_-1_updatedAt_-1"];
    const indexes = (await Report.collection.indexes()).filter(i => i.name !== "_id_");
    const old = indexes.filter(i => !additions.includes(i.name!));
    const next = indexes.filter(i => additions.includes(i.name!));
    assert.equal(old.length, 6);
    assert.equal(next.length, 3);
    for (const index of next) assert.ok(!index.unique && index.expireAfterSeconds === undefined && !index.sparse);
    for (const index of old) await collection.createIndex(index.key, { name: index.name,
      ...(index.unique ? { unique: true, partialFilterExpression: index.partialFilterExpression } : {}) });
    await collection.insertMany([{ title: "legacy" }, { title: "legacy" },
      ...Array.from({ length: 30 }, (_, i) => ({ ownerAdminId: "same", reportDate: "2026-12-20",
        updatedAt: new Date(0), titleKey: String(i), amount: i }))]);
    const original = await collection.indexes();
    const before = await collection.find().sort({ _id: 1 }).toArray();
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const index of next) await collection.createIndex(index.key, { name: index.name });
      const after = await collection.indexes();
      assert.equal(after.length, original.length + next.length);
      for (const index of original) assert.deepEqual(after.find(i => i.name === index.name), index);
      assert.deepEqual(await collection.find().sort({ _id: 1 }).toArray(), before);
    }
  });

  await t.test("both sides reconcile on every page with mixed amounts, tied dates, backdating and deleted entries", async () => {
    const [owner, other, root] = await Promise.all(["alice", "bob", "root"].map(name =>
      User.create({ name, nameKey: name, passwordHash: "unused", role: name === "root" ? "superadmin" : "admin" })));
    const [a,b] = await Promise.all(["A","B"].map(name => Account.create({
      ownerAdminId: owner.id, name, normalizedName: name, createdBy: owner.id })));
    const docs = Array.from({length: 209}, (_, i) => ({
      _id: new mongoose.Types.ObjectId(), ownerAdminId: owner.id, transactionDate: i % 3 ? "2026-12-20" : "2026-12-17",
      createdAt: new Date(1700000000000 + Math.floor(i / 12)), amountInPaise: 101 + i,
      creditPartyId: i % 4 ? a.id : b.id, debitPartyId: i % 4 ? b.id : a.id,
      deletedAt: i === 99 || i === 202 ? new Date() : null, idempotencyKey: randomUUID(),
      createdBy: owner.id, updatedBy: owner.id, narration: "", __v: 0
    }));
    await Entry.collection.insertMany(docs);
    const active = docs.filter(d => !d.deletedAt).sort((x,y) => x.transactionDate.localeCompare(y.transactionDate)
      || +x.createdAt - +y.createdAt || String(x._id).localeCompare(String(y._id)));
    async function get(user: typeof owner, id: string, offset: number, status = 200) {
      const token = auth.createAppSession({ name: user.name, userId: user.id, role: user.role });
      const req = new NextRequest("http://localhost/api/parties/" + id + "/ledger?offset=" + offset + "&admin=" + owner.id,
        { headers: { cookie: auth.APP_SESSION_COOKIE + "=" + token } });
      const result = await api.endpoint(api.ledger)(req, { params: Promise.resolve({ id }) });
      assert.equal(result.status, status);
      return (await result.json()).data;
    }
    await get(other, a.id, 0, 403);
    await get(owner, a.id, -100, 400);
    await get(owner, a.id, 1, 400);
    assert.deepEqual(await get(root, a.id, 100), await get(owner, a.id, 100));
    let credit = 0, debit = 0;
    for (const party of [a,b]) {
      let running = 0;
      const expected = active.map(d => {
        const cr = d.creditPartyId === party.id;
        running += cr ? d.amountInPaise : -d.amountInPaise;
        return { id: String(d._id), balance: String(running), credit: cr ? String(d.amountInPaise) : "", debit: cr ? "" : String(d.amountInPaise) };
      });
      for (const offset of [0,100,200]) {
        const page = await get(owner, party.id, offset);
        const end = expected.length - offset, start = Math.max(0, end - 100);
        assert.equal(page.opening, expected[start-1]?.balance ?? "0");
        assert.equal(page.closing, String(running));
        assert.equal(page.hasOlder, start > 0);
        assert.deepEqual(page.lines.map(({ id, balance, credit, debit }: Line) => ({ id, balance, credit, debit })), expected.slice(start,end));
        for (const line of page.lines) { credit += Number(line.credit); debit += Number(line.debit); }
      }
    }
    assert.equal(credit, active.reduce((n, d) => n + d.amountInPaise, 0));
    assert.equal(credit, debit);
  });
});
