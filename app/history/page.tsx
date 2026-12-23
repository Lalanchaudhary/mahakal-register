"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle, ArrowLeft, ArrowLeftRight, ArrowRight, BadgeCheck, CalendarDays,
  ChevronLeft, ChevronRight, Eye, FileClock, FileSpreadsheet, LoaderCircle,
  FileText, LockKeyhole, Search, Share2, ShieldCheck, X,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";
import { createExcelBlob, createJpgBlob, filenameForReport, type ExportFormat, type ExportReport } from "@/lib/report-exports";

type ReportRow = {
  rowId: string;
  idName: string;
  originalIDName: string;
  sourceClientPL: string;
  originalClientPL: string;
  originalPercentage: string | null;
  percentage: string;
  percentageUsed: string | null;
  commissionPercent: 7;
  clientPLPositive: string | null;
  clientPLNegative: string | null;
  afterPercentage: string | null;
  commissionAmount: string | null;
  settlementAmount: string | null;
  ocrConfidence: number | null;
  ocrIssues: string[];
  screenshotRefs: string[];
  verified: boolean;
};

type ReportSnapshot = {
  title: string;
  reportDate: string;
  status: "draft" | "finalized";
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  verifiedBy: string | null;
  numberOfIDs: number;
  screenshotRefs: string[];
  rows: ReportRow[];
};

type AuditEntry = {
  _id?: string;
  action: "report-created" | "report-edited" | "report-finalized" | "finalized-report-edited" | "report-verified";
  createdAt: string;
  before: ReportSnapshot | null;
  after: ReportSnapshot;
};

type ReportSummary = {
  _id: string;
  title: string;
  reportDate: string;
  status: "draft" | "finalized";
  verificationStatus: "unverified" | "verified";
  verifiedAt: string | null;
  verifiedBy: string | null;
  numberOfIDs: number;
  screenshotRefs: string[];
  screenshotIds?: string[];
  createdAt: string;
  updatedAt: string;
  duplicateCount: number;
  hasDuplicateDate: boolean;
};

type ReportDetail = ReportSummary & { rows: ReportRow[]; auditHistory: AuditEntry[] };
type ApiResult<T> = { success: boolean; data?: T; message?: string; pagination?: { page: number; pageSize: number; total: number; totalPages: number } };

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function AuditSnapshotCard({ label, snapshot }: { label: string; snapshot: ReportSnapshot | null }) {
  if (!snapshot) return <div className="rounded-xl border border-dashed border-gray-200 p-4 text-xs text-gray-400">No earlier snapshot</div>;
  return <div className="rounded-xl border border-gray-200 bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-xs font-bold uppercase tracking-wide text-gray-500">{label}</h4><span className="text-[10px] text-gray-400">{snapshot.reportDate} · {snapshot.status} · {snapshot.verificationStatus}</span></div>
    <p className="mt-2 font-semibold text-gray-800">{snapshot.title}</p>
    <div className="mt-3 max-h-52 overflow-auto rounded-lg border border-gray-100">
      <table className="w-full min-w-[720px] text-left text-[11px]"><thead className="sticky top-0 bg-gray-50 text-gray-500"><tr><th className="px-2 py-2">ID</th><th className="px-2 py-2">Original P/L</th><th className="px-2 py-2">Current P/L</th><th className="px-2 py-2">% Used</th><th className="px-2 py-2">Commission</th><th className="px-2 py-2">Settlement</th></tr></thead><tbody>{snapshot.rows.map((row) => <tr key={row.rowId} className="border-t border-gray-100"><td className="px-2 py-2 font-medium text-gray-700">{row.idName}</td><td className="px-2 py-2 text-gray-500">{row.originalClientPL}</td><td className="px-2 py-2 text-gray-700">{row.sourceClientPL}</td><td className="px-2 py-2">{row.percentageUsed ?? "—"}%</td><td className="px-2 py-2">{row.commissionAmount ?? "—"}</td><td className="px-2 py-2 font-semibold">{row.settlementAmount ?? "—"}</td></tr>)}</tbody></table>
    </div>
  </div>;
}

