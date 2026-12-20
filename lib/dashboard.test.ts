import test from "node:test";
import assert from "node:assert/strict";
import { activityRange, inr, indiaDate } from "./dashboard";

test("IST midnight and month rollover, inclusive calendar periods", () => {
  const now = new Date("2026-12-31T18:30:00.000Z");
  assert.equal(indiaDate(new Date(now.getTime() - 1)), "2026-12-31");
  assert.equal(indiaDate(now), "2027-01-01");
  const period = (range: string) => activityRange(new URLSearchParams({ range }), now);
  assert.equal(period("yesterday").end, "2026-12-31");
  assert.equal(period("today").start, "2027-01-01");
  assert.equal(period("month").days, 1);
  assert.equal(period("7").start, "2026-12-26");
  assert.equal(period("30").days, 30);
  assert.equal(period("90").days, 90);
  assert.equal(activityRange(new URLSearchParams("range=custom&from=2024-02-28&to=2024-03-01")).days, 3);
  for (const query of ["range=x", "range=custom", "range=custom&from=2026-02-30&to=2026-03-01", "range=custom&from=2026-05-01&to=2026-04-01"])
    assert.throws(() => activityRange(new URLSearchParams(query)));
});

test("INR grouping preserves signed paise including sub-rupee negatives", () => {
  assert.equal(inr("-9"), "−₹0.09");
  assert.equal(inr("123456789"), "₹12,34,567.89");
  assert.equal(inr("900719925474099199"), "₹9,00,71,99,25,47,40,991.99");
});
