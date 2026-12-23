"use client";

import { useMemo, useState, useRef, useLayoutEffect, type KeyboardEvent, type ReactNode } from "react";
import { ReportParty, type useInvoiceSettlement } from "./InvoiceSettlement";
import { Plus, Search, Trash2 } from "lucide-react";
import { calculateFinancialRow, formatClientPLColumns, resolveIDPercentage, sumMoney, type IDPercentageMapping } from "@/lib/financial-calculations";
import { validateUsernameCell } from "@/lib/ocr-parser";
import type { ParsedScreenshotRow } from "@/lib/ocr-parser";
import { amountCellValue, hasSettlementData, sourceAmountFromCell } from "@/lib/settlement-editor";

export type OcrReviewRow = ParsedScreenshotRow & {
  id: string;
  duplicateCount: number;
  duplicateSources: string[];
  duplicateKind: "same-row" | "username-conflict" | null;
  originalUsername: string;
  originalRawAmount: string;
  manualPercentage?: string;
  manualCommissionPercent?: string;
  verified: boolean;
};

const money = (value?: string | null) => value ?? "—";

export default function OcrReviewTable({
  rows,
  mappings,
  pattern,
  onChangeName,
  onChangeAmount,
  onChangePercentage,
  onChangeCommission,
  settlementTotal,
  settlement,
  reportName,
  reportDate,
  onChangeReportName,
  sourcePicker,
  onAddRow,
  onRemove,
}: {
  rows: OcrReviewRow[];
  mappings: IDPercentageMapping[];
  pattern: string;
  onChangeName: (id: string, value: string) => void;
  onChangeAmount: (id: string, value: string) => void;
  onChangePercentage: (id: string, value: string) => void;
  onChangeCommission: (id: string, value: string) => void;
  settlementTotal: string;
  settlement: ReturnType<typeof useInvoiceSettlement>;
  reportName: string;
  reportDate: string;
  onChangeReportName: (value: string) => void;
  sourcePicker: ReactNode;
  onAddRow: () => void;
  onRemove: (row: OcrReviewRow) => void;
}) {
  const [search, setSearch] = useState("");
  const body = useRef<HTMLTableSectionElement>(null);
  const adding = useRef(false);

  function addRow() {
    if (!search.trim() && rows.length && !hasSettlementData(rows[rows.length - 1])) {
      body.current?.querySelector<HTMLInputElement>("tr:nth-last-child(2) input")?.focus();
      return;
    }
    adding.current = true;
    setSearch("");
    onAddRow();
  }

  useLayoutEffect(() => {
    if (!adding.current) return;
    adding.current = false;
    body.current?.querySelector<HTMLInputElement>("tr:nth-last-child(2) input")?.focus();
  }, [rows]);

  function navigate(event: KeyboardEvent<HTMLTableSectionElement>) {
    const input = event.target;
    if (event.key !== "Enter" || event.nativeEvent.isComposing || !(input instanceof HTMLInputElement)) return;
    event.preventDefault();
    const row = input.closest("tr");
    if (!row) return;
    const fields = Array.from(row.querySelectorAll("input"));
    const nextRow = row.nextElementSibling;
    const next = nextRow?.getAttribute("data-empty") === "true" && input.hasAttribute("data-percentage")
      ? nextRow.querySelector<HTMLInputElement>("input")
      : input.hasAttribute("data-percentage")
      ? row.nextElementSibling?.querySelector<HTMLInputElement>("[data-percentage]")
      : fields[fields.indexOf(input) + 1] ?? row.nextElementSibling?.querySelector<HTMLInputElement>("input");
    if (!next && !event.repeat && row.dataset.complete === "true" && !search.trim()) {
      addRow();
      return;
    }
    next?.focus();
    next?.select();
  }

  const visibleRows = useMemo(() => rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.username.toLocaleUpperCase().includes(search.trim().toLocaleUpperCase())), [rows, search]);
  const totals = useMemo(() => {
    const entered = rows.filter(hasSettlementData);
    const calculations = entered.map((row, index) => {
      const mapped = resolveIDPercentage(row.username, mappings, pattern);
      const percentage = row.manualPercentage ?? mapped.percentage ?? "";
      return calculateFinancialRow({ srNo: index + 1, idName: row.username, sourceClientPL: row.rawAmount, idPercentage: percentage, commissionPercent: row.manualCommissionPercent || 7 });
    }).filter((row): row is NonNullable<typeof row> => row !== null);
    const amounts = entered.map((row) => formatClientPLColumns(row.rawAmount)).filter((value): value is NonNullable<typeof value> => value !== null);
    return {
      count: entered.length,
      positive: sumMoney(amounts.map((amount) => amount.positive)),
      negative: sumMoney(amounts.map((amount) => amount.negative === "0.00" ? "0.00" : `-${amount.negative}`)),
      commission: sumMoney(calculations.map((row) => row.commissionAmount)),

    };
  }, [rows, mappings, pattern]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-col gap-2 border-b border-slate-200 bg-yellow-300 px-4 py-3 sm:flex-row sm:items-center sm:justify-center">
        <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-900">
          <span className="shrink-0">Report name</span>
          <ReportParty state={settlement} value={reportName} change={onChangeReportName} />
          <span className="whitespace-nowrap">JI DAILY ID HISAB {reportDate}</span>
        </div>
      </div>
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="font-semibold text-slate-900">Extracted settlement rows</h3>
          <p className="mt-0.5 text-xs text-slate-500">Review and correct values directly in the table. Calculations update as you type.</p>
        </div>
        <div className="flex gap-2">
          <label className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search ID" className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-400 sm:w-48" />
          </label>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] border-collapse text-sm tabular-nums">
          <thead className="bg-slate-50 text-[10px] font-bold tracking-wide text-slate-600">
            <tr>{["SR. NO.", "ID NAME", "CL AMT (+)", "CL AMT (-)", "%", "AFTER %", "COMM.", "COMM. AMT", "SET. AMT"].map((heading, index) => <th key={`${heading}-${index}`} scope="col" className={`border-b border-slate-200 px-3 py-3 ${index >= 2 ? "text-right" : "text-left"}`}>{heading}</th>)}</tr>
          </thead>
          <tbody ref={body} onKeyDown={navigate}>
            {visibleRows.map(({ row, index }) => {
              const mapped = resolveIDPercentage(row.username, mappings, pattern);
              const percentage = row.manualPercentage ?? mapped.percentage ?? "";
              const commissionPercent = row.manualCommissionPercent ?? "7";
              const calculation = calculateFinancialRow({ srNo: index + 1, idName: row.username, sourceClientPL: row.rawAmount, idPercentage: percentage, commissionPercent: commissionPercent || 7 });
              const isLoss = (formatClientPLColumns(row.rawAmount)?.negative ?? "0.00") !== "0.00";
              const nameValid = validateUsernameCell(row.username).valid;
              return (
                <tr key={row.id} data-empty={!hasSettlementData(row)} data-complete={Boolean(nameValid && row.rawAmount.trim() && percentage.trim() && calculation)} className={`border-b border-slate-100 ${index % 2 ? "bg-slate-50/60" : "bg-white"}`}>
                  <td className="w-14 px-2 py-1.5 text-slate-500"><div className="flex items-center gap-1"><span className="px-1">{index + 1}</span><button type="button" onClick={() => onRemove(row)} title="Delete row" aria-label={`Delete row ${index + 1}`} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button></div></td>
                  <td className="w-48 px-2 py-1.5"><input value={row.username} onChange={(event) => onChangeName(row.id, event.target.value)} aria-label={`ID name row ${index + 1}`} className={`w-full rounded border bg-white px-2 py-2 font-medium text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 ${nameValid || !hasSettlementData(row) ? "border-slate-200" : "border-red-300"}`} /></td>
                  <td className="w-32 px-2 py-1.5"><input value={amountCellValue(row.rawAmount, "positive")} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChangeAmount(row.id, sourceAmountFromCell(event.target.value, "positive"))} inputMode="decimal" aria-label={`Positive client amount row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right text-green-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /></td>
                  <td className="w-32 px-2 py-1.5"><input value={amountCellValue(row.rawAmount, "negative")} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChangeAmount(row.id, sourceAmountFromCell(event.target.value, "negative"))} inputMode="decimal" aria-label={`Negative client amount row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right text-rose-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /></td>
                  <td className="w-24 px-2 py-1.5"><div className="flex items-center gap-1"><input type="number" min="0" max="100" step="0.01" data-percentage value={percentage} onChange={(event) => onChangePercentage(row.id, event.target.value)} aria-label={`Percentage row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /><span className="text-slate-500">%</span></div></td>
                  <td className="px-3 py-2.5 text-right font-medium text-slate-800">{money(calculation?.afterPercentage)}</td>
                  <td className="w-24 px-2 py-1.5">{isLoss && <div className="flex items-center gap-1"><input type="number" min="0" max="100" step="0.01" value={commissionPercent} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChangeCommission(row.id, event.target.value)} aria-label={`Commission percentage row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /><span className="text-slate-500">%</span></div>}</td>
                  <td className="px-3 py-2.5 text-right text-slate-800">{money(calculation?.commissionAmount)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{money(calculation?.settlementAmount)}</td>
                </tr>
              );
            })}
            <tr className="bg-slate-100 font-bold text-slate-900"><td colSpan={2} className="px-3 py-3">TOTAL · {totals.count} IDs</td><td className="px-3 py-3 text-right">{totals.positive}</td><td className="px-3 py-3 text-right">{totals.negative}</td><td /><td /><td /><td className="px-3 py-3 text-right">{totals.commission}</td><td className="px-3 py-3 text-right">{settlementTotal}</td></tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end justify-end gap-3 border-t border-slate-200 p-3">
        {sourcePicker}
        <button type="button" onClick={addRow} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Plus size={15} />Add row</button>
      </div>
    </div>
  );
}
