"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeParty, type Party } from "@/lib/ledger";
import { settlementSides } from "@/lib/invoice-settlement";
import { PartyInput } from "./PartyInput";
import { useToast } from "./ToastProvider";

export type LinkedFields = {
  partyAccountId?: string;
  counterpartyAccountId?: string;
  settlementDate?: string;
  settlementNarration?: string;
  readOnlyLedger?: boolean;
  counterpartyName?: string;
  __v?: number;
};

export function useInvoiceSettlement(name: string) {
  const [parties, setParties] = useState<Pick<Party, "id" | "name">[]>();
  const [failed, setFailed] = useState(false);
  const [retry, reload] = useState(0);
  const [date, setDate] = useState<string>();
  const [today, setToday] = useState("");
  const [remarks, setRemarks] = useState("ID HISAB");
  const [counter, setCounter] = useState<string>();
  const [saved, setSaved] = useState<LinkedFields>();
  const counterRef = useRef<HTMLInputElement>(null);
  const toast = useToast();
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/parties?namesOnly=1", { cache: "no-store", signal: abort.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error("Party Master unavailable");
        if (!abort.signal.aborted) { setToday(new Date().toLocaleDateString("sv-SE")); setParties(result.data); setFailed(false); }
      }).catch(() => { if (!abort.signal.aborted) setFailed(true); });
    return () => abort.abort();
  }, [retry]);
  const account = parties?.find(p => p.name === normalizeParty(name));
  const counterName = counter ?? saved?.counterpartyName ?? parties?.find(p => p.id === saved?.counterpartyAccountId)?.name ?? "";
  const other = parties?.find(p => p.name === normalizeParty(counterName));
  const settlementDate = date ?? today;
  const load = useCallback((report?: LinkedFields) => {
    setSaved(report); setCounter(undefined); setRemarks(report?.settlementNarration ?? "ID HISAB");
    setDate(report?.settlementDate);
  }, []);
  function payload(total: string, draft = false) {
    if (!settlementDate) throw new Error("Enter a settlement date");
    if (!account) throw new Error("This name does not exist");
    if (counterName.trim() && !other) throw new Error("This name does not exist");
    if (other?.id === account.id) throw new Error("Choose a different counterparty");
    if (!draft && !settlementSides(total).zero && !other) throw new Error("Select an existing counterparty");
    return { partyAccountId: account.id, counterpartyAccountId: other?.id ?? null,
      settlementDate, settlementNarration: remarks, version: saved?.__v };
  }
  return { parties, name, account, counterName, counterRef, setCounter, settlementDate, setDate, remarks, setRemarks, load, payload,
    dirty: counter !== undefined || date !== saved?.settlementDate || remarks !== (saved?.settlementNarration ?? "ID HISAB"),
    readOnly: !!saved?.readOnlyLedger, failed, retry: () => { setFailed(false); reload(n => n + 1); }, toast };
}

type State = ReturnType<typeof useInvoiceSettlement>;

export function ReportParty({ state, value, change }: { state: State; value: string; change: (name: string) => void }) {
  const focus = useRef<HTMLInputElement>(null);
  if (state.readOnly) return <strong>{value}</strong>;
  if (state.failed) return <button type="button" className="underline" onClick={state.retry}>Retry Party Master</button>;
  if (!state.parties) return <span>Loading parties…</span>;
  return <div className="min-w-0 sm:w-52">
    <PartyInput label="Report name" focus={focus} names={state.parties.map(p => p.name)} value={value} change={change}
      choose={name => {
        if (!state.parties?.some(p => p.name === name)) return state.toast("error", "This name does not exist");
        state.counterRef.current?.focus();
      }} />
    {!state.parties.length && <a className="text-xs underline" href="/party-master" target="_blank" rel="noreferrer">Create a party first</a>}
  </div>;
}

const field = "block w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-2 text-sm font-medium";
export function InvoiceSettlement({ state, total }: { state: State; total: string }) {
  const { credit, debit, zero } = settlementSides(total);
  const remarks = useRef<HTMLInputElement>(null);
  return <fieldset disabled={state.readOnly} className="min-w-0 border-t border-slate-200 bg-slate-50 p-4">
    <h3 className="mb-2 text-sm font-bold text-slate-900">Settling Entry</h3>
    <div className="grid items-end gap-2 text-xs font-semibold text-slate-600 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[145px_1fr_1.35fr_1fr_1fr_1.3fr]">
      <label>Date<input className={field} type="date" required value={state.settlementDate} onChange={e => state.setDate(e.target.value)} /></label>
      <label>Report Account<input className={field} readOnly value={state.readOnly ? state.name : state.account?.name ?? ""} /></label>
      <div>Counterparty Account
        <PartyInput label={zero ? "Optional" : "Counterparty"} focus={state.counterRef} names={(state.parties ?? []).filter(p => p.id !== state.account?.id).map(p => p.name)}
          value={state.counterName} change={state.setCounter} choose={name => {
            if (state.account?.name === name) return state.toast("error", "Choose a different counterparty");
            if ((!zero || name) && !state.parties?.some(p => p.name === name)) return state.toast("error", "This name does not exist");
            remarks.current?.focus();
          }} />
      </div>
      <label className="text-green-700">Credit<input className={field + " text-right tabular-nums"} readOnly value={credit} /></label>
      <label className="text-red-700">Debit<input className={field + " text-right tabular-nums"} readOnly value={debit} /></label>
      <label>Narration<input className={field} ref={remarks} maxLength={500} value={state.remarks} onChange={e => state.setRemarks(e.target.value)} /></label>
    </div>
    {zero && <p className="mt-2 text-xs text-slate-500">Zero settlement · No active ledger entry</p>}
  </fieldset>;
}
