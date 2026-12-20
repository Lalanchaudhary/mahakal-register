"use client";

import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PartyInput } from "./PartyInput";
import NavigationToggle from "./NavigationToggle";
import Link from "next/link";
import { usePageKeys } from "./WorkspaceKeys";
import Sidebar from "./Sidebar";
import { useToast } from "./ToastProvider";
import { money, movement, normalizeParty, partyName, type Party, type Line, type Workspace } from "@/lib/ledger";

const input = "min-w-0 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100";
const button = "rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50";
const action = "px-2 py-1 font-semibold text-blue-700 hover:underline disabled:opacity-50";
const sign = (value: string) => BigInt(value) < 0 ? "text-red-700" : BigInt(value) > 0 ? "text-emerald-700" : "text-slate-700";
const message = (e: unknown) => e instanceof Error ? e.message : "Please try again";
const today = () => new Date().toLocaleDateString("sv-SE");
const display = (date: string) => date.split("-").reverse().join("-");

async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch("/api/" + path, {
    method, cache: "no-store", headers: { "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || "Could not load ledger");
  return result.data;
}

type LedgerPage = { lines: Line[]; opening: string; closing: string; offset: number; hasOlder: boolean };
const emptyPage: LedgerPage = { lines: [], opening: "0", closing: "0", offset: 0, hasOlder: false };

type RegisterActions = { canLeave: () => boolean; changeParty: () => void };

function Register({ ref, selected, page, navigate, parties, readOnly, busy, ready, close, save }: {
  ref: React.Ref<RegisterActions>; selected: Party; page: LedgerPage; navigate: (offset: number) => void; parties: Party[]; readOnly: boolean; busy: boolean; ready: boolean;
  close: () => void; save: (path: string, method: string, body: unknown, success: string) => Promise<boolean>;
}) {
  const toast = useToast();
  const [date, setDate] = useState(today);
  const [name, setName] = useState("");
  const [credit, setCredit] = useState("");
  const [debit, setDebit] = useState("");
  const [remarks, setRemarks] = useState("");
  const [edit, setEdit] = useState<Line>();
  const [resetCount, setResetCount] = useState(0);
  const focus = useRef<HTMLInputElement>(null);
  const creditInput = useRef<HTMLInputElement>(null);
  const debitInput = useRef<HTMLInputElement>(null);
  const narration = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pending = useRef<{ payload: string; key: string } | null>(null);
  const names = new Map(parties.map(p => [p.id, p.name]));
  const { lines, opening, closing, offset, hasOlder } = page;

  useEffect(() => {
    if (ready) {
      focus.current?.focus();
      if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    }
  }, [ready, resetCount]);

  const savedDate = useRef(date);
  function canLeave() {
    const dirty = edit || name || credit || debit || remarks || date !== savedDate.current;
    return !busy && (!dirty || confirm("Discard unsaved transaction changes?"));
  }
  function changeParty() {
    if (canLeave()) close();
  }
  useImperativeHandle(ref, () => ({ canLeave, changeParty }));

  function reset() {
    savedDate.current = date;
    setName(""); setCredit(""); setDebit(""); setRemarks(""); setEdit(undefined);
    pending.current = null;
    // Focus after React has cleared the fields and re-enabled the fieldset.
    setResetCount(count => count + 1);
  }

  async function submit() {
    if (busy || readOnly) return;
    try {
      const counterparty = parties.find(p => p.name === normalizeParty(name));
      if (!counterparty) throw new Error("This name does not exist");
      const body = { partyId: selected.id, counterpartyId: counterparty.id, credit, debit, transactionDate: date, narration: remarks, version: edit?.version };
      const payload = JSON.stringify(movement(body));
      if (pending.current?.payload !== payload) pending.current = { payload, key: crypto.randomUUID() };
      if (await save("ledger-transactions" + (edit ? "/" + edit.id : ""), edit ? "PATCH" : "POST",
        { ...body, idempotencyKey: pending.current.key }, edit ? "Transaction updated" : "Transaction saved")) reset();
    } catch (e) { toast("error", message(e)); }
  }

  return <section className="rounded-xl border border-slate-200 bg-white tabular-nums">
    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="text-xs text-slate-500">Opening Balance<p className="mt-1 text-lg font-bold text-slate-800">{money(opening)}</p></div>
      <div className="max-w-full text-center">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Settling Entry · {display(today())}</p>
        <h2 className="break-words text-xl font-bold">{selected.name}</h2>
        <button className={action + " text-xs"} disabled={busy} onClick={changeParty}>Change party</button>
      </div>
      <div className="text-right text-xs text-slate-500">Closing Balance<p className={sign(closing) + " mt-1 text-lg font-bold"}>{money(closing)}</p></div>
    </div>
    {(hasOlder || offset > 0) && <div className="flex justify-between px-4 pb-2">
      <button className={action} disabled={busy || !hasOlder} onClick={() => navigate(offset + 100)}>Older entries</button>
      <button className={action} disabled={busy || !offset} onClick={() => navigate(offset - 100)}>Newer entries</button>
    </div>}
    <div ref={scroll} className="max-h-[48vh] overflow-auto border-y border-slate-200">
      <table className="w-full min-w-[760px] text-left text-[15px] font-bold [&_button]:font-bold">
        <thead className="sticky top-0 bg-slate-800 text-sm text-white">
          <tr>{["DATE", "PARTY", "AMT. CR.", "AMT. DR.", "NARRATION", "BALANCE", readOnly ? "SOURCE" : "ACTIONS"].map((t,i) =>
            <th key={t} className={"px-3 py-2.5 " + ([2,3,5].includes(i) ? "text-right" : "")}>{t}</th>)}</tr>
        </thead>
        <tbody>{lines.map(line => <tr key={line.id} className={edit?.id === line.id ? "bg-amber-50" : "even:bg-slate-50 hover:bg-blue-50"}>
          <td className="whitespace-nowrap px-3 py-2">{display(line.transactionDate)}</td>
          <td className="max-w-52 break-words px-3">{names.get(line.counterpartyId)}</td>
          <td className="px-3 text-right text-emerald-700">{line.credit && money(line.credit)}</td>
          <td className="px-3 text-right text-red-700">{line.debit && "-" + money(line.debit)}</td>
          <td className="max-w-64 break-words px-3">{line.narration}</td>
          <td className={sign(line.balance) + " px-3 text-right"}>{money(line.balance)}</td>
          <td className="whitespace-nowrap">{line.sourceReportId ? <a className="rounded bg-blue-50 px-2 py-1 text-xs font-bold text-blue-700 hover:underline" href={"/daily-hisab?report=" + line.sourceReportId}>Invoice &rarr;</a> : !readOnly && <>
            <button className={action} disabled={busy} onClick={() => {
              setEdit(line); setDate(line.transactionDate); setName(names.get(line.counterpartyId) ?? "");
              setCredit(line.credit && money(line.credit)); setDebit(line.debit && money(line.debit));
              setRemarks(line.narration); focus.current?.focus();
            }}>Edit</button>
            <button className={action + " text-red-700"} disabled={busy} onClick={async () => {
              if (confirm("Delete this transaction from both party ledgers?") &&
                await save("ledger-transactions/" + line.id, "DELETE", { version: line.version, partyId: selected.id }, "Transaction deleted") && edit?.id === line.id) reset();
            }}>Delete</button>
          </>}</td>
        </tr>)}</tbody>
      </table>
      {!lines.length && !offset && <p className="p-8 text-center text-slate-500">No transactions yet. Opening balance is 0.00.</p>}
    </div>
    {!readOnly && <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset disabled={busy} className="grid items-end gap-2 p-4 text-xs font-medium text-slate-600 sm:grid-cols-2 xl:grid-cols-[145px_1.5fr_1fr_1fr_1.6fr_auto]">
        <label>Date<input type="date" className={input} value={date} onChange={e => setDate(e.target.value)} /></label>
        <div>Party Name<PartyInput above focus={focus} label="Counterparty" value={name} change={setName}
          names={parties.filter(p => p.id !== selected.id).map(p => p.name)}
          choose={value => {
            if (!parties.some(p => p.name === value && p.id !== selected.id)) return toast("error", value === selected.name ? "Choose a different counterparty" : "This name does not exist");
            (debit ? debitInput : creditInput).current?.focus();
          }} /></div>
        <label>Credit<input ref={creditInput} className={input} inputMode="decimal" disabled={!!debit} value={credit}
          onChange={e => setCredit(e.target.value)} onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); (credit ? narration : debitInput).current?.focus(); }
          }} /></label>
        <label>Debit<input ref={debitInput} className={input} inputMode="decimal" disabled={!!credit} value={debit}
          onChange={e => setDebit(e.target.value)} onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); narration.current?.focus(); }
          }} /></label>
        <label>Narration<input ref={narration} className={input} maxLength={500} value={remarks} onChange={e => setRemarks(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) void submit(); } }} /></label>
        <div className="flex items-center"><button className={button}>{busy ? "Saving…" : edit ? "Update" : "Save"}</button>
          {edit && <button type="button" className={action} onClick={reset}>Cancel</button>}</div>
      </fieldset>
    </form>}
  </section>;
}

