import { timed, json, measure } from "./api-timing";
import { closingBalances } from "./balance-sheet-api";
import type { ClientSession } from "mongoose";
import { lockParties, reviseEntry } from "./ledger-write";
import "server-only";
import { type NextRequest } from "next/server";
import { requireAppAuth, readAppSession } from "./app-auth";
import { readJsonBody } from "./request-validation";
import connectDB from "./mongodb";
import User from "../models/AppUser";
import Report from "../models/DailyHisabReport";
import Account from "../models/PartyAccount";
import Entry from "../models/LedgerTransaction";
import { LedgerError, movement, partyName, normalizeParty, type Summary } from "./ledger";

export type Scope = { actorName: string; actor: string; owner: string; superAdmin: boolean; body: Record<string, unknown>; id: string; request: NextRequest };
type Context = { params: Promise<{ id?: string }> };
const validId = (id: string) => /^[a-f0-9]{24}$/.test(id);
const order = { transactionDate: 1, createdAt: 1, _id: 1 } as const;
const sides = (id: string) => [{ creditPartyId: id }, { debitPartyId: id }];

export function endpoint(action: (scope: Scope) => Promise<unknown>) {
  return timed(async (request: NextRequest, context?: Context) => {
    const write = request.method !== "GET";
    const denied = requireAppAuth(request, write);
    if (denied) return denied;
    try {
      const session = readAppSession(request)!;
      await connectDB();
      const user = await measure("auth", () => User.findOne({
        ...(session.userId === "env-superadmin" ? {} : { _id: session.userId }),
        role: session.role, isActive: true,
      }).select("name role").lean());
      if (!user) throw new LedgerError("Sign in again", 401);
      const actor = String(user._id);
      const superAdmin = user.role === "superadmin";
      const owner = request.nextUrl.searchParams.get("admin") || actor;
      if (owner !== actor && (write || !superAdmin)) throw new LedgerError("Access denied", 403);
      if (!validId(owner) || (owner !== actor && !await User.exists({ _id: owner }))) throw new LedgerError("Admin not found", 404);
      const id = (await context?.params)?.id ?? "";
      if (id && !validId(id)) throw new LedgerError("Invalid ID");
      let body: Record<string, unknown> = {};
      if (write && (request.method !== "DELETE" || request.body)) {
        const parsed = await readJsonBody(request, 8192);
        if (!parsed.success) throw new LedgerError(parsed.message, parsed.status);
        if (!parsed.data || typeof parsed.data !== "object" || Array.isArray(parsed.data)) throw new LedgerError("Invalid request");
        body = parsed.data as Record<string, unknown>;
        if ("ownerAdminId" in body || "createdBy" in body || "role" in body) throw new LedgerError("Access denied", 403);
      }
      if (write) await Promise.all([Account.init(), Entry.init()]);
      const scope = { actorName: user.name, actor, owner, superAdmin, body, id, request };
      const data = await action(scope);
      return json({ success: true, data }, { status: request.method === "POST" ? 201 : 200, headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      let failure = error instanceof LedgerError ? error : new LedgerError("Accounting data temporarily unavailable", 503);
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        failure = new LedgerError(request.nextUrl.pathname.startsWith("/api/parties") ? "Party name already exists" : "Transaction already submitted", 409);
      }
      if (error instanceof Error && error.name === "VersionError") failure = new LedgerError("Entry changed. Reload the ledger.", 409);
      return json({ success: false, message: failure.message }, { status: failure.status });
    }
  });
}

export async function parties({ owner, id, request }: Scope) {
  if (!id && request.nextUrl.searchParams.get("namesOnly") === "1") {
    const list = await Account.find({ ownerAdminId: owner }).select("name").sort({ normalizedName: 1 }).lean();
    return list.map(p => ({ id: String(p._id), name: p.name }));
  }

  const prefix = normalizeParty(request.nextUrl.searchParams.get("q"));
  const [accounts, totals] = await Promise.all([
    Account.find({ ownerAdminId: owner, ...(id && { _id: id }) })
      .select("name createdAt").sort({ normalizedName: 1 }).lean(),
    Entry.aggregate<{ _id: { party: string }; balance: string; count: number }>([
      { $match: { ownerAdminId: owner, deletedAt: null, ...(id && { $or: sides(id) }) } },
      ...closingBalances,
      { $project: { balance: { $toString: "$balance" }, count: 1 } },
    ]),
  ]);
  if (id && !accounts.length) throw new LedgerError("Party not found", 404);
  const byParty = new Map(totals.map(t => [t._id.party, t]));
  const list = accounts.filter(a => a.name.startsWith(prefix)).map(a => {
    const id = String(a._id), total = byParty.get(id);
    return { id, name: a.name, createdAt: a.createdAt, balance: total?.balance ?? "0", count: total?.count ?? 0 };
  });
  return id ? list[0] : list;
}

export async function saveParty({ owner, actor, id, body }: Scope) {
  const name = partyName(body.name);
  const fields = { name, normalizedName: name };
  const account = id
    ? await Account.findOneAndUpdate({ _id: id, ownerAdminId: owner }, fields, { returnDocument: "after" })
    : await Account.create({ ...fields, ownerAdminId: owner, createdBy: actor });
  if (!account) throw new LedgerError("Party not found", 404);
  return { id: String(account._id), name };
}

export async function removeParty({ owner, id }: Scope) {
  return Account.db.transaction(async session => {
    if (await Report.exists({ ownerAdminId: owner, $or: [{ partyAccountId: id }, { counterpartyAccountId: id }] }).session(session))
      throw new LedgerError("Cannot delete a party linked to an invoice", 409);
    const history = [...sides(id), { "audit.before.creditPartyId": id }, { "audit.before.debitPartyId": id }];
    if (await Entry.exists({ ownerAdminId: owner, $or: history }).session(session)) throw new LedgerError("Cannot delete a party with transaction history", 409);
    const result = await Account.deleteOne({ _id: id, ownerAdminId: owner }, { session });
    if (!result.deletedCount) throw new LedgerError("Party not found", 404);
    return { id };
  });
}

const pageSize = 100;
const amount = { $toDecimal: { $toLong: "$amountInPaise" } };

export function ledgerQuery(owner: string, id: string, offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset % pageSize) throw new LedgerError("Invalid page");
  const sum = { $group: { _id: null, value: { $sum: {
    $cond: [{ $eq: ["$creditPartyId", id] }, amount, { $multiply: [-1, amount] }],
  } }, count: { $sum: 1 } } };
  type Total = { value: { toString(): string }; count: number };
  type Row = { _id: string; __v: number; transactionDate: string; sourceReportId?: string;
    creditPartyId: string; debitPartyId: string; narration: string; amountInPaise: number };
  return Entry.aggregate<{ rows: Row[]; newer?: Total[]; total: Total[] }>([
    { $match: { ownerAdminId: owner, deletedAt: null, $or: sides(id) } },
    { $sort: { transactionDate: -1, createdAt: -1, _id: -1 } },
    { $project: { __v: 1, transactionDate: 1, sourceReportId: 1, creditPartyId: 1, debitPartyId: 1, narration: 1, amountInPaise: 1 } },
    { $facet: {
      rows: [{ $skip: offset }, { $limit: pageSize }],
      ...(offset && { newer: [{ $limit: offset }, sum] }),
      total: [sum],
    } },
  ]);
}

