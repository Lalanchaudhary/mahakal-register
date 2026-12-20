import "server-only";
import type { PipelineStage } from "mongoose";
import type { Scope } from "./ledger-api";
import { indiaDate, shiftDate } from "./dashboard";
import { LedgerError } from "./ledger";
import User from "../models/AppUser";
import Party from "../models/PartyAccount";
import Entry from "../models/LedgerTransaction";
import Business from "../models/BusinessSettings";

// Convert safe integer amounts to long before Decimal128 so large sums stay exact.
export const closingBalances: PipelineStage.FacetPipelineStage[] = [
  { $project: { ownerAdminId: 1, effects: [
    { party: "$creditPartyId", value: { $toDecimal: { $toLong: "$amountInPaise" } } },
    { party: "$debitPartyId", value: { $multiply: [-1, { $toDecimal: { $toLong: "$amountInPaise" } }] } },
  ] } },
  { $unwind: "$effects" },
  { $group: { _id: { owner: "$ownerAdminId", party: "$effects.party" }, balance: { $sum: "$effects.value" }, count: { $sum: 1 } } },
];

export async function balanceSheet({ actor, owner, superAdmin, request }: Scope) {
  const params = request.nextUrl.searchParams;
  const asOfDate = params.get("asOfDate") ?? indiaDate();
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(asOfDate) || !Number.isFinite(Date.parse(asOfDate)) || shiftDate(asOfDate, 0) !== asOfDate)
    throw new LedgerError("Choose a valid reporting date.");
  const all = superAdmin && !params.get("admin");
  const match = all ? {} : { ownerAdminId: owner };
  const [users, parties, totals, settings] = await Promise.all([
    User.find(superAdmin ? {} : { _id: actor }).select("name").sort({ name: 1 }).lean(),
    Party.find(match).select("name ownerAdminId").sort({ normalizedName: 1, ownerAdminId: 1 }).lean(),
    Entry.aggregate<{ _id: { owner: string; party: string }; balance: string }>([
      { $match: { ...match, deletedAt: null, transactionDate: { $lte: asOfDate } } },
      ...closingBalances,
      { $project: { balance: { $toString: "$balance" } } },
    ]).allowDiskUse(true),
    Business.findOne({ key: "default" }).select("businessName").lean(),
  ]);
  const admins = users.map(u => ({ id: String(u._id), name: u.name }));
  const names = new Map(admins.map(u => [u.id, u.name]));
  const balances = new Map(totals.map(t => [t._id.owner + ":" + t._id.party, t.balance]));
  let credit = BigInt(0), debit = BigInt(0);
  const counts = { credit: 0, debit: 0, zero: 0 };
  const accounts = parties.map(p => {
    const id = String(p._id), ownerId = p.ownerAdminId;
    const balance = balances.get(ownerId + ":" + id) ?? "0";
    const value = BigInt(balance);
    const side = value > 0 ? "credit" : value < 0 ? "debit" : "zero";
    counts[side]++;
    if (value > 0) credit += value;
    else debit += value;
    return { id, ownerId, ownerName: names.get(ownerId) ?? "Former admin", name: p.name, balance, side };
  });
  return {
    asOfDate, superAdmin, self: actor, admins, all, accounts,
    workspace: all ? "All Admins" : names.get(owner) ?? "Workspace",
    business: settings?.businessName || "ID Hisab Manager",
    summary: { counts, total: accounts.length, credit: String(credit), debit: String(debit), difference: String(credit + debit) },
  };
}

export type BalanceSheet = Awaited<ReturnType<typeof balanceSheet>>;
