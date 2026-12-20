"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Scale, ArrowUpRight, BookOpen, CalendarDays, ChevronRight, FileText, Landmark, RefreshCw, TrendingDown,
  TrendingUp, Upload, UserCheck, UserPlus, Users, type LucideIcon } from "lucide-react";
import { Shortcut, usePageKeys } from "@/components/WorkspaceKeys";
import Sidebar from "@/components/Sidebar";
import { inr, ranges, type Dashboard } from "@/lib/dashboard";

const control = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 focus:outline-blue-600";
const link = "inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:underline";
const date = (day: string) => new Date(day).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const short = (day: string) => date(day).split(" ").slice(0,2).join(" ");
const actions = [
  { label: "Create Party Account", href: "/party-master", icon: UserPlus },
  { label: "Settling Entry", href: "/settling-entry", icon: BookOpen },
  { label: "Balance Sheet", href: "/balance-sheet", icon: Scale },
  { label: "Upload Screenshot", href: "/upload", icon: Upload },
  { label: "View Invoices", href: "/invoices", icon: FileText },
];

function Metric({ label, value, icon: Icon, href, tone = "text-slate-900" }: {
  label: string; value: string | number; icon: LucideIcon; href: string; tone?: string;
}) {
  return <Link href={href} className="dashboard-card group min-w-0 p-4 hover:border-blue-300">
    <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-slate-600">
      {label}<Icon size={17} className="shrink-0 text-slate-400 group-hover:text-blue-700" />
    </div>
    <p className={"mt-2 text-xl font-bold tracking-tight tabular-nums [overflow-wrap:anywhere] lg:text-2xl " + tone}>
      {typeof value === "number" ? value.toLocaleString("en-IN") : value}
    </p>
  </Link>;
}