function ReportExportButtons({ reportId, exporting, onDownload, onShare, compact = false }: {
  reportId: string;
  exporting: string | null;
  onDownload: (reportId: string, format: ExportFormat) => void;
  onShare: (reportId: string, format: ExportFormat) => void;
  compact?: boolean;
}) {
  const buttonClass = compact
    ? "rounded-lg p-2 text-gray-500 hover:bg-green-50 hover:text-green-700 disabled:opacity-50"
    : "inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50";
  return <div className={`flex ${compact ? "justify-end" : "flex-wrap"} gap-1`}>
    {(["xlsx", "jpg"] as const).map((format) => {
      const label = format === "xlsx" ? "Excel" : "JPG";
      const busyDownload = exporting === `${reportId}:${format}`;
      const busyShare = exporting === `${reportId}:share:${format}`;
      return <span key={format} className="inline-flex gap-1">
        <button title={`Download ${label}`} aria-label={`Download ${label}`} disabled={Boolean(exporting)} onClick={() => onDownload(reportId, format)} className={buttonClass}>
          {busyDownload ? <LoaderCircle size={15} className="animate-spin" /> : format === "xlsx" ? <FileSpreadsheet size={15} /> : <FileText size={15} />}
          {!compact && `Download ${label}`}
        </button>
        {!compact && <button title={`Share ${label}`} disabled={Boolean(exporting)} onClick={() => onShare(reportId, format)} className={buttonClass}>
          {busyShare ? <LoaderCircle size={15} className="animate-spin" /> : <Share2 size={15} />}Share {label}
        </button>}
      </span>;
    })}
  </div>;
}