async function ledgerPage(owner: string, id: string, offset: number, session?: ClientSession) {
  const query = ledgerQuery(owner, id, offset);
  if (session) query.session(session);
  const [page] = await query;
  // Walk backwards from the exact closing balance. Only older pages need a second subtotal.
  const closing = String(page.total[0]?.value ?? 0);
  let balance = BigInt(closing) - BigInt(String(page.newer?.[0]?.value ?? 0));
  const lines = page.rows.map(row => {
    const credit = row.creditPartyId === id;
    const value = BigInt(row.amountInPaise);
    const running = String(balance);
    balance -= credit ? value : -value;
    return {
      sourceReportId: row.sourceReportId, id: String(row._id), version: row.__v, transactionDate: row.transactionDate,
      counterpartyId: credit ? row.debitPartyId : row.creditPartyId, narration: row.narration,
      credit: credit ? String(value) : "", debit: credit ? "" : String(value), balance: running,
    };
  });
  return { lines: lines.reverse(), opening: String(balance), closing, offset, hasOlder: (page.total[0]?.count ?? 0) > offset + pageSize };
}

export async function ledger({ owner, id, request }: Scope) {
  const offset = request.nextUrl.searchParams.get("offset");
  if (!id) {
    const skip = Number(offset);
    if (!Number.isSafeInteger(skip) || skip < 0) throw new LedgerError("Invalid page");
    return Entry.find({ ownerAdminId: owner, deletedAt: null })
      .select("-audit -idempotencyKey").sort(order).skip(skip).limit(pageSize).lean();
  }
  const [exists, page] = await Promise.all([
    Account.exists({ _id: id, ownerAdminId: owner }),
    ledgerPage(owner, id, Number(offset)),
  ]);
  if (!exists) throw new LedgerError("Party not found", 404);
  return offset === null ? page.lines : page;
}

