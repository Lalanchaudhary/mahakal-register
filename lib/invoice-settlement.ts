import { validateUsernameCell } from "./ocr-parser";
import { calculateFinancialRow, sumMoney } from "./financial-calculations";
import { LedgerError } from "./ledger";

export function settlementSides(total: string) {
  if (!/^-?\d+\.\d{2}$/.test(total)) throw new LedgerError("Invalid settlement total");
  const paise = BigInt(total.replace(".", ""));
  return {
    credit: paise > 0 ? total : "0.00",
    debit: paise < 0 ? total.slice(1) : "0.00",
    zero: paise === BigInt(0),
  };
}

export function checkedTotal(rows: { settlementAmount: string | null }[]) {
  return sumMoney(rows.map(row => {
    if (row.settlementAmount == null) throw new LedgerError("Complete every settlement row");
    return row.settlementAmount;
  }));
}

export function reviewCalculation(name: string, amount: string, percentage: string | null, commission?: string) {
  if (!validateUsernameCell(name).valid || percentage === null || !percentage.trim()) return null;
  return calculateFinancialRow({ srNo: 1, idName: name, sourceClientPL: amount, idPercentage: percentage, commissionPercent: commission || "7" });
}
