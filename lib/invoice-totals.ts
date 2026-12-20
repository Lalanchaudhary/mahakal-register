import { sumMoney } from "./financial-calculations";

type Amounts = Record<"clientPLPositive" | "clientPLNegative" | "commissionAmount" | "settlementAmount", string | null>;

export function invoiceTotals(rows: readonly Amounts[]) {
  const total = (field: keyof Amounts) => sumMoney(rows.map((row) => row[field] ?? "0"));
  return {
    clientPLPositive: total("clientPLPositive"),
    clientPLNegative: total("clientPLNegative"),
    commissionAmount: total("commissionAmount"),
    settlementAmount: total("settlementAmount"),
  };
}