export async function changeEntry({ owner, actor, id, body, request }: Scope) {
  const deleting = request.method === "DELETE";
  const fields = deleting ? null : movement(body);
  const key = body.idempotencyKey;
  if (!id && (typeof key !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(key))) throw new LedgerError("Invalid submission key");
  return Entry.db.transaction(async session => {
    const row = id ? await Entry.findOne({ _id: id, ownerAdminId: owner, deletedAt: null }).session(session) : null;
    if (id && !row) throw new LedgerError("Transaction not found", 404);
    if (row?.sourceType === "INVOICE") throw new LedgerError("Edit or delete this entry from its source invoice", 403);
    if (row && body.version !== row.__v) throw new LedgerError("Entry changed. Reload the ledger.", 409);
    if (row && (fields || body.partyId !== undefined) && body.partyId !== row.creditPartyId && body.partyId !== row.debitPartyId) throw new LedgerError("Party mismatch", 409);
    // Write-lock both accounts so a concurrent empty-account deletion cannot orphan this entry.
    await lockParties(owner, [row?.creditPartyId, row?.debitPartyId, fields?.creditPartyId, fields?.debitPartyId], session);
    if (!row) {
      const created = new Entry({ ...fields, ownerAdminId: owner, createdBy: actor, updatedBy: actor, idempotencyKey: key });
      await created.save({ session });
      return { id: String(created._id), page: await ledgerPage(owner, String(body.partyId), 0, session) };
    }
    await reviseEntry(row, fields, actor, session);
    return { id, page: body.partyId ? await ledgerPage(owner, String(body.partyId), 0, session) : undefined };
  });
}

export async function summary({ actor, actorName, owner, superAdmin, request }: Scope) {
  const compact = request.nextUrl.searchParams.has("workspace");
  if (compact && !superAdmin) return { self: actor, owner, superAdmin, admins: [] };
  const match = superAdmin && !compact ? {} : { ownerAdminId: owner };
  const group = { _id: "$ownerAdminId", count: { $sum: 1 } };
  const [users, accounts, entries] = await Promise.all([
    superAdmin ? User.find().select("name").sort({ name: 1 }).lean() : [{ _id: actor, name: actorName }],
    Account.aggregate<{ _id: string; count: number }>([{ $match: match }, { $group: group }]),
    Entry.aggregate<{ _id: string; count: number; total: string }>([
      { $match: { ...match, deletedAt: null } },
      { $group: { ...group, total: { $sum: amount } } },
      { $project: { count: 1, total: { $toString: "$total" } } },
    ]),
  ]);
  const counts = new Map(accounts.map(a => [a._id, a.count]));
  const totals = new Map(entries.map(e => [e._id, e]));
  const admins: Summary[] = users.map(user => {
    const id = String(user._id), result = totals.get(id), total = result?.total ?? "0";
    return { id, name: user.name, parties: counts.get(id) ?? 0, count: result?.count ?? 0, total, totalCredit: total, totalDebit: total };
  });
  return { self: actor, owner, superAdmin, admins };
}
