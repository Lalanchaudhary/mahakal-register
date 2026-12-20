import type { BalanceSheet } from "./balance-sheet-api";
import { money } from "./ledger";

export type Account = BalanceSheet["accounts"][number];

export function reportRows(data: BalanceSheet, zeros: boolean) {
  const credit = data.accounts.filter(a => a.side === "credit");
  const debit = data.accounts.filter(a => a.side === "debit");
  const zero = zeros ? data.accounts.filter(a => a.side === "zero") : [];
  const pairs = Array.from({ length: Math.max(credit.length, debit.length) }, (_, i) => [credit[i], debit[i]]);
  return { pairs, zero };
}

export function accountLabel(account: Account, all: boolean) {
  return account.name + (all ? " (" + account.ownerName + ")" : "");
}

export function summaryLine({ summary: s }: BalanceSheet) {
  return "Total credit: " + money(s.credit) + "     Total debit: " + money(s.debit) +
    "     Balance difference: " + money(s.difference) + "     " +
    (s.difference === "0" ? "Balanced" : "Balance mismatch detected");
}
