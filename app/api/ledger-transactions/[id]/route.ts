import { endpoint, changeEntry } from "@/lib/ledger-api";

export const PATCH = endpoint(changeEntry);
export const DELETE = endpoint(changeEntry);
