"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { calculateFinancialRow, formatClientPLColumns, resolveIDPercentage, sumMoney, type IDPercentageMapping } from "@/lib/financial-calculations";
import { validateUsernameCell } from "@/lib/ocr-parser";
import type { ParsedScreenshotRow } from "@/lib/ocr-parser";
import { amountCellValue, sourceAmountFromCell } from "@/lib/settlement-editor";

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
  reportName,
  reportDate,
  onChangeReportName,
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
  reportName: string;
  reportDate: string;
  onChangeReportName: (value: string) => void;
  onAddRow: () => void;
  onRemove: (row: OcrReviewRow) => void;
}) {
  const [search, setSearch] = useState("");
  const visibleRows = useMemo(() => rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.username.toLocaleUpperCase().includes(search.trim().toLocaleUpperCase())), [rows, search]);
  const totals = useMemo(() => {
    const calculations = rows.map((row, index) => {
      const mapped = resolveIDPercentage(row.username, mappings, pattern);
      const percentage = row.manualPercentage?.trim() ? row.manualPercentage : mapped.percentage ?? "";
      return calculateFinancialRow({ srNo: index + 1, idName: row.username, sourceClientPL: row.rawAmount, idPercentage: percentage, commissionPercent: row.manualCommissionPercent || 7 });
    }).filter((row): row is NonNullable<typeof row> => row !== null);
    const amounts = rows.map((row) => formatClientPLColumns(row.rawAmount)).filter((value): value is NonNullable<typeof value> => value !== null);
    return {
      positive: sumMoney(amounts.map((amount) => amount.positive)),
      negative: sumMoney(amounts.map((amount) => amount.negative === "0.00" ? "0.00" : `-${amount.negative}`)),
      commission: sumMoney(calculations.map((row) => row.commissionAmount)),
      settlement: sumMoney(calculations.map((row) => row.settlementAmount)),
    };
  }, [rows, mappings, pattern]);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-col gap-2 border-b border-slate-200 bg-yellow-300 px-4 py-3 sm:flex-row sm:items-center sm:justify-center">
        <label className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <span className="shrink-0">Report name</span>
          <input value={reportName} onChange={(event) => onChangeReportName(event.target.value)} aria-label="Name for report headline" className="min-w-0 rounded border border-yellow-500 bg-white px-2 py-1.5 text-sm font-bold outline-none focus:ring-2 focus:ring-blue-300 sm:w-48" />
          <span className="whitespace-nowrap">JI DAILY ID HISAB {reportDate}</span>
        </label>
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
          <button type="button" onClick={onAddRow} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800"><Plus size={15} />Add row</button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] border-collapse text-sm tabular-nums">
          <thead className="bg-slate-50 text-[10px] font-bold tracking-wide text-slate-600">
            <tr>{["SR. NO.", "ID NAME", "CL AMT (+)", "CL AMT (-)", "%", "AFTER %", "COMM.", "COMM. AMT", "SET. AMT"].map((heading, index) => <th key={`${heading}-${index}`} scope="col" className={`border-b border-slate-200 px-3 py-3 ${index >= 2 ? "text-right" : "text-left"}`}>{heading}</th>)}</tr>
          </thead>
          <tbody>
            {visibleRows.map(({ row, index }) => {
              const mapped = resolveIDPercentage(row.username, mappings, pattern);
              const percentage = row.manualPercentage?.trim() ? row.manualPercentage : mapped.percentage ?? "";
              const commissionPercent = row.manualCommissionPercent ?? "7";
              const calculation = calculateFinancialRow({ srNo: index + 1, idName: row.username, sourceClientPL: row.rawAmount, idPercentage: percentage, commissionPercent: commissionPercent || 7 });
              const isLoss = (formatClientPLColumns(row.rawAmount)?.negative ?? "0.00") !== "0.00";
              const nameValid = validateUsernameCell(row.username).valid;
              return (
                <tr key={row.id} className={`border-b border-slate-100 ${index % 2 ? "bg-slate-50/60" : "bg-white"}`}>
                  <td className="w-14 px-2 py-1.5 text-slate-500"><div className="flex items-center gap-1"><span className="px-1">{index + 1}</span><button type="button" onClick={() => onRemove(row)} title="Delete row" aria-label={`Delete row ${index + 1}`} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={14} /></button></div></td>
                  <td className="w-48 px-2 py-1.5"><input value={row.username} onChange={(event) => onChangeName(row.id, event.target.value)} aria-label={`ID name row ${index + 1}`} className={`w-full rounded border bg-white px-2 py-2 font-medium text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 ${nameValid ? "border-slate-200" : "border-red-300"}`} /></td>
                  <td className="w-32 px-2 py-1.5"><input value={amountCellValue(row.rawAmount, "positive")} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChangeAmount(row.id, sourceAmountFromCell(event.target.value, "positive"))} inputMode="decimal" aria-label={`Positive client amount row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right text-green-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /></td>
                  <td className="w-32 px-2 py-1.5"><input value={amountCellValue(row.rawAmount, "negative")} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChangeAmount(row.id, sourceAmountFromCell(event.target.value, "negative"))} inputMode="decimal" aria-label={`Negative client amount row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right text-rose-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /></td>
                  <td className="w-24 px-2 py-1.5"><div className="flex items-center gap-1"><input type="number" min="0" max="100" step="0.01" value={percentage} onChange={(event) => onChangePercentage(row.id, event.target.value)} aria-label={`Percentage row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /><span className="text-slate-500">%</span></div></td>
                  <td className="px-3 py-2.5 text-right font-medium text-slate-800">{money(calculation?.afterPercentage)}</td>
                  <td className="w-24 px-2 py-1.5">{isLoss && <div className="flex items-center gap-1"><input type="number" min="0" max="100" step="0.01" value={commissionPercent} onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChangeCommission(row.id, event.target.value)} aria-label={`Commission percentage row ${index + 1}`} className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-right outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" /><span className="text-slate-500">%</span></div>}</td>
                  <td className="px-3 py-2.5 text-right text-slate-800">{money(calculation?.commissionAmount)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900">{money(calculation?.settlementAmount)}</td>
                </tr>
              );
            })}
            <tr className="bg-slate-100 font-bold text-slate-900"><td colSpan={2} className="px-3 py-3">TOTAL · {rows.length} IDs</td><td className="px-3 py-3 text-right">{totals.positive}</td><td className="px-3 py-3 text-right">{totals.negative}</td><td /><td /><td /><td className="px-3 py-3 text-right">{totals.commission}</td><td className="px-3 py-3 text-right">{totals.settlement}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
