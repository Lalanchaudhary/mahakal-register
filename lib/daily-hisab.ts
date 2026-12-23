import { randomUUID } from "node:crypto";
import { calculateFinancialRow } from "./financial-calculations";
import type { IDailyHisabRow } from "../models/DailyHisabReport";

type RowInput = {
  rowId?: unknown;
  idName?: unknown;
  originalIDName?: unknown;
  sourceClientPL?: unknown;
  originalClientPL?: unknown;
  originalPercentage?: unknown;
  percentage?: unknown;
  commissionPercent?: unknown;
  percentageSource?: unknown;
  ocrConfidence?: unknown;
  ocrIssues?: unknown;
  screenshotRefs?: unknown;
  extractionMethod?: unknown;
  verified?: unknown;
};

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function asStringList(value: unknown, maxLength = 200) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().slice(0, maxLength)).filter(Boolean))];
}

export function normalizeScreenshotReferences(value: unknown) {
  return asStringList(value);
}

export function normalizeScreenshotIds(value: unknown) {
  return asStringList(value, 64).filter((id) => /^[a-f0-9]{24}$/i.test(id));
}

export function validateScreenshotReferences(value: unknown) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > 50 || value.some((reference) => typeof reference !== "string" || reference.length > 200 || /[\u0000-\u001f]/.test(reference))) {
    return "Screenshot references must be a list of up to 50 short labels.";
  }
  return null;
}

export function normalizeReportRows(value: unknown, existingRows: IDailyHisabRow[] = []): { rows?: IDailyHisabRow[]; error?: string } {
  if (!Array.isArray(value)) return { error: "Report rows must be an array." };
  if (value.length > 500) return { error: "A report can contain at most 500 transaction rows." };
  const priorByID = new Map(existingRows.map((row) => [row.rowId, row]));
  const seenRowIDs = new Set<string>();
  const seenUsernames = new Set<string>();
  const rows: IDailyHisabRow[] = [];

  for (const candidate of value as RowInput[]) {
    if (!candidate || typeof candidate !== "object") return { error: "A report row is invalid." };
    const suppliedRowID = asString(candidate.rowId).trim();
    const rowId = suppliedRowID || randomUUID();
    if (seenRowIDs.has(rowId)) return { error: "Duplicate row references are not allowed." };
    seenRowIDs.add(rowId);

    const idName = asString(candidate.idName).trim().toUpperCase();
    if (idName.length > 100 || /[\u0000-\u001f]/.test(idName)) return { error: `Row ${rows.length + 1} has an invalid username.` };
    const usernameKey = idName.replace(/\s+/g, " ").toLocaleUpperCase("en-US");
    if (usernameKey && seenUsernames.has(usernameKey)) {
      return { error: `Duplicate username "${idName}". Keep one row per ID in a report.` };
    }
    if (usernameKey) seenUsernames.add(usernameKey);

    const prior = priorByID.get(rowId);
    const sourceClientPL = asString(candidate.sourceClientPL).trim();
    if (sourceClientPL.length > 80) return { error: `Row ${rows.length + 1} has an amount that is too long.` };
    if (candidate.ocrIssues !== undefined && (!Array.isArray(candidate.ocrIssues) || candidate.ocrIssues.length > 20 || candidate.ocrIssues.some((issue) => typeof issue !== "string" || issue.length > 500))) {
      return { error: `Row ${rows.length + 1} has invalid OCR issue metadata.` };
    }
    if (candidate.screenshotRefs !== undefined && (!Array.isArray(candidate.screenshotRefs) || candidate.screenshotRefs.length > 50 || candidate.screenshotRefs.some((reference) => typeof reference !== "string" || reference.length > 200))) {
      return { error: `Row ${rows.length + 1} has invalid screenshot references.` };
    }
    const percentage = asString(candidate.percentage).trim().replace(/%$/, "");
    const suppliedCommission = candidate.commissionPercent;
    const commissionPercent = suppliedCommission === undefined || suppliedCommission === null || suppliedCommission === ""
      ? prior?.commissionPercent ?? 7
      : typeof suppliedCommission === "number" || typeof suppliedCommission === "string"
        ? String(suppliedCommission).trim().replace(/%$/, "")
        : "invalid";
    if (!/^\d{1,3}(?:\.\d+)?$/.test(String(commissionPercent)) || Number(commissionPercent) > 100) {
      return { error: `Row ${rows.length + 1} commission must be between 0% and 100%.` };
    }
    const sourceValue = candidate.percentageSource;
    const percentageSource = sourceValue === "ID Master" || sourceValue === "Username" || sourceValue === "Manual"
      ? sourceValue
      : prior?.percentageSource ?? null;
    const calculation = idName
      ? calculateFinancialRow({ srNo: rows.length + 1, idName, sourceClientPL, idPercentage: percentage, commissionPercent })
      : null;
    const originalIDName = prior?.originalIDName
      ?? (typeof candidate.originalIDName === "string" ? candidate.originalIDName.trim().toUpperCase() : idName);
    const originalClientPL = prior?.originalClientPL
      ?? (typeof candidate.originalClientPL === "string" ? candidate.originalClientPL : sourceClientPL);
    const originalPercentage = prior?.originalPercentage
      ?? (typeof candidate.originalPercentage === "string" ? candidate.originalPercentage : percentage || null);
    const confidence = candidate.ocrConfidence;
    const ocrConfidence = typeof confidence === "number" && Number.isFinite(confidence) && confidence >= 0 && confidence <= 100
      ? confidence
      : null;
    const extractionMethod =
      candidate.extractionMethod === "tesseract" ||
      candidate.extractionMethod === "ai-vision" ||
      candidate.extractionMethod === "manual"
        ? candidate.extractionMethod
        : prior?.extractionMethod ?? "manual";

    rows.push({
      rowId,
      idName,
      originalIDName,
      sourceClientPL,
      originalClientPL,
      originalPercentage,
      percentage,
      percentageUsed: calculation?.percentage ?? null,
      percentageSource,
      commissionPercent: Number(commissionPercent),
      clientPLPositive: calculation?.clientPLPositive ?? null,
      clientPLNegative: calculation?.clientPLNegative ?? null,
      afterPercentage: calculation?.afterPercentage ?? null,
      commissionAmount: calculation?.commissionAmount ?? null,
      settlementAmount: calculation?.settlementAmount ?? null,
      ocrConfidence,
      ocrIssues: asStringList(candidate.ocrIssues, 500),
      screenshotRefs: asStringList(candidate.screenshotRefs, 200),
      extractionMethod,
      verified: candidate.verified === true,
    });
  }
  return { rows };
}

