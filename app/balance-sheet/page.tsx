"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, Printer, Scale } from "lucide-react";
import Sidebar from "@/components/Sidebar";
import NavigationToggle from "@/components/NavigationToggle";
import { usePageKeys } from "@/components/WorkspaceKeys";
import { useToast } from "@/components/ToastProvider";
import type { BalanceSheet } from "@/lib/balance-sheet-api";
import { accountLabel, reportRows, type Account } from "@/lib/balance-report";
import { money } from "@/lib/ledger";
import styles from "./sheet.module.css";

function Clock() {
  const [time, setTime] = useState("");
  useEffect(() => {
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", timeStyle: "medium" });
    const tick = () => setTime(clock.format(new Date()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  return <time className="text-xs text-slate-500">{time} IST</time>;
}

function Report({ data, zeros, back }: { data: BalanceSheet; zeros: boolean; back: string }) {
  const { pairs, zero } = reportRows(data, zeros);
  const s = data.summary;
  const balanced = s.difference === "0";
  function party(a: Account) {
    const query = new URLSearchParams({ focus: "1", admin: a.ownerId, party: a.id, sheet: back });
    return <Link prefetch={false} className="font-semibold hover:text-blue-700 hover:underline" href={"/settling-entry?" + query}>
      {accountLabel(a, data.all)}
    </Link>;
  }
  return <>
    <div className="hidden print:block"><h1 className="text-lg font-bold">{data.business} &middot; Balance Sheet</h1>
      As of {data.asOfDate} &middot; {data.workspace} &middot; INR
    </div>
    <div className={styles.grid}>
      <table>
        <colgroup><col /><col className={styles.amount} /><col /><col className={styles.amount} /></colgroup>
        <thead>
          <tr><th colSpan={2}>CREDIT <span>({s.counts.credit})</span></th><th colSpan={2}>DEBIT <span>({s.counts.debit})</span></th></tr>
          <tr><th>Party Name</th><th>Balance</th><th>Party Name</th><th>Balance</th></tr>
        </thead>
        <tbody>
          {pairs.map(([c,d]) => <tr key={c?.id ?? d.id}>
            <td>{c && party(c)}</td><td className="text-emerald-700">{c && money(c.balance)}</td>
            <td>{d && party(d)}</td><td className="text-red-700">{d && money(d.balance)}</td>
          </tr>)}
          {!pairs.length && <tr><td colSpan={4}>No outstanding balances as of {data.asOfDate}.</td></tr>}
          {!!zero.length && <tr><th colSpan={4}>Zero balance accounts ({zero.length})</th></tr>}
          {zero.map(a => <tr key={a.id}><td colSpan={3}>{party(a)}</td><td>0.00</td></tr>)}
        </tbody>
      </table>
    </div>
    <div className={styles.totals}>
      <div>Total credit balance <strong className="text-emerald-700">{money(s.credit)}</strong></div>
      <div>Total debit balance <strong className="text-red-700">{money(s.debit)}</strong></div>
    </div>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-200 px-3 py-2 text-xs">
      <span>Total party accounts <b>{s.total}</b></span><span>Zero balance <b>{s.counts.zero}</b></span>
      <span className="ml-auto">Balance difference <b>{money(s.difference)}</b></span>
      <strong role="status" className={balanced ? "text-emerald-700" : "text-red-700"}>{balanced ? "Balanced" : "Balance mismatch detected"}</strong>
    </div>
  </>;
}

function Sheet() {
  const params = useSearchParams();
  const focused = params.get("focus") === "1";
  const admin = params.get("admin") || "";
  const date = params.get("asOfDate") || "";
  const zeros = params.get("zeros") === "1";
  const toast = useToast();
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: BalanceSheet; error?: string }>();
  const query = new URLSearchParams();
  if (admin) query.set("admin", admin);
  if (date) query.set("asOfDate", date);
  const key = query.toString();
  const current = result?.key === key ? result : undefined;
  const data = current?.data;
  usePageKeys({ admin });
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/balance-sheet?" + key, { cache: "no-store", signal: abort.signal }).then(async response => {
      const json = await response.json();
      if (!response.ok || !json.success) throw new Error(json.message || "Could not load balance sheet");
      if (!abort.signal.aborted) setResult({ key, data: json.data });
    }).catch(error => {
      if (!abort.signal.aborted) setResult({ key, error: error.message });
    });
    return () => abort.abort();
  }, [key, retry]);

  function filter(field: string, value: string) {
    const url = new URL(location.href);
    if (value) url.searchParams.set(field, value);
    else url.searchParams.delete(field);
    history.replaceState(null, "", url);
  }
  async function download() {
    if (!data) return;
    try {
      const { balancePdf } = await import("@/lib/balance-pdf");
      balancePdf(data, zeros).save("balance-sheet-" + data.asOfDate + ".pdf");
    } catch { toast("error", "Could not create PDF. Try printing the report instead."); }
  }
  const back = new URLSearchParams(params.toString());
  if (data) back.set("asOfDate", data.asOfDate);
  const options = result?.data;
  return <div className="bg-[#f6f7fb] text-sm text-slate-800">
    <div hidden={focused} className="print:hidden"><Sidebar /></div>
    <main className={styles.sheet + (focused ? "" : " md:ml-[250px]")}>
      <div className={styles.toolbar + (focused ? "" : " max-md:pl-16! min-h-[76px]")}>
        <NavigationToggle focused={focused} />
        <h1 className="flex items-center gap-2 text-lg font-bold"><Scale size={19} />Balance Sheet</h1>
        <Clock />
        <label>As of Date <input type="date" value={date || data?.asOfDate || ""} onChange={e => filter("asOfDate", e.target.value)} /></label>
        {options?.superAdmin ? <select aria-label="Admin workspace" value={admin} onChange={e => filter("admin", e.target.value)}>
          <option value="">All Admins</option>
          {options.admins.map(a => <option key={a.id} value={a.id}>{a.name}{a.id === options.self ? " (You)" : ""}</option>)}
        </select> : <b>{data?.workspace}</b>}
        <button disabled={!data} className="ml-auto" onClick={() => window.print()}><Printer size={15} />Print</button>
        <button disabled={!data} className="bg-blue-700 text-white" onClick={download}><Download size={15} />Download PDF</button>
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-y border-slate-200 bg-slate-50 px-3 py-2 text-xs print:hidden">
        <span>{data?.business} &middot; Amounts in INR</span>
        <label className="flex items-center gap-2"><input type="checkbox" checked={zeros} onChange={e => filter("zeros", e.target.checked ? "1" : "")} />Show Zero Balance Accounts</label>
      </div>
      {current?.error ? <div role="alert" className="p-4">{current.error}
        <button className="ml-3 text-blue-700" onClick={() => { setResult(undefined); setRetry(n => n + 1); }}>Retry</button>
        <Link className="ml-3 text-blue-700" href="/balance-sheet">Reset filters</Link></div> :
        data ? <Report data={data} zeros={zeros} back={back.toString()} /> : <p className="p-4" role="status">Loading balance sheet...</p>}
    </main>
  </div>;
}

export default function Page() {
  return <Suspense fallback={<p>Loading balance sheet...</p>}><Sheet /></Suspense>;
}
