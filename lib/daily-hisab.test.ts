import assert from "node:assert/strict";
import test from "node:test";
import DailyHisabReport from "../models/DailyHisabReport";
import {
  makeReportSnapshot,
  dailyHisabHeading,
  numberedHeading,
  normalizeReportRows,
  validateReportMetadata,
  validateRowsForFinalization,
} from "./daily-hisab";

test("a manual invoice without images passes finalization and database validation", async () => {
  const { rows } = normalizeReportRows([{
    rowId: "manual-1", idName: "AJ12TH", originalIDName: "",
    sourceClientPL: "-4499", originalClientPL: "", percentage: "12",
    percentageSource: "Manual", extractionMethod: "manual", verified: true, screenshotRefs: [],
  }]);
  assert.ok(rows);
  assert.equal(rows[0].originalClientPL, "-4499");
  assert.equal(rows[0].originalIDName, "AJ12TH");
  assert.ok(!validateRowsForFinalization(rows));
  await new DailyHisabReport({
    title: "Manual invoice", reportDate: "2026-12-25", status: "finalized",
    rows, numberOfIDs: 1, screenshotRefs: [], screenshotIds: [],
  }).validate();
});

test("same-day slips get sequential headings and keep their number when edited", () => {
  const base = dailyHisabHeading("MANOJ JI", "2026-12-23");
  const titles = ["OTHER JI", base + " EXTRA"];
  for (const suffix of ["", " - 2", " - 3", " - 4"]) {
    const title = numberedHeading(base, titles);
    assert.equal(title, base + suffix);
    titles.push(title);
  }
  assert.equal(numberedHeading(base, titles, titles[3]), base + " - 2");
  assert.equal(numberedHeading(base, [base.toLowerCase(), base + " - 9"]), base + " - 10");
});

test("normalizes and recalculates report rows with the default commission", () => {
  const result = normalizeReportRows([{
    rowId: "row-1",
    idName: "1rganil50mja",
    originalIDName: "1RGANIL50MJA",
    sourceClientPL: "+10000",
    originalClientPL: "+10000",
    percentage: "50",
    percentageSource: "ID Master",
    verified: true,
  }]);
  assert.equal(result.error, undefined);
  assert.equal(result.rows?.[0].idName, "1RGANIL50MJA");
  assert.equal(result.rows?.[0].originalClientPL, "+10000");
  assert.equal(result.rows?.[0].percentageUsed, "50");
  assert.equal(result.rows?.[0].commissionPercent, 7);
  assert.equal(result.rows?.[0].afterPercentage, "5000.00");
  assert.equal(result.rows?.[0].commissionAmount, "350.00");
  assert.equal(result.rows?.[0].settlementAmount, "4650.00");
});

test("stores row commission, recalculates derived values, and rejects commission outside 0 to 100", () => {
  const result = normalizeReportRows([{
    rowId: "row-commission", idName: "ID", sourceClientPL: "-10000", percentage: "50", commissionPercent: 8, verified: true,
  }]);
  assert.equal(result.rows?.[0].commissionPercent, 8);
  assert.equal(result.rows?.[0].commissionAmount, "400.00");
  assert.equal(result.rows?.[0].settlementAmount, "-4600.00");
  assert.match(normalizeReportRows([{ idName: "ID", sourceClientPL: "100", percentage: "50", commissionPercent: 101 }]).error ?? "", /commission must be between 0% and 100%/);
});

test("generates the requested heading format from the entered name and selected date", () => {
  assert.equal(dailyHisabHeading("MANOJ JI", "2026-12-18"), "MANOJ JI DAILY ID HISAB 18-12-2026 (FRI)");
  assert.equal(dailyHisabHeading("", "2026-12-21"), "DAILY ID HISAB 21-12-2026 (MON)");
});

test("keeps the first saved Client P/L immutable when a row is edited", () => {
  const initial = normalizeReportRows([{
    rowId: "row-1", idName: "ID50MJA", sourceClientPL: "10000", originalClientPL: "10000", percentage: "50", verified: true,
  }]).rows!;
  const edited = normalizeReportRows([{
    rowId: "row-1", idName: "ID50MJA", sourceClientPL: "12000", originalClientPL: "99999", percentage: "60", verified: true,
  }], initial).rows!;
  assert.equal(edited[0].originalClientPL, "10000");
  assert.equal(edited[0].sourceClientPL, "12000");
  assert.equal(edited[0].percentageUsed, "60");
  assert.equal(edited[0].afterPercentage, "7200.00");
  assert.equal(edited[0].commissionAmount, "504.00");
  assert.equal(edited[0].settlementAmount, "6696.00");
});

test("rejects duplicate usernames and requires verification to finalize", () => {
  const duplicate = normalizeReportRows([
    { rowId: "a", idName: "same-id", sourceClientPL: "1", percentage: "50" },
    { rowId: "b", idName: " SAME-ID ", sourceClientPL: "2", percentage: "50" },
  ]);
  assert.match(duplicate.error ?? "", /Duplicate username/);

  const unverified = normalizeReportRows([
    { rowId: "a", idName: "ID50MJA", sourceClientPL: "100", percentage: "50", verified: false },
  ]).rows!;
  assert.match(validateRowsForFinalization(unverified) ?? "", /Verify row 1/);
});

test("validates real calendar dates and snapshots preserve before-edit values", () => {
  assert.ok("error" in validateReportMetadata("Daily Hisab", "2026-02-30"));
  const rows = normalizeReportRows([{
    rowId: "row-1", idName: "ID50MJA", sourceClientPL: "100", originalClientPL: "80", percentage: "50", verified: true,
  }]).rows!;
  const report = {
    title: "Daily Hisab",
    reportDate: "2026-12-18",
    screenshotRefs: ["screen.png"],
    numberOfIDs: 1,
    status: "finalized",
    rows,
  };
  const snapshot = makeReportSnapshot(report);
  rows[0].sourceClientPL = "200";
  assert.equal(snapshot.rows[0].sourceClientPL, "100");
  assert.equal(snapshot.rows[0].originalClientPL, "80");
});
