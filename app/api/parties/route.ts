import { endpoint, parties, saveParty } from "@/lib/ledger-api";

export const GET = endpoint(parties);
export const POST = endpoint(saveParty);