export default function LedgerWorkspace({ master }: { master: boolean }) {
  const toast = useToast();
  const params = useSearchParams();
  const focused = params.get("focus") === "1";
  const [owner, setOwner] = useState(params.get("admin") || "");
  const [data, setData] = useState<Workspace>();
  const [revision, reload] = useState(0);
  const [refreshingTotals, setRefreshingTotals] = useState(false);
  const [failed, setFailed] = useState(false);
  const [partyId, setPartyId] = useState(master ? "" : params.get("party") || "");
  const [page, setPage] = useState(emptyPage);
  // This cache lives only for this mounted workspace. Never retain balances.
  const names = useRef<{ owner: string; actor: string; expires: number; parties: Party[] } | null>(null);
  const summaryVersion = useRef(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState("");
  const main = useRef<HTMLInputElement>(null);
  const selected = data?.parties.find(p => p.id === partyId);
  const readOnly = !!owner && owner !== data?.self;

  useEffect(() => {
    let live = true;
    const query = owner ? "admin=" + encodeURIComponent(owner) + "&" : "";
    const cached = names.current;
    const version = ++summaryVersion.current;
    void Promise.all([
      api<Omit<Workspace, "parties">>("ledger-summary?" + query + "workspace=1"),
      !master && cached?.owner === owner && cached.expires > Date.now()
        ? Promise.resolve(cached.parties)
        : api<Party[]>("parties?" + query + (master ? "" : "namesOnly=1")),
      partyId ? api<LedgerPage>("parties/" + encodeURIComponent(partyId) + "/ledger?" + query + "offset=0") : emptyPage,
    ]).then(([summary, parties, rows]) => {
      if (!live || lock.current || version !== summaryVersion.current) return;
      if (cached && parties === cached.parties && cached.actor !== summary.self) {
        names.current = null;
        setData(undefined); setReady(false); reload(n => n + 1);
        return;
      }
      if (!master && parties !== cached?.parties) names.current = { owner, actor: summary.self, parties, expires: Date.now() + 30000 };
      setData({ ...summary, parties }); setPage(rows); setRefreshingTotals(false); setReady(true); setFailed(false);
    }).catch(e => {
      if (live && !lock.current && version === summaryVersion.current) { names.current = null; setFailed(true); toast("error", message(e)); }
    });
    return () => { live = false; };
  }, [master, owner, partyId, revision, toast]);

  useEffect(() => {
    function refresh() {
      names.current = null;
      if (!lock.current) reload(n => n + 1);
    }
    function changed(e: StorageEvent) {
      if (e.key === "hisab-party-change" || e.key === "hisab-ledger-change") refresh();
    }
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", changed);
    };
  }, []);

  async function navigate(offset: number) {
    if (lock.current || !ready) return;
    lock.current = true; setBusy(true);
    try {
      const query = owner ? "&admin=" + encodeURIComponent(owner) : "";
      setPage(await api<LedgerPage>("parties/" + partyId + "/ledger?offset=" + offset + query));
    } catch (e) { toast("error", message(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (ready && !partyId) main.current?.focus();
  }, [ready, partyId]);

  const register = useRef<RegisterActions>(null);
  const [showSearch, setShowSearch] = useState(false);
  const canLeave = () => !busy && (register.current?.canLeave() ?? true);
  usePageKeys({
    admin: owner,
    canLeave,
    escape: master ? undefined : () => {
      if (register.current) register.current.changeParty();
      else main.current?.focus();
    },
    focus: () => {
      if (selected && !showSearch) {
        setName("");
        setShowSearch(true);
      } else main.current?.focus();
    },
  });

  useEffect(() => {
    if (showSearch) main.current?.focus();
  }, [showSearch]);

  async function save(path: string, method: string, body: unknown, success: string) {
    if (lock.current || readOnly || !ready) return false;
    lock.current = true; setBusy(true);
    try {
      const result = await api<{ page?: LedgerPage }>(path, method, body);
      const version = ++summaryVersion.current;
      if (result.page) {
        setPage(result.page);
        try { localStorage.setItem("hisab-ledger-change", String(Date.now())); } catch { /* storage disabled */ }
        if (data?.superAdmin) {
          setRefreshingTotals(true);
          void api<Omit<Workspace, "parties">>("ledger-summary?workspace=1").then(summary => {
            if (summaryVersion.current === version) {
              setData(current => current && { ...current, ...summary });
              setRefreshingTotals(false);
            }
          }).catch(() => toast("error", "Reload to refresh workspace totals"));
        }
      } else {
        names.current = null;
        try { localStorage.setItem("hisab-party-change", String(Date.now())); } catch { /* storage disabled */ }
        setReady(false); reload(n => n + 1);
      }
      toast("success", success);
      return true;
    } catch (error) {
      toast("error", message(error)); return false;
    } finally { lock.current = false; setBusy(false); }
  }

  async function submitParty() {
    try {
      const normalized = partyName(name);
      if (data?.parties.some(p => p.id !== editing && p.name === normalized)) throw new Error("Party name already exists");
      if (await save(editing ? "parties/" + editing : "parties", editing ? "PATCH" : "POST", { name: normalized },
        editing ? "Party updated successfully" : "Party created successfully")) {
        setName(""); setEditing("");
      }
    } catch (error) { toast("error", message(error)); }
    finally { main.current?.focus(); }
  }

  const stats = !refreshingTotals && data?.admins.find(a => a.id === (owner || data.self));
  const visible = data?.parties.filter(p => p.name.includes(normalizeParty(search))) ?? [];
  return <div className="min-h-screen bg-[#f6f7fb] text-sm text-slate-800">
    <div hidden={focused}><Sidebar /></div>
    <main className={focused ? "ledger-focus" : "md:ml-[250px]"}>
      <div className={focused ? "flex items-center justify-between gap-2 p-1" : "flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white py-3 pl-16 pr-5 md:px-8"}>
        <div className="flex items-center gap-2">
          <NavigationToggle focused={focused} />
          {!master && params.has("sheet") && <Link className={action + " text-xs"} href={"/balance-sheet?" + params.get("sheet")}
            onNavigate={event => { if (!canLeave()) event.preventDefault(); }}>&larr; Balance Sheet</Link>}
        {!focused && <h1 className="text-lg font-bold">{master ? "Party Master" : "Settling Entry"}</h1>}
        </div>
        {data && data.superAdmin && <div className="flex flex-wrap items-center gap-3">
          {readOnly && <span className="font-medium text-amber-700">Read only</span>}
          <select aria-label="Admin workspace" disabled={busy} className={input + " max-w-56"} value={owner || data.self}
            onChange={e => {
              if (!canLeave()) return;
              setReady(false); setShowSearch(false); names.current = null; setOwner(e.target.value); setPartyId(""); setSearch(""); setName(""); setEditing(""); setFailed(false);
            }}>
            {data.admins.map(a => <option key={a.id} value={a.id}>{a.name}{a.id === data.self ? " (You)" : ""}</option>)}
          </select>
        </div>}
      </div>
      <div className={focused ? "ledger-content" : "mx-auto max-w-[1450px] p-4 lg:p-7"}>
        {failed ? <button className={button} onClick={() => { setFailed(false); reload(n => n + 1); }}>Retry loading workspace</button> :
          !ready && <p role="status" className="py-3 text-slate-500">Loading accounts…</p>}
        {data && <div hidden={!ready || failed}>
          {!focused && stats && data.superAdmin && <details className="mb-4 text-xs text-slate-600" open={master || readOnly}>
            <summary className="cursor-pointer font-semibold">{stats.name} · Workspace totals</summary>
            <div className="mt-2 flex flex-wrap gap-5 tabular-nums">
              <span>Accounts <b>{stats.parties}</b></span><span>Transactions <b>{stats.count}</b></span>
              <span>Total credit <b>₹{money(stats.total)}</b></span><span>Total debit <b>₹{money(stats.total)}</b></span>
            </div>
          </details>}
          {master ? <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              {!readOnly && <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void submitParty(); }}>
                <input className={input + " max-w-72"} ref={main} value={name} aria-label="Party name" placeholder="Party name" maxLength={100} onChange={e => setName(e.target.value.toUpperCase())} />
                <button disabled={busy} className={button}>{editing ? "Save name" : "Add party"}</button>
                {editing && <button className={action} type="button" onClick={() => { setEditing(""); setName(""); }}>Cancel</button>}
              </form>}
              <input ref={readOnly ? main : undefined} className={input + " max-w-64"} aria-label="Search accounts" placeholder="Search accounts" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <div className="overflow-auto"><table className="w-full min-w-[650px] text-left tabular-nums">
              <thead className="bg-slate-100 text-xs uppercase text-slate-600"><tr>
                {["Party name", "Balance", "Transactions", "Created", readOnly ? "" : "Actions"].map(t => <th key={t} className="p-3">{t}</th>)}
              </tr></thead>
              <tbody>{visible.map(p => <tr key={p.id} className="border-t border-slate-100">
                <td className="max-w-xs break-words p-3 font-semibold">{p.name}</td>
                <td className={sign(p.balance) + " p-3"}>{money(p.balance)}</td><td className="p-3">{p.count}</td>
                <td className="p-3">{new Date(p.createdAt).toLocaleDateString("en-IN")}</td>
                <td>{!readOnly && <>
                  <button className={action} disabled={busy} onClick={() => { setEditing(p.id); setName(p.name); main.current?.focus(); }}>Edit</button>
                  <button className={action + " text-red-700"} disabled={busy || p.count > 0} onClick={async () => {
                    if (confirm("Delete " + p.name + "?") && await save("parties/" + p.id, "DELETE", undefined, "Party deleted") && editing === p.id) { setEditing(""); setName(""); }
                  }}>Delete</button>
                </>}</td>
              </tr>)}</tbody>
            </table></div>
            {!visible.length && <p className="p-8 text-center text-slate-500">{search ? "No matching parties" : "No party accounts yet"}</p>}
          </section> : <>
            <div hidden={!!selected && !showSearch} className={focused || selected ? "max-w-md px-1" : "mx-auto mt-16 max-w-md"}>
              <PartyInput names={data.parties.map(p => p.name)} focus={main} label="Party Name" value={name} change={setName}
                choose={value => {
                  const party = data.parties.find(p => p.name === value);
                  if (!party) return toast("error", "This name does not exist");
                  if (party.id !== partyId) {
                    if (busy || (register.current && !register.current.canLeave())) return;
                    setReady(false);
                    setPartyId(party.id);
                  }
                  setShowSearch(false);
                }} />
            </div>
            {selected && <Register ref={register} key={selected.id} {...{ selected, page, navigate, readOnly, save, busy, ready }} parties={data.parties}
              close={() => { setShowSearch(false); setPartyId(""); setPage(emptyPage); setName(""); setFailed(false); }} />}
          </>}
        </div>}
      </div>
    </main>
  </div>;
}
