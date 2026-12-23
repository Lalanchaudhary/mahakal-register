import assert from "node:assert/strict";
import test from "node:test";
import { reviewCalculation, settlementSides, checkedTotal } from "./invoice-settlement";
import { normalizeReportRows, validateRowsForFinalization } from "./daily-hisab";
import { downloadInvoiceJpg } from "./invoice-pdf";

test("zero amounts and zero percentages pass review and finalization, missing values fail", () => {
  for (const [amount, pct] of [["0", "55"], ["-1250.50", "0"], ["0.00", "0"]]) {
    assert.equal(reviewCalculation("ABC", amount, pct)?.settlementAmount, "0.00");
    const { rows } = normalizeReportRows([{ idName: "ABC", sourceClientPL: amount, percentage: pct, verified: true }]);
    assert.equal(validateRowsForFinalization(rows!), null);
  }
  for (const [amount, pct] of [["", "0"], ["bad", "50"], ["0", ""], ["5", "101"], ["5", "-1"]])
    assert.equal(reviewCalculation("ABC", amount, pct), null);
  assert.equal(reviewCalculation("ABC", "0", null), null);
  assert.equal(reviewCalculation("", "0", "0"), null);
  assert.equal(reviewCalculation("ABC", "-20", "20", "101"), null);
});

test("settlement uses the signed row total once and keeps precise paise", () => {
  assert.deepEqual(settlementSides("-15939.98"), { credit: "0.00", debit: "15939.98", zero: false });
  assert.deepEqual(settlementSides("0.01"), { credit: "0.01", debit: "0.00", zero: false });
  assert.deepEqual(settlementSides(checkedTotal([{ settlementAmount: "-0.10" }, { settlementAmount: "0.10" }])),
    { credit: "0.00", debit: "0.00", zero: true });
  assert.throws(() => checkedTotal([{ settlementAmount: null }]));
});

test("failed JPG persistence retries the JPG only and downloads the regenerated file", async t => {
  const oldReader = globalThis.FileReader;
  const oldDocument = globalThis.document;
  const oldFetch = globalThis.fetch;
  t.after(() => { Object.assign(globalThis, { fetch: oldFetch, FileReader: oldReader, document: oldDocument }); });
  let writes = 0, downloads = 0;
  const row = reviewCalculation("ABC", "200", "50")!;
  Object.assign(globalThis, {
    FileReader: class {
      result = "";
      onload?: () => void;
      async readAsDataURL(blob: Blob) {
        this.result = "data:image/jpeg;base64," + Buffer.from(await blob.arrayBuffer()).toString("base64");
        this.onload?.();
      }
    },
    document: { createElement: (tag: string) => tag === "canvas" ? {
      getContext: () => ({ measureText: () => ({ width: 10 }), fillRect() {}, fillText() {}, strokeRect() {} }),
      toBlob: (done: (blob: Blob) => void) => done(new Blob([new Uint8Array([255, 216, 255])], { type: "image/jpeg" })),
    } : { click: () => { downloads++; } } },
  });
  globalThis.fetch = async (url, init) => {
    if (init?.method === "POST") {
      assert.equal(url, "/api/reports/abc/pdf");
      const body = JSON.parse(String(init.body));
      assert.match(body.pdfDataUrl, /^data:image\/jpeg;base64,\/9j\//);
      assert.equal(body.version, 2);
      writes++;
      return Response.json({ success: writes > 1 }, { status: writes === 1 ? 503 : 200 });
    }
    if (url === "/api/business-settings") return Response.json({ success: false });
    assert.equal(url, "/api/reports/abc");
    return Response.json({ success: true, data: { _id: "abc", __v: 2, title: "ABC", reportDate: "2026-12-19", rows: [row] } });
  };
  await assert.rejects(downloadInvoiceJpg("abc"), /JPG could not be saved/);
  assert.equal(downloads, 0);
  await downloadInvoiceJpg("abc");
  assert.equal(writes, 2);
  assert.equal(downloads, 1);
});
