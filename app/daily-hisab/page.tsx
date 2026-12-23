"use client";

import { usePageKeys } from "@/components/WorkspaceKeys";
import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle, Archive, CheckCircle2, Eye, FilePlus2, FileSpreadsheet, FileText, History, LoaderCircle,
  Plus, Save, Search, ShieldCheck, Trash2, X, Zap,
} from "lucide-react";
import { InvoiceSettlement, ReportParty, useInvoiceSettlement, type LinkedFields } from "@/components/InvoiceSettlement";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";
import { DEFAULT_USERNAME_PATTERN } from "@/lib/ocr-parser";
import { amountCellValue, sourceAmountFromCell } from "@/lib/settlement-editor";
import { dailyHisabHeading } from "@/lib/daily-hisab";
import { createExcelBlob, createJpgBlob, filenameForReport, type ExportFormat, type ExportReport } from "@/lib/report-exports";
import {
  calculateFinancialRow,
  formatClientPLColumns,
  resolveIDPercentage,
  sumMoney,
  type IDPercentageMapping,
} from "@/lib/financial-calculations";

type DailyRow = {
  rowId: string;
  idName: string;
  originalIDName: string;
  sourceClientPL: string;
  originalClientPL: string | null;
  originalPercentage: string | null;
  percentage: string;
  percentageUsed: string | null;
  commissionPercent: number;
  clientPLPositive?: string | null;
  clientPLNegative?: string | null;
  afterPercentage?: string | null;
  commissionAmount?: string | null;
  settlementAmount?: string | null;
  ocrConfidence: number | null;
  ocrIssues: string[];
  screenshotRefs: string[];
  extractionMethod?: "tesseract" | "ai-vision" | "manual";
  verified: boolean;
  percentageSource?: "ID Master" | "Username" | "Manual" | null;
};

type AuditSnapshot = {
  title: string;
  clientName: string;
  reportDate: string;
  status: "draft" | "finalized";
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  verifiedBy: string | null;
  numberOfIDs: number;
  screenshotRefs: string[];
  screenshotIds?: string[];
  rows: DailyRow[];
};

type AuditEntry = {
  _id?: string;
  action: "report-created" | "report-edited" | "report-finalized" | "finalized-report-edited" | "report-verified";
  createdAt: string;
  before: AuditSnapshot | null;
  after: AuditSnapshot;
};

type SavedReport = AuditSnapshot & LinkedFields & {
  _id: string;
  createdAt: string;
  updatedAt: string;
  auditHistory: AuditEntry[];
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  verifiedBy: string | null;
};

type ReportSummary = {
  _id: string;
  title: string;
  reportDate: string;
  numberOfIDs: number;
  status: "draft" | "finalized";
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  verifiedBy: string | null;
  screenshotRefs: string[];
  createdAt: string;
  updatedAt: string;
  duplicateCount?: number;
  hasDuplicateDate?: boolean;
};

type ApiResult<T> = { success: boolean; data?: T; message?: string };
type VerifiedImportRow = {
  id: string;
  idName: string;
  originalIDName: string;
  sourceClientPL: string;
  originalClientPL: string;
  originalPercentage?: string | null;
  percentage: string | null;
  commissionPercent?: number;
  percentageSource: "ID Master" | "Username" | "Manual" | null;
  extractionMethod?: "tesseract" | "ai-vision" | "manual";
  verified: boolean;
  ocrConfidence: number | null;
  ocrIssues: string[];
  screenshotRefs: string[];
};
type VerifiedImport = { version: 1; screenshotRefs: string[]; screenshotIds?: string[]; reportName?: string; reportDate?: string; rows: VerifiedImportRow[] };

const IMPORT_KEY = "id-hisab-verified-import";

function localDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateTime(value?: string) {
  if (!value) return "Not saved yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function normalizedUsername(value: string) {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function makeEmptyRow(): DailyRow {
  return {
    rowId: crypto.randomUUID(),
    idName: "",
    originalIDName: "",
    sourceClientPL: "",
    originalClientPL: null,
    originalPercentage: null,
    percentage: "",
    percentageUsed: null,
    commissionPercent: 7,
    ocrConfidence: null,
    ocrIssues: [],
    screenshotRefs: [],
    verified: false,
    percentageSource: null,
  };
}

function calculateRow(row: DailyRow, index: number) {
  return calculateFinancialRow({
    srNo: index + 1,
    idName: row.idName,
    sourceClientPL: row.sourceClientPL,
    idPercentage: row.percentage,
    commissionPercent: row.commissionPercent,
  });
}

function money(value: string) {
  return `₹${value}`;
}

