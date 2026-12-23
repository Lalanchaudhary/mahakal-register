"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  Search,
  X,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";
import { createExcelBlob, createJpgBlob, filenameForReport, type ExportFormat, type ExportReport } from "@/lib/report-exports";

type ReportSummary = {
  _id: string;
  title: string;
  clientName?: string;
  pdfFileName?: string;
  pdfSavedAt?: string | null;
  reportDate: string;
  status: "draft" | "finalized";
  verificationStatus: "unverified" | "verified";
  numberOfIDs: number;
  updatedAt: string;
};

type ReportDetail = ReportSummary & {
  rows: Array<{
    idName: string;
    percentage: string;
    percentageUsed: string | null;
    commissionPercent: number;
    clientPLPositive: string | null;
    clientPLNegative: string | null;
    afterPercentage: string | null;
    commissionAmount: string | null;
    settlementAmount: string | null;
  }>;
};

type BusinessBrand = { businessName: string; address: string; contactDetails: string; logoDataUrl: string; defaultReportTitle: string };

function ensureExportReady(report: ReportDetail) {
  if (!report.rows.length || report.rows.some((row) => !row.idName.trim() || row.percentageUsed === null || row.clientPLPositive === null || row.clientPLNegative === null || row.afterPercentage === null || row.commissionAmount === null || row.settlementAmount === null)) {
    throw new Error("This report has incomplete financial values. Open the report and complete every row before exporting.");
  }
}

