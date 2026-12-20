import assert from "node:assert/strict";
import test from "node:test";
import { balancePdf } from "./balance-pdf";
import { reportRows, summaryLine } from "./balance-report";
import type { BalanceSheet } from "./balance-sheet-api";

const data: BalanceSheet = {
  business: "Accounts Ltd", workspace: "All Admins", all: true, asOfDate: "2026-12-18",
  superAdmin: true, self: "root", admins: [],
  accounts: Array.from({ length: 201 }, (_, i) => ({
    name: "Party " + i, id: String(i), ownerId: "A", ownerName: "Alice",
    balance: i === 200 ? "0" : i % 2 ? "-101" : "101", side: i === 200 ? "zero" : i % 2 ? "debit" : "credit",
  })),
  summary: { counts: { credit: 100, debit: 100, zero: 1 }, total: 201, credit: "10100", debit: "-10100", difference: "0" },
};

test("balance sheet pairs signed balances and hides zero accounts until requested", () => {
  const rows = reportRows(data, false);
  assert.equal(rows.pairs.length, 100);
  assert.equal(rows.zero.length, 0);
  assert.equal(reportRows(data, true).zero[0].name, "Party 200");
  assert.deepEqual(rows.pairs[0].map(a => a.balance), ["101", "-101"]);
  const mismatch = { ...data, summary: { ...data.summary, difference: "-1" } };
  assert.match(summaryLine(mismatch), /-0\.01 +Balance mismatch detected/);
});

test("landscape PDF repeats headers and prints server totals on each page", () => {
  const pdf = balancePdf(data, true);
  assert.ok(pdf.getNumberOfPages() > 1);
  assert.ok(pdf.internal.pageSize.width > pdf.internal.pageSize.height);
  const text = Buffer.from(pdf.output("arraybuffer")).toString("latin1");
  assert.equal(text.split("CREDIT / Party name").length - 1, pdf.getNumberOfPages());
  assert.equal(text.split(summaryLine(data)).length - 1, pdf.getNumberOfPages());
  assert.match(text, /Party 200/);
  assert.match(text, /Total credit: 101.00 +Total debit: -101.00/);
});
