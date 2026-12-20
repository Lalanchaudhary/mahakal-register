import Party from "@/models/PartyAccount";
import { LedgerError } from "@/lib/ledger";
import { persistInvoice, removeInvoice } from "@/lib/invoice-posting";
import mongoose from "mongoose";
import { NextRequest, NextResponse } from "next/server";
import connectDB from "@/lib/mongodb";
import {
  makeReportSnapshot,
  normalizeReportRows,
  normalizeScreenshotIds,
  normalizeScreenshotReferences,
  validateReportMetadata,
  validateRowsForFinalization,
  validateScreenshotReferences,
} from "@/lib/daily-hisab";
import DailyHisabReport from "@/models/DailyHisabReport";
import { getVerifierLabel, validateVerifierToken } from "@/lib/report-verification-auth";
import { invoiceScope, readAppSession, requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";

type Context = { params: Promise<{ id: string }> };

function isConcurrentEdit(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "VersionError";
}

function titleKey(title: string) {
  return title.trim().toLocaleLowerCase("en-US");
}

function titleDuplicateFilter(reportDate: string, title: string, currentId: unknown) {
  const escaped = title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    _id: { $ne: currentId },
    reportDate,
    $or: [
      { titleKey: titleKey(title) },
      { title: { $regex: `^${escaped}$`, $options: "i" } },
    ],
  };
}

async function findReport(id: string, request: NextRequest) {
  if (!mongoose.isValidObjectId(id)) return null;
  await connectDB();
  return DailyHisabReport.findOne({ _id: id, ...invoiceScope(request) });
}

