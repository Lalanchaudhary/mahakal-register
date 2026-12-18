import assert from "node:assert/strict";
import test from "node:test";
import { amountCellValue, sourceAmountFromCell } from "./settlement-editor";

test("editable amount cells retain text while separating positive and negative source amounts", () => {
  assert.equal(amountCellValue("125.50", "positive"), "125.50");
  assert.equal(amountCellValue("-125.50", "positive"), "0.00");
  assert.equal(amountCellValue("-125.50", "negative"), "-125.50");
  assert.equal(amountCellValue("125.50", "negative"), "0.00");
  assert.equal(sourceAmountFromCell("200", "positive"), "200");
  assert.equal(sourceAmountFromCell("200", "negative"), "-200");
  assert.equal(sourceAmountFromCell("-200", "negative"), "-200");
  assert.equal(sourceAmountFromCell("", "negative"), "");
});
