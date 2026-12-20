import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  sourceType: { type: String, enum: ["INVOICE", "MANUAL"], default: "MANUAL", immutable: true },
  sourceReportId: { type: String, immutable: true },
  ownerAdminId: { type: String, required: true, immutable: true },
  creditPartyId: { type: String, required: true },
  debitPartyId: { type: String, required: true },
  amountInPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  transactionDate: { type: String, required: true },
  narration: { type: String, default: "", maxlength: 500 },
  createdBy: { type: String, required: true, immutable: true },
  updatedBy: { type: String, required: true },
  idempotencyKey: { type: String, required: true, immutable: true },
  deletedAt: { type: Date, default: null },
  deletedBy: String,
  audit: [{ actor: String, at: Date, before: Schema.Types.Mixed, after: Schema.Types.Mixed }],
}, { timestamps: true, optimisticConcurrency: true });

schema.index({ sourceReportId: 1 }, { unique: true, partialFilterExpression: { sourceType: "INVOICE" } });
schema.index({ ownerAdminId: 1, idempotencyKey: 1 }, { unique: true });
for (const side of ["creditPartyId", "debitPartyId"]) {
  schema.index({ ownerAdminId: 1, [side]: 1, deletedAt: 1, transactionDate: 1, createdAt: 1, _id: 1 });
}
schema.index({ ownerAdminId: 1, deletedAt: 1, transactionDate: 1, createdAt: 1, _id: 1 });
schema.index({ deletedAt: 1, transactionDate: -1, createdAt: -1, _id: -1 });
schema.index({ deletedAt: 1, createdAt: 1, createdBy: 1 });
type Entry = InferSchemaType<typeof schema>;
const LedgerTransaction: Model<Entry> = mongoose.models.LedgerTransaction || mongoose.model("LedgerTransaction", schema);
export default LedgerTransaction;