export function validateReportMetadata(titleValue: unknown, dateValue: unknown) {
  const title = asString(titleValue).trim();
  const reportDate = asString(dateValue).trim();
  if (!title || title.length > 150) return { error: "Enter a report title (up to 150 characters)." };
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(reportDate) ? new Date(`${reportDate}T00:00:00.000Z`) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== reportDate) {
    return { error: "Enter a valid report date." };
  }
  return { title, reportDate };
}

export function numberedHeading(base: string, titles: string[], current?: string) {
  const prefix = base.toLowerCase();
  let highest = 0;
  for (const title of titles) {
    const key = title.toLowerCase();
    if (!key.startsWith(prefix)) continue;
    const suffix = key.slice(prefix.length);
    if (suffix && !/^ - [1-9]\d*$/.test(suffix)) continue;
    if (title === current) return title;
    const number = suffix ? Number(suffix.slice(3)) : 1;
    if (Number.isSafeInteger(number)) highest = Math.max(highest, number);
  }
  return highest ? base + " - " + (highest + 1) : base;
}

export function dailyHisabHeading(nameValue: string, dateValue: string) {
  const name = nameValue.trim();
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(dateValue) ? new Date(`${dateValue}T00:00:00.000Z`) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateValue) return "";
  const day = String(parsedDate.getUTCDate()).padStart(2, "0");
  const month = String(parsedDate.getUTCMonth() + 1).padStart(2, "0");
  const year = parsedDate.getUTCFullYear();
  const weekday = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][parsedDate.getUTCDay()];
  return `${name ? `${name} ` : ""}DAILY ID HISAB ${day}-${month}-${year} (${weekday})`;
}

export function validateRowsForFinalization(rows: IDailyHisabRow[]) {
  if (!rows.length) return "Add at least one ID before finalizing.";
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const name = row.idName.trim().toUpperCase();
    if (!name) return `Row ${index + 1} is missing a username.`;
    if (seen.has(name)) return `Duplicate username "${name}". Keep one row per ID in a report.`;
    seen.add(name);
    if (!row.verified) return `Verify row ${index + 1} before finalizing.`;
    if (!calculateFinancialRow({ srNo: index + 1, idName: name, sourceClientPL: row.sourceClientPL, idPercentage: row.percentage, commissionPercent: row.commissionPercent })) {
      return `Row ${index + 1} needs a valid Client P/L amount and percentage from 0 to 100.`;
    }
  }
  return null;
}

export function makeReportSnapshot(report: {
  partyAccountId?: string;
  counterpartyAccountId?: string;
  ledgerTransactionId?: string;
  settlementDate?: string;
  settlementNarration?: string;
  title: string;
  clientName?: string;
  reportDate: string;
  screenshotRefs: string[];
  screenshotIds?: string[];
  numberOfIDs: number;
  status: string;
  verificationStatus?: string;
  verifiedAt?: Date | string | null;
  verifiedBy?: string | null;
  rows: IDailyHisabRow[];
}) {
  const rows = report.rows.map((row) => {
    const documentRow = row as IDailyHisabRow & { toObject?: () => IDailyHisabRow };
    const value = documentRow.toObject ? documentRow.toObject() : row;
    return { ...value, ocrIssues: [...value.ocrIssues], screenshotRefs: [...value.screenshotRefs] };
  });
  return {
    partyAccountId: report.partyAccountId,
    counterpartyAccountId: report.counterpartyAccountId,
    ledgerTransactionId: report.ledgerTransactionId,
    settlementDate: report.settlementDate,
    settlementNarration: report.settlementNarration,
    title: report.title,
    clientName: report.clientName ?? "",
    reportDate: report.reportDate,
    screenshotRefs: [...report.screenshotRefs],
    screenshotIds: [...(report.screenshotIds ?? [])],
    numberOfIDs: report.numberOfIDs,
    status: report.status,
    verificationStatus: report.verificationStatus ?? "unverified",
    verifiedAt: report.verifiedAt ?? null,
    verifiedBy: report.verifiedBy ?? null,
    rows,
  };
}
