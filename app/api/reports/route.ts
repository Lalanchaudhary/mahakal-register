import { LedgerError } from "@/lib/ledger";
import { persistInvoice } from "@/lib/invoice-posting";
import { NextRequest, NextResponse } from "next/server";
import { invoiceTotals } from "@/lib/invoice-totals";
import connectDB from "@/lib/mongodb";
import {
  makeReportSnapshot,
  normalizeReportRows,
  normalizeScreenshotIds,
  normalizeScreenshotReferences,
  validateReportMetadata,
  validateScreenshotReferences,
  validateRowsForFinalization,
} from "@/lib/daily-hisab";
import DailyHisabReport from "@/models/DailyHisabReport";
import IDMaster from "@/models/IDMaster";
import { invoiceScope, readAppSession, requireAppAuth } from "@/lib/app-auth";
import { readJsonBody } from "@/lib/request-validation";

function titleKey(title: string) {
  return title.trim().toLocaleLowerCase("en-US");
}

function titleDuplicateFilter(reportDate: string, title: string) {
  const escaped = title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    reportDate,
    $or: [
      { titleKey: titleKey(title) },
      { title: { $regex: `^${escaped}$`, $options: "i" } },
    ],
  };
}

export async function GET(request: NextRequest) {
  const authError = requireAppAuth(request);
  if (authError) return authError;
  try {
    await connectDB();
    const params = request.nextUrl.searchParams;
    const query = params.get("q")?.trim().slice(0, 120);
    const date = params.get("date")?.trim();
    const pageValue = params.get("page") ?? "1";
    const limitValue = params.get("limit") ?? "10";
    const requestedPage = /^\d+$/.test(pageValue) ? Number(pageValue) : Number.NaN;
    const requestedLimit = /^\d+$/.test(limitValue) ? Number(limitValue) : Number.NaN;
    const requestedStatus = params.get("status") ?? "all";
    const pageSize = Number.isFinite(requestedLimit) ? Math.min(50, Math.max(1, requestedLimit)) : 10;
    const pageNumber = Number.isFinite(requestedPage) ? Math.max(1, requestedPage) : 1;
    const parsedDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
    if (date && (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date)) {
      return NextResponse.json({ success: false, message: "Invalid report date filter." }, { status: 400 });
    }
    if (!Number.isSafeInteger(requestedPage) || requestedPage < 1 || requestedPage > 1_000_000 || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 50) {
      return NextResponse.json({ success: false, message: "Invalid report pagination." }, { status: 400 });
    }
    if (!["all", "draft", "finalized", "verified"].includes(requestedStatus)) {
      return NextResponse.json({ success: false, message: "Invalid report status filter." }, { status: 400 });
    }

    const filter: Record<string, unknown> = invoiceScope(request);
    if (query) filter.title = { $regex: query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    if (date) filter.reportDate = date;
    if (requestedStatus === "draft" || requestedStatus === "finalized") filter.status = requestedStatus;
    if (requestedStatus === "verified") filter.verificationStatus = "verified";

    if (params.get("view") === "invoices") {
      const cursor = DailyHisabReport.find(filter)
        .select("title clientName reportDate numberOfIDs partyAccountId ledgerTransactionId pdfFileName rows.clientPLPositive rows.clientPLNegative rows.commissionAmount rows.settlementAmount")
        .sort({ updatedAt: -1, _id: -1 })
        .lean()
        .cursor();
      const data = [];
      for await (const { rows, ...invoice } of cursor) {
        data.push({ ...invoice, ...invoiceTotals(rows ?? []) });
      }
      return NextResponse.json({ success: true, data });
    }

    const [total, duplicateGroups] = await Promise.all([
      DailyHisabReport.countDocuments(filter),
      DailyHisabReport.aggregate<{ _id: string; count: number }>([
        { $match: invoiceScope(request) },
        { $group: { _id: "$reportDate", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(pageNumber, totalPages);
    const duplicateCounts = new Map(duplicateGroups.map((group) => [group._id, group.count]));
    const reports = await DailyHisabReport.find(filter)
      .select("title clientName reportDate status verificationStatus verifiedAt verifiedBy numberOfIDs screenshotRefs screenshotIds pdfFileName pdfSavedAt createdAt updatedAt")
      .sort({ updatedAt: -1 })
      .skip((currentPage - 1) * pageSize)
      .limit(pageSize)
      .lean();
    const data = reports.map((report) => ({
      ...report,
      duplicateCount: duplicateCounts.get(report.reportDate) ?? 1,
      hasDuplicateDate: (duplicateCounts.get(report.reportDate) ?? 1) > 1,
    }));
    return NextResponse.json({
      success: true,
      data,
      pagination: { page: currentPage, pageSize, total, totalPages },
    });
  } catch (error) {
    if (error instanceof LedgerError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    console.error("GET Daily Hisab reports error:", error);
    return NextResponse.json({ success: false, message: "Failed to load reports." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const authError = requireAppAuth(request, true);
  if (authError) return authError;
  try {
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

    const normalized = normalizeReportRows(values.rows);
    if (normalized.error || !normalized.rows) {
      return NextResponse.json({ success: false, message: normalized.error }, { status: 400 });
    }
    const status = values.status === "finalized" ? "finalized" : values.status === "draft" ? "draft" : null;
    if (!status) return NextResponse.json({ success: false, message: "Report status must be draft or finalized." }, { status: 400 });
    if (status === "finalized") {
      const validationError = validateRowsForFinalization(normalized.rows);
      if (validationError) return NextResponse.json({ success: false, message: validationError }, { status: 400 });
    }

    await connectDB();
    const key = titleKey(metadata.title);
    if (await DailyHisabReport.exists(titleDuplicateFilter(metadata.reportDate, metadata.title))) {
      return NextResponse.json({ success: false, message: "A report with this title and date already exists." }, { status: 409 });
    }
    const masterRows = await IDMaster.find({ isActive: true }).select("idName percentage").lean();
    const activeMasterPercentages = new Map(masterRows.map((master) => [master.idName.toUpperCase(), String(master.percentage)]));
    for (const row of normalized.rows) {
      if (row.percentageSource === "ID Master" && activeMasterPercentages.get(row.idName) !== row.percentage) {
        return NextResponse.json({ success: false, message: `ID Master percentage for ${row.idName} has changed. Refresh the percentage or select a manual value.` }, { status: 409 });
      }
    }
    const rows = normalized.rows;
    const report = new DailyHisabReport({
      ownerAdminId: readAppSession(request)!.userId,
      title: metadata.title,
      clientName,
      titleKey: key,
      reportDate: metadata.reportDate,
      screenshotRefs: normalizeScreenshotReferences(values.screenshotRefs),
      screenshotIds: normalizeScreenshotIds(values.screenshotIds),
      numberOfIDs: rows.filter((row) => row.idName.trim()).length,
      status,
      rows,
    });
    report.auditHistory.push({
      action: "report-created",
      createdAt: new Date(),
      before: null,
      after: makeReportSnapshot(report),
    });
    await persistInvoice(report, readAppSession(request)!.userId, values);
    return NextResponse.json({ success: true, data: report }, { status: 201 });
  } catch (error) {
    if (error instanceof LedgerError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      return NextResponse.json({ success: false, message: "A report with this title and date already exists." }, { status: 409 });
    }
    console.error("POST Daily Hisab report error:", error);
    return NextResponse.json({ success: false, message: "Failed to save report." }, { status: 500 });
  }
}
