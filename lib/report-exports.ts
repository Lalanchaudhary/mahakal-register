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

export type ExportFormat = "xlsx" | "jpg";

const HEADERS = ["SR. NO.", "ID NAME", "CL AMT (+)", "CL AMT (-)", "%", "AFTER %", "COMM.", "COMM. AMT", "SET. AMT"];
const MONEY_COLUMNS = ["clientPLPositive", "clientPLNegative", "afterPercentage", "commissionAmount", "settlementAmount"] as const;

function numberCell(value: string | null | undefined) {
  if (value === null || value === undefined || value === "") return 0;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function reportTotals(report: ExportReport) {
  return Object.fromEntries(MONEY_COLUMNS.map((key) => [
    key,
    sumMoney(report.rows.map((row) => row[key] ?? "0")),
  ])) as Record<(typeof MONEY_COLUMNS)[number], string>;
}

function exportFilename(report: ExportReport, extension: ExportFormat) {
  const label = (extension === "jpg" ? report.clientName : report.title) || report.title;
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



export function filenameForReport(report: ExportReport, format: ExportFormat) {
  return exportFilename(report, format);
}

const indianMoney = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function jpgRows(report: ExportReport) {
  const totals = reportTotals(report);
  const money = (value: string | null) => indianMoney.format(numberCell(value));
  const net = money(totals.settlementAmount);
  const rate = (value: number) => value.toFixed(2) + "%";
  const rows = report.rows.map((row, index) => {
    const loss = Math.abs(numberCell(row.clientPLNegative));
    const gain = numberCell(row.clientPLPositive);
    return [
      String(index + 1), row.idName, gain ? String(gain) : "", loss ? indianMoney.format(-loss) : "",
      rate(numberCell(row.percentageUsed ?? row.percentage)), money(row.afterPercentage),
      loss ? rate(row.commissionPercent) : "", money(row.commissionAmount), money(row.settlementAmount),
    ];
  });
  // Keep the last numbered line for the settlement, without unused spreadsheet rows.
  return [
    ["0", "", "S", String(-Math.abs(numberCell(totals.clientPLNegative))), "", money(totals.afterPercentage), "", money(totals.commissionAmount), net],
    HEADERS,
    ...rows,
    [String(rows.length + 1), "", "", "", "", "0.00", "", net, net.startsWith("-") ? "MERA" : net === "0.00" ? "SETTLED" : "APKA"],
  ];
}

export function renderReportCanvas(report: ExportReport) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image export is unavailable in this browser.");
  const rows = jpgRows(report);
  const title = report.title.replace(/ (\([A-Z]{3}\))$/, "$1");
  const font = (size: number) => 'bold ' + size + 'px Verdana, Arial, sans-serif';
  const widths = [88, 155, 155, 155, 88, 155, 88, 170, 170];
  const sizes = [18, 20];
  rows.forEach((row, i) => {
    ctx.font = font(sizes[i] ?? 16);
    row.forEach((value, j) => {
      widths[j] = Math.max(widths[j], Math.ceil(ctx.measureText(value).width) + 5);
    });
  });
  ctx.font = font(23);
  const width = widths.reduce((a, b) => a + b);
  const height = 31 + 26 + 27 + (rows.length - 2) * 23;
  canvas.width = width + 1;
  canvas.height = height + 1;
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffff00";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeRect(0.5, 0.5, width, 31);
  ctx.fillStyle = "black";
  ctx.textAlign = "center";
  ctx.font = font(23);
  ctx.fillText(title, width / 2, 16, width - 8);
  let y = 31;
  rows.forEach((row, i) => {
    const h = i === 0 ? 26 : i === 1 ? 27 : 23;
    const last = i === rows.length - 1;
    ctx.font = font(sizes[i] ?? 16);
    let x = 0;
    row.forEach((value, j) => {
      const w = widths[j];
      const blue = i === 0 && [5, 7, 8].includes(j);
      ctx.fillStyle = blue ? "#47b3dc" : i === 1 || (last && j >= 7) ? "#ffff00" : "white";
      ctx.fillRect(x + 1, y + 1, w - 1, h - 1);
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.fillStyle = j >= 2 && value.startsWith("-") && !(i === 0 && j === 3) ? "#f00" : "#000";
      ctx.textAlign = j === 8 && i > 1 ? (last ? "left" : "right") : "center";
      ctx.fillText(value, x + (ctx.textAlign === "right" ? w - 3 : ctx.textAlign === "left" ? 3 : w / 2), y + h / 2 + 1);
      x += w;
    });
    y += h;
  });
  return canvas;
}

export async function createJpgBlob(report: ExportReport): Promise<Blob> {
  return encodeReportImage(renderReportCanvas(report), "image/jpeg");
}

export function encodeReportImage(canvas: HTMLCanvasElement, type: "image/jpeg" | "image/png"): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob?.type === type ? resolve(blob) :
      reject(new Error("Could not create image. The report may exceed browser image limits.")), type, 0.97);
  });
}
