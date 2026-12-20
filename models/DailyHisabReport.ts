import mongoose, { Schema, type Model } from "mongoose";

export interface IDailyHisabRow {
  rowId: string;
  idName: string;
  originalIDName: string;
  sourceClientPL: string;
  originalClientPL: string;
  originalPercentage: string | null;
  percentage: string;
  percentageUsed: string | null;
  percentageSource: "ID Master" | "Username" | "Manual" | null;
  commissionPercent: number;
  clientPLPositive: string | null;
  clientPLNegative: string | null;
  afterPercentage: string | null;
  commissionAmount: string | null;
  settlementAmount: string | null;
  ocrConfidence: number | null;
  ocrIssues: string[];
  screenshotRefs: string[];
  extractionMethod?: "tesseract" | "ai-vision" | "manual";
  verified: boolean;
}

export interface IReportAuditEntry {
  action: "report-created" | "report-edited" | "report-finalized" | "finalized-report-edited" | "report-verified";
  createdAt: Date;
  before: unknown;
  after: unknown;
}

export interface IDailyHisabReport {
  ownerAdminId?: string;
  partyAccountId?: string;
  counterpartyAccountId?: string;
  ledgerTransactionId?: string;
  settlementDate?: string;
  settlementNarration?: string;
  title: string;
  clientName: string;
  titleKey?: string;
  reportDate: string;
  screenshotRefs: string[];
  screenshotIds?: string[];
  numberOfIDs: number;
  status: "draft" | "finalized";
  pdfDataUrl?: string;
  pdfFileName?: string;
  pdfSavedAt?: Date | null;
  verificationStatus: "unverified" | "verified";
  verifiedAt: Date | null;
  verifiedBy: string | null;
  rows: IDailyHisabRow[];
  auditHistory: IReportAuditEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const DailyHisabRowSchema = new Schema<IDailyHisabRow>({
  rowId: { type: String, required: true },
  idName: { type: String, required: true, trim: true },
  originalIDName: { type: String, default: "" },
  sourceClientPL: { type: String, required: true, default: "" },
  originalClientPL: { type: String, required: true, default: "" },
  originalPercentage: { type: String, default: null },
  percentage: { type: String, required: true, default: "" },
  percentageUsed: { type: String, default: null },
  percentageSource: { type: String, enum: ["ID Master", "Username", "Manual", null], default: null },
  commissionPercent: { type: Number, required: true, min: 0, max: 100, default: 7 },
  clientPLPositive: { type: String, default: null },
  clientPLNegative: { type: String, default: null },
  afterPercentage: { type: String, default: null },
  commissionAmount: { type: String, default: null },
  settlementAmount: { type: String, default: null },
  ocrConfidence: { type: Number, min: 0, max: 100, default: null },
  ocrIssues: { type: [String], default: [] },
  screenshotRefs: { type: [String], default: [] },
  extractionMethod: { type: String, enum: ["tesseract", "ai-vision", "manual"], default: "manual" },
  verified: { type: Boolean, default: false },
}, { _id: false });

const ReportAuditSchema = new Schema<IReportAuditEntry>({
  action: { type: String, enum: ["report-created", "report-edited", "report-finalized", "finalized-report-edited", "report-verified"], required: true },
  createdAt: { type: Date, required: true, default: Date.now },
  before: { type: Schema.Types.Mixed, default: null },
  after: { type: Schema.Types.Mixed, required: true },
}, { _id: true });

const DailyHisabReportSchema = new Schema<IDailyHisabReport>({
  partyAccountId: String,
  counterpartyAccountId: String,
  ledgerTransactionId: String,
  settlementDate: String,
  settlementNarration: { type: String, maxlength: 500 },
  ownerAdminId: { type: String, immutable: true },
  title: { type: String, required: true, trim: true, maxlength: 150 },
  clientName: { type: String, trim: true, maxlength: 150, default: "" },
  titleKey: { type: String, select: false },
  reportDate: { type: String, required: true },
  screenshotRefs: { type: [String], default: [] },
  screenshotIds: { type: [String], default: [] },
  numberOfIDs: { type: Number, required: true, min: 0, default: 0 },
  status: { type: String, enum: ["draft", "finalized"], required: true, default: "draft" },
  pdfDataUrl: { type: String, default: "", select: false },
  pdfFileName: { type: String, maxlength: 180, default: "" },
  pdfSavedAt: { type: Date, default: null },
  verificationStatus: { type: String, enum: ["unverified", "verified"], required: true, default: "unverified" },
  verifiedAt: { type: Date, default: null },
  verifiedBy: { type: String, default: null },
  rows: { type: [DailyHisabRowSchema], default: [] },
  auditHistory: { type: [ReportAuditSchema], default: [] },
}, { timestamps: true, optimisticConcurrency: true });

DailyHisabReportSchema.index({ ownerAdminId: 1, reportDate: -1, updatedAt: -1 });
DailyHisabReportSchema.index({ ownerAdminId: 1, partyAccountId: 1 });
DailyHisabReportSchema.index({ ownerAdminId: 1, counterpartyAccountId: 1 });
DailyHisabReportSchema.index({ ownerAdminId: 1, updatedAt: -1, _id: -1 });
DailyHisabReportSchema.index({ updatedAt: -1, _id: -1 });
DailyHisabReportSchema.index({ reportDate: -1, updatedAt: -1 });
DailyHisabReportSchema.index({ updatedAt: -1 });
DailyHisabReportSchema.index({ reportDate: -1, status: 1, verificationStatus: 1 });
DailyHisabReportSchema.index(
  { reportDate: 1, titleKey: 1 },
  { unique: true, partialFilterExpression: { titleKey: { $type: "string" } } }
);

const DailyHisabReport: Model<IDailyHisabReport> = mongoose.models.DailyHisabReport
  || mongoose.model<IDailyHisabReport>("DailyHisabReport", DailyHisabReportSchema);

export default DailyHisabReport;
