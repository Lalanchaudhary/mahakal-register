import type { Worker } from "tesseract.js";
import {
  classifyUsernameBand,
  extractEmbeddedUsernamePercentage,
  parseClientPL,
  parseTesseractTsv,
  validateUsernameCell,
  type NormalizedColumnCoordinates,
  type OcrWord,
  type ParsedScreenshotRow,
  type SkippedTableRow,
  type TableExtractionResult,
} from "./ocr-parser";
import {
  contrastStretchGrayscale,
  detectDataRowBands,
  detectTableGridLines,
  detectTableHeader10Col,
  normalizeRowBox,
  prepareCellForOcr,
  resolveColumnBoundaries,
  rgbaToGrayscale,
  validateTableCoordinates,
  type DetectedHeaderLayout,
} from "./table-layout";

export { validateTableCoordinates };

type PreparedImage = {
  preview: HTMLCanvasElement;
  layoutCanvas: HTMLCanvasElement;
  gray: Uint8Array;
  width: number;
  height: number;
  skewDegrees: number;
};

const MAX_IMAGE_PIXELS = 6_000_000;
const LOW_CELL_CONFIDENCE = 70;

export function detectTableHeader(
  words: OcrWord[],
  imageHeight: number,
  imageWidth = 1000,
): DetectedHeaderLayout | null {
  return detectTableHeader10Col(words, imageWidth, imageHeight);
}

function estimateSkewDegrees(gray: Uint8Array, width: number, height: number) {
  const candidates: number[] = [];
  for (let step = -12; step <= 12; step += 1) {
    const degrees = step * 0.25;
    const slope = Math.tan((degrees * Math.PI) / 180);
    const projection = new Uint32Array(height + Math.ceil(width * 0.06));
    for (let y = 8; y < height - 8; y += 2) {
      for (let x = 8; x < width - 8; x += 3) {
        if (gray[y * width + x] < 110) {
          const correctedY = Math.round(y - slope * (x - width / 2)) + Math.ceil(width * 0.03);
          if (correctedY >= 0 && correctedY < projection.length) projection[correctedY] += 1;
        }
      }
    }
    let score = 0;
    for (const amount of projection) score += amount * amount;
    candidates.push(score);
  }
  let bestIndex = 0;
  for (let index = 1; index < candidates.length; index += 1) {
    if (candidates[index] > candidates[bestIndex]) bestIndex = index;
  }
  const angle = (bestIndex - 12) * 0.25;
  return Math.abs(angle) < 0.35 ? 0 : angle;
}

function rotateCanvas(source: HTMLCanvasElement, degrees: number) {
  if (!degrees) return source;
  const radians = (degrees * Math.PI) / 180;
  const width = Math.ceil(Math.abs(source.width * Math.cos(radians)) + Math.abs(source.height * Math.sin(radians)));
  const height = Math.ceil(Math.abs(source.height * Math.cos(radians)) + Math.abs(source.width * Math.sin(radians)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image processing is unavailable in this browser.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.translate(width / 2, height / 2);
  context.rotate(radians);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

function grayToCanvas(gray: Uint8Array, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image processing is unavailable in this browser.");
  const imageData = context.createImageData(width, height);
  const data = imageData.data;
  for (let i = 0; i < gray.length; i += 1) {
    const val = gray[i];
    const offset = i * 4;
    data[offset] = val;
    data[offset + 1] = val;
    data[offset + 2] = val;
    data[offset + 3] = 255;
  }
  context.putImageData(imageData, 0, 0);
  return canvas;
}

export async function preprocessScreenshot(file: File): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const sourceWidth = bitmap.width;
    const sourceHeight = bitmap.height;
    const maxDimensionScale = 2_600 / Math.max(sourceWidth, sourceHeight);
    const pixelCountScale = Math.sqrt(MAX_IMAGE_PIXELS / Math.max(1, sourceWidth * sourceHeight));
    const scale = Math.min(2, maxDimensionScale, pixelCountScale);
    const resized = document.createElement("canvas");
    resized.width = Math.max(1, Math.round(sourceWidth * scale));
    resized.height = Math.max(1, Math.round(sourceHeight * scale));
    const resizedContext = resized.getContext("2d", { willReadFrequently: true });
    if (!resizedContext) throw new Error("Image processing is unavailable in this browser.");
    resizedContext.fillStyle = "#fff";
    resizedContext.fillRect(0, 0, resized.width, resized.height);
    resizedContext.drawImage(bitmap, 0, 0, resized.width, resized.height);

    const resizedData = resizedContext.getImageData(0, 0, resized.width, resized.height).data;
    const resizedGray = rgbaToGrayscale(resizedData, resized.width, resized.height);
    const skewDegrees = estimateSkewDegrees(resizedGray, resized.width, resized.height);
    const preview = rotateCanvas(resized, -skewDegrees);

    const previewContext = preview.getContext("2d", { willReadFrequently: true });
    if (!previewContext) throw new Error("Image processing is unavailable in this browser.");
    const previewData = previewContext.getImageData(0, 0, preview.width, preview.height).data;
    const gray = contrastStretchGrayscale(rgbaToGrayscale(previewData, preview.width, preview.height));
    const layoutCanvas = grayToCanvas(gray, preview.width, preview.height);

    return {
      preview,
      layoutCanvas,
      gray,
      width: preview.width,
      height: preview.height,
      skewDegrees,
    };
  } finally {
    bitmap.close();
  }
}

function extractGraySubimage(
  gray: Uint8Array,
  imageWidth: number,
  imageHeight: number,
  left: number,
  right: number,
  top: number,
  bottom: number,
) {
  const x0 = Math.max(0, Math.floor(left));
  const x1 = Math.min(imageWidth, Math.ceil(right));
  const y0 = Math.max(0, Math.floor(top));
  const y1 = Math.min(imageHeight, Math.ceil(bottom));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const crop = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const srcOffset = (y0 + y) * imageWidth + x0;
    crop.set(gray.subarray(srcOffset, srcOffset + w), y * w);
  }
  return { crop, width: w, height: h, x0, x1, y0, y1 };
}