export default function DailyHisabPage() {
  const toast = useToast();
  const [rows, setRows] = useState<DailyRow[]>([]);
  const [title, setTitle] = useState("");
  const [clientName, setClientName] = useState("");
  const settlement = useInvoiceSettlement(clientName);
  const [linked, setLinked] = useState(true);
  const [businessBrand, setBusinessBrand] = useState<{ businessName: string; address: string; contactDetails: string; logoDataUrl: string }>({ businessName: "ID Hisab Manager", address: "", contactDetails: "", logoDataUrl: "" });
  const [jpgPreviewUrl, setJpgPreviewUrl] = useState<string | null>(null);
  const [jpgPreviewFilename, setJpgPreviewFilename] = useState("settlement-statement.jpg");
  const [reportDate, setReportDate] = useState("");
  const [screenshotRefsText, setScreenshotRefsText] = useState("");
  const [screenshotIds, setScreenshotIds] = useState<string[]>([]);
  const [previewScreenshotId, setPreviewScreenshotId] = useState<string | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [status, setStatus] = useState<"draft" | "finalized">("draft");
  const [auditHistory, setAuditHistory] = useState<AuditEntry[]>([]);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [masterIDs, setMasterIDs] = useState<IDPercentageMapping[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const screenshotRefs = useMemo(() => [...new Set(screenshotRefsText.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean))], [screenshotRefsText]);

  const [edited, setEdited] = useState(false);
  usePageKeys({
    canLeave: () => !saving && (!(edited || settlement.dirty) || window.confirm("Leave without saving these invoice changes?")),
  });

  const loadSettlement = settlement.load;
  const hydrateReport = useCallback((report: SavedReport) => {
    setEdited(false);
    loadSettlement(report);
    setLinked(!!report.partyAccountId);
    setReportId(report._id);
    setTitle(report.title);
    setClientName(report.clientName ?? "");
    setReportDate(report.reportDate);
    setScreenshotRefsText(report.screenshotRefs.join("\n"));
    setScreenshotIds(report.screenshotIds ?? []);
    setRows(report.rows.map((row) => ({ ...row, commissionPercent: row.commissionPercent ?? 7 })));
    setStatus(report.status);
    setAuditHistory(report.auditHistory ?? []);
    setShowAudit(false);
    setError("");
    setSuccess("");
  }, [loadSettlement]);

  const refreshReports = useCallback(async () => {
    const response = await fetch("/api/reports?limit=25", { cache: "no-store" });
    const result = await response.json() as ApiResult<ReportSummary[]>;
    if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || "Could not load reports.");
    setReports(result.data);
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const today = localDate();
      setReportDate(today);
      setTitle(dailyHisabHeading("", today));
      const requestedReport = new URLSearchParams(window.location.search).get("report");
      if (requestedReport) {
        sessionStorage.removeItem(IMPORT_KEY);
        setLoadingReport(true);
        void fetch(`/api/reports/${encodeURIComponent(requestedReport)}`, { cache: "no-store" })
          .then(async (response) => {
            const result = await response.json() as ApiResult<SavedReport>;
            if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not open selected report.");
            if (active) hydrateReport(result.data);
          })
          .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Could not open selected report."); })
          .finally(() => { if (active) setLoadingReport(false); });
      }
      const imported = requestedReport ? null : sessionStorage.getItem(IMPORT_KEY);
      void fetch("/api/business-settings", { cache: "no-store" }).then(async (response) => {
        const result = await response.json() as ApiResult<{ businessName: string; address: string; contactDetails: string; logoDataUrl: string; defaultReportTitle: string }>;
        if (!active || !response.ok || !result.success || !result.data) return;
        const { businessName, address, contactDetails, logoDataUrl } = result.data;
        setBusinessBrand({ businessName, address, contactDetails, logoDataUrl });
      }).catch(() => { /* JPG exports can use the standard business name if settings are unavailable. */ });
      if (imported) {
        try {
          const transfer = JSON.parse(imported) as VerifiedImport;
          if (transfer.version === 1 && Array.isArray(transfer.rows) && transfer.rows.length) {
            const importedDate = transfer.reportDate ?? localDate();
            setEdited(true);
            setReportDate(importedDate);
            setClientName(transfer.reportName ?? "");
            setTitle(dailyHisabHeading(transfer.reportName ? `${transfer.reportName} JI` : "", importedDate));
            setRows(transfer.rows.map((row) => ({
              rowId: row.id,
              idName: row.idName,
              originalIDName: row.originalIDName,
              sourceClientPL: row.sourceClientPL,
              originalClientPL: row.originalClientPL,
              originalPercentage: row.originalPercentage ?? row.percentage,
              percentage: row.percentage ?? "",
              percentageUsed: null,
              commissionPercent: row.commissionPercent ?? 7,
              ocrConfidence: row.ocrConfidence,
              ocrIssues: [...row.ocrIssues],
              screenshotRefs: [...row.screenshotRefs],
              extractionMethod: row.extractionMethod ?? "tesseract",
              verified: row.verified,
              percentageSource: row.percentageSource,
            })));
            setScreenshotRefsText(transfer.screenshotRefs.join("\n"));
            setScreenshotIds(Array.isArray(transfer.screenshotIds) ? transfer.screenshotIds : []);
            setSuccess(`${transfer.rows.length} verified row${transfer.rows.length === 1 ? "" : "s"} received from Screenshot Upload.`);
            sessionStorage.removeItem(IMPORT_KEY);
          }
        } catch {
          setError("The verified OCR transfer could not be read. Start again from Screenshot Upload.");
          sessionStorage.removeItem(IMPORT_KEY);
        }
      }

      void refreshReports()
        .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load reports."); })
        .finally(() => { if (active) setLoading(false); });
      void fetch("/api/ids", { cache: "no-store" })
        .then(async (response) => {
          const result = await response.json() as ApiResult<IDPercentageMapping[]>;
          if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || "Could not load ID Master.");
          if (active) setMasterIDs(result.data);
        })
        .catch(() => { if (active) setError("ID Master lookup is unavailable. Percentage fallback uses the username parser."); });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [refreshReports, hydrateReport]);

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    rows.forEach((row) => {
      const name = normalizedUsername(row.idName);
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
  }, [rows]);

  const calculations = useMemo(() => rows.map((row, index) => calculateRow(row, index)), [rows]);
  const sourceAmounts = useMemo(() => rows.map((row) => formatClientPLColumns(row.sourceClientPL)), [rows]);
  const reportTotals = useMemo(() => {
    const values = calculations.filter((calculation): calculation is NonNullable<typeof calculation> => calculation !== null);
    const validSourceAmounts = sourceAmounts.filter((amount): amount is NonNullable<typeof amount> => amount !== null);
    return {
      positive: sumMoney(validSourceAmounts.map((amount) => amount.positive)),
      negative: sumMoney(validSourceAmounts.map((amount) => amount.negative === "0.00" ? "0.00" : `-${amount.negative}`)),
      commission: sumMoney(values.map((calculation) => calculation.commissionAmount)),
      settlement: sumMoney(values.map((calculation) => calculation.settlementAmount)),
      incomplete: rows.length - values.length,
    };
  }, [calculations, rows.length, sourceAmounts]);

  const visibleRows = useMemo(() => rows.map((row, index) => ({ row, index }))
    .filter(({ row }) => normalizedUsername(row.idName).includes(normalizedUsername(search))), [rows, search]);

  const allRowsReady = rows.length > 0 && rows.every((row) => {
    return row.idName.trim() && !duplicateNames.has(normalizedUsername(row.idName)) && calculateFinancialRow({
      srNo: 1,
      idName: row.idName,
      sourceClientPL: row.sourceClientPL,
      idPercentage: row.percentage,
      commissionPercent: row.commissionPercent,
    });
  });

  function updateRow(rowId: string, patch: Partial<DailyRow>, markUnverified = true) {
    setEdited(true);
    setRows((current) => current.map((row) => row.rowId === rowId ? {
      ...row,
      ...patch,
      ...(markUnverified ? { verified: true } : {}),
    } : row));
  }

  function updateName(row: DailyRow, value: string) {
    const mapped = resolveIDPercentage(value, masterIDs, DEFAULT_USERNAME_PATTERN);
    const source = row.percentageSource === "Manual" ? "Manual" : mapped.source;
    updateRow(row.rowId, {
      idName: value,
      ...((row.percentageSource === "Manual") ? {} : {
        percentage: mapped.percentage ?? "",
        percentageSource: source,
      }),
    });
  }

  function updatePercentage(rowId: string, value: string) {
    updateRow(rowId, { percentage: value, percentageSource: "Manual" });
  }

  function updateCommission(rowId: string, value: string) {
    updateRow(rowId, { commissionPercent: value === "" ? 7 : Number(value) });
  }

  function updateReportName(value: string) {
    setEdited(true);
    setClientName(value);
    setTitle(dailyHisabHeading(value.trim() ? `${value.trim()} JI` : "", reportDate));
  }

  function updateReportDate(value: string) {
    setEdited(true);
    setReportDate(value);
    setTitle(dailyHisabHeading(clientName.trim() ? `${clientName.trim()} JI` : "", value));
  }

  function addRow() {
    setEdited(true);
    setRows((current) => [...current, makeEmptyRow()]);
    setError("");
    setSuccess("");
  }

  function deleteRow(row: DailyRow) {
    if (!window.confirm(`Remove ${row.idName || "this blank row"} from the report?`)) return;
    setEdited(true);
    setRows((current) => current.filter((item) => item.rowId !== row.rowId));
  }

  async function openReport(id: string) {
    if (rows.length && !window.confirm("Open another report and replace the current editor contents? Save the current report first if you need to keep its latest changes.")) return;
    setLoadingReport(true);
    setError("");
    try {
      const response = await fetch(`/api/reports/${id}`, { cache: "no-store" });
      const result = await response.json() as ApiResult<SavedReport>;
      if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not open report.");
      hydrateReport(result.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not open report.");
    } finally { setLoadingReport(false); }
  }

  function newReport() {
    if (rows.length && !window.confirm("Start a new report? Unsaved changes in the current report will be cleared.")) return;
    setEdited(false);
    settlement.load();
    setLinked(true);
    setReportId(null);
    const date = localDate();
    setTitle(dailyHisabHeading("", date));
    setClientName("");
    setReportDate(date);
    setScreenshotRefsText("");
    setScreenshotIds([]);
    setRows([]);
    setStatus("draft");
    setAuditHistory([]);
    setError("");
    setSuccess("");
  }

  function reportPayload(finalReview = false) {
    return {
      ...(linked ? settlement.payload(reportTotals.settlement, !finalReview && status === "draft") : {}),
      title,
      clientName,
      reportDate,
      screenshotRefs,
      screenshotIds,
      rows: rows.map((row) => ({
        rowId: row.rowId,
        idName: row.idName,
        originalIDName: row.originalIDName,
        sourceClientPL: row.sourceClientPL,
        originalClientPL: row.originalClientPL,
        originalPercentage: row.originalPercentage,
        percentage: row.percentage,
        commissionPercent: row.commissionPercent,
        percentageSource: row.percentageSource,
        ocrConfidence: row.ocrConfidence,
        ocrIssues: row.ocrIssues,
        screenshotRefs: row.screenshotRefs,
        extractionMethod: row.extractionMethod ?? "manual",
        verified: finalReview || row.verified,
      })),
    };
  }

  async function saveReport(targetStatus: "draft" | "finalized") {
    if (duplicateNames.size) {
      setError("This report has duplicate usernames. Keep one row per ID before saving.");
      return;
    }
    if (targetStatus === "finalized" && !allRowsReady) {
      setError("Complete every ID, amount, and percentage before finalizing.");
      return;
    }
    if (status === "finalized" && reportId && !window.confirm(`“${title}” is already finalized. Saving changes will update calculations, reset verification status, and record an audit history entry. Continue?`)) {
      return;
    }
    if (targetStatus === "finalized" && status !== "finalized" && !window.confirm(`Finalize “${title}”? The report will be marked final. Any later edits will be recorded in its audit history.`)) return;

    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const isNew = !reportId;
      let result: ApiResult<SavedReport>;
      if (isNew) {
        const response = await fetch("/api/reports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...reportPayload(targetStatus === "finalized"), status: targetStatus }),
        });
        result = (await response.json()) as ApiResult<SavedReport>;
        if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not save report.");
      } else if (targetStatus === "finalized" && status === "draft") {
        // Always persist current editor rows/metadata before finalizing so unsaved edits are never lost.
        const saveRes = await fetch(`/api/reports/${reportId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reportPayload(true)),
        });
        const saveResult = (await saveRes.json()) as ApiResult<SavedReport>;
        if (!saveRes.ok || !saveResult.success) throw new Error(saveResult.message || "Could not save draft edits before finalizing.");

        const finalizeRes = await fetch(`/api/reports/${reportId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "finalize" }),
        });
        result = (await finalizeRes.json()) as ApiResult<SavedReport>;
        if (!finalizeRes.ok || !result.success || !result.data) throw new Error(result.message || "Could not finalize report.");
      } else {
        const response = await fetch(`/api/reports/${reportId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reportPayload(targetStatus === "finalized")),
        });
        result = (await response.json()) as ApiResult<SavedReport>;
        if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not save report.");
      }
      hydrateReport(result.data);
      let jpgWarning = "";
      try {
        await saveUpdatedJpg(result.data);
      } catch (reason) {
        jpgWarning = reason instanceof Error ? reason.message : "Could not save the updated invoice JPG.";
      }
      if (isNew) sessionStorage.removeItem(IMPORT_KEY);
      await refreshReports();
      setSuccess(targetStatus === "finalized"
        ? "Report finalized successfully."
        : result.data.status === "finalized"
          ? "Changes saved. An audit entry was added to this finalized report."
          : "Draft saved successfully.");
      toast("success", targetStatus === "finalized" ? "Report finalized successfully." : "Report saved successfully.");
      if (jpgWarning) {
        setError(`Report changes were saved, but the updated JPG could not be saved: ${jpgWarning}`);
        toast("error", `Report saved, but the updated JPG could not be saved: ${jpgWarning}`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save report.");
      toast("error", reason instanceof Error ? reason.message : "Could not save report.");
    } finally { setSaving(false); }
  }

  function buildExportReport(): ExportReport {
    if (!rows.length) throw new Error("Add at least one ID before exporting this report.");
    if (duplicateNames.size || calculations.some((calculation) => calculation === null)) throw new Error("Correct duplicate IDs and complete every amount and percentage before exporting.");
    return {
      title,
      clientName,
      reportDate,
      reportNumber: reportId ?? "DRAFT",
      businessName: businessBrand.businessName,
      businessAddress: businessBrand.address,
      businessContact: businessBrand.contactDetails,
      logoDataUrl: businessBrand.logoDataUrl,
      rows: rows.map((row, index) => {
        const calculation = calculations[index]!;
        return {
          idName: row.idName,
          percentage: calculation.percentage,
          percentageUsed: calculation.percentage,
          commissionPercent: calculation.commissionPercent,
          clientPLPositive: calculation.clientPLPositive,
          clientPLNegative: calculation.clientPLNegative,
          afterPercentage: calculation.afterPercentage,
          commissionAmount: calculation.commissionAmount,
          settlementAmount: calculation.settlementAmount,
        };
      }),
    };
  }

  async function exportCurrent(format: ExportFormat) {
    setError("");
    try {
      const report = buildExportReport();
      const blob = format === "xlsx" ? await createExcelBlob(report) : await createJpgBlob(report);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filenameForReport(report, format);
      link.click();
      URL.revokeObjectURL(url);
      toast("success", `${format.toUpperCase()} downloaded successfully.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the export.");
      toast("error", reason instanceof Error ? reason.message : "Could not create the export.");
    }
  }

  async function previewCurrentJpg() {
    setError("");
    try {
      const report = buildExportReport();
      const blob = await createJpgBlob(report);
      if (jpgPreviewUrl) URL.revokeObjectURL(jpgPreviewUrl);
      setJpgPreviewUrl(URL.createObjectURL(blob));
      setJpgPreviewFilename(filenameForReport(report, "jpg"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not prepare JPG preview.");
      toast("error", reason instanceof Error ? reason.message : "Could not prepare JPG preview.");
    }
  }

  async function saveUpdatedJpg(report: SavedReport) {
    const exportReport: ExportReport = {
      title: report.title,
      clientName: report.clientName,
      reportDate: report.reportDate,
      reportNumber: report._id,
      businessName: businessBrand.businessName,
      businessAddress: businessBrand.address,
      businessContact: businessBrand.contactDetails,
      logoDataUrl: businessBrand.logoDataUrl,
      rows: report.rows.map((row) => ({
        idName: row.idName,
        percentage: row.percentage,
        percentageUsed: row.percentageUsed,
        commissionPercent: row.commissionPercent,
        clientPLPositive: row.clientPLPositive ?? null,
        clientPLNegative: row.clientPLNegative ?? null,
        afterPercentage: row.afterPercentage ?? null,
        commissionAmount: row.commissionAmount ?? null,
        settlementAmount: row.settlementAmount ?? null,
      })),
    };
    const pdf = await createJpgBlob(exportReport);
    const pdfDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not prepare the updated invoice JPG."));
      reader.readAsDataURL(pdf);
    });
    const response = await fetch(`/api/reports/${report._id}/pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pdfDataUrl, version: report.__v, fileName: filenameForReport(exportReport, "jpg") }),
    });
    const result = await response.json() as ApiResult<unknown>;
    if (!response.ok || !result.success) throw new Error(result.message || "Could not save the updated invoice JPG.");
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 md:px-8">
          <div><p className="text-xs font-medium text-gray-400">WORKSPACE / REPORTS</p><h1 className="mt-1 text-lg font-bold text-gray-900">Daily Hisab</h1></div>
          <Link href="/upload" className="hidden text-sm font-semibold text-blue-600 hover:text-blue-700 sm:block">Screenshot Upload</Link>
        </header>

        <div className="mx-auto max-w-[1600px] p-4 sm:p-6 lg:p-8">
          <div className="mb-6 flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
            <div><div className="mb-2 inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"><Zap size={14} /> Financial report workspace</div><h2 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">Daily Hisab management</h2><p className="mt-2 text-sm text-gray-500">Review, calculate, and manage report rows. Commission starts at 7% and can be set independently for each ID.</p></div>
            <div className="flex flex-wrap gap-2"><button onClick={newReport} className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"><FilePlus2 size={16} />New report</button><Link href="/upload" className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"><Plus size={16} />Upload screenshots</Link></div>
          </div>

          {error && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><AlertCircle size={17} className="mt-0.5 shrink-0" />{error}<button className="ml-auto" onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div>}
          {success && <div role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"><CheckCircle2 size={17} className="mt-0.5 shrink-0" />{success}<button className="ml-auto" onClick={() => setSuccess("")} aria-label="Dismiss notification"><X size={16} /></button></div>}

          <section className="dashboard-card mb-5 p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-gray-900">Report details</h3><p className="mt-1 text-xs text-gray-500">Original values and calculation rates are retained with the report.</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${status === "finalized" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{status === "finalized" ? "Finalized" : "Draft"}</span></div>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
              {linked ? <div className="text-xs font-semibold text-gray-600">Report name<ReportParty state={settlement} value={clientName} change={updateReportName} /></div> : <label className="text-xs font-semibold text-gray-600">Name<input value={clientName} maxLength={118} onChange={(event) => updateReportName(event.target.value)} placeholder="Enter person's name" className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-800 outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></label>}
              <label className="text-xs font-semibold text-gray-600">Report date<input type="date" value={reportDate} onChange={(event) => updateReportDate(event.target.value)} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-800 outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></label>
              <div className="flex items-center rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-950 md:col-span-2 xl:col-span-3" aria-live="polite">{title || "Enter a name to create the report heading"}</div>
              <details className="rounded-lg border border-slate-200 p-3 md:col-span-2"><summary className="cursor-pointer text-xs font-semibold text-slate-600">Source screenshots and references ({screenshotIds.length || screenshotRefs.length})</summary><label className="mt-3 block text-xs font-medium text-gray-600">Screenshot references<textarea value={screenshotRefsText} onChange={(event) => { setEdited(true); setScreenshotRefsText(event.target.value); }} rows={2} placeholder="One filename per line" className="mt-1.5 w-full resize-y rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-normal text-gray-800 outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></label>{screenshotIds.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{screenshotIds.map((sid, idx) => <button key={sid} type="button" onClick={() => setPreviewScreenshotId(sid)} className="overflow-hidden rounded-lg border border-gray-200 bg-gray-50 p-1 hover:border-blue-400" title={`View source screenshot ${idx + 1}`}><Image src={`/api/screenshots/${sid}`} alt={`Source screenshot ${idx + 1}`} width={80} height={56} className="h-14 w-20 rounded object-cover" /></button>)}</div>}<p className="mt-2 text-[11px] text-slate-500">Screenshots are kept with the report for audit reference.</p></details>
            </div>
          </section>

          <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {[{ title: "Total IDs", value: String(rows.filter((row) => row.idName.trim()).length), tone: "indigo" }, { title: "Total positive amount", value: money(reportTotals.positive), tone: "green" }, { title: "Total negative amount", value: money(reportTotals.negative), tone: "red" }, { title: "Total commission", value: money(reportTotals.commission), tone: "blue" }, { title: "Net settlement", value: money(reportTotals.settlement), tone: "indigo" }].map((card) => <div key={card.title} className="dashboard-card p-4"><p className="text-xs font-medium text-gray-500">{card.title}</p><p className={`mt-2 text-xl font-bold tabular-nums ${card.tone === "green" ? "text-green-700" : card.tone === "red" ? "text-red-700" : card.tone === "blue" ? "text-blue-700" : "text-indigo-700"}`}>{card.value}</p>{card.title !== "Total IDs" && <p className="mt-1 text-[10px] text-gray-400">{reportTotals.incomplete ? `${reportTotals.incomplete} row(s) need valid amount and percentage; derived totals exclude them` : "All rows included"}</p>}</div>)}
          </div>

          <section className="dashboard-card">
            <div className="flex flex-col justify-between gap-4 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:p-5"><div><h3 className="font-bold text-gray-900">Settlement table</h3><p className="mt-1 text-xs text-gray-500">Edit values directly. Calculations update immediately; each ID has its own commission rate.</p></div><div className="flex flex-wrap items-center gap-2"><label className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search ID" className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-400 sm:w-40" /></label><button onClick={addRow} className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Plus size={15} />Add row</button><button onClick={() => void previewCurrentJpg()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Eye size={15} />Preview JPG</button><button onClick={() => void exportCurrent("jpg")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><FileText size={15} />JPG</button><button onClick={() => void exportCurrent("xlsx")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><FileSpreadsheet size={15} />Excel</button></div></div>

            {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500"><LoaderCircle size={18} className="animate-spin" />Loading saved reports...</div>
              : rows.length === 0 ? <div className="px-5 py-16 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600"><Archive size={22} /></div><p className="mt-4 font-semibold text-gray-800">No rows in this report</p><p className="mt-1 text-sm text-gray-500">Upload screenshots or add a row manually.</p><button onClick={addRow} className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-blue-600"><Plus size={16} />Add your first row</button></div>
              : visibleRows.length === 0 ? <p className="py-12 text-center text-sm text-gray-500">No usernames match “{search}”.</p>
                : <div className="overflow-x-auto"><table className="w-full min-w-[1080px] border-collapse text-sm tabular-nums"><thead className="bg-slate-50 text-[10px] font-bold tracking-wide text-slate-600"><tr><th className="border-b border-slate-200 px-3 py-3 text-left">SR. NO.</th><th className="border-b border-slate-200 px-3 py-3 text-left">ID NAME</th><th className="border-b border-slate-200 px-3 py-3 text-right">CL AMT (+)</th><th className="border-b border-slate-200 px-3 py-3 text-right">CL AMT (-)</th><th className="border-b border-slate-200 px-3 py-3 text-right">%</th><th className="border-b border-slate-200 px-3 py-3 text-right">AFTER %</th><th className="border-b border-slate-200 px-3 py-3 text-right">COMM.</th><th className="border-b border-slate-200 px-3 py-3 text-right">COMM. AMT</th><th className="border-b border-slate-200 px-3 py-3 text-right">SET. AMT</th></tr></thead><tbody>{visibleRows.map(({ row, index }) => {
                  const calculation = calculations[index];
                  const duplicate = duplicateNames.has(normalizedUsername(row.idName));
                  const rowTone = index % 2 ? "bg-slate-50/60" : "bg-white";
                  return <tr key={row.rowId} className={`border-b border-slate-100 ${rowTone}`}>
                    <td className="px-2 py-1.5 text-slate-500"><div className="flex items-center gap-1"><span className="px-1">{index + 1}</span><button onClick={() => deleteRow(row)} title="Delete row" aria-label={`Delete row ${index + 1}`} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button></div></td>
                    <td className="w-48 px-2 py-1.5"><input value={row.idName} onChange={(event) => updateName(row, event.target.value)} placeholder="Username" aria-label={`Username row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 font-medium text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />{duplicate && <p className="mt-1 text-[10px] font-semibold text-red-700">Duplicate username</p>}</td>
                    <td className="w-32 px-2 py-1.5"><input value={amountCellValue(row.sourceClientPL, "positive")} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updateRow(row.rowId, { sourceClientPL: sourceAmountFromCell(event.target.value, "positive") })} inputMode="decimal" aria-label={`Positive amount row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right text-green-800 outline-none focus:border-blue-400" /></td>
                    <td className="w-32 px-2 py-1.5"><input value={amountCellValue(row.sourceClientPL, "negative")} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updateRow(row.rowId, { sourceClientPL: sourceAmountFromCell(event.target.value, "negative") })} inputMode="decimal" aria-label={`Negative amount row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right text-rose-700 outline-none focus:border-blue-400" /></td>
                    <td className="w-24 px-2 py-1.5"><div className="flex items-center gap-1"><input type="number" min="0" max="100" step="0.01" value={row.percentage} onChange={(event) => updatePercentage(row.rowId, event.target.value)} aria-label={`Percentage row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right outline-none focus:border-blue-400" /><span className="text-slate-500">%</span></div></td>
                    <td className="px-3 py-2.5 text-right font-medium text-slate-800">{calculation?.afterPercentage ?? "—"}</td>
                    <td className="w-24 px-2 py-1.5">{(formatClientPLColumns(row.sourceClientPL)?.negative ?? "0.00") !== "0.00" && <><div className="flex items-center gap-1"><input type="number" min="0" max="100" step="0.01" value={row.commissionPercent} onChange={(event) => updateCommission(row.rowId, event.target.value)} aria-label={`Commission percentage row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right outline-none focus:border-blue-400" /><span className="text-slate-500">%</span></div>{(row.commissionPercent < 0 || row.commissionPercent > 100) && <p className="mt-1 text-[10px] font-semibold text-red-700">Use 0% to 100%</p>}</>}</td>
                    <td className="px-3 py-2.5 text-right text-slate-800">{calculation?.commissionAmount ?? "—"}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{calculation?.settlementAmount ?? "—"}</td>
                  </tr>;
                })}<tr className="bg-slate-100 font-bold text-slate-900"><td colSpan={2} className="px-3 py-3">TOTAL · {rows.length} IDs</td><td className="px-3 py-3 text-right">{money(reportTotals.positive)}</td><td className="px-3 py-3 text-right">{money(reportTotals.negative)}</td><td /><td /><td /><td className="px-3 py-3 text-right">{money(reportTotals.commission)}</td><td className="px-3 py-3 text-right">{money(reportTotals.settlement)}</td></tr></tbody></table></div>}

            {linked && rows.length > 0 && <InvoiceSettlement state={settlement} total={reportTotals.settlement} />}
            {settlement.readOnly && <p className="px-4 py-2 text-sm font-medium text-amber-700">This invoice belongs to another workspace. Only its owner can save changes.</p>}
            {rows.length > 0 && !settlement.readOnly && <div className="flex flex-col gap-3 border-t border-gray-100 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"><p className="flex items-start gap-2 text-xs leading-5 text-gray-500"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-blue-600" />Original Client P/L is stored separately. The percentage and commission rate used are saved with each calculation. Finalized edits append a before/after audit record.</p><div className="flex flex-wrap justify-end gap-2"><button disabled={saving || duplicateNames.size > 0} onClick={() => void saveReport("draft")} className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"><Save size={16} />{saving ? "Saving..." : status === "finalized" ? "Save Changes" : "Save Draft"}</button>{status === "draft" && <button disabled={saving || !allRowsReady || duplicateNames.size > 0} onClick={() => void saveReport("finalized")} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"><CheckCircle2 size={16} />Finalize Report</button>}</div></div>}
          </section>

          {auditHistory.length > 0 && <section className="dashboard-card mt-5 overflow-hidden"><button onClick={() => setShowAudit((value) => !value)} className="flex w-full items-center gap-2 p-4 text-left text-sm font-semibold text-gray-800 sm:p-5"><History size={17} className="text-indigo-600" />Audit history <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs text-indigo-700">{auditHistory.length}</span><span className="ml-auto text-xs font-normal text-gray-500">{showAudit ? "Hide" : "Show entries"}</span></button>{showAudit && <div className="space-y-3 border-t border-gray-100 p-4 sm:p-5">{auditHistory.slice().reverse().map((entry) => <details key={entry._id ?? entry.createdAt} className="rounded-xl border border-gray-200 bg-gray-50"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-700">{entry.action === "report-created" ? "Report created" : entry.action === "report-edited" ? "Draft edited" : entry.action === "report-finalized" ? "Report finalized" : entry.action === "report-verified" ? "Report verified" : "Finalized report edited"} · {formatDateTime(entry.createdAt)}</summary><div className="grid gap-3 border-t border-gray-200 p-4 md:grid-cols-2">{[{ label: "Before", snapshot: entry.before }, { label: "After", snapshot: entry.after }].map(({ label, snapshot }) => snapshot && <div key={label} className="rounded-lg bg-white p-3"><p className="text-xs font-bold uppercase tracking-wide text-gray-500">{label}</p><p className="mt-2 text-sm font-semibold text-gray-800">{snapshot.title}</p><p className="text-xs text-gray-500">{snapshot.reportDate} · {snapshot.numberOfIDs} IDs · {snapshot.status} · {snapshot.verificationStatus}</p><div className="mt-2 max-h-36 overflow-auto border-t border-gray-100 pt-2">{snapshot.rows.map((auditRow) => <p key={auditRow.rowId} className="flex justify-between gap-2 py-1 text-[11px] text-gray-600"><span className="truncate">{auditRow.idName} · Original {auditRow.originalClientPL}</span><span className="shrink-0 font-mono">Settle {auditRow.settlementAmount ?? "—"}</span></p>)}</div></div>)}</div></details>)}</div>}</section>}

          <section className="dashboard-card mt-6 overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-gray-100 p-4 sm:p-5"><div><h3 className="font-bold text-gray-900">Saved reports</h3><p className="mt-1 text-xs text-gray-500">Open a draft or finalized report to review it.</p></div><span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600">{reports.length}</span></div>
            {loading ? <div className="py-10 text-center text-sm text-gray-500">Loading reports...</div> : reports.length === 0 ? <div className="px-5 py-10 text-center text-sm text-gray-500">No saved reports yet.</div> : <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-gray-50 text-[10px] font-semibold tracking-wide text-gray-500"><tr><th className="px-5 py-3">REPORT</th><th className="px-5 py-3">DATE</th><th className="px-5 py-3">IDS</th><th className="px-5 py-3">STATUS</th><th className="px-5 py-3">UPDATED</th><th className="px-5 py-3 text-right">ACTION</th></tr></thead><tbody>{reports.map((report) => <tr key={report._id} className="border-t border-gray-100"><td className="px-5 py-3.5 font-semibold text-gray-800">{report.title}{report.hasDuplicateDate && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">{report.duplicateCount} same-date reports</span>}</td><td className="px-5 py-3.5 text-gray-600">{report.reportDate}</td><td className="px-5 py-3.5 text-gray-600">{report.numberOfIDs}</td><td className="px-5 py-3.5"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${report.verificationStatus === "verified" ? "bg-blue-50 text-blue-700" : report.status === "finalized" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{report.verificationStatus === "verified" ? "Verified" : report.status === "finalized" ? "Finalized" : "Draft"}</span></td><td className="px-5 py-3.5 text-xs text-gray-500">{formatDateTime(report.updatedAt)}</td><td className="px-5 py-3.5 text-right"><button disabled={loadingReport} onClick={() => void openReport(report._id)} className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">{loadingReport ? "Opening..." : "Open"}</button></td></tr>)}</tbody></table></div>}
          </section>

          <footer className="py-6 text-center text-xs text-gray-400">Daily Hisab · Commission defaults to 7% and is editable per ID</footer>
        </div>
      </main>
      {previewScreenshotId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
          onClick={() => setPreviewScreenshotId(null)}
        >
          <div className="max-h-[92vh] max-w-5xl overflow-auto rounded-2xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900">Preserved Original Screenshot</h3>
              <button type="button" onClick={() => setPreviewScreenshotId(null)} aria-label="Close screenshot" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100">
                <X size={18} />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/screenshots/${previewScreenshotId}`} alt="Preserved original screenshot" className="max-h-[78vh] w-auto rounded-lg" />
          </div>
        </div>
      )}
      {jpgPreviewUrl && <div role="dialog" aria-modal="true" aria-label="Settlement JPG preview" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6"><div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"><div className="flex items-center justify-between border-b border-slate-200 px-4 py-3"><div><h2 className="font-semibold text-slate-900">Statement preview</h2><p className="text-xs text-slate-500">{jpgPreviewFilename}</p></div><button type="button" onClick={() => { URL.revokeObjectURL(jpgPreviewUrl); setJpgPreviewUrl(null); }} aria-label="Close JPG preview" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button></div><div className="min-h-0 flex-1 overflow-auto bg-slate-100"><img alt="Client settlement statement" src={jpgPreviewUrl} className="w-full h-auto" /></div><div className="flex justify-end gap-2 border-t border-slate-200 p-3"><button type="button" onClick={() => { URL.revokeObjectURL(jpgPreviewUrl); setJpgPreviewUrl(null); }} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">Close</button><a href={jpgPreviewUrl} download={jpgPreviewFilename} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Download JPG</a></div></div></div>}
    </div>
  );
}
