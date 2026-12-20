export class LedgerError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function normalizeParty(value: unknown) {
  return typeof value === "string" ? value.trim().replace(/\s+/gu, " ").toUpperCase() : "";
}

export function partyName(value: unknown) {
  const name = normalizeParty(value);
  if (!name || name.length > 100 || Array.from(name).some(c => c.charCodeAt(0) < 32)) throw new LedgerError("Enter a valid party name (1–100 characters)");
  return name;
}

export function movement(input: Record<string, unknown>) {
  const { partyId, counterpartyId, credit = "", debit = "", transactionDate, narration = "" } = input;
  if (typeof partyId !== "string" || typeof counterpartyId !== "string" ||
      ![partyId, counterpartyId].every(id => /^[a-f0-9]{24}$/.test(id))) throw new LedgerError("This name does not exist");
  if (partyId === counterpartyId) throw new LedgerError("Choose a different counterparty");
  if ((credit === "") === (debit === "")) throw new LedgerError("Enter either credit or debit");
  const value = credit === "" ? debit : credit;
  if (typeof value !== "string" || !/^\d{1,14}(\.\d{1,2})?$/.test(value)) throw new LedgerError("Enter a positive amount with up to two decimals");
  const [whole, fraction = ""] = value.split(".");
  const amountInPaise = Number(whole + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amountInPaise) || amountInPaise <= 0) throw new LedgerError("Amount must be positive and within range");
  if (typeof transactionDate !== "string" || !/^\d{4}-\d\d-\d\d$/.test(transactionDate) ||
      !Number.isFinite(Date.parse(transactionDate)) || new Date(transactionDate).toISOString().slice(0,10) !== transactionDate) throw new LedgerError("Invalid transaction date");
  if (typeof narration !== "string" || narration.length > 500) throw new LedgerError("Narration must be at most 500 characters");
  return {
    creditPartyId: credit === "" ? counterpartyId : partyId,
    debitPartyId: credit === "" ? partyId : counterpartyId,
    amountInPaise, transactionDate, narration: narration.trim(),
  };
}

export function money(paise: bigint | string | number) {
  const n = BigInt(paise);
  const digits = (n < 0 ? -n : n).toString().padStart(3, "0");
  return (n < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

export function suggestions(names: string[], prefix: string) {
  const key = normalizeParty(prefix);
  return key ? names.filter(name => name.startsWith(key)) : [];
}

export function nextChoice(index: number, size: number, backwards: boolean) {
  return (index + (backwards ? size - 1 : 1)) % size;
}

export function partyKey(key: string, value: string, prefix: string, matches: string[], index: number, exact: boolean) {
  const highlighted = matches[index];
  if (key === "Escape") return { kind: "close" } as const;
  if (key === "Enter" || (key === "Tab" && exact && (!highlighted || (value === highlighted && value === prefix)))) {
    return { kind: "select", name: highlighted || normalizeParty(value) } as const;
  }
  if (!matches.length) return;
  if (key === "ArrowDown" || key === "ArrowUp") {
    return { kind: "highlight", index: nextChoice(index, matches.length, key === "ArrowUp") } as const;
  }
  if (key === "Tab") {
    const next = value === highlighted ? nextChoice(index, matches.length, false) : index;
    return { kind: "complete", index: next, name: matches[next] } as const;
  }
}

export type Party = { id: string; name: string; createdAt: string; balance: string; count: number };
export type Summary = { id: string; name: string; parties: number; count: number; total: string };
export type Workspace = { self: string; superAdmin: boolean; admins: Summary[]; parties: Party[] };
export type Line = {
  sourceReportId?: string;
  id: string; version: number; transactionDate: string; counterpartyId: string;
  narration: string; credit: string; debit: string; balance: string;
};
