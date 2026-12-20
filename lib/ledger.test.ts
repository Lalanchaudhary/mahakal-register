import test from "node:test";
import assert from "node:assert/strict";
import { movement, money, partyKey, normalizeParty, partyName, suggestions, nextChoice } from "./ledger";

const partyId = "a".repeat(24);
const counterpartyId = "b".repeat(24);
const base = { partyId, counterpartyId, transactionDate: "2026-12-19" };

test("party creation normalizes whitespace and case, rejects empty names", () => {
  assert.equal(partyName("  Yogesh   gt "), "YOGESH GT");
  assert.equal(normalizeParty("sandy"), partyName(" SANDY "));
  for (const value of ["", "   ", null, "a".repeat(101)]) assert.throws(() => partyName(value));
});

test("reject missing and identical counterparties, invalid dates and competing amounts", () => {
  for (const fields of [{ counterpartyId: "" }, { counterpartyId: partyId }, { transactionDate: "2026-02-30" },
    { credit: "2", debit: "1" }, { credit: "" }]) assert.throws(() => movement({ ...base, credit: "1", ...fields }));
  for (const credit of ["0", "0.00", "-1", "1.001", "NaN", "Infinity", "1e5", null, Infinity, "99999999999999.99"])
    assert.throws(() => movement({ ...base, credit }));
});

test("credit and debit reverse the same two parties with integer paise", () => {
  const credit = movement({ ...base, credit: "0.09" });
  const debit = movement({ ...base, debit: "5000" });
  assert.equal(credit.amountInPaise, 9);
  assert.equal(debit.amountInPaise, 500000);
  assert.equal(credit.creditPartyId, partyId);
  assert.equal(debit.creditPartyId, counterpartyId);
  assert.equal(credit.debitPartyId, debit.creditPartyId);
  assert.equal(debit.debitPartyId, partyId);
  assert.equal(money(BigInt("-90071992547409999")), "-900719925474099.99");
  assert.equal(money(9), "0.09");
});

test("autocomplete matches prefixes and cycles both directions", () => {
  const names = ["SANDY", "SANJAY", "YOGESH GT"];
  assert.deepEqual(suggestions(names, "sa"), names.slice(0,2));
  assert.deepEqual(suggestions(names, "y"), names.slice(2));
  assert.deepEqual(suggestions(names, "GT"), []);
  assert.equal(nextChoice(1, 2, false), 0);
  assert.equal(nextChoice(0, 2, true), 1);
});

test("keyboard completion, Tab cycling, arrows, selection, focus handoff and Escape", () => {
  const list = ["SANDY", "SANJAY"];
  assert.deepEqual(partyKey("Tab", "SA", "SA", list, 0, false), { kind: "complete", index: 0, name: "SANDY" });
  assert.deepEqual(partyKey("Tab", "SANDY", "SA", list, 0, true), { kind: "complete", index: 1, name: "SANJAY" });
  assert.deepEqual(partyKey("ArrowUp", "SA", "SA", list, 0, false), { kind: "highlight", index: 1 });
  assert.deepEqual(partyKey("Enter", "SA", "SA", list, 1, false), { kind: "select", name: "SANJAY" });
  assert.deepEqual(partyKey("Tab", "SANDY", "", [], 0, true), { kind: "select", name: "SANDY" });
  assert.deepEqual(partyKey("Escape", "SA", "SA", list, 0, false), { kind: "close" });
  assert.equal(partyKey("Tab", "", "", [], 0, false), undefined);
});
