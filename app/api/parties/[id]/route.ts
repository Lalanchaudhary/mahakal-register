import { endpoint, parties, saveParty, removeParty } from "@/lib/ledger-api";

export const GET = endpoint(parties);
export const PATCH = endpoint(saveParty);
export const DELETE = endpoint(removeParty);