export default function ReportHistoryPage() {
  const toast = useToast();
  const [titleQuery, setTitleQuery] = useState("");
  const [dateQuery, setDateQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ReportDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [verifyTarget, setVerifyTarget] = useState<ReportSummary | null>(null);
  const [verifierToken, setVerifierToken] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ page: String(page), limit: "10", status: statusFilter });
      if (titleQuery.trim()) params.set("q", titleQuery.trim());
      if (dateQuery) params.set("date", dateQuery);
      void fetch(`/api/reports?${params}`, { cache: "no-store" })
        .then(async (response) => {
          const result = await response.json() as ApiResult<ReportSummary[]>;
          if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || "Could not load report history.");
          if (active) {
            setReports(result.data);
            setTotal(result.pagination?.total ?? result.data.length);
            setTotalPages(result.pagination?.totalPages ?? 1);
            setError("");
          }
        })
        .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load report history."); })
        .finally(() => { if (active) setLoading(false); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [page, titleQuery, dateQuery, statusFilter]);

  const verificationStats = useMemo(() => ({
    finalized: reports.filter((report) => report.status === "finalized").length,
    verified: reports.filter((report) => report.verificationStatus === "verified").length,
  }), [reports]);

  async function openReport(id: string) {
    setLoadingDetail(true);
    setError("");
    try {
      const response = await fetch(`/api/reports/${id}`, { cache: "no-store" });
      const result = await response.json() as ApiResult<ReportDetail>;
      if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not open report.");
      setSelected(result.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not open report.");
    } finally { setLoadingDetail(false); }
  }

  async function getReportForExport(reportId: string): Promise<ReportDetail> {
    if (selected?._id === reportId) return selected;
    const response = await fetch(`/api/reports/${reportId}`, { cache: "no-store" });
    const result = await response.json() as ApiResult<ReportDetail>;
    if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not load report for export.");
    return result.data;
  }

  function toExportReport(report: ReportDetail): ExportReport {
    return {
      title: report.title,
      reportDate: report.reportDate,
      rows: report.rows.map((row) => ({
        idName: row.idName,
        percentage: row.percentage,
        percentageUsed: row.percentageUsed,
        commissionPercent: row.commissionPercent,
        clientPLPositive: row.clientPLPositive,
        clientPLNegative: row.clientPLNegative,
        afterPercentage: row.afterPercentage,
        commissionAmount: row.commissionAmount,
        settlementAmount: row.settlementAmount,
      })),
    };
  }

  async function downloadReport(reportId: string, format: ExportFormat) {
    setExporting(`${reportId}:${format}`);
    setError("");
    try {
      const report = await getReportForExport(reportId);
      const exportReport = toExportReport(report);
      const blob = format === "xlsx" ? await createExcelBlob(exportReport) : await createJpgBlob(exportReport);
      const filename = filenameForReport(exportReport, format);
      downloadBlob(blob, filename);
      setSuccess(`Downloaded ${filename}.`);
      toast("success", `Downloaded ${filename}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the export.");
      toast("error", reason instanceof Error ? reason.message : "Could not create the export.");
    } finally { setExporting(null); }
  }

  async function shareReport(reportId: string, format: ExportFormat) {
    setExporting(`${reportId}:share:${format}`);
    setError("");
    try {
      const report = await getReportForExport(reportId);
      const exportReport = toExportReport(report);
      const blob = format === "xlsx" ? await createExcelBlob(exportReport) : await createJpgBlob(exportReport);
      const filename = filenameForReport(exportReport, format);
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: report.title, text: `ID Hisab report for ${report.reportDate}` });
        setSuccess(`Shared ${filename}.`);
        toast("success", `Shared ${filename}.`);
      } else {
        downloadBlob(blob, filename);
        setSuccess(`${filename} downloaded. Attach it to your email or messaging app to share.`);
        toast("success", `${filename} downloaded.`);
      }
    } catch (reason) {
      if (reason instanceof Error && reason.name === "AbortError") return;
      setError(reason instanceof Error ? reason.message : "Could not share the report.");
      toast("error", reason instanceof Error ? reason.message : "Could not share the report.");
    } finally { setExporting(null); }
  }

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function verifyReport() {
    if (!verifyTarget || !verifierToken) return;
    setVerifying(true);
    setError("");
    try {
      const response = await fetch(`/api/reports/${verifyTarget._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${verifierToken}` },
        body: JSON.stringify({ action: "verify" }),
      });
      const result = await response.json() as ApiResult<ReportDetail>;
      if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not verify report.");
      setSelected(result.data);
      setVerifyTarget(null);
      setVerifierToken("");
      setSuccess(`Report verified by ${result.data.verifiedBy ?? "authorized verifier"}.`);
      toast("success", "Report verified successfully.");
      setPage((current) => current);
      const params = new URLSearchParams({ page: String(page), limit: "10", status: statusFilter });
      if (titleQuery.trim()) params.set("q", titleQuery.trim());
      if (dateQuery) params.set("date", dateQuery);
      const refreshed = await fetch(`/api/reports?${params}`, { cache: "no-store" });
      const refreshedResult = await refreshed.json() as ApiResult<ReportSummary[]>;
      if (refreshed.ok && refreshedResult.success && Array.isArray(refreshedResult.data)) setReports(refreshedResult.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not verify report.");
      toast("error", reason instanceof Error ? reason.message : "Could not verify report.");
    } finally { setVerifying(false); }
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 md:px-8"><div><p className="text-xs font-medium text-gray-400">WORKSPACE / RECORDS</p><h1 className="mt-1 text-lg font-bold text-gray-900">Report History</h1></div><Link href="/daily-hisab" className="hidden text-sm font-semibold text-blue-600 hover:text-blue-700 sm:block">Daily Hisab</Link></header>

        <div className="mx-auto max-w-[1500px] p-4 sm:p-6 lg:p-8">
          <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end"><div><Link href="/" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-blue-600"><ArrowLeft size={13} />Dashboard</Link><h2 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">Historical reports</h2><p className="mt-1 text-sm text-gray-500">Search, inspect, verify, and export saved Daily Hisab snapshots.</p></div><Link href="/daily-hisab" className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700">Open Daily Hisab <ArrowRight size={16} /></Link></div>

          {error && <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><AlertCircle size={17} className="mt-0.5 shrink-0" />{error}<button className="ml-auto" onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div>}
          {success && <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800"><BadgeCheck size={17} />{success}<button className="ml-auto" onClick={() => setSuccess("")} aria-label="Dismiss notification"><X size={16} /></button></div>}

          <div className="mb-5 grid gap-3 sm:grid-cols-3"><div className="dashboard-card p-4"><p className="text-xs text-gray-500">Matching reports</p><p className="mt-1 text-2xl font-bold text-gray-900">{loading ? "—" : total}</p></div><div className="dashboard-card p-4"><p className="text-xs text-gray-500">Finalized on this page</p><p className="mt-1 text-2xl font-bold text-green-700">{loading ? "—" : verificationStats.finalized}</p></div><div className="dashboard-card p-4"><p className="text-xs text-gray-500">Verified on this page</p><p className="mt-1 text-2xl font-bold text-blue-700">{loading ? "—" : verificationStats.verified}</p></div></div>

          <section className="dashboard-card mb-5 p-4 sm:p-5"><div className="mb-4"><h3 className="font-bold text-gray-900">Find reports</h3><p className="mt-1 text-xs text-gray-500">Search by title, choose an exact report date, or filter by workflow status.</p></div><div className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_190px_190px_auto] md:items-end"><label className="text-xs font-semibold text-gray-600">Report title<Search size={15} className="absolute mt-3 ml-3 text-gray-400" /><input value={titleQuery} onChange={(event) => { setTitleQuery(event.target.value); setPage(1); }} placeholder="Search report title" className="mt-1.5 w-full rounded-lg border border-gray-200 py-2.5 pl-9 pr-3 text-sm font-normal outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></label><label className="text-xs font-semibold text-gray-600">Report date<span className="relative mt-1.5 block"><CalendarDays size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input type="date" value={dateQuery} onChange={(event) => { setDateQuery(event.target.value); setPage(1); }} className="w-full rounded-lg border border-gray-200 py-2.5 pl-9 pr-3 text-sm font-normal outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></span></label><label className="text-xs font-semibold text-gray-600">Status<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }} className="mt-1.5 w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm font-normal outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100"><option value="all">All statuses</option><option value="draft">Draft</option><option value="finalized">Finalized</option><option value="verified">Verified</option></select></label><button onClick={() => { setTitleQuery(""); setDateQuery(""); setStatusFilter("all"); setPage(1); }} className="rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm font-semibold text-gray-600 hover:bg-gray-50">Clear filters</button></div></section>

          <section className="dashboard-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-gray-100 p-4 sm:p-5"><div><h3 className="font-bold text-gray-900">Saved report register</h3><p className="mt-1 text-xs text-gray-500">Finalized financial records cannot be permanently deleted here.</p></div><span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600">Page {page} of {totalPages}</span></div>
            {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500"><LoaderCircle size={18} className="animate-spin" />Loading history...</div> : reports.length === 0 ? <div className="px-5 py-16 text-center"><FileClock size={28} className="mx-auto text-gray-300" /><p className="mt-3 font-semibold text-gray-700">No reports found</p><p className="mt-1 text-sm text-gray-500">Change the title, date, or status filters.</p></div> : <div className="overflow-x-auto"><table className="w-full min-w-[950px] text-left text-sm"><thead className="bg-gray-50 text-[10px] font-semibold tracking-wide text-gray-500"><tr><th className="px-4 py-3">REPORT</th><th className="px-4 py-3">DATE</th><th className="px-4 py-3">IDS</th><th className="px-4 py-3">STATUS</th><th className="px-4 py-3">VERIFICATION</th><th className="px-4 py-3">LAST UPDATED</th><th className="px-4 py-3 text-right">ACTIONS</th></tr></thead><tbody>{reports.map((report) => <tr key={report._id} className={`border-t border-gray-100 ${selected?._id === report._id ? "bg-blue-50/50" : "hover:bg-gray-50/70"}`}><td className="max-w-[280px] px-4 py-3.5"><p className="truncate font-semibold text-gray-800" title={report.title}>{report.title}</p>{report.hasDuplicateDate && <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800"><AlertCircle size={11} />{report.duplicateCount} reports share this date</p>}</td><td className="px-4 py-3.5 text-gray-600">{report.reportDate}</td><td className="px-4 py-3.5 text-gray-600">{report.numberOfIDs}</td><td className="px-4 py-3.5"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${report.status === "finalized" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{report.status === "finalized" ? "Finalized" : "Draft"}</span></td><td className="px-4 py-3.5">{report.verificationStatus === "verified" ? <span title={`${report.verifiedBy ?? "Verifier"} · ${formatDateTime(report.verifiedAt)}`} className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700"><BadgeCheck size={13} />Verified</span> : <span className="text-xs text-gray-400">Not verified</span>}</td><td className="px-4 py-3.5 text-xs text-gray-500">{formatDateTime(report.updatedAt)}</td><td className="px-4 py-3.5"><div className="flex justify-end gap-1"><button title="Open report details" onClick={() => void openReport(report._id)} className="rounded-lg p-2 text-gray-500 hover:bg-blue-50 hover:text-blue-700"><Eye size={16} /></button><ReportExportButtons reportId={report._id} exporting={exporting} onDownload={(id, format) => void downloadReport(id, format)} onShare={(id, format) => void shareReport(id, format)} compact />{report.status === "finalized" && report.verificationStatus !== "verified" && <button title="Verify report (authorized verifier)" onClick={() => { setVerifyTarget(report); setVerifierToken(""); }} className="rounded-lg p-2 text-gray-500 hover:bg-indigo-50 hover:text-indigo-700"><ShieldCheck size={16} /></button>}</div></td></tr>)}</tbody></table></div>}
            <div className="flex flex-col gap-3 border-t border-gray-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5"><p className="text-xs text-gray-500">Showing {reports.length ? (page - 1) * 10 + 1 : 0}–{Math.min(page * 10, total)} of {total} reports</p><div className="flex items-center justify-end gap-2"><button disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"><ChevronLeft size={15} />Previous</button><span className="min-w-16 text-center text-xs font-medium text-gray-600">{page} / {totalPages}</span><button disabled={page >= totalPages || loading} onClick={() => setPage((current) => Math.min(totalPages, current + 1))} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40">Next<ChevronRight size={15} /></button></div></div>
          </section>

          {loadingDetail && <div className="mt-5 flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white py-10 text-sm text-gray-500"><LoaderCircle size={18} className="animate-spin" />Opening report snapshot...</div>}
          {selected && !loadingDetail && <section className="dashboard-card mt-5 overflow-hidden">
            <div className="flex flex-col justify-between gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-start sm:p-5"><div><p className="text-xs font-medium uppercase tracking-wide text-gray-400">Report snapshot · {selected.reportDate}</p><h3 className="mt-1 text-xl font-bold text-gray-900">{selected.title}</h3><div className="mt-2 flex flex-wrap gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${selected.status === "finalized" ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>{selected.status === "finalized" ? "Finalized" : "Draft"}</span><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${selected.verificationStatus === "verified" ? "bg-blue-50 text-blue-700" : "bg-gray-100 text-gray-600"}`}>{selected.verificationStatus === "verified" ? `Verified by ${selected.verifiedBy ?? "authorized verifier"}` : "Not verified"}</span></div></div><div className="flex flex-wrap gap-2"><Link href={`/daily-hisab?report=${selected._id}`} className="inline-flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50">Open in Daily Hisab <ArrowRight size={14} /></Link><ReportExportButtons reportId={selected._id} exporting={exporting} onDownload={(id, format) => void downloadReport(id, format)} onShare={(id, format) => void shareReport(id, format)} /></div></div>

            <div className="grid gap-4 border-b border-gray-100 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-4"><div><p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Report date</p><p className="mt-1 text-sm font-semibold text-gray-800">{selected.reportDate}</p></div><div><p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">ID count</p><p className="mt-1 text-sm font-semibold text-gray-800">{selected.numberOfIDs}</p></div><div><p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Created</p><p className="mt-1 text-sm text-gray-700">{formatDateTime(selected.createdAt)}</p></div><div><p className="text-[10px] font-semibold uppercase tracking-wide text-gray-400">Last updated</p><p className="mt-1 text-sm text-gray-700">{formatDateTime(selected.updatedAt)}</p></div></div>

            <div className="border-b border-gray-100 p-4 sm:p-5"><div className="mb-3 flex items-center gap-2"><ArrowLeftRight size={16} className="text-indigo-600" /><h4 className="font-bold text-gray-800">Original OCR compared with saved values</h4></div><div className="overflow-x-auto"><table className="w-full min-w-[1650px] text-left text-xs"><thead className="bg-gray-50 text-[10px] font-semibold tracking-wide text-gray-500"><tr><th className="px-3 py-3">SR. NO.</th><th className="px-3 py-3">ORIGINAL OCR ID</th><th className="px-3 py-3">SAVED ID</th><th className="px-3 py-3">ORIGINAL CLIENT P/L</th><th className="px-3 py-3">SAVED CLIENT P/L</th><th className="px-3 py-3">ORIGINAL %</th><th className="px-3 py-3">% USED</th><th className="px-3 py-3">CL AMT (+)</th><th className="px-3 py-3">CL AMT (-)</th><th className="px-3 py-3">AFTER %</th><th className="px-3 py-3">COMM.</th><th className="px-3 py-3">COMM. AMT</th><th className="px-3 py-3">SET. AMT</th><th className="px-3 py-3">OCR CONFIDENCE</th></tr></thead><tbody>{selected.rows.map((row, index) => <tr key={row.rowId} className={`border-t border-gray-100 ${row.ocrIssues.length ? "bg-amber-50/60" : ""}`}><td className="px-3 py-3 text-gray-500">{index + 1}</td><td className="px-3 py-3 text-gray-500">{row.originalIDName || "—"}</td><td className="px-3 py-3 font-semibold text-gray-800">{row.idName}</td><td className="px-3 py-3 text-gray-500">{row.originalClientPL || "—"}</td><td className="px-3 py-3 text-gray-800">{row.sourceClientPL}</td><td className="px-3 py-3">{row.originalPercentage ?? "—"}{row.originalPercentage ? "%" : ""}</td><td className="px-3 py-3">{row.percentageUsed ?? "—"}{row.percentageUsed ? "%" : ""}</td><td className="px-3 py-3 text-green-700">{row.clientPLPositive ?? "—"}</td><td className="px-3 py-3 text-red-700">{row.clientPLNegative ?? "—"}</td><td className="px-3 py-3">{row.afterPercentage ?? "—"}</td><td className="px-3 py-3">7%</td><td className="px-3 py-3">{row.commissionAmount ?? "—"}</td><td className="px-3 py-3 font-semibold">{row.settlementAmount ?? "—"}</td><td className="px-3 py-3">{row.ocrConfidence === null ? "—" : `${row.ocrConfidence}%`}</td></tr>)}</tbody></table></div></div>

            <div className="border-b border-gray-100 p-4 sm:p-5">
              <h4 className="font-bold text-gray-800">Original screenshot references &amp; preserved images</h4>
              {selected.screenshotRefs.length ? <ul className="mt-2 flex flex-wrap gap-2">{selected.screenshotRefs.map((reference) => <li key={reference} className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs text-gray-700">{reference}</li>)}</ul> : <p className="mt-2 text-xs text-gray-400">No screenshot references stored.</p>}
              {selected.screenshotIds && selected.screenshotIds.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {selected.screenshotIds.map((sid, idx) => (
                    <a key={sid} href={`/api/screenshots/${sid}`} target="_blank" rel="noreferrer" className="overflow-hidden rounded-lg border border-gray-200 bg-gray-50 p-1 hover:border-blue-400" title={`Open preserved screenshot ${idx + 1}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/screenshots/${sid}`} alt={`Preserved screenshot ${idx + 1}`} className="h-16 w-24 rounded object-cover" />
                    </a>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 sm:p-5"><div className="mb-3 flex items-center gap-2"><FileClock size={16} className="text-indigo-600" /><h4 className="font-bold text-gray-800">Edit and verification history</h4></div>{selected.auditHistory.length ? <div className="space-y-3">{selected.auditHistory.slice().reverse().map((entry) => <details key={entry._id ?? entry.createdAt} className="rounded-xl border border-gray-200"><summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-700">{entry.action === "report-created" ? "Report created" : entry.action === "report-edited" ? "Draft edited" : entry.action === "report-finalized" ? "Report finalized" : entry.action === "report-verified" ? `Report verified${entry.after.verifiedBy ? ` by ${entry.after.verifiedBy}` : ""}` : "Finalized report edited"}<span className="ml-2 text-xs font-normal text-gray-400">{formatDateTime(entry.createdAt)}</span></summary><div className="grid gap-3 border-t border-gray-100 bg-gray-50 p-3 lg:grid-cols-2"><AuditSnapshotCard label="Before" snapshot={entry.before} /><AuditSnapshotCard label="After" snapshot={entry.after} /></div></details>)}</div> : <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">No edits or verification events have been recorded for this report.</p>}</div>
          </section>}

          <footer className="py-6 text-center text-xs text-gray-400">Historical reports are immutable snapshots; finalized records have no delete action.</footer>
        </div>
      </main>

      {verifyTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"><div role="dialog" aria-modal="true" aria-labelledby="verify-dialog-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"><div className="mb-4 flex items-start justify-between"><div><div className="mb-2 inline-flex rounded-lg bg-indigo-50 p-2 text-indigo-700"><LockKeyhole size={18} /></div><h2 id="verify-dialog-title" className="text-lg font-bold text-gray-900">Verify finalized report</h2><p className="mt-1 text-sm text-gray-500">{verifyTarget.title} · {verifyTarget.reportDate}</p></div><button onClick={() => setVerifyTarget(null)} disabled={verifying} aria-label="Close verification dialog" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100"><X size={18} /></button></div><p className="mb-4 text-xs leading-5 text-gray-600">Verification requires the server-configured verifier access token. This action is recorded with the verification timestamp and configured verifier label.</p><label className="block text-xs font-semibold text-gray-600">Verifier access token<input type="password" autoComplete="current-password" value={verifierToken} onChange={(event) => setVerifierToken(event.target.value)} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-normal outline-none focus:border-indigo-400 focus:ring-3 focus:ring-indigo-100" /></label><div className="mt-5 flex justify-end gap-2"><button disabled={verifying} onClick={() => setVerifyTarget(null)} className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700">Cancel</button><button disabled={verifying || !verifierToken} onClick={() => void verifyReport()} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{verifying && <LoaderCircle size={15} className="animate-spin" />}Verify report</button></div></div></div>}
    </div>
  );
}
