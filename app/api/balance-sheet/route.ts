import { endpoint } from "@/lib/ledger-api";
import { balanceSheet } from "@/lib/balance-sheet-api";

export const GET = endpoint(balanceSheet);
