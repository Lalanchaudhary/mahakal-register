import { lockParties, reviseEntry } from "./ledger-write";
import "server-only";
import { NextResponse, type NextRequest } from "next/server";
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
  return async (request: NextRequest, context?: Context) => {
    const write = request.method !== "GET";
    const denied = requireAppAuth(request, write);
    if (denied) return denied;
    try {
      const session = readAppSession(request)!;
      await connectDB();
      const user = await User.findOne({
        ...(session.userId === "env-superadmin" ? {} : { _id: session.userId }),
        role: session.role, isActive: true,
      }).lean();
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
      await Promise.all([Account.init(), Entry.init()]);
      const scope = { actorName: user.name, actor, owner, superAdmin, body, id, request };
      const data = await action(scope);
      return NextResponse.json({ success: true, data }, { status: request.method === "POST" ? 201 : 200, headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      let failure = error instanceof LedgerError ? error : new LedgerError("Accounting data temporarily unavailable", 503);
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        failure = new LedgerError(request.nextUrl.pathname.startsWith("/api/parties") ? "Party name already exists" : "Transaction already submitted", 409);
      }
      if (error instanceof Error && error.name === "VersionError") failure = new LedgerError("Entry changed. Reload the ledger.", 409);
      return NextResponse.json({ success: false, message: failure.message }, { status: failure.status });
    }
  };
}

export async function parties({ owner, id, request }: Scope) {
  if (!id && request.nextUrl.searchParams.get("namesOnly") === "1") {
    const list = await Account.find({ ownerAdminId: owner }).select("name").sort({ normalizedName: 1 }).lean();
    return list.map(p => ({ id: String(p._id), name: p.name }));
  }
  const accounts = await Account.find({ ownerAdminId: owner, ...(id && { _id: id }) }).sort({ normalizedName: 1 }).lean();
  if (id && !accounts.length) throw new LedgerError("Party not found", 404);
  const prefix = normalizeParty(request.nextUrl.searchParams.get("q"));
  const results = new Map(accounts.filter(a => a.name.startsWith(prefix)).map(a => [
    String(a._id), { id: String(a._id), name: a.name, createdAt: a.createdAt, balance: BigInt(0), count: 0 },
  ]));
  const cursor = Entry.find({ ownerAdminId: owner, deletedAt: null, ...(id && { $or: sides(id) }) })
    .select("creditPartyId debitPartyId amountInPaise").lean().cursor();
  for await (const row of cursor) {
    for (const side of [row.creditPartyId, row.debitPartyId]) {
      const party = results.get(side);
      if (party) {
        party.count++;
        party.balance += BigInt(row.amountInPaise) * BigInt(side === row.creditPartyId ? 1 : -1);
      }
    }
  }
  const list = [...results.values()].map(p => ({ ...p, balance: String(p.balance) }));
  return id ? list[0] : list;
}

export async function saveParty({ owner, actor, id, body }: Scope) {
  const name = partyName(body.name);
  const fields = { name, normalizedName: name };
  const account = id
    ? await Account.findOneAndUpdate({ _id: id, ownerAdminId: owner }, fields, { new: true })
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

export async function ledger({ owner, id }: Scope) {
  if (id && !await Account.exists({ _id: id, ownerAdminId: owner })) throw new LedgerError("Party not found", 404);
  const rows = await Entry.find({ ownerAdminId: owner, deletedAt: null, ...(id && { $or: sides(id) }) })
    .select("-audit -idempotencyKey").sort(order).lean();
  if (!id) return rows;
  let balance = BigInt(0);
  return rows.map(row => {
    const credit = row.creditPartyId === id;
    const amount = BigInt(row.amountInPaise);
    balance += credit ? amount : -amount;
    return {
      sourceReportId: row.sourceReportId, id: String(row._id), version: row.__v, transactionDate: row.transactionDate,
      counterpartyId: credit ? row.debitPartyId : row.creditPartyId, narration: row.narration,
      credit: credit ? String(amount) : "", debit: credit ? "" : String(amount), balance: String(balance),
    };
  });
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
    if (row && fields && body.partyId !== row.creditPartyId && body.partyId !== row.debitPartyId) throw new LedgerError("Party mismatch", 409);
    // Write-lock both accounts so a concurrent empty-account deletion cannot orphan this entry.
    await lockParties(owner, [row?.creditPartyId, row?.debitPartyId, fields?.creditPartyId, fields?.debitPartyId], session);
    if (!row) {
      const created = new Entry({ ...fields, ownerAdminId: owner, createdBy: actor, updatedBy: actor, idempotencyKey: key });
      await created.save({ session });
      return { id: String(created._id) };
    }
    await reviseEntry(row, fields, actor, session);
    return { id };
  });
}

export async function summary({ actor, owner, superAdmin }: Scope) {
  const users = await User.find(superAdmin ? {} : { _id: actor }).select("name").sort({ name: 1 }).lean();
  const admins: Summary[] = await Promise.all(users.map(async user => {
    const id = String(user._id);
    const parties = await Account.countDocuments({ ownerAdminId: id });
    let count = 0;
    let total = BigInt(0);
    for await (const row of Entry.find({ ownerAdminId: id, deletedAt: null }).select("amountInPaise").lean().cursor()) {
      count++;
      total += BigInt(row.amountInPaise);
    }
    return { id, name: user.name, parties, count, total: String(total), totalCredit: String(total), totalDebit: String(total) };
  }));
  return { self: actor, owner, superAdmin, admins };
}
