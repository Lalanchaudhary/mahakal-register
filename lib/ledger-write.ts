import type { ClientSession, HydratedDocument, InferSchemaType } from "mongoose";
import Entry from "../models/LedgerTransaction";
import Party from "../models/PartyAccount";
import { LedgerError, type movement } from "./ledger";

export async function lockParties(ownerAdminId: string, ids: (string | undefined)[], session: ClientSession) {
  const unique = [...new Set(ids.filter(Boolean))];
  const locked = await Party.updateMany({ ownerAdminId, _id: { $in: unique } }, { $inc: { __v: 1 } }, { session });
  if (locked.matchedCount !== unique.length) throw new LedgerError("This name does not exist", 404);
}

export async function reviseEntry(row: HydratedDocument<InferSchemaType<typeof Entry.schema>>,
  fields: ReturnType<typeof movement> | null, actor: string, session: ClientSession) {
  const snapshot = () => ({
    creditPartyId: row.creditPartyId, debitPartyId: row.debitPartyId, amountInPaise: row.amountInPaise,
    transactionDate: row.transactionDate, narration: row.narration, deletedAt: row.deletedAt, deletedBy: row.deletedBy,
    updatedBy: row.updatedBy,
  });
  const before = snapshot();
  const at = new Date();
  row.set(fields ? { ...fields, deletedAt: null, deletedBy: undefined } : { deletedAt: at, deletedBy: actor });
  row.updatedBy = actor;
  row.audit.push({ before, after: snapshot(), at, actor });
  await row.save({ session });
}