export default function ExportReportsPage() {
  const toast = useToast();
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [jpgPreview, setJpgPreview] = useState<{ url: string; fileName: string; reportId: string } | null>(null);
  const [savingJpg, setSavingJpg] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams({ limit: "50", status: statusFilter });
      if (query.trim()) params.set("q", query.trim());
      void fetch(`/api/reports?${params}`, { cache: "no-store" })
        .then(async (res) => {
          const result = (await res.json()) as { success: boolean; data?: ReportSummary[]; message?: string };
          if (!res.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.message || "Could not load reports.");
          }
          if (active) {
            setReports(result.data);
            setError("");
          }
        })
        .catch((err: unknown) => {
          if (active) setError(err instanceof Error ? err.message : "Could not load reports.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, statusFilter]);

  async function download(reportId: string, format: ExportFormat) {
    setExporting(`${reportId}:${format}`);
    setError("");
    try {
      const res = await fetch(`/api/reports/${reportId}`, { cache: "no-store" });
      const result = (await res.json()) as { success: boolean; data?: ReportDetail; message?: string };
      if (!res.ok || !result.success || !result.data) {
        throw new Error(result.message || "Could not load report for export.");
      }
      ensureExportReady(result.data);
      const settingsResponse = await fetch("/api/business-settings", { cache: "no-store" });
      const settingsResult = await settingsResponse.json() as { success: boolean; data?: BusinessBrand };
      const brand = settingsResult.success ? settingsResult.data : undefined;
      const exportPayload: ExportReport = {
        title: result.data.title,
        reportDate: result.data.reportDate,
        clientName: result.data.clientName,
        reportNumber: reportId,
        businessName: brand?.businessName,
        businessAddress: brand?.address,
        businessContact: brand?.contactDetails,
        logoDataUrl: brand?.logoDataUrl,
        rows: result.data.rows,
      };
      const blob = format === "xlsx" ? await createExcelBlob(exportPayload) : await createJpgBlob(exportPayload);
      const filename = filenameForReport(exportPayload, format);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
      setSuccess(`Downloaded ${filename}.`);
      toast("success", `Downloaded ${filename}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export report.");
      toast("error", err instanceof Error ? err.message : "Could not export report.");
    } finally {
      setExporting(null);
    }
  }

  async function previewJpg(reportId: string) {
    setExporting(`${reportId}:preview`);
    setError("");
    try {
      const response = await fetch(`/api/reports/${reportId}`, { cache: "no-store" });
      const result = await response.json() as { success: boolean; data?: ReportDetail; message?: string };
      if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not load report.");
      ensureExportReady(result.data);
      const settingsResponse = await fetch("/api/business-settings", { cache: "no-store" });
      const settingsResult = await settingsResponse.json() as { success: boolean; data?: BusinessBrand };
      const brand = settingsResult.success ? settingsResult.data : undefined;
      const blob = await createJpgBlob({ title: result.data.title, clientName: result.data.clientName, reportDate: result.data.reportDate, reportNumber: reportId, businessName: brand?.businessName, businessAddress: brand?.address, businessContact: brand?.contactDetails, logoDataUrl: brand?.logoDataUrl, rows: result.data.rows });
      setJpgPreview({ url: URL.createObjectURL(blob), fileName: filenameForReport({ title: result.data.title, clientName: result.data.clientName, reportDate: result.data.reportDate, rows: result.data.rows }, "jpg"), reportId });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not prepare JPG preview.");
      toast("error", reason instanceof Error ? reason.message : "Could not prepare JPG preview.");
    } finally { setExporting(null); }
  }

  async function savePreviewJpg() {
    if (!jpgPreview) return;
    setSavingJpg(true);
    try {
      const blobResponse = await fetch(jpgPreview.url);
      const blob = await blobResponse.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read generated JPG."));
        reader.readAsDataURL(blob);
      });
      const response = await fetch(`/api/reports/${jpgPreview.reportId}/pdf`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pdfDataUrl: dataUrl, fileName: jpgPreview.fileName }) });
      const result = await response.json() as { success: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Could not save JPG.");
      setReports((current) => current.map((report) => report._id === jpgPreview.reportId ? { ...report, pdfFileName: jpgPreview.fileName, pdfSavedAt: new Date().toISOString() } : report));
      setSuccess("JPG saved with this report. You can download it again from the report list.");
      toast("success", "JPG saved with this report.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save JPG.");
      toast("error", reason instanceof Error ? reason.message : "Could not save JPG.");
    } finally { setSavingJpg(false); }
  }

  async function downloadSavedJpg(reportId: string) {
    const response = await fetch(`/api/reports/${reportId}/pdf`, { cache: "no-store" });
    if (!response.ok) {
      const result = await response.json() as { message?: string };
      throw new Error(result.message || "Could not download saved JPG.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = reports.find((report) => report._id === reportId)?.pdfFileName || "settlement-statement.jpg";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 md:px-8">
          <div>
            <p className="text-xs font-medium text-gray-400">WORKSPACE / EXPORTS</p>
            <h1 className="mt-1 text-lg font-bold text-gray-900">Export Reports</h1>
          </div>
          <Link href="/history" className="hidden text-sm font-semibold text-blue-600 hover:text-blue-700 sm:block">
            Report History
          </Link>
        </header>

        <div className="mx-auto max-w-[1300px] p-4 sm:p-6 lg:p-8">
          <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <Link href="/" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-blue-600">
                <ArrowLeft size={13} /> Dashboard
              </Link>
              <h2 className="text-2xl font-bold tracking-tight text-gray-900">Excel &amp; JPG Report Exports</h2>
              <p className="mt-1 text-sm text-gray-500">
                Download formatted Excel (.xlsx) workbooks or compact JPG statements for any saved Daily Hisab report.
              </p>
            </div>
          </div>

          {error && (
            <div role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <AlertCircle size={17} /> {error}
              <button className="ml-auto" onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button>
            </div>
          )}
          {success && (
            <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              <BadgeCheck size={17} /> {success}
              <button className="ml-auto" onClick={() => setSuccess("")} aria-label="Dismiss"><X size={16} /></button>
            </div>
          )}

          <section className="dashboard-card overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <label className="relative block w-full sm:max-w-xs">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search report title..."
                  className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-400"
                />
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700"
              >
                <option value="all">All statuses</option>
                <option value="finalized">Finalized only</option>
                <option value="verified">Verified only</option>
                <option value="draft">Drafts</option>
              </select>
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-gray-500">
                <LoaderCircle size={18} className="animate-spin" /> Loading reports...
              </div>
            ) : reports.length === 0 ? (
              <div className="px-5 py-16 text-center text-sm text-gray-500">No reports match your filter.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-gray-50 text-[11px] font-semibold tracking-wide text-gray-500">
                    <tr>
                      <th className="px-5 py-3">REPORT</th>
                      <th className="px-5 py-3">DATE</th>
                      <th className="px-5 py-3">IDS</th>
                      <th className="px-5 py-3">STATUS</th>
                      <th className="px-5 py-3 text-right">EXPORT</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((report) => (
                      <tr key={report._id} className="border-t border-gray-100 hover:bg-gray-50/70">
                        <td className="px-5 py-3.5 font-semibold text-gray-800">{report.title}{report.clientName && <span className="mt-1 block text-xs font-normal text-gray-500">{report.clientName}</span>}</td>
                        <td className="px-5 py-3.5 text-gray-600">{report.reportDate}</td>
                        <td className="px-5 py-3.5 text-gray-600">{report.numberOfIDs}</td>
                        <td className="px-5 py-3.5">
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                              report.verificationStatus === "verified"
                                ? "bg-blue-50 text-blue-700"
                                : report.status === "finalized"
                                  ? "bg-green-50 text-green-700"
                                  : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {report.verificationStatus === "verified"
                              ? "Verified"
                              : report.status === "finalized"
                                ? "Finalized"
                                : "Draft"}
                          </span>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={Boolean(exporting)}
                              onClick={() => void download(report._id, "xlsx")}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-800 hover:bg-green-100 disabled:opacity-50"
                            >
                              {exporting === `${report._id}:xlsx` ? (
                                <LoaderCircle size={14} className="animate-spin" />
                              ) : (
                                <FileSpreadsheet size={14} />
                              )}
                              Excel
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(exporting)}
                              onClick={() => void download(report._id, "jpg")}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-800 hover:bg-orange-100 disabled:opacity-50"
                            >
                              {exporting === `${report._id}:jpg` ? (
                                <LoaderCircle size={14} className="animate-spin" />
                              ) : (
                                <FileText size={14} />
                              )}
                              JPG
                            </button>
                            <button type="button" disabled={Boolean(exporting)} onClick={() => void previewJpg(report._id)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Eye size={14} />Preview</button>
                            {report.pdfFileName?.endsWith(".jpg") && <button type="button" onClick={() => void downloadSavedJpg(report._id).then(() => toast("success", "Saved JPG downloaded.")).catch((reason: unknown) => { const message = reason instanceof Error ? reason.message : "Could not download saved JPG."; setError(message); toast("error", message); })} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"><Download size={14} />Saved JPG</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </main>
      {jpgPreview && <div role="dialog" aria-modal="true" aria-label="JPG statement preview" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6"><div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"><div className="flex items-center justify-between border-b border-slate-200 px-4 py-3"><div><h2 className="font-semibold text-slate-900">Statement preview</h2><p className="text-xs text-slate-500">{jpgPreview.fileName}</p></div><button type="button" onClick={() => { URL.revokeObjectURL(jpgPreview.url); setJpgPreview(null); }} aria-label="Close JPG preview" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button></div><div className="min-h-0 flex-1 overflow-auto bg-slate-100"><img alt="Client settlement statement" src={jpgPreview.url} className="w-full h-auto" /></div><div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-3"><button type="button" disabled={savingJpg} onClick={() => void savePreviewJpg()} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">{savingJpg ? "Saving JPG..." : "Save JPG with report"}</button><a href={jpgPreview.url} download={jpgPreview.fileName} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Download JPG</a></div></div></div>}
    </div>
  );
}
