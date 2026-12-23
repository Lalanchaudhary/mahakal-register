export type EditableAmountColumn = "positive" | "negative";

export function hasSettlementData(row: {
  username: string;
  rawAmount: string;
  manualPercentage?: string;
  manualCommissionPercent?: string;
}) {
  return Boolean(row.username.trim() || row.rawAmount.trim() ||
    row.manualPercentage?.trim() || row.manualCommissionPercent?.trim());
}

export function amountCellValue(sourceAmount: string, column: EditableAmountColumn) {
  const negative = sourceAmount.trim().startsWith("-");
  if (column === "positive") return negative ? "0.00" : sourceAmount;
  return negative ? sourceAmount : "0.00";
}

export function sourceAmountFromCell(value: string, column: EditableAmountColumn) {
  if (column === "positive" || !value || value.startsWith("-")) return value;
  return `-${value}`;
}
