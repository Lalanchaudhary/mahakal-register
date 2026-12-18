import assert from "node:assert/strict";
import test from "node:test";
import { calculateFinancialRow, FIXED_COMMISSION_PERCENT, resolveIDPercentage, sumMoney } from "./financial-calculations";
import { DEFAULT_USERNAME_PATTERN } from "./ocr-parser";

test("calculates positive Client P/L on ID percentage before fixed commission", () => {
  assert.deepEqual(calculateFinancialRow({
    srNo: 1,
    idName: "1RGANIL50MJA",
    sourceClientPL: "+10000",
    idPercentage: 50,
  }), {
    srNo: 1,
    idName: "1RGANIL50MJA",
    clientPLPositive: "10000.00",
    clientPLNegative: "0.00",
    percentage: "50",
    afterPercentage: "5000.00",
    commissionPercent: 7,
    commissionAmount: "350.00",
    settlementAmount: "4650.00",
  });
});

test("calculates negative Client P/L with an absolute commission and preserved sign", () => {
  const result = calculateFinancialRow({
    srNo: 2,
    idName: "1RGANIL50MJA",
    sourceClientPL: "-10000",
    idPercentage: "50.00",
  });
  assert.equal(result?.clientPLPositive, "0.00");
  assert.equal(result?.clientPLNegative, "10000.00");
  assert.equal(result?.afterPercentage, "-5000.00");
  assert.equal(result?.commissionPercent, FIXED_COMMISSION_PERCENT);
  assert.equal(result?.commissionAmount, "350.00");
  assert.equal(result?.settlementAmount, "-4650.00");
});

test("recalculates positive and negative settlement with each row's commission percentage", () => {
  const positive = calculateFinancialRow({ srNo: 1, idName: "ID", sourceClientPL: "10000", idPercentage: 50, commissionPercent: 5 });
  const negative = calculateFinancialRow({ srNo: 2, idName: "ID", sourceClientPL: "-10000", idPercentage: 50, commissionPercent: 10 });
  assert.equal(positive?.commissionPercent, 5);
  assert.equal(positive?.commissionAmount, "250.00");
  assert.equal(positive?.settlementAmount, "4750.00");
  assert.equal(negative?.commissionPercent, 10);
  assert.equal(negative?.commissionAmount, "500.00");
  assert.equal(negative?.settlementAmount, "-4500.00");
  assert.equal(calculateFinancialRow({ srNo: 3, idName: "ID", sourceClientPL: "100", idPercentage: 50, commissionPercent: 100.01 }), null);
});

test("keeps zero rows at zero", () => {
  const result = calculateFinancialRow({ srNo: 3, idName: "IDZERO50MJA", sourceClientPL: "0", idPercentage: 50 });
  assert.equal(result?.clientPLPositive, "0.00");
  assert.equal(result?.clientPLNegative, "0.00");
  assert.equal(result?.afterPercentage, "0.00");
  assert.equal(result?.commissionAmount, "0.00");
  assert.equal(result?.settlementAmount, "0.00");
});

test("uses decimal arithmetic and rounds final values to cents without losing negative sign", () => {
  const positive = calculateFinancialRow({ srNo: 1, idName: "A50MJA", sourceClientPL: "0.05", idPercentage: "50" });
  const negative = calculateFinancialRow({ srNo: 2, idName: "A50MJA", sourceClientPL: "-0.05", idPercentage: "50" });
  assert.equal(positive?.afterPercentage, "0.03");
  assert.equal(positive?.settlementAmount, "0.02");
  assert.equal(negative?.afterPercentage, "-0.03");
  assert.equal(negative?.settlementAmount, "-0.02");
});

test("rejects invalid Client P/L or an out-of-range ID percentage", () => {
  assert.equal(calculateFinancialRow({ srNo: 1, idName: "ID", sourceClientPL: "Balance 500", idPercentage: 50 }), null);
  assert.equal(calculateFinancialRow({ srNo: 1, idName: "ID", sourceClientPL: "100", idPercentage: 101 }), null);
});

test("sums report totals without floating-point addition errors", () => {
  assert.equal(sumMoney(["0.10", "0.20", "-0.03"]), "0.27");
  assert.equal(sumMoney([]), "0.00");
});

test("prefers ID Master mappings and does not infer percentages from username digits", () => {
  const mapped = resolveIDPercentage("1rganil50mja", [{ idName: "1RGANIL50MJA", percentage: 40 }], DEFAULT_USERNAME_PATTERN);
  assert.deepEqual(mapped, { percentage: "40", source: "ID Master", ambiguous: false, message: "" });

  const fallback = resolveIDPercentage("AAKASHTH", [{ idName: "AAKASHTH", percentage: 42 }], DEFAULT_USERNAME_PATTERN);
  assert.deepEqual(fallback, { percentage: "42", source: "ID Master", ambiguous: false, message: "" });
});

test("flags duplicate ID Master records and missing mappings without parsing username digits", () => {
  const duplicate = resolveIDPercentage("1RGANIL50MJA", [
    { idName: "1RGANIL50MJA", percentage: 40 },
    { idName: "1RGANIL50MJA", percentage: 50 },
  ], DEFAULT_USERNAME_PATTERN);
  assert.equal(duplicate.ambiguous, true);
  assert.equal(duplicate.percentage, null);
  assert.equal(duplicate.source, null);

  const missing = resolveIDPercentage("UNPARSEABLE", [], DEFAULT_USERNAME_PATTERN);
  assert.equal(missing.ambiguous, true);
  assert.equal(missing.percentage, null);
});
