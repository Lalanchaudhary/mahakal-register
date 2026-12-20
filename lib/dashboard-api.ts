import { closingBalances } from "./balance-sheet-api";
import "server-only";
import type { Scope } from "./ledger-api";
import { activityRange, shiftDate, type Dashboard } from "./dashboard";
import { sumMoney } from "./financial-calculations";
import User from "../models/AppUser";
import Party from "../models/PartyAccount";
import Entry from "../models/LedgerTransaction";
import Report from "../models/DailyHisabReport";

type Count = { _id: string | null; count: number };
function counts(rows: Count[]) {
  return new Map(rows.map(r => [r._id, r.count]));
}
const total = (rows: Count[]) => rows.reduce((sum, row) => sum + row.count, 0);

export async function overview({ actorName, actor, superAdmin, owner, request }: Scope): Promise<Dashboard> {
  const params = request.nextUrl.searchParams;
  const all = superAdmin && !params.get("admin");
  const match = all ? {} : { ownerAdminId: owner };
  const active = { ...match, deletedAt: null };
  const { start, end, today, days, step } = activityRange(params);
  const interval = { $gte: start, $lte: end };
  const activity = { ...active, transactionDate: interval };
  const createdAt = { $gte: new Date(today + "T00:00:00+05:30"), $lt: new Date(shiftDate(today, 1) + "T00:00:00+05:30") };
  const group = { $group: { _id: "$ownerAdminId", count: { $sum: 1 } } };
  const [users, parties, reports, [historyTotals], creators, buckets, recent, invoices] = await Promise.all([
    superAdmin ? User.find({}).select("name role").sort({ name: 1 }).lean() : [{ _id: actor, name: actorName, role: "admin" }],
    Party.aggregate<Count>([{ $match: match }, group]),
    Report.aggregate<Count>([{ $match: match }, group]),
    // Counts and balances use the same active entries and a single collection scan.
    Entry.aggregate<{
      owners: (Count & { today: number; last: Date })[];
      balances: { positive: string; negative: string }[];
    }>([
      { $match: active },
      { $facet: {
        owners: [{ $group: {
          ...group.$group,
          today: { $sum: { $cond: [{ $eq: ["$transactionDate", today] }, 1, 0] } },
          last: { $max: "$updatedAt" },
        } }],
        balances: [
          ...closingBalances,
          { $group: { _id: null, positive: { $sum: { $max: ["$balance", 0] } }, negative: { $sum: { $min: ["$balance", 0] } } } },
          { $project: { positive: { $toString: "$positive" }, negative: { $toString: "$negative" } } },
        ],
      } },
    ]).allowDiskUse(true),
    superAdmin ? Entry.distinct("createdBy", { ...active, createdAt }) : [] as string[],
    Entry.aggregate<{ _id: number; count: number }>([
      { $match: activity },
      { $group: { _id: { $floor: { $divide: [{ $subtract: [{ $toDate: "$transactionDate" }, new Date(start)] }, 86400000 * step] } }, count: { $sum: 1 } } },
    ]),
    Entry.find(activity).sort({ transactionDate: -1, createdAt: -1, _id: -1 }).limit(8)
      .select("ownerAdminId transactionDate creditPartyId debitPartyId amountInPaise narration").lean(),
    Report.find({ ...match, reportDate: interval }).sort({ reportDate: -1, updatedAt: -1 }).limit(6)
      .select("title status reportDate numberOfIDs rows.settlementAmount").lean(),
  ]);
  const { owners, balances } = historyTotals;
  const names = new Map(users.map(u => [String(u._id), u.name]));
  const normal = users.filter(u => u.role === "admin" && (all || String(u._id) === owner));
  const accounts = counts(parties), invoiceCounts = counts(reports);
  const history = new Map(owners.map(r => [r._id, r]));
  const chartCounts = new Map(buckets.map(r => [r._id, r.count]));
  const partyDocs = !recent.length ? [] : await Party.find({ ...match, _id: { $in: recent.flatMap(r => [r.creditPartyId, r.debitPartyId]) } }).select("name").lean();
  const partyNames = new Map(partyDocs.map(p => [String(p._id), p.name]));
  return {
    name: actorName, superAdmin, today, start, end,
    options: superAdmin ? users.map(u => ({ id: String(u._id), name: u.name })) : [],
    totals: {
      admins: superAdmin ? normal.length : 0,
      active: normal.filter(user => creators.includes(String(user._id))).length,
      accounts: total(parties), invoices: total(reports), unassigned: invoiceCounts.get(null) ?? 0,
      transactions: total(owners), today: owners.reduce((sum, row) => sum + row.today, 0),
      positive: balances[0]?.positive ?? "0", negative: balances[0]?.negative ?? "0",
    },
    overview: superAdmin ? normal.map(user => {
      const id = String(user._id);
      const row = history.get(id);
      return { id, name: user.name, accounts: accounts.get(id) ?? 0, invoices: invoiceCounts.get(id) ?? 0,
        transactions: row?.count ?? 0, today: row?.today ?? 0, last: row?.last.toISOString() ?? null };
    }) : [],
    chart: Array.from({ length: Math.ceil(days / step) }, (_, i) => ({
      start: shiftDate(start, i * step), end: shiftDate(start, Math.min(days, (i + 1) * step) - 1), count: chartCounts.get(i) ?? 0,
    })),
    entries: recent.map(r => ({
      id: String(r._id), date: r.transactionDate, admin: superAdmin ? names.get(r.ownerAdminId) ?? "Former admin" : undefined,
      credit: partyNames.get(r.creditPartyId) ?? "Unavailable", debit: partyNames.get(r.debitPartyId) ?? "Unavailable",
      amount: String(r.amountInPaise), narration: r.narration,
    })),
    invoices: invoices.map(r => ({
      id: String(r._id), title: r.title, date: r.reportDate, count: r.numberOfIDs, status: r.status,
      settlement: sumMoney(r.rows.map(row => row.settlementAmount ?? "0")).replace(".", ""),
    })),
  };
}