function makeCropPreview(
  source: HTMLCanvasElement,
  left: number,
  right: number,
  top: number,
  bottom: number,
  maxWidth = 360,
) {
  const x0 = Math.max(0, Math.floor(left));
  const x1 = Math.min(source.width, Math.ceil(right));
  const y0 = Math.max(0, Math.floor(top));
  const y1 = Math.min(source.height, Math.ceil(bottom));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const scale = Math.min(2, maxWidth / w);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.drawImage(source, x0, y0, w, h, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

function makeRowPreview(source: HTMLCanvasElement, top: number, bottom: number) {
  const scale = Math.min(1, 1100 / source.width);
  const height = Math.max(1, Math.ceil((bottom - top) * scale));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.drawImage(source, 0, top, source.width, bottom - top, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

function hasDistinctRedInk(
  source: HTMLCanvasElement,
  left: number,
  right: number,
  top: number,
  bottom: number,
) {
  const context = source.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  const x0 = Math.max(0, Math.floor(left));
  const x1 = Math.min(source.width, Math.ceil(right));
  const y0 = Math.max(0, Math.floor(top));
  const y1 = Math.min(source.height, Math.ceil(bottom));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const data = context.getImageData(x0, y0, w, h).data;
  let redPixels = 0;
  let neutralDarkPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r > 135 && g < 95 && b < 95 && r - Math.max(g, b) > 55) redPixels += 1;
    else if (r < 95 && g < 95 && b < 95 && Math.abs(r - b) < 35) neutralDarkPixels += 1;
  }
  // Ignore Windows ClearType subpixel red fringes on predominantly black text.
  return redPixels >= 12 && redPixels > neutralDarkPixels * 1.5;
}

async function recognizeCell(
  worker: Worker,
  canvas: HTMLCanvasElement,
  whitelist: string,
  pageSegmentation: import("tesseract.js").PSM,
) {
  await worker.setParameters({
    tessedit_pageseg_mode: pageSegmentation,
    tessedit_char_whitelist: whitelist,
    preserve_interword_spaces: "0",
  });
  const result = await worker.recognize(canvas, {}, { text: true, tsv: true });
  const words = parseTesseractTsv(result.data.tsv ?? "");
  const confidenceValues = words
    .map((word) => word.confidence)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  const confidence = confidenceValues.length
    ? confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length
    : Number.isFinite(result.data.confidence) && result.data.confidence >= 0
      ? result.data.confidence
      : null;
  return { text: words.map((word) => word.text).join(""), words, confidence };
}

function wordCanvas(cell: ReturnType<typeof prepareCellForOcr>, username: boolean) {
  const source = grayToCanvas(cell.binary, cell.width, cell.height);
  let left = cell.width, right = 0, top = cell.height, bottom = 0;
  cell.binary.forEach((value, i) => {
    if (value) return;
    const x = i % cell.width, y = Math.floor(i / cell.width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  });
  if (right < left) return source;
  const width = right - left + 1, height = bottom - top + 1;
  const pad = username && width > 8 * height ? 13 : 8;
  const canvas = document.createElement("canvas");
  canvas.width = width + 2 * pad;
  canvas.height = height + 2 * pad;
  canvas.getContext("2d")!.drawImage(source, left - pad, top - pad, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function confidenceMean(values: Array<number | null>) {
  const present = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
}

export async function extractScreenshotTable(input: {
  file: File;
  sourceId: string;
  worker: Worker;
  coordinates?: NormalizedColumnCoordinates;
  onProgress?: (label: string) => void;
}): Promise<TableExtractionResult> {
  const prepared = await preprocessScreenshot(input.file);
  input.onProgress?.("Detecting table headings and grid structure...");
  await input.worker.setParameters({
    tessedit_pageseg_mode: "11" as import("tesseract.js").PSM,
    tessedit_char_whitelist: "",
    preserve_interword_spaces: "1",
  });
  const layoutResult = await input.worker.recognize(prepared.layoutCanvas, {}, { text: true, tsv: true });
  const layoutWords = parseTesseractTsv(layoutResult.data.tsv ?? "");
  const header = detectTableHeader(layoutWords, prepared.height, prepared.width);
  const rules = detectTableGridLines(
    prepared.gray,
    prepared.width,
    prepared.height,
    header?.headerBottom ?? Math.round((input.coordinates?.tableTop ?? 0) * prepared.height),
    Math.round((input.coordinates?.tableBottom ?? 1) * prepared.height),
  );
  const columns = resolveColumnBoundaries({
    gray: prepared.gray,
    width: prepared.width,
    height: prepared.height,
    header,
    verticalRules: rules.vertical,
    coordinates: input.coordinates,
  });

  const headerBottom = header?.headerBottom ?? 0;
  const rowBands = detectDataRowBands({
    gray: prepared.gray,
    width: prepared.width,
    height: prepared.height,
    horizontalRules: rules.horizontal,
    headerBottom,
    columns,
    words: layoutWords,
    tableTop: input.coordinates?.tableTop,
    tableBottom: input.coordinates?.tableBottom,
  });

  const warnings: string[] = [];
  if (!header) {
    warnings.push("Table header was not recognized (partial screenshot or custom zoom); calibrated normalized User Name and Client(P/L) coordinates were used.");
  } else if (columns.source === "recognized-header-coordinates") {
    warnings.push("Column boundaries were aligned from detected table headers and whitespace gutters.");
  }

  if (!rowBands.length) {
    return {
      rows: [],
      skippedRows: [],
      warnings: [...warnings, "No table row boundaries were detected. Calibrate columns or add rows manually."],
      layoutSource: columns.source,
      detectedRowCount: 0,
    };
  }

  const rows: ParsedScreenshotRow[] = [];
  const skippedRows: SkippedTableRow[] = [];

  for (const [index, band] of rowBands.entries()) {
    input.onProgress?.(`Reading table row ${index + 1} of ${rowBands.length}...`);

    // Minimal 1px inset inside borders so '-' and edge characters never clip.
    const trimY = Math.max(1, Math.round((band.bottom - band.top) * 0.04));
    const cellTop = band.top + trimY;
    const cellBottom = Math.max(cellTop + 6, band.bottom - trimY);

    const userSub = extractGraySubimage(
      prepared.gray,
      prepared.width,
      prepared.height,
      Math.max(0, columns.username.left),
      columns.username.right,
      band.top,
      band.bottom,
    );
    const amountSub = extractGraySubimage(
      prepared.gray,
      prepared.width,
      prepared.height,
      Math.max(0, columns.clientPL.left),
      columns.clientPL.right,
      cellTop,
      cellBottom,
    );

    const compact = band.usernameBadge === true;
    const prepare = (sub: typeof userSub, threshold = 135) => compact
      ? prepareCellForOcr(sub.crop, sub.width, sub.height, 2, 16, threshold)
      : prepareCellForOcr(sub.crop, sub.width, sub.height, 3, sub === userSub ? 18 : 16);
    const userPrepared = prepare(userSub);
    const amountPrepared = prepare(amountSub);

    let usernameOcr: { text: string; words: OcrWord[]; confidence: number | null } = { text: "", words: [], confidence: null };
    if (!userPrepared.isBlank) {
      const userCanvas = compact ? wordCanvas(userPrepared, true) : grayToCanvas(userPrepared.binary, userPrepared.width, userPrepared.height);
      usernameOcr = await recognizeCell(
        input.worker,
        userCanvas,
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-",
        (compact ? "8" : "7") as import("tesseract.js").PSM,
      );
      // Only replace an ambiguous digit/letter reading if two other thresholds agree.
      if (compact && /\d[SOIBZ]/.test(usernameOcr.text)) {
        const reread = (threshold: number) => recognizeCell(input.worker, wordCanvas(prepare(userSub, threshold), true),
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-", "8" as import("tesseract.js").PSM);
        const retry = await reread(110);
        if (retry.text && retry.text !== usernameOcr.text && retry.text === (await reread(120)).text) usernameOcr = retry;
      } else if (!usernameOcr.text.trim() || (!compact && usernameOcr.confidence !== null && usernameOcr.confidence < 60)) {
        const retry = await recognizeCell(
          input.worker,
          userCanvas,
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-",
          "6" as import("tesseract.js").PSM,
        );
        if (retry.text.trim() && (!usernameOcr.text.trim() || (retry.confidence ?? 0) > (usernameOcr.confidence ?? 0))) {
          usernameOcr = retry;
        }
      }
    }

    let amountOcr: { text: string; words: OcrWord[]; confidence: number | null } = { text: "", words: [], confidence: null };
    if (!amountPrepared.isBlank) {
      const amountCanvas = compact ? wordCanvas(amountPrepared, false) : grayToCanvas(amountPrepared.binary, amountPrepared.width, amountPrepared.height);
      amountOcr = await recognizeCell(
        input.worker,
        amountCanvas,
        "0123456789+-.,()₹",
        (compact ? "8" : "7") as import("tesseract.js").PSM,
      );
      const primaryParsed = parseClientPL(amountOcr.text.trim().replace(/\s+/g, ""));
      if (primaryParsed === null || (!compact && amountOcr.confidence !== null && amountOcr.confidence < 65)) {
        const retry = await recognizeCell(
          input.worker,
          compact ? wordCanvas(prepare(amountSub, 110), false) : amountCanvas,
          "0123456789+-.,()₹",
          (compact ? "8" : "6") as import("tesseract.js").PSM,
        );
        const retryParsed = parseClientPL(retry.text.trim().replace(/\s+/g, ""));
        if (
          (primaryParsed === null && retryParsed !== null) ||
          (retryParsed !== null && (retry.confidence ?? 0) > (amountOcr.confidence ?? 0))
        ) {
          amountOcr = retry;
        }
      }
    }

    const embeddedUsername = extractEmbeddedUsernamePercentage(usernameOcr.text);
    const username = validateUsernameCell(embeddedUsername.username);
    const rawAmount = amountOcr.text.trim().replace(/\s+/g, "");
    const amount = parseClientPL(rawAmount);
    const preview = makeRowPreview(prepared.preview, band.top, band.bottom);
    const usernameCropPreview = makeCropPreview(
      prepared.preview,
      columns.username.left,
      columns.username.right,
      band.top,
      band.bottom,
    );
    const amountCropPreview = makeCropPreview(
      prepared.preview,
      columns.clientPL.left,
      columns.clientPL.right,
      band.top,
      band.bottom,
    );

    if (
      classifyUsernameBand(username.username, index, {
        hasHeader: Boolean(header),
        confidence: usernameOcr.confidence,
        isBlankCell: userPrepared.isBlank,
        hasNumericSummaryValues: amount !== null,
      }) === "summary-or-empty-row"
    ) {
      skippedRows.push({
        source: input.file.name,
        sourceId: input.sourceId,
        sourceRowNumber: index + 1,
        rowPreview: preview,
        extractedClientPL: rawAmount,
        reason: "summary-or-empty-row",
      });
      continue;
    }

    const issues: string[] = [];
    if (!username.valid) issues.push(username.message);
    if (usernameOcr.words.length > 1) {
      issues.push("OCR read separated fragments in User Name; verify spaces were safely removed.");
    }
    if (amount === null) {
      issues.push("Could not read a valid amount from the Client(P/L) cell. Review that cell manually.");
    } else if (
      amount > 0 &&
      hasDistinctRedInk(prepared.preview, columns.clientPL.left, columns.clientPL.right, cellTop, cellBottom)
    ) {
      issues.push("Red ink detected in Client(P/L) without a '-' sign; verify whether this value is negative.");
    }
    if (usernameOcr.confidence !== null && usernameOcr.confidence < LOW_CELL_CONFIDENCE) {
      issues.push("Username OCR confidence is low.");
    }
    if (amountOcr.confidence !== null && amountOcr.confidence < LOW_CELL_CONFIDENCE) {
      issues.push("Client(P/L) OCR confidence is low.");
    }

    rows.push({
      username: username.username,
      embeddedPercentage: embeddedUsername.percentage,
      rawAmount,
      amount,
      usernameConfidence: usernameOcr.confidence,
      amountConfidence: amountOcr.confidence,
      confidence: confidenceMean([usernameOcr.confidence, amountOcr.confidence]),
      source: input.file.name,
      sourceId: input.sourceId,
      sourceRowNumber: index + 1,
      rowPreview: preview,
      usernameCropPreview,
      amountCropPreview,
      normalizedBox: normalizeRowBox(band, columns, prepared.width, prepared.height),
      extractionMethod: "tesseract",
      issues,
    });
  }

  return {
    rows,
    skippedRows,
    warnings,
    layoutSource: columns.source,
    detectedRowCount: rowBands.length,
  };
}
