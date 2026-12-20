import { LedgerError, money } from "./ledger";

export const ranges = {
  today: "Today", yesterday: "Yesterday", "7": "Last 7 Days", "30": "Last 30 Days",
  "90": "Last 90 Days", month: "This Month", custom: "Custom Date Range",
};

export function indiaDate(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(now);
}

export function shiftDate(day: string, by: number) {
  return new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10);
}

export function activityRange(params: URLSearchParams, now = new Date()) {
  const today = indiaDate(now);
  const period = params.get("range") || "7";
  let start = today, end = today;
  if (period === "yesterday") start = end = shiftDate(today, -1);
  else if (period === "month") start = today.slice(0, 8) + "01";
  else if (["7", "30", "90"].includes(period)) start = shiftDate(today, 1 - Number(period));
  else if (period === "custom") {
    start = params.get("from") ?? "";
    end = params.get("to") ?? "";
    if (![start, end].every(day => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(day) &&
      Number.isFinite(Date.parse(day)) && shiftDate(day, 0) === day) || start > end) {
      throw new LedgerError("Choose valid dates with the start on or before the end.");
    }
  } else if (period !== "today") throw new LedgerError("Invalid date range");
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1;
  return { today, start, end, days, step: Math.ceil(days / 90) };
}

export function inr(paise: string) {
  const [rupees, cents] = money(paise).split(".");
  return (rupees.startsWith("-") ? "−" : "") + "₹" + BigInt(rupees.replace("-", "")).toLocaleString("en-IN") + "." + cents;
}

export type Dashboard = {
  name: string; superAdmin: boolean; today: string; start: string; end: string;
  options: { id: string; name: string }[];
  totals: { admins: number; active: number; accounts: number; transactions: number; today: number; invoices: number; positive: string; negative: string; unassigned: number };
  overview: { id: string; name: string; accounts: number; transactions: number; today: number; invoices: number; last: string | null }[];
  chart: { start: string; end: string; count: number }[];
  entries: { id: string; date: string; admin?: string; credit: string; debit: string; amount: string; narration: string }[];
  invoices: { id: string; title: string; date: string; count: number; status: string; settlement: string }[];
};