function Table({ title, columns, children, empty, id }: {
  title: string; columns: string[]; children: ReactNode; empty: string | false; id?: string;
}) {
  return <section id={id} className="dashboard-card scroll-mt-4 overflow-hidden">
    <h2 className="px-5 py-4 font-bold">{title}</h2>
    {empty ? <p className="border-t border-slate-100 p-7 text-center text-sm text-slate-500">{empty}</p> :
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
        <thead className="bg-slate-50 text-xs text-slate-500"><tr>{columns.map(c => <th className="px-5 py-3" key={c}>{c}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 [&_td]:px-5 [&_td]:py-3 [&_tr:hover]:bg-blue-50/50">{children}</tbody>
      </table></div>}
  </section>;
}

function Activity({ data }: { data: Dashboard }) {
  const peak = Math.max(...data.chart.map(point => point.count), 1);
  const count = data.chart.reduce((sum, point) => sum + point.count, 0);
  const stride = Math.ceil(data.chart.length / 6);
  return <section className="dashboard-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">Transaction activity</h2>
      <span className="text-sm font-medium text-blue-700">{count.toLocaleString("en-IN")} transactions</span>
    </div>
    {count === 0 ? <p className="py-12 text-center text-sm text-slate-500">No transactions in this period.</p> :
      <div className="mt-5 flex gap-3 text-xs text-slate-500">
        <div className="flex h-36 flex-col justify-between text-right"><span>{peak}</span><span>0</span></div>
        <div className="min-w-0 flex-1">
          <div className="relative flex h-36 items-end justify-around border-y border-slate-100">
            <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-slate-200" />
            {data.chart.map((point, i) => {
              const text = date(point.start) + (point.end === point.start ? "" : " – " + date(point.end)) + " · " + point.count;
              return <div className="group relative flex h-full flex-1 items-end justify-center" key={point.start} tabIndex={0} aria-label={text}>
                <div className="w-[72%] max-w-14 rounded-t-sm bg-blue-600 group-hover:bg-blue-800"
                  style={{ height: point.count ? "max(3px, " + point.count / peak * 94 + "%)" : "0" }} />
                <span className={"pointer-events-none absolute top-0 z-10 hidden w-max max-w-48 rounded-md bg-slate-900 px-2 py-1 text-white group-hover:block group-focus:block " +
                  (i < data.chart.length / 2 ? "left-0" : "right-0")}>{text}</span>
              </div>;
            })}
          </div>
          <div className="relative mt-2 h-5 text-[10px] sm:text-xs">
            {data.chart.map((point, i) => i % stride === 0 && <span key={point.start}
              className="absolute -translate-x-1/2 whitespace-nowrap"
              style={{ left: "clamp(18px, " + ((i + 0.5) / data.chart.length * 100) + "%, 100% - 18px)" }}>{short(point.start)}</span>)}
          </div>
        </div>
      </div>}
  </section>;
}

function Overview({ data, admin, select }: { data: Dashboard; admin: string; select: (id: string) => void }) {
  const t = data.totals;
  const root = data.superAdmin;
  const query = admin ? "?admin=" + admin : "";
  const parties = "/party-master" + query, ledger = "/settling-entry" + query;
  return <>
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">Lifetime overview</h2>
        <span className="text-xs text-slate-500">Today · {date(data.today)} IST</span>
      </div>
      <div className={"grid grid-cols-2 gap-3 " + (root ? "xl:grid-cols-4" : "lg:grid-cols-3")}>
        {root && <Metric label="Total Admins" value={t.admins} icon={Users} href="#admins" />}
        <Metric label={root ? "Total Party Accounts" : "My Party Accounts"} value={t.accounts} icon={Landmark} href={parties} />
        <Metric label={root ? "Total Ledger Transactions" : "My Total Transactions"} value={t.transactions} icon={BookOpen} href={ledger} />
        <Metric label={root ? "Total Invoices" : "My Total Invoices"} value={t.invoices} icon={FileText} href={admin ? "#recent-invoices" : "/invoices"} />
        <Metric label="Total Positive Party Balances" value={inr(t.positive)} icon={TrendingUp} tone="text-emerald-700" href={"/balance-sheet" + query} />
        <Metric label="Total Negative Party Balances" value={inr(t.negative)} icon={TrendingDown} tone="text-red-700" href={"/balance-sheet" + query} />
        <Metric label="Today’s Transactions" value={t.today} icon={CalendarDays} href={ledger} />
        {root && <Metric label="Active Admins Today" value={t.active} icon={UserCheck} href="#admins" />}
      </div>
      {t.unassigned > 0 && <p className="mt-2 text-xs text-slate-500">{t.unassigned} invoices without an owner are included only in the system total.</p>}
      {root && <p className="mt-2 text-xs text-slate-500">Active admins created at least one entry today. Transaction counts use the ledger date.</p>}
      {!root && <p className="mt-2 text-xs text-slate-500">Invoice totals include saved drafts and finalized invoices assigned to you.</p>}
    </section>
    <nav aria-label="Quick actions" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
      {actions.map(({ label, href, icon: Icon }) => <Link key={href} href={href === "/party-master" || href === "/settling-entry" || href === "/balance-sheet" ? href + query : href}
        className="flex items-center gap-3 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800 hover:bg-blue-100">
        <Icon size={17} />{label}<Shortcut href={href} /><ArrowUpRight className="ml-auto" size={15} />
      </Link>)}
    </nav>
    {root && <>
      {admin && <div className="flex flex-wrap items-center gap-4 rounded-lg border border-blue-100 bg-white p-4">
        <strong>{data.options.find(a => a.id === admin)?.name}</strong>
        <Link className={link} href={parties}>Party accounts <ChevronRight size={15} /></Link>
        <Link className={link} href={ledger}>Transaction history <ChevronRight size={15} /></Link>
        <button className={link + " ml-auto"} onClick={() => select("")}>All Admins</button>
      </div>}
      <Table title="Admin-wise overview" id="admins" columns={["Admin name","Party accounts","Transactions","Today","Invoices","Last ledger activity (IST)",""]}
        empty={!data.overview.length && "No normal admins in this selection."}>
        {data.overview.map(a => <tr key={a.id}>
          <td className="font-semibold">{a.name}</td><td>{a.accounts}</td><td>{a.transactions}</td><td>{a.today}</td><td>{a.invoices}</td>
          <td>{a.last ? new Date(a.last).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "No activity"}</td>
          <td>{admin ? <Link className={link} href={ledger}>Open ledger</Link> :
            <button className={link} onClick={() => select(a.id)}>View Details <ChevronRight size={14} /></button>}</td>
        </tr>)}
      </Table>
    </>}
  </>;
}

function Recent({ data }: { data: Dashboard }) {
  return <>
    <Activity data={data} />
    <Table title="Recent ledger transactions" columns={[...(data.superAdmin ? ["Admin"] : []), "Date", "Credit party", "Debit party", "Amount", "Narration"]}
      empty={!data.entries.length && "No ledger entries in this date range."}>
      {data.entries.map(row => <tr key={row.id}>
        {data.superAdmin && <td>{row.admin}</td>}<td>{date(row.date)}</td><td>{row.credit}</td><td>{row.debit}</td>
        <td className="font-semibold">{inr(row.amount)}</td><td className="max-w-xs whitespace-normal break-words text-slate-600">{row.narration || "—"}</td>
      </tr>)}
    </Table>
    <Table title="Recent invoices" id="recent-invoices" columns={["Date", "Invoice", "IDs", "Status", "Invoice settlement", ""]}
      empty={!data.invoices.length && "No invoices in this date range."}>
      {data.invoices.map(row => <tr key={row.id}>
        <td>{date(row.date)}</td><td className="max-w-xs whitespace-normal break-words font-medium">{row.title}</td>
        <td>{row.count}</td><td className="capitalize">{row.status}</td><td>{inr(row.settlement)}</td>
        <td><Link className={link} href={"/daily-hisab?report=" + row.id}>Open invoice</Link></td>
      </tr>)}
    </Table>
  </>;
}

export default function DashboardPage() {
  const [admin, setAdmin] = useState("");
  usePageKeys({ admin });
  const [period, setPeriod] = useState("7");
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: Dashboard; error?: string }>();
  const key = new URLSearchParams({ admin, range: period, from, to, refresh: String(refresh) }).toString();
  const current = result?.key === key ? result : undefined;
  // Keep the overview in place while changing dates, but clear it immediately on workspace changes.
  const data = result?.data && new URLSearchParams(result.key).get("admin") === admin ? result.data : undefined;
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/dashboard?" + key, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const json = await response.json();
        if (!response.ok || !json.success) throw new Error(json.message || "Dashboard unavailable");
        if (!controller.signal.aborted) setResult({ key, data: json.data });
      }).catch(reason => {
        if (!controller.signal.aborted) setResult({ key, error: reason instanceof Error ? reason.message : "Dashboard unavailable" });
      });
    return () => controller.abort();
  }, [key]);
  const reload = () => setRefresh(n => n + 1);
  return <div className="min-h-screen bg-[#f6f7fb] text-slate-900">
    <Sidebar />
    <main className="md:ml-[250px]">
      <header className="flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white py-3 pl-16 pr-4 md:px-8">
        <div><p className="text-xs font-medium text-slate-500">Accounting dashboard</p>
          <h1 className="mt-1 text-xl font-bold">{data ? "Welcome, " + data.name : "Dashboard"}</h1></div>
        <div className="flex flex-wrap items-center gap-2">
          {result?.data?.superAdmin && <select aria-label="Admin workspace" className={control + " max-w-52"} value={admin} onChange={e => setAdmin(e.target.value)}>
            <option value="">All Admins</option>
            {result.data.options.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>}
          <button className={control + " inline-flex items-center gap-2"} onClick={reload} disabled={!current}><RefreshCw size={15} />Refresh</button>
        </div>
      </header>
      <div className="mx-auto max-w-[1550px] space-y-6 p-4 md:p-7">
        {current?.error ? <div role="alert" className="dashboard-card p-6 text-red-700">{current.error}
          <button className={link + " ml-4"} onClick={() => { setAdmin(""); setPeriod("7"); setCustom(false); reload(); }}>Reset and retry</button></div> :
          !data ? <div role="status" className="grid grid-cols-2 gap-4 lg:grid-cols-4"><span className="sr-only">Loading dashboard…</span>
            {Array.from({ length: 8 }, (_, i) => <div key={i} className="dashboard-card h-24 p-4"><div className="h-3 w-2/3 rounded bg-slate-100" /><div className="mt-4 h-5 w-1/2 rounded bg-slate-100" /></div>)}
            <div className="dashboard-card col-span-full h-60" /></div> :
          <>
            <Overview data={data} admin={admin} select={setAdmin} />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5">
              <div><h2 className="font-bold">Activity by date</h2>
                <p className="mt-1 text-xs text-slate-500">{date(data.start)} – {date(data.end)} IST · Applies to the chart and both recent lists</p></div>
              <select className={control} aria-label="Activity period" value={custom ? "custom" : period} onChange={e => {
                const next = e.target.value;
                setCustom(next === "custom");
                if (next !== "custom") setPeriod(next);
              }}>{Object.entries(ranges).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
            </div>
            {custom && <form className="flex flex-wrap items-end gap-3 text-sm" onSubmit={e => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              setFrom(String(form.get("from"))); setTo(String(form.get("to"))); setPeriod("custom");
            }}>
              <label>From <input name="from" className={control} type="date" required defaultValue={from || data.start} onChange={e => {
                const end = e.target.form?.elements.namedItem("to") as HTMLInputElement;
                end.min = e.target.value;
              }} /></label>
              <label>To <input name="to" type="date" className={control} min={from || data.start} required defaultValue={to || data.end} /></label>
              <button className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white">Apply dates</button>
            </form>}
            {current ? <Recent data={data} /> : <div className="dashboard-card min-h-[65vh] p-5 text-sm text-slate-500" role="status">Updating activity…</div>}
          </>}
      </div>
    </main>
  </div>;
}
