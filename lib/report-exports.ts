import { sumMoney } from "./financial-calculations";

export type ExportTransaction = {
  idName: string;
  percentage: string;
  percentageUsed: string | null;
  commissionPercent: number;
  clientPLPositive: string | null;
  clientPLNegative: string | null;
  afterPercentage: string | null;
  commissionAmount: string | null;
  settlementAmount: string | null;
};

export type ExportReport = {
  title: string;
  reportDate: string;
  clientName?: string;
  reportNumber?: string;
  businessName?: string;
  businessAddress?: string;
  businessContact?: string;
  logoDataUrl?: string | null;
  rows: ExportTransaction[];
};

export type ExportFormat = "xlsx" | "pdf";

const HEADERS = ["SR. NO.", "ID NAME", "CL AMT (+)", "CL AMT (-)", "%", "AFTER %", "COMM.", "COMM. AMT", "SET. AMT"];
const MONEY_COLUMNS = ["clientPLPositive", "clientPLNegative", "afterPercentage", "commissionAmount", "settlementAmount"] as const;

function numberCell(value: string | null | undefined) {
  if (value === null || value === undefined || value === "") return 0;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function amountText(value: string | null | undefined) {
  const raw = value ?? "0.00";
  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimals = fraction.length >= 2 ? fraction : fraction.padEnd(2, "0");
  return `${negative ? "-" : ""}${groupedWhole}.${decimals}`;
}

function negativeAmountText(value: string | null | undefined) {
  const amount = amountText(value);
  return Number(value ?? 0) === 0 ? amount : `-${amount}`;
}

function printableUsername(value: string) {
  return value.match(/.{1,12}/g)?.join("\n") ?? value;
}

function reportTotals(report: ExportReport) {
  return Object.fromEntries(MONEY_COLUMNS.map((key) => [
    key,
    sumMoney(report.rows.map((row) => row[key] ?? "0")),
  ])) as Record<(typeof MONEY_COLUMNS)[number], string>;
}

function exportFilename(report: ExportReport, extension: ExportFormat) {
  const label = (extension === "pdf" ? report.clientName : report.title) || report.title;
  const title = label.trim().replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return `${title || "ID-Hisab"}-${report.reportDate}.${extension}`;
}

function worksheetXmlWithFreezeAndStyles(xml: string, transactionCount: number) {
  const headerRow = 4;
  const firstDataRow = 5;
  const totalsRow = transactionCount + 5;
  let sheet = xml;
  sheet = sheet.replace(/<sheetViews>([\s\S]*?)<\/sheetViews>/, (_match, views: string) => {
    const frozen = views.replace(/<sheetView([^>]*)>/, '<sheetView$1><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/>');
    return `<sheetViews>${frozen}</sheetViews>`;
  });

  const headerMatch = new RegExp(`<row r="${headerRow}"[^>]*>[\\s\\S]*?<\\/row>`);
  sheet = sheet.replace(headerMatch, (row) => row.replace(/<c (r="[A-I]4")/g, '<c s="1" $1'));
  const moneyCols = ["C", "D", "F", "H", "I"];
  for (const column of moneyCols) {
    for (let row = firstDataRow; row <= totalsRow; row += 1) {
      const cellPattern = new RegExp(`<c (r="${column}${row}")`);
      sheet = sheet.replace(cellPattern, '<c s="2" $1');
    }
  }
  sheet = sheet.replace(/<row r="1"[^>]*>([\s\S]*?)<\/row>/, (row) => row.replace('<c r="A1"', '<c s="3" r="A1"'));
  return sheet;
}

function styleWorkbookXml(xml: string) {
  let styles = xml;
  styles = styles.replace(/<fonts count="(\d+)">/, (_match, count: string) => `<fonts count="${Number(count) + 2}">`)
    .replace("</fonts>", '<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF173B66"/><name val="Calibri"/></font></fonts>');
  if (/<numFmts\b/.test(styles)) {
    styles = styles.replace(/<numFmts count="(\d+)">/, (_match, count: string) => `<numFmts count="${Number(count) + 1}">`)
      .replace("</numFmts>", '<numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts>');
  } else {
    styles = styles.replace("<fonts", '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts><fonts');
  }
  styles = styles.replace(/<cellXfs count="(\d+)">/, (_match, count: string) => `<cellXfs count="${Number(count) + 3}">`)
    .replace("</cellXfs>", '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>');
  return styles;
}

export async function createExcelBlob(report: ExportReport) {
  const XLSX = await import("xlsx");
  const totals = reportTotals(report);
  const data = [
    [report.title],
    [`Report date: ${report.reportDate}`],
    [],
    HEADERS,
    ...report.rows.map((row, index) => [
      index + 1,
      row.idName,
      numberCell(row.clientPLPositive),
      -numberCell(row.clientPLNegative),
      numberCell(row.percentageUsed ?? row.percentage),
      numberCell(row.afterPercentage),
      numberCell(row.clientPLNegative) > 0 ? row.commissionPercent : "",
      numberCell(row.commissionAmount),
      numberCell(row.settlementAmount),
    ]),
    ["", "TOTAL", numberCell(totals.clientPLPositive), -numberCell(totals.clientPLNegative), "", numberCell(totals.afterPercentage), "", numberCell(totals.commissionAmount), numberCell(totals.settlementAmount)],
  ];
  const worksheet = XLSX.utils.aoa_to_sheet(data);
  worksheet["!cols"] = [
    { wch: 9 }, { wch: 30 }, { wch: 18 }, { wch: 18 }, { wch: 10 },
    { wch: 18 }, { wch: 11 }, { wch: 18 }, { wch: 18 },
  ];
  worksheet["!autofilter"] = { ref: `A4:I${Math.max(4, report.rows.length + 4)}` };

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "ID Hisab");
  const array = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import("fflate");
  const files = unzipSync(new Uint8Array(array));
  const sheetXml = files["xl/worksheets/sheet1.xml"];
  const styleXml = files["xl/styles.xml"];
  if (sheetXml) files["xl/worksheets/sheet1.xml"] = strToU8(worksheetXmlWithFreezeAndStyles(strFromU8(sheetXml), report.rows.length));
  if (styleXml) files["xl/styles.xml"] = strToU8(styleWorkbookXml(strFromU8(styleXml)));
  const zipped = zipSync(files, { level: 6 });
  return new Blob([new Uint8Array(zipped).buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}



export async function createPdfBlob(report: ExportReport) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  const document = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
    compress: true,
  });

  const totals = reportTotals(report);
  const businessName = report.businessName?.trim() || "ID Hisab Manager";
  const pageWidth = document.internal.pageSize.getWidth();
  const pageHeight = document.internal.pageSize.getHeight();

  const left = 8;
  const right = pageWidth - 8;

  // BUSINESS LOGO
  if (report.logoDataUrl && /^data:image\/(png|jpeg);base64,/i.test(report.logoDataUrl)) {
    try {
      document.addImage(
        report.logoDataUrl,
        /^data:image\/png/i.test(report.logoDataUrl) ? "PNG" : "JPEG",
        left,
        7,
        15,
        15
      );
    } catch {
      // Ignore invalid logo
    }
  }

  // BUSINESS NAME
  const textX = report.logoDataUrl ? 27 : left;

  document.setFont("helvetica", "bold");
  document.setFontSize(16);
  document.setTextColor(15, 32, 57);
  document.text(businessName, textX, 13, { maxWidth: 115 });

  document.setFont("helvetica", "bold");
  document.setFontSize(9);
  document.setTextColor(65, 75, 90);

  let infoY = 20;

  if (report.businessAddress) {
    document.text(report.businessAddress, textX, infoY, {
      maxWidth: 110,
    });
    infoY += 5;
  }

  if (report.businessContact) {
    document.text(report.businessContact, textX, infoY, {
      maxWidth: 110,
    });
  }

  // REPORT DETAILS
  document.setFont("helvetica", "bold");
  document.setFontSize(14);
  document.setTextColor(15, 32, 57);

  document.text(report.title, right, 11, {
    align: "right",
    maxWidth: 155,
  });

  document.setFont("helvetica", "bold");
  document.setFontSize(9);
  document.setTextColor(65, 75, 90);

  document.text(
    `Report No. ${report.reportNumber || report.reportDate}`,
    right,
    18,
    { align: "right" }
  );

  document.text(`Date: ${report.reportDate}`, right, 23, {
    align: "right",
  });

  document.text(`Client: ${report.clientName?.trim() || "—"}`, right, 28, {
    align: "right",
  });

  // SUMMARY CARDS
  const summaryItems = [
    ["TOTAL POSITIVE AMOUNT", amountText(totals.clientPLPositive)],
    ["TOTAL NEGATIVE AMOUNT", negativeAmountText(totals.clientPLNegative)],
    ["TOTAL COMMISSION", amountText(totals.commissionAmount)],
    ["NET SETTLEMENT", amountText(totals.settlementAmount)],
  ];

  const cardY = 33;
  const cardWidth = (pageWidth - 16 - 12) / 4;
  const cardHeight = 16;

  summaryItems.forEach(([label, value], index) => {
    const x = left + index * (cardWidth + 4);

    document.setDrawColor(170, 180, 195);
    document.setFillColor(255, 245, 120);

    document.roundedRect(
      x,
      cardY,
      cardWidth,
      cardHeight,
      1.5,
      1.5,
      "FD"
    );

    document.setFont("helvetica", "bold");
    document.setFontSize(8);
    document.setTextColor(40, 45, 55);

    document.text(label, x + 3, cardY + 5);

    document.setFont("helvetica", "bold");
    document.setFontSize(12);
    document.setTextColor(15, 32, 57);

    document.text(value, x + 3, cardY + 12.5);
  });

  // TABLE BODY
  const body = report.rows.map((row, index) => [
    String(index + 1),
    printableUsername(row.idName),
    amountText(row.clientPLPositive),
    negativeAmountText(row.clientPLNegative),
    `${row.percentageUsed ?? row.percentage}%`,
    amountText(row.afterPercentage),
    numberCell(row.clientPLNegative) > 0
      ? `${row.commissionPercent}%`
      : "",
    amountText(row.commissionAmount),
    amountText(row.settlementAmount),
  ]);

  // TOTAL ROW
  body.push([
    "",
    "TOTAL",
    amountText(totals.clientPLPositive),
    negativeAmountText(totals.clientPLNegative),
    "",
    amountText(totals.afterPercentage),
    "",
    amountText(totals.commissionAmount),
    amountText(totals.settlementAmount),
  ]);

  const totalRowIndex = body.length - 1;
  const pageCountToken = "{total_pages_count_string}";

  // PDF TABLE
  autoTable(document, {
    head: [HEADERS],
    body,

    startY: 53,

    margin: {
      top: 9,
      right: 8,
      bottom: 14,
      left: 8,
    },

    tableWidth: "auto",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    theme: "grid",

    // BODY FONT
    styles: {
      font: "helvetica",
      fontStyle: "bold",
      fontSize: 10,
      cellPadding: 2.2,
      minCellHeight: 8,
      overflow: "ellipsize",
      valign: "middle",
      textColor: [35, 42, 52],
      lineColor: [160, 170, 185],
      lineWidth: 0.2,
    },

    // HEADER DESIGN
    headStyles: {
      fillColor: [255, 235, 0],
      textColor: [0, 0, 0],
      fontStyle: "bold",
      fontSize: 11,
      minCellHeight: 10,
      halign: "center",
      valign: "middle",
    },

    // COLUMN WIDTHS
    columnStyles: {
      0: { cellWidth: 13, halign: "center" },
      1: { cellWidth: 47, halign: "left" },
      2: { cellWidth: 32, halign: "right" },
      3: { cellWidth: 32, halign: "right" },
      4: { cellWidth: 15, halign: "center" },
      5: { cellWidth: 32, halign: "right" },
      6: { cellWidth: 16, halign: "center" },
      7: { cellWidth: 32, halign: "right" },
      8: { cellWidth: 32, halign: "right" },
    },

    // ROW COLORS AND TOTAL HIGHLIGHT
    didParseCell: (data) => {
      if (data.section !== "body") return;

      // Alternate row colors
      if (
        data.row.index % 2 === 1 &&
        data.row.index !== totalRowIndex
      ) {
        data.cell.styles.fillColor = [245, 249, 255];
      }

      // TOTAL ROW
      if (data.row.index === totalRowIndex) {
        data.cell.styles.fillColor = [255, 235, 0];
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fontSize = 10;
        data.cell.styles.textColor = [0, 0, 0];
        data.cell.styles.minCellHeight = 10;
      }

      // NEGATIVE AMOUNTS IN RED
      if (
        data.column.index >= 2 &&
        data.column.index !== 4 &&
        data.column.index !== 6
      ) {
        const value = String(data.cell.raw ?? "");

        if (value.startsWith("-")) {
          data.cell.styles.textColor = [190, 25, 40];
        }
      }
    },

    // FOOTER
    didDrawPage: (data) => {
      document.setDrawColor(190, 198, 208);

      document.line(
        left,
        pageHeight - 10,
        right,
        pageHeight - 10
      );

      document.setFont("helvetica", "bold");
      document.setFontSize(9);
      document.setTextColor(65, 75, 90);

      document.text(businessName, left, pageHeight - 5);

      document.setFont("helvetica", "bold");
      document.setFontSize(8);

      document.text(
        "Confidential - Client Settlement Statement",
        pageWidth / 2,
        pageHeight - 5,
        { align: "center" }
      );

      document.text(
        `Page ${data.pageNumber} of ${pageCountToken}`,
        right,
        pageHeight - 5,
        { align: "right" }
      );
    },
  });

  if (typeof document.putTotalPages === "function") {
    document.putTotalPages(pageCountToken);
  }

  return document.output("blob");
}



export function filenameForReport(report: ExportReport, format: ExportFormat) {
  return exportFilename(report, format);
}
