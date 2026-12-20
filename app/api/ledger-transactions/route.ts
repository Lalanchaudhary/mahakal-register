import { endpoint, ledger, changeEntry } from "@/lib/ledger-api";

export const GET = endpoint(ledger);
export const POST = endpoint(changeEntry);
