"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { Search, Plus, Pencil, Trash2, Users, X, LoaderCircle, CircleAlert, CheckCircle2 } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";

type IDRecord = {
  _id: string;
  idName: string;
  percentage: number;
  commission: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

type ApiResult = { success: boolean; data?: IDRecord[] | IDRecord; message?: string };

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value));
}

export default function IDMasterPage() {
  const toast = useToast();
  const [ids, setIds] = useState<IDRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<IDRecord | null>(null);
  const [idName, setIdName] = useState("");
  const [percentage, setPercentage] = useState("0");
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const loadIDs = useCallback(async (query = "") => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(`/api/ids${query ? `?search=${encodeURIComponent(query)}` : ""}`, { cache: "no-store" });
      const result = (await response.json()) as ApiResult;
      if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error(result.message || "Could not load IDs");
      setIds(result.data);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load IDs");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadIDs(search.trim()); }, 250);
    return () => window.clearTimeout(timer);
  }, [search, loadIDs]);

  const activeCount = useMemo(() => ids.filter((item) => item.isActive).length, [ids]);
  const openCreate = () => { setEditing(null); setIdName(""); setPercentage("0"); setIsActive(true); setDialogOpen(true); };
  const openEdit = (item: IDRecord) => { setEditing(item); setIdName(item.idName); setPercentage(String(item.percentage)); setIsActive(item.isActive); setDialogOpen(true); };

  async function saveID(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const numericPercentage = Number(percentage);
    if (!idName.trim() || !Number.isFinite(numericPercentage) || numericPercentage < 0 || numericPercentage > 100) {
      setFeedback({ type: "error", message: "Enter a username and percentage from 0 to 100." });
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(editing ? `/api/ids/${editing._id}` : "/api/ids", {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idName, percentage: numericPercentage, isActive }),
      });
      const result = (await response.json()) as ApiResult;
      if (!response.ok || !result.success) throw new Error(result.message || "Could not save ID");
      setDialogOpen(false);
      setFeedback({ type: "success", message: editing ? "ID updated successfully." : "ID added successfully." });
      toast("success", editing ? "ID updated successfully." : "ID added successfully.");
      await loadIDs(search.trim());
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "Could not save ID." });
      toast("error", error instanceof Error ? error.message : "Could not save ID.");
    } finally { setSaving(false); }
  }

  async function deleteID(item: IDRecord) {
    if (!window.confirm(`Delete ${item.idName}? This action cannot be undone.`)) return;
    try {
      const response = await fetch(`/api/ids/${item._id}`, { method: "DELETE" });
      const result = (await response.json()) as ApiResult;
      if (!response.ok || !result.success) throw new Error(result.message || "Could not delete ID");
      setFeedback({ type: "success", message: `${item.idName} was deleted.` });
      toast("success", `${item.idName} was deleted.`);
      await loadIDs(search.trim());
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "Could not delete ID." });
      toast("error", error instanceof Error ? error.message : "Could not delete ID.");
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 md:px-8">
          <div><p className="text-xs font-medium text-gray-400">WORKSPACE / ID MANAGEMENT</p><h1 className="mt-1 text-lg font-bold text-gray-900">ID Master</h1></div>
          <Link href="/" className="text-sm font-semibold text-blue-600 hover:text-blue-700">Dashboard</Link>
        </header>

        <div className="p-4 sm:p-6 lg:p-8">
          <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div><h2 className="text-2xl font-bold tracking-tight text-gray-900">Manage IDs</h2><p className="mt-1 text-sm text-gray-500">Manage usernames, percentage rates and account status.</p></div>
            <button onClick={openCreate} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700"><Plus size={18} />Add new ID</button>
          </div>

          {feedback && <div role="status" className={`mb-5 flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${feedback.type === "success" ? "border-green-200 bg-green-50 text-green-800" : "border-red-200 bg-red-50 text-red-800"}`}>
            <span className="flex items-center gap-2">{feedback.type === "success" ? <CheckCircle2 size={17} /> : <CircleAlert size={17} />}{feedback.message}</span><button aria-label="Dismiss notification" onClick={() => setFeedback(null)}><X size={16} /></button>
          </div>}

          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="dashboard-card flex items-center gap-4 p-5"><div className="rounded-xl bg-blue-50 p-3 text-blue-600"><Users size={22} /></div><div><p className="text-sm text-gray-500">IDs shown</p><p className="text-2xl font-bold text-gray-900">{loading ? "—" : ids.length}</p></div></div>
            <div className="dashboard-card p-5"><p className="text-sm text-gray-500">Active IDs shown</p><p className="mt-2 text-2xl font-bold text-gray-900">{loading ? "—" : activeCount}</p></div>
            <div className="dashboard-card p-5"><p className="text-sm text-gray-500">Fixed commission</p><p className="mt-2 text-2xl font-bold text-gray-900">7%</p></div>
          </div>

          <section className="dashboard-card overflow-hidden">
            <div className="flex flex-col gap-4 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div><h3 className="font-bold text-gray-900">All IDs</h3><p className="mt-1 text-xs text-gray-500">Search and update your registered usernames.</p></div>
              <label className="relative block w-full sm:max-w-xs"><Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search username..." className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></label>
            </div>
            {loadError ? <div className="flex flex-col items-center px-6 py-14 text-center"><CircleAlert size={28} className="text-red-500" /><p className="mt-3 font-semibold text-gray-800">Unable to load IDs</p><p className="mt-1 text-sm text-gray-500">{loadError}</p><button onClick={() => void loadIDs(search.trim())} className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Try again</button></div>
              : loading ? <div className="flex items-center justify-center gap-2 px-6 py-16 text-sm text-gray-500"><LoaderCircle size={18} className="animate-spin" />Loading IDs...</div>
              : ids.length === 0 ? <div className="px-6 py-16 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-500"><Users size={22} /></div><p className="mt-4 font-semibold text-gray-800">{search ? "No matching IDs" : "No IDs yet"}</p><p className="mt-1 text-sm text-gray-500">{search ? "Try another username." : "Add your first ID to get started."}</p>{!search && <button onClick={openCreate} className="mt-4 text-sm font-semibold text-blue-600">Add your first ID</button>}</div>
              : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-gray-50 text-[11px] font-semibold tracking-wide text-gray-500"><tr><th className="px-5 py-3.5">USERNAME</th><th className="px-5 py-3.5">PERCENTAGE</th><th className="px-5 py-3.5">COMMISSION</th><th className="px-5 py-3.5">STATUS</th><th className="px-5 py-3.5">CREATED</th><th className="px-5 py-3.5">LAST UPDATED</th><th className="px-5 py-3.5 text-right">ACTIONS</th></tr></thead><tbody>{ids.map((item) => <tr key={item._id} className="border-t border-gray-100 hover:bg-gray-50/70"><td className="px-5 py-4 font-semibold text-gray-900">{item.idName}</td><td className="px-5 py-4 text-gray-700">{item.percentage}%</td><td className="px-5 py-4 text-gray-700">7%</td><td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${item.isActive ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-600"}`}>{item.isActive ? "Active" : "Inactive"}</span></td><td className="px-5 py-4 text-gray-500">{formatDate(item.createdAt)}</td><td className="px-5 py-4 text-gray-500">{formatDate(item.updatedAt)}</td><td className="px-5 py-4"><div className="flex justify-end gap-1"><button title={`Edit ${item.idName}`} onClick={() => openEdit(item)} className="rounded-lg p-2 text-gray-500 hover:bg-blue-50 hover:text-blue-600"><Pencil size={16} /></button><button title={`Delete ${item.idName}`} onClick={() => void deleteID(item)} className="rounded-lg p-2 text-gray-500 hover:bg-red-50 hover:text-red-600"><Trash2 size={16} /></button></div></td></tr>)}</tbody></table></div>}
          </section>
          <footer className="py-6 text-center text-xs text-gray-400">ID Hisab Manager · ID Master</footer>
        </div>
      </main>

      {dialogOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDialogOpen(false); }}>
        <div role="dialog" aria-modal="true" aria-labelledby="id-form-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
          <div className="mb-5 flex items-start justify-between"><div><h2 id="id-form-title" className="text-lg font-bold text-gray-900">{editing ? "Edit ID" : "Add new ID"}</h2><p className="mt-1 text-sm text-gray-500">Set username and percentage details.</p></div><button disabled={saving} onClick={() => setDialogOpen(false)} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100" aria-label="Close"><X size={19} /></button></div>
          <form onSubmit={saveID} className="space-y-4"><label className="block text-sm font-medium text-gray-700">Username<input autoFocus required maxLength={80} value={idName} onChange={(event) => setIdName(event.target.value)} placeholder="Enter username" className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /></label>
            <label className="block text-sm font-medium text-gray-700">Percentage (%)<input required type="number" min="0" max="100" step="0.01" value={percentage} onChange={(event) => setPercentage(event.target.value)} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 outline-none focus:border-blue-400 focus:ring-3 focus:ring-blue-100" /><span className="mt-1 block text-xs text-gray-400">Must be between 0 and 100.</span></label>
            <div className="rounded-lg bg-gray-50 px-3 py-2.5 text-sm text-gray-600">Commission <span className="float-right font-semibold text-gray-900">7% (fixed)</span></div>
            <label className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-3 text-sm"><span><span className="block font-medium text-gray-800">Account status</span><span className="text-xs text-gray-500">{isActive ? "Active IDs are available for use." : "Inactive IDs are hidden from active workflows."}</span></span><input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} className="h-4 w-4 accent-blue-600" /></label>
            <div className="flex justify-end gap-3 pt-2"><button type="button" disabled={saving} onClick={() => setDialogOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50">Cancel</button><button disabled={saving} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{saving && <LoaderCircle size={16} className="animate-spin" />}{saving ? "Saving..." : editing ? "Save changes" : "Add ID"}</button></div>
          </form>
        </div>
      </div>}
    </div>
  );
}
