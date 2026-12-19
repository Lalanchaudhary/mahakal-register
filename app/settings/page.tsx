"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, Bot, CheckCircle2, Database, RotateCcw, ShieldCheck, SlidersHorizontal, Upload } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";
import { DEFAULT_TABLE_COORDINATES, isLegacyDefaultTableCoordinates, type NormalizedColumnCoordinates } from "@/lib/ocr-parser";
import { validateTableCoordinates } from "@/lib/table-layout";

export default function SettingsPage() {
  const toast = useToast();
  const [business, setBusiness] = useState({ businessName: "ID Hisab Manager", logoDataUrl: "", address: "", contactDetails: "", defaultReportTitle: "Daily ID Settlement" });
  const [coords, setCoords] = useState<NormalizedColumnCoordinates>(DEFAULT_TABLE_COORDINATES);
  const [dbStatus, setDbStatus] = useState<{ checking: boolean; connected: boolean; message: string }>({
    checking: true,
    connected: false,
    message: "Checking MongoDB Atlas...",
  });
  const [visionStatus, setVisionStatus] = useState<{ configured: boolean; provider: string; model: string | null }>({
    configured: false,
    provider: "none",
    model: null,
  });
  const [savedMsg, setSavedMsg] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = localStorage.getItem("id-hisab-table-coordinates");
        if (stored) {
          const parsed = JSON.parse(stored) as NormalizedColumnCoordinates;
          if (validateTableCoordinates(parsed)) {
            const coordinates = isLegacyDefaultTableCoordinates(parsed) ? DEFAULT_TABLE_COORDINATES : parsed;
            if (coordinates !== parsed) localStorage.setItem("id-hisab-table-coordinates", JSON.stringify(coordinates));
            setCoords(coordinates);
          }
        }
      } catch {
        /* ignore invalid stored JSON */
      }

      void fetch("/api/db-test", { cache: "no-store" })
        .then(async (res) => {
          const result = (await res.json()) as { success: boolean; connected?: boolean; message?: string };
          setDbStatus({
            checking: false,
            connected: Boolean(res.ok && result.success && result.connected),
            message: result.message || (res.ok ? "Connected" : "Connection error"),
          });
        })
        .catch(() => {
          setDbStatus({ checking: false, connected: false, message: "Could not reach database check endpoint." });
        });

      void fetch("/api/business-settings", { cache: "no-store" })
        .then(async (response) => {
          const result = await response.json() as { success: boolean; data?: typeof business };
          if (response.ok && result.success && result.data) setBusiness((current) => ({ ...current, ...result.data }));
        })
        .catch(() => { /* Business settings can be entered once the database is available. */ });

      void fetch("/api/ocr/vision", { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) return;
          const result = (await res.json()) as {
            success: boolean;
            data?: { configured: boolean; provider: string; model: string | null };
          };
          if (result.success && result.data) setVisionStatus(result.data);
        })
        .catch(() => {
          /* ignore */
        });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function saveBusinessSettings() {
    setSavedMsg("");
    try {
      const response = await fetch("/api/business-settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(business) });
      const result = await response.json() as { success: boolean; message?: string; data?: typeof business };
      if (!response.ok || !result.success) throw new Error(result.message || "Could not save business settings.");
      if (result.data) setBusiness({ ...business, ...result.data });
      setSavedMsg("Business details saved.");
      toast("success", "Business details saved.");
    } catch (error) {
      setSavedMsg(error instanceof Error ? error.message : "Could not save business settings.");
      toast("error", error instanceof Error ? error.message : "Could not save business settings.");
    }
  }

  async function readLogo(file?: File) {
    if (!file) return;
    if (!(file.type === "image/png" || file.type === "image/jpeg") || file.size > 1_000_000) {
      setSavedMsg("Choose a PNG or JPEG logo under 1 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setBusiness((current) => ({ ...current, logoDataUrl: String(reader.result) }));
    reader.readAsDataURL(file);
  }

  function updateEdge(col: "username" | "clientPL", edge: "left" | "right", percent: number) {
    const next: NormalizedColumnCoordinates = {
      ...coords,
      [col]: { ...coords[col], [edge]: percent / 100 },
    };
    if (!validateTableCoordinates(next)) return;
    setCoords(next);
    localStorage.setItem("id-hisab-table-coordinates", JSON.stringify(next));
    setSavedMsg("Saved normalized layout coordinates.");
    toast("success", "Table layout saved.");
  }

  function resetLayout() {
    setCoords(DEFAULT_TABLE_COORDINATES);
    localStorage.setItem("id-hisab-table-coordinates", JSON.stringify(DEFAULT_TABLE_COORDINATES));
    setSavedMsg("Reset normalized layout to defaults.");
    toast("success", "Table layout reset.");
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 md:px-8">
          <div>
            <p className="text-xs font-medium text-gray-400">WORKSPACE / CONFIGURATION</p>
            <h1 className="mt-1 text-lg font-bold text-gray-900">System Settings</h1>
          </div>
          <Link href="/upload" className="hidden text-sm font-semibold text-blue-600 hover:text-blue-700 sm:block">
            Screenshot Upload
          </Link>
        </header>

        <div className="mx-auto max-w-[1100px] p-4 sm:p-6 lg:p-8">
          <div className="mb-6">
            <Link href="/" className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-blue-600">
              <ArrowLeft size={13} /> Dashboard
            </Link>
            <h2 className="text-2xl font-bold text-gray-900">OCR, Vision &amp; System Status</h2>
            <p className="mt-1 text-sm text-gray-500">
              Configure resolution-independent OCR layout defaults and inspect server integrations. API keys remain server-only.
            </p>
          </div>

          {savedMsg && (
            <div className={`mb-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${/could not|choose/i.test(savedMsg) ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}>
              <CheckCircle2 size={16} /> {savedMsg}
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-2">
            <section className="dashboard-card p-5">
              <div className="mb-3 flex items-center gap-2">
                <Database size={18} className="text-blue-600" />
                <h3 className="font-bold text-gray-900">MongoDB Atlas</h3>
              </div>
              <p className={`text-sm font-semibold ${dbStatus.connected ? "text-green-700" : "text-amber-700"}`}>
                {dbStatus.checking ? "Checking..." : dbStatus.connected ? "Connected" : "Unavailable"}
              </p>
              <p className="mt-1 text-xs text-gray-500">{dbStatus.message}</p>
            </section>

            <section className="dashboard-card p-5">
              <div className="mb-3 flex items-center gap-2">
                <Bot size={18} className="text-indigo-600" />
                <h3 className="font-bold text-gray-900">AI Vision Fallback</h3>
              </div>
              <p className={`text-sm font-semibold ${visionStatus.configured ? "text-indigo-700" : "text-gray-700"}`}>
                {visionStatus.configured
                  ? `Enabled (${visionStatus.provider}${visionStatus.model ? ` · ${visionStatus.model}` : ""})`
                  : "Disabled (Local Tesseract OCR active)"}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Controlled strictly via server environment variables (`OCR_VISION_PROVIDER`, `OCR_VISION_API_KEY`).
              </p>
            </section>
          </div>

          <section className="dashboard-card mt-5 p-5">
            <div className="mb-4"><h3 className="font-bold text-gray-900">Business details for statements</h3><p className="mt-1 text-xs text-gray-500">These details appear on client-facing PDF statements.</p></div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="text-xs font-semibold text-gray-600">Business name<input maxLength={150} value={business.businessName} onChange={(event) => setBusiness({ ...business, businessName: event.target.value })} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-800" /></label>
              <label className="text-xs font-semibold text-gray-600">Default report title<input maxLength={150} value={business.defaultReportTitle} onChange={(event) => setBusiness({ ...business, defaultReportTitle: event.target.value })} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-800" /></label>
              <label className="text-xs font-semibold text-gray-600">Address (optional)<textarea maxLength={500} rows={2} value={business.address} onChange={(event) => setBusiness({ ...business, address: event.target.value })} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-normal text-gray-800" /></label>
              <label className="text-xs font-semibold text-gray-600">Contact details (optional)<input maxLength={200} value={business.contactDetails} onChange={(event) => setBusiness({ ...business, contactDetails: event.target.value })} className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-medium text-gray-800" /></label>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {business.logoDataUrl && <Image src={business.logoDataUrl} alt="Business logo preview" width={144} height={48} unoptimized className="h-12 w-auto max-w-36 rounded border border-gray-200 object-contain p-1" />}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"><Upload size={15} />Upload logo<input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(event) => void readLogo(event.target.files?.[0])} /></label>
              {business.logoDataUrl && <button type="button" onClick={() => setBusiness({ ...business, logoDataUrl: "" })} className="text-xs font-semibold text-red-600">Remove logo</button>}
              <button type="button" onClick={() => void saveBusinessSettings()} className="ml-auto rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Save business details</button>
            </div>
          </section>

          <section className="dashboard-card mt-5 p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal size={18} className="text-blue-600" />
                <h3 className="font-bold text-gray-900">Normalized OCR Column Coordinates</h3>
              </div>
              <button
                type="button"
                onClick={resetLayout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50"
              >
                <RotateCcw size={13} /> Reset defaults
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  { key: "username", label: "User Name column (%)" },
                  { key: "clientPL", label: "Client (P/L) column (%)" },
                ] as const
              ).map((col) => (
                <div key={col.key} className="rounded-xl border border-gray-200 p-4">
                  <p className="mb-2 text-xs font-bold text-gray-700">{col.label}</p>
                  <div className="flex gap-4">
                    {(["left", "right"] as const).map((edge) => (
                      <label key={edge} className="text-xs text-gray-600">
                        {edge}
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={(coords[col.key][edge] * 100).toFixed(1)}
                          onChange={(e) => updateEdge(col.key, edge, Number(e.target.value))}
                          className="mt-1 block w-24 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-800"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="dashboard-card mt-5 p-5">
            <div className="flex items-start gap-2.5">
              <ShieldCheck size={18} className="mt-0.5 text-blue-600" />
              <div className="text-xs leading-6 text-gray-600">
                <p className="font-bold text-gray-800">Locked Financial Calculation Rules</p>
                <p>Commission is fixed at <strong>7%</strong>. Only <strong>Client (P/L)</strong> is used for financial amounts.</p>
                <p>AFTER % = Client P/L × ID % · COMM. AMT = |AFTER %| × 7% · Positive SET. AMT = AFTER % − COMM. AMT · Negative SET. AMT = AFTER % + COMM. AMT.</p>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
