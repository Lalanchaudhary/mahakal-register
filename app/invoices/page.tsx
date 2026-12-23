"use client";

import { downloadInvoiceJpg } from "@/lib/invoice-pdf";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { TrendingUp, TrendingDown, Percent, Wallet, AlertCircle, CalendarDays, Download, LoaderCircle, Pencil, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import StatCard from "@/components/StatCard";
import { invoiceTotals } from "@/lib/invoice-totals";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";

type Invoice = ReturnType<typeof invoiceTotals> & {
  _id: string;
  title: string;
  clientName?: string;
  reportDate: string;
  numberOfIDs: number;
  pdfFileName?: string;
  ledgerTransactionId?: string;
};

function displayDate(value: string) {
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}-${month}-${year}` : value;
}

export default function InvoicesPage() {
  const toast = useToast();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");

  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetch("/api/reports?view=invoices", { signal, cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { success: boolean; data?: Invoice[]; message?: string };
        if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || "Could not load invoices.");
        if (!signal.aborted) setInvoices(result.data);
      })
      .catch((reason) => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load invoices.");
      })
      .finally(() => {
        if (!signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refresh]);

  const datedInvoices = useMemo(() => dateFilter
    ? invoices.filter((invoice) => invoice.reportDate === dateFilter)
    : invoices, [invoices, dateFilter]);
  const totals = useMemo(() => invoiceTotals(datedInvoices), [datedInvoices]);
  const amount = (value: string) => loading ? "\u2014" : "\u20b9" + value;
  const filteredInvoices = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return datedInvoices.filter((invoice) => {
      const matchesName = !query || `${invoice.title} ${invoice.clientName ?? ""}`.toLocaleLowerCase().includes(query);
      return matchesName;
    });
  }, [datedInvoices, search]);

  async function downloadJpg(invoice: Invoice) {
    setDownloading(invoice._id);
    setError("");
    try {
      if (!invoice.pdfFileName?.endsWith(".jpg")) {
        await downloadInvoiceJpg(invoice._id);
        toast("success", "Invoice JPG regenerated.");
        setRefresh(n => n + 1);
        return;
      }
      const response = await fetch(`/api/reports/${invoice._id}/pdf`, { cache: "no-store" });
      if (!response.ok) {
        const result = await response.json() as { message?: string };
        throw new Error(result.message || "Could not download this invoice JPG.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = invoice.pdfFileName || `${invoice.clientName || "invoice"}-${invoice.reportDate}.jpg`;
      link.click();
      URL.revokeObjectURL(url);
      toast("success", "Invoice JPG downloaded.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not download this invoice JPG.");
      toast("error", reason instanceof Error ? reason.message : "Could not download this invoice JPG.");
    } finally {
      setDownloading(null);
    }
  }

  async function deleteInvoice(invoice: Invoice) {
    if (!window.confirm(`Delete “${invoice.title}”${invoice.clientName ? ` for ${invoice.clientName}` : ""}? This also removes its saved JPG.${invoice.ledgerTransactionId ? " The linked settlement will be removed from both party ledgers." : ""}`)) return;
    setDeleting(invoice._id);
    setError("");
    try {
      const response = await fetch(`/api/reports/${invoice._id}`, { method: "DELETE" });
      const result = await response.json() as { success: boolean; message?: string };
      if (!response.ok || !result.success) throw new Error(result.message || "Could not delete this invoice.");
      setInvoices((current) => current.filter((item) => item._id !== invoice._id));
      toast("success", "Invoice deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete this invoice.");
      toast("error", reason instanceof Error ? reason.message : "Could not delete this invoice.");
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 sm:pl-16 md:px-8">
          <div><p className="text-xs font-medium text-gray-400">WORKSPACE / INVOICES</p><h1 className="mt-1 text-lg font-bold text-gray-900">Invoices</h1></div>
          <Link href="/upload" className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800"><Plus size={16} />New invoice</Link>
        </header>
        <div className="mx-auto max-w-[1300px] p-4 sm:p-6 lg:p-8">
          <section aria-label="Invoice summary" className="mb-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div aria-live="polite">
                <h2 className="text-lg font-bold text-slate-900">Total invoices: {loading ? "\u2014" : datedInvoices.length}</h2>
                <p className="text-sm text-slate-500">{dateFilter ? displayDate(dateFilter) : "All dates"}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="relative flex items-center gap-2 text-xs font-semibold text-slate-600">
                <CalendarDays size={16} className="text-slate-400" />
                <span>Date</span>
                <input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} aria-label="Filter invoices by date" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-blue-400" />
              </label>
                {dateFilter && <button type="button" onClick={() => setDateFilter("")} className="text-sm font-semibold text-blue-700">All dates</button>}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard title="Positive Amount" value={amount(totals.clientPLPositive)} description="Client P/L (+)" icon={TrendingUp} iconColor="text-green-600" iconBg="bg-green-50" />
              <StatCard title="Negative Amount" value={amount(totals.clientPLNegative)} description="Client P/L (-)" icon={TrendingDown} iconColor="text-red-600" iconBg="bg-red-50" />
              <StatCard title="Total Commission" value={amount(totals.commissionAmount)} description="Across all invoice rows" icon={Percent} iconColor="text-purple-600" iconBg="bg-purple-50" />
              <StatCard title="Total Settlement" value={amount(totals.settlementAmount)} description="Net settlement" icon={Wallet} iconColor="text-blue-600" iconBg="bg-blue-50" />
            </div>
          </section>
          <section className="dashboard-card overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50/60 p-4 sm:flex-row sm:items-center">
              <h2 className="mr-auto font-bold text-slate-900">Saved invoices</h2>
              <label className="relative block flex-1 sm:max-w-md">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search invoice name..." aria-label="Search invoice name" className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-blue-400" />
              </label>
              {(search || dateFilter) && <button type="button" onClick={() => { setSearch(""); setDateFilter(""); }} className="rounded-lg px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50">Clear filters</button>}
            </div>
            {error && <div role="alert" className="m-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><AlertCircle size={16} />{error}<button className="ml-auto" onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div>}
            {loading ? <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><LoaderCircle size={18} className="animate-spin" />Loading invoices...</div> : invoices.length === 0 ? <div className="px-5 py-16 text-center text-sm text-slate-500">No invoices saved yet. <Link href="/upload" className="font-semibold text-blue-700">Create your first invoice</Link>.</div> : filteredInvoices.length === 0 ? <div className="px-5 py-16 text-center text-sm text-slate-500">No invoices match these filters.</div> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-slate-50 text-[10px] font-bold tracking-wide text-slate-500"><tr><th className="px-5 py-3">NAME / INVOICE</th><th className="px-5 py-3">DATE</th><th className="px-5 py-3">IDS</th><th className="px-5 py-3 text-right">OPERATIONS</th></tr></thead><tbody>{filteredInvoices.map((invoice) => <tr key={invoice._id} className="border-t border-slate-100 hover:bg-slate-50/60"><td className="px-5 py-4"><p className="font-semibold text-slate-900">{invoice.title}</p><p className="mt-1 text-xs text-slate-500">{invoice.clientName || ""}</p></td><td className="px-5 py-4 text-slate-700">{displayDate(invoice.reportDate)}</td><td className="px-5 py-4 text-slate-700">{invoice.numberOfIDs}</td><td className="px-5 py-4"><div className="flex justify-end gap-2"><Link href={`/daily-hisab?report=${encodeURIComponent(invoice._id)}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Pencil size={14} />Edit</Link><button type="button" onClick={() => void downloadJpg(invoice)} disabled={downloading === invoice._id || deleting === invoice._id} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{downloading === invoice._id ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}{invoice.pdfFileName?.endsWith(".jpg") ? "Download JPG" : "Generate JPG"}</button><button type="button" onClick={() => void deleteInvoice(invoice)} disabled={deleting === invoice._id || downloading === invoice._id} aria-label={`Delete ${invoice.title}`} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50">{deleting === invoice._id ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />}Delete</button></div></td></tr>)}</tbody></table></div>
            )}
            {!loading && <div className="flex justify-end border-t border-slate-100 p-3"><button type="button" onClick={() => { setLoading(true); setError(""); setRefresh((value) => value + 1); }} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"><RefreshCw size={13} />Refresh</button></div>}
          </section>
        </div>
      </main>
    </div>
  );
}
