import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import type { BalanceSheet } from "./balance-sheet-api";
import { accountLabel, reportRows, summaryLine } from "./balance-report";
import { money } from "./ledger";

export function balancePdf(data: BalanceSheet, zeros: boolean) {
  const doc = new jsPDF({ orientation: "landscape", format: "a4" });
  const { pairs, zero } = reportRows(data, zeros);
  const body = pairs.map(pair => pair.flatMap(a => a ? [accountLabel(a, data.all), money(a.balance)] : ["", ""]));
  if (zero.length) {
    body.push(["Zero balance accounts", "", "", ""]);
    for (const a of zero) body.push([accountLabel(a, data.all), "0.00", "", ""]);
  }
  const heading = data.business + "  |  Balance Sheet";
  const scope = "As of " + data.asOfDate + "   |   " + data.workspace + "   |   INR";
  doc.setFontSize(11);
  const lines = [...doc.splitTextToSize(heading, 270), ...doc.splitTextToSize(scope, 270)];
  const top = 8 + lines.length * 5;
  autoTable(doc, {
    margin: { top, bottom: 16, left: 9, right: 9 },
    head: [["CREDIT / Party name", "Balance", "DEBIT / Party name", "Balance"]],
    body, showHead: "everyPage", rowPageBreak: "avoid",
    styles: { fontSize: 9, cellPadding: 1.4 },
    headStyles: { fillColor: [30, 41, 59] },
    columnStyles: { 0: { cellWidth: 92 }, 1: { cellWidth: 47.5, halign: "right" },
      2: { cellWidth: 92 }, 3: { cellWidth: 47.5, halign: "right" } },
    didDrawPage: ({ pageNumber }) => {
      doc.setTextColor(30, 41, 59).setFontSize(11).text(lines, 9, 9);
      doc.setFontSize(9).text(summaryLine(data), 9, 202);
      doc.text("Page " + pageNumber, 287, 202, { align: "right" });
    },
  });
  return doc;
}
