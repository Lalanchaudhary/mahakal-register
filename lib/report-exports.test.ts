import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { createExcelBlob, createPdfBlob, filenameForReport, type ExportReport } from "./report-exports";

function makeReport(rowCount: number): ExportReport {
  return {
    title: `Export test ${rowCount}`,
    reportDate: "2026-12-18",
    rows: Array.from({ length: rowCount }, (_, index) => ({
      idName: `1RGUSER${index}50MJA`,
      percentage: "50",
      percentageUsed: "50",
      commissionPercent: index % 2 ? 10 : 5,
      clientPLPositive: index % 2 ? "0.00" : "10000.00",
      clientPLNegative: index % 2 ? "10000.00" : "0.00",
      afterPercentage: index % 2 ? "-5000.00" : "5000.00",
      commissionAmount: "350.00",
      settlementAmount: index % 2 ? "-4650.00" : "4650.00",
    })),
  };
}

test("Excel export keeps the nine columns, saved negatives, totals, filters, panes, and amount styles", async () => {
  const report = makeReport(2);
  report.title = "MANOJ JI DAILY ID HISAB 18-12-2026 (FRI)";
  const blob = await createExcelBlob(report);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]);
  const styles = strFromU8(files["xl/styles.xml"]);

  assert.match(sheet, /MANOJ JI DAILY ID HISAB 18-12-2026 \(FRI\)/);
  assert.match(sheet, /<pane ySplit="4" topLeftCell="A5"[^>]*state="frozen"/);
  assert.match(sheet, /<autoFilter ref="A4:I6"/);
  assert.match(sheet, /<c s="1" r="A4"/);
  assert.match(sheet, /<c s="2" r="C5"/);
  assert.match(sheet, /<c s="2" r="I6"/);
  assert.match(sheet, /<c[^>]*r="G5"[^>]*>[\s\S]*?<v>5<\/v>/);
  assert.match(sheet, /<c[^>]*r="G6"[^>]*>[\s\S]*?<v>10<\/v>/);
  assert.match(sheet, /<v>-5000<\/v>/);
  assert.match(sheet, /<v>-4650<\/v>/);
  assert.match(sheet, /<c[^>]*r="D6"[^>]*>[\s\S]*?<v>-10000<\/v>/);
  assert.match(sheet, /<row r="7"/);
  assert.match(styles, /<b\/>/);
  assert.match(styles, /numFmtId="164" formatCode="#,##0\.00/);
});

test("PDF filename uses the client name and report date", () => {
  const report = { ...makeReport(1), clientName: "Northwind Client" };
  assert.equal(filenameForReport(report, "pdf"), "Northwind-Client-2026-12-18.pdf");
});

test("PDF export paginates large reports and returns a landscape PDF", async () => {
  const report = makeReport(240);
  const blob = await createPdfBlob(report);
  const pdfBytes = new Uint8Array(await blob.arrayBuffer());
  const pdfText = Buffer.from(pdfBytes).toString("latin1");
  const pageCount = (pdfText.match(/\/Type \/Page\b/g) ?? []).length;
  const mediaBox = pdfText.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);

  assert.equal(blob.type, "application/pdf");
  assert.ok(pageCount > 1);
  assert.ok(mediaBox);
  assert.ok(Number(mediaBox[1]) > Number(mediaBox[2]), "PDF pages should be landscape.");
});

test("PDF export accepts row-specific commission rates and the saved report heading", async () => {
  const report = { ...makeReport(2), title: "MANOJ JI DAILY ID HISAB 18-12-2026 (FRI)" };
  const blob = await createPdfBlob(report);
  assert.equal(blob.type, "application/pdf");
  assert.ok(blob.size > 1000);
});
