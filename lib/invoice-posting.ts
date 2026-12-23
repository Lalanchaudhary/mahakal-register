import "server-only";
import type { HydratedDocument } from "mongoose";
import Report, { type IDailyHisabReport } from "../models/DailyHisabReport";
import Entry from "../models/LedgerTransaction";
import Party from "../models/PartyAccount";
import User from "../models/AppUser";
import { dailyHisabHeading, numberedHeading, makeReportSnapshot, normalizeReportRows, validateRowsForFinalization } from "./daily-hisab";
import { checkedTotal, settlementSides } from "./invoice-settlement";
import { LedgerError, movement, normalizeParty } from "./ledger";
import { lockParties, reviseEntry } from "./ledger-write";

type Invoice = HydratedDocument<IDailyHisabReport>;
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9]{24}$/.test(id);

export async function persistInvoice(report: Invoice, actor: string, input: Record<string, unknown>) {
  // Historical documents stay outside the ledger, even when subsequently edited.
  if (!report.isNew && !report.partyAccountId) return report.save();
  if (report.ownerAdminId !== actor) throw new LedgerError("This workspace is read only", 403);
  if (input.version !== undefined && input.version !== report.__v) throw new LedgerError("Invoice changed. Reload before saving.", 409);
  const account = input.partyAccountId ?? report.partyAccountId;
  const counter = input.counterpartyAccountId === undefined ? report.counterpartyAccountId : input.counterpartyAccountId;
  const date = input.settlementDate ?? report.settlementDate;
  const narration = input.settlementNarration ?? report.settlementNarration ?? "ID HISAB";
  if (!validId(account) || (counter && !validId(counter))) throw new LedgerError("This name does not exist");
  if (counter === account) throw new LedgerError("Choose a different counterparty");
  if (typeof date !== "string" || !dailyHisabHeading("", date)) throw new LedgerError("Enter a valid settlement date");
  if (typeof narration !== "string" || narration.length > 500) throw new LedgerError("Invalid narration");
  const finalized = report.status === "finalized";
  if (finalized) {
    const normalized = normalizeReportRows(report.rows, report.rows);
    if (!normalized.rows) throw new LedgerError(normalized.error || "Invalid rows");
    const error = validateRowsForFinalization(normalized.rows);
    if (error) throw new LedgerError(error);
    report.rows = normalized.rows;
  }
  const sides = settlementSides(finalized ? checkedTotal(report.rows) : "0.00");
  if (!sides.zero && !validId(counter)) throw new LedgerError("Select an existing counterparty");
  const fields = sides.zero ? null : movement({
    partyId: account, counterpartyId: counter, transactionDate: date, narration,
    credit: sides.credit === "0.00" ? "" : sides.credit, debit: sides.debit === "0.00" ? "" : sides.debit,
  });
  const sourceReportId = String(report._id);
  const counterId = validId(counter) ? counter : undefined;
  await Promise.all([Entry.init(), Report.init(), Party.init()]);
  return Report.db.transaction(async session => {
    if (!await User.exists({ _id: actor, isActive: true }).session(session)) throw new LedgerError("Sign in again", 401);
    const existing = await Entry.findOne({ sourceType: "INVOICE", sourceReportId, ownerAdminId: actor }).session(session);
    if (report.ledgerTransactionId && String(existing?._id) !== report.ledgerTransactionId)
      throw new LedgerError("Invoice link changed. Reload before saving.", 409);
    await lockParties(actor, [account, counterId, existing?.creditPartyId, existing?.debitPartyId], session);
    const party = await Party.findOne({ _id: account, ownerAdminId: actor }).select("name").session(session).lean();
    if (!party || normalizeParty(report.clientName) !== party.name) throw new LedgerError("This name does not exist");
    report.clientName = party.name;
    const base = dailyHisabHeading(party.name + " JI", report.reportDate);
    const sameDay = await Report.find({ reportDate: report.reportDate })
      .select("title").session(session).lean();
    const current = sameDay.find(item => String(item._id) === sourceReportId);
    report.title = numberedHeading(base, sameDay.map(item => item.title), current?.title);
    report.titleKey = report.title.toLowerCase();
    report.partyAccountId = account;
    report.counterpartyAccountId = counterId;
    report.settlementDate = date;
    report.settlementNarration = narration.trim();
    if (existing) {
      if (fields || !existing.deletedAt) await reviseEntry(existing, fields, actor, session);
      report.ledgerTransactionId = fields ? String(existing._id) : undefined;
    } else if (fields) {
      const entry = new Entry({ ...fields, sourceType: "INVOICE", sourceReportId, ownerAdminId: actor,
        createdBy: actor, updatedBy: actor, idempotencyKey: "invoice:" + sourceReportId });
      await entry.save({ session });
      report.ledgerTransactionId = String(entry._id);
    }
    const audit = report.auditHistory.at(-1);
    if (audit) audit.after = makeReportSnapshot(report);
    return report.save({ session });
  });
}

export async function removeInvoice(report: Invoice, actor: string) {
  if (report.partyAccountId && actor !== report.ownerAdminId) throw new LedgerError("This workspace is read only", 403);
  const filter = { _id: report._id, __v: report.__v };
  if (!report.partyAccountId) return Report.findOneAndDelete(filter);
  return Report.db.transaction(async session => {
    if (!await User.exists({ _id: actor, isActive: true }).session(session)) throw new LedgerError("Sign in again", 401);
    const entry = await Entry.findOne({ ownerAdminId: actor, sourceType: "INVOICE", sourceReportId: String(report._id), deletedAt: null }).session(session);
    if ((entry ? String(entry._id) : undefined) !== report.ledgerTransactionId) throw new LedgerError("Invoice link changed. Reload before deleting.", 409);
    if (entry) await reviseEntry(entry, null, actor, session);
    const removed = await Report.findOneAndDelete({ ...filter, ownerAdminId: actor }, { session });
    if (!removed) throw new LedgerError("Invoice changed. Reload before deleting.", 409);
    return removed;
  });
}