export async function GET(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  const { id } = await params;
  try {
    if (!mongoose.isValidObjectId(id)) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
    await connectDB();
    const report = await DailyHisabReport.findOne({ _id: id, ...invoiceScope(request) }).select("-pdfDataUrl");
    if (!report) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
    const readOnlyLedger = !!report.partyAccountId && report.ownerAdminId !== readAppSession(request)!.userId;
    const other = report.counterpartyAccountId && await Party.findOne({ _id: report.counterpartyAccountId, ownerAdminId: report.ownerAdminId }).select("name").lean();
    return NextResponse.json({ success: true, data: { ...report.toObject(), readOnlyLedger, counterpartyName: other ? other.name : undefined } });
  } catch (error) {
    if (error instanceof LedgerError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    console.error("GET Daily Hisab report error:", error);
    return NextResponse.json({ success: false, message: "Failed to load report." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
  try {
    await connectDB();
    const current = await DailyHisabReport.findOne({ _id: id, ...invoiceScope(request) });
    const report = current && await removeInvoice(current, readAppSession(request)!.userId);
    if (!report) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
    return NextResponse.json({ success: true, message: "Invoice deleted." });
  } catch (error) {
    if (error instanceof LedgerError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    console.error("DELETE Daily Hisab report error:", error);
    return NextResponse.json({ success: false, message: "Could not delete this invoice." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const { id } = await params;
  try {
    const report = await findReport(id, request);
    if (!report) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });

    const body = await readJsonBody(request, 1_000_000);
    if (!body.success) return NextResponse.json({ success: false, message: body.message }, { status: body.status });
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
      return NextResponse.json({ success: false, message: "Invalid report request." }, { status: 400 });
    }
    const values = body.data as Record<string, unknown>;
    const metadata = validateReportMetadata(values.title, values.reportDate);
    if ("error" in metadata) return NextResponse.json({ success: false, message: metadata.error }, { status: 400 });
    const clientName = typeof values.clientName === "string" ? values.clientName.trim() : "";
    if (clientName.length > 150 || /[\u0000-\u001f]/.test(clientName)) return NextResponse.json({ success: false, message: "Client name is invalid." }, { status: 400 });
    const screenshotError = validateScreenshotReferences(values.screenshotRefs);
    if (screenshotError) return NextResponse.json({ success: false, message: screenshotError }, { status: 400 });

    const normalized = normalizeReportRows(values.rows, report.rows);
    if (normalized.error || !normalized.rows) {
      return NextResponse.json({ success: false, message: normalized.error }, { status: 400 });
    }
    if (report.status === "finalized") {
      const validationError = validateRowsForFinalization(normalized.rows);
      if (validationError) return NextResponse.json({ success: false, message: validationError }, { status: 400 });
    }
    const before = makeReportSnapshot(report);
    const key = titleKey(metadata.title);
    const duplicate = await DailyHisabReport.exists(titleDuplicateFilter(metadata.reportDate, metadata.title, report._id));
    if (duplicate) return NextResponse.json({ success: false, message: "A report with this title and date already exists." }, { status: 409 });
    report.title = metadata.title;
    report.clientName = clientName;
    report.titleKey = key;
    report.reportDate = metadata.reportDate;
    report.screenshotRefs = normalizeScreenshotReferences(values.screenshotRefs);
    if (values.screenshotIds !== undefined) {
      report.screenshotIds = normalizeScreenshotIds(values.screenshotIds);
    }
    report.rows = normalized.rows;
    report.pdfDataUrl = "";
    report.pdfFileName = "";
    report.pdfSavedAt = null;
    report.numberOfIDs = normalized.rows.filter((row) => row.idName.trim()).length;

    if (report.status === "finalized") {
      report.verificationStatus = "unverified";
      report.verifiedAt = null;
      report.verifiedBy = null;
    }
    report.auditHistory.push({
      action: report.status === "finalized" ? "finalized-report-edited" : "report-edited",
      createdAt: new Date(),
      before,
      after: makeReportSnapshot(report),
    });

    try {
      await persistInvoice(report, readAppSession(request)!.userId, values);
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
        return NextResponse.json({ success: false, message: "A report with this title and date already exists." }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ success: true, data: report });
  } catch (error) {
    if (error instanceof LedgerError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    if (isConcurrentEdit(error)) {
      return NextResponse.json({ success: false, message: "This report changed in another session. Reload it before editing again." }, { status: 409 });
    }
    console.error("PUT Daily Hisab report error:", error);
    return NextResponse.json({ success: false, message: "Failed to update report." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  const { id } = await params;
  try {
    const report = await findReport(id, request);
    if (!report) return NextResponse.json({ success: false, message: "Report not found." }, { status: 404 });
    const body = await readJsonBody(request, 4_096);
    if (!body.success) return NextResponse.json({ success: false, message: body.message }, { status: body.status });
    if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
      return NextResponse.json({ success: false, message: "Invalid report action." }, { status: 400 });
    }
    if (report.partyAccountId && report.ownerAdminId !== readAppSession(request)!.userId) throw new LedgerError("This workspace is read only", 403);
    const action = (body.data as Record<string, unknown>).action;

    if (action === "verify") {
      if (report.status !== "finalized") {
        return NextResponse.json({ success: false, message: "Only finalized reports can be verified." }, { status: 409 });
      }
      if (report.verificationStatus === "verified") {
        return NextResponse.json({ success: false, message: "This report is already verified." }, { status: 409 });
      }
      const authorization = request.headers.get("authorization");
      const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
      const access = validateVerifierToken(token);
      if (access.configurationError) {
        return NextResponse.json({ success: false, message: "Report verification is not configured on the server." }, { status: 503 });
      }
      if (!access.authorized) {
        return NextResponse.json({ success: false, message: "Verifier authorization failed." }, { status: 403 });
      }

      const validationError = validateRowsForFinalization(report.rows);
      if (validationError) return NextResponse.json({ success: false, message: validationError }, { status: 400 });
      const before = makeReportSnapshot(report);
      const recalculated = normalizeReportRows(report.rows, report.rows);
      if (recalculated.error || !recalculated.rows) {
        return NextResponse.json({ success: false, message: "Stored report rows failed server-side financial validation." }, { status: 409 });
      }
      report.rows = recalculated.rows;
      report.verificationStatus = "verified";
      report.verifiedAt = new Date();
      report.verifiedBy = getVerifierLabel();
      report.auditHistory.push({
        action: "report-verified",
        createdAt: new Date(),
        before,
        after: makeReportSnapshot(report),
      });
      await report.save();
      return NextResponse.json({ success: true, data: report });
    }

    if (action !== "finalize") {
      return NextResponse.json({ success: false, message: "Invalid report action." }, { status: 400 });
    }
    if (report.status === "finalized") {
      return NextResponse.json({ success: false, message: "This report is already finalized." }, { status: 409 });
    }
    const validationError = validateRowsForFinalization(report.rows);
    if (validationError) return NextResponse.json({ success: false, message: validationError }, { status: 400 });

    const before = makeReportSnapshot(report);
    const recalculated = normalizeReportRows(report.rows, report.rows);
    if (recalculated.error || !recalculated.rows) {
      return NextResponse.json({ success: false, message: "Stored report rows failed server-side financial validation." }, { status: 409 });
    }
    report.rows = recalculated.rows;
    report.status = "finalized";
    report.auditHistory.push({
      action: "report-finalized",
      createdAt: new Date(),
      before,
      after: makeReportSnapshot(report),
    });
    await persistInvoice(report, readAppSession(request)!.userId, {});
    return NextResponse.json({ success: true, data: report });
  } catch (error) {
    if (error instanceof LedgerError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    if (isConcurrentEdit(error)) {
      return NextResponse.json({ success: false, message: "This report changed in another session. Reload it before continuing." }, { status: 409 });
    }
    console.error("PATCH Daily Hisab report error:", error);
    return NextResponse.json({ success: false, message: "Failed to finalize report." }, { status: 500 });
  }
}
