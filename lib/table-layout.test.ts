import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyUsernameBand,
  normalizeClientPL,
  parseClientPL,
  parseTesseractTsv,
  validateUsernameCell,
  type OcrWord,
} from "./ocr-parser";
import {
  detectDataRowBands,
  detectTableGridLines,
  detectTableHeader10Col,
  normalizeRowBox,
  prepareCellForOcr,
  resolveColumnBoundaries,
  validateTableCoordinates,
} from "./table-layout";

function makeWord(text: string, left: number, top: number, width: number, height: number): OcrWord {
  return { text, left, top, width, height, confidence: 95 };
}

function drawRect(gray: Uint8Array, imgW: number, x0: number, y0: number, x1: number, y1: number, color: number) {
  for (let y = Math.max(0, y0); y < y1; y += 1) {
    for (let x = Math.max(0, x0); x < x1; x += 1) {
      gray[y * imgW + x] = color;
    }
  }
}

test("headerless username badges keep amounts aligned across missing row and column dividers", () => {
  const width = 620;
  const height = 7 * 44;
  const gray = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < height; y += 44) {
    drawRect(gray, width, 0, y, width, y + 44, y % 88 ? 234 : 255);
    drawRect(gray, width, 12, y + 6, y % 88 ? 95 : 174, y + 38, 68);
    for (let x = 24; x < 80; x += 8) drawRect(gray, width, x, y + 15, x + 3, y + 29, 255);
    drawRect(gray, width, 545, y + 21, 552, y + 23, 55);
    drawRect(gray, width, 556, y + 15, 617, y + 29, 55);
  }
  const columns = resolveColumnBoundaries({ gray, width, height, header: null, verticalRules: [372] });
  assert.ok(columns.clientPL.left > 450 && columns.clientPL.right === width);
  assert.ok(columns.username.right < 300);
  for (const horizontalRules of [[], [44, 88, 176, 264]]) {
    const bands = detectDataRowBands({ gray, width, height, columns, horizontalRules, headerBottom: 0, words: [] });
    assert.deepEqual(bands, Array.from({ length: 7 }, (_, i) => ({ top: i * 44, bottom: (i + 1) * 44, usernameBadge: true })));
  }
});

test("10-column header detector locates wrapped multi-line headers below tall top bars", () => {
  const words: OcrWord[] = [
    makeWord("Dashboard", 30, 30, 90, 18),
    // Wrapped header around y=340..376 in a 900px tall screenshot (38% down)
    makeWord("User", 24, 340, 42, 16),
    makeWord("Name", 24, 360, 48, 16),
    makeWord("CR", 260, 350, 24, 16),
    makeWord("Balance", 340, 350, 68, 16),
    makeWord("Client", 460, 340, 50, 16),
    makeWord("(P/L)", 462, 360, 44, 16),
    makeWord("Exposure", 590, 350, 74, 16),
    makeWord("Default(%)", 1150, 350, 90, 16),
  ];

  const header = detectTableHeader10Col(words, 1280, 900);
  assert.ok(header);
  assert.equal(header.username.left, 24);
  assert.equal(header.clientPL.left, 460);
  assert.ok(header.cr && header.balance && header.exposure);
  assert.ok(header.matchedColumns >= 5);
  assert.equal(header.headerBottom, 376);
});

test("detects 1px light-gray table grid lines and segments rows across multiple resolutions", () => {
  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
    [1440, 900],
  ]) {
    const gray = new Uint8Array(width * height).fill(250);
    const headerBottom = Math.round(height * 0.14);
    const rowCount = 6;
    const rowHeight = Math.round(height * 0.065);

    const colEdges = [0.02, 0.21, 0.29, 0.37, 0.48, 0.59, 0.72, 0.80, 0.87, 0.94, 0.99].map((r) =>
      Math.round(r * width),
    );

    // Draw 1px light-gray vertical borders
    for (const x of colEdges) {
      drawRect(gray, width, x, headerBottom, x + 1, headerBottom + rowCount * rowHeight + 1, 200);
    }
    // Draw 1px light-gray horizontal borders and text blobs inside cells
    for (let r = 0; r <= rowCount; r += 1) {
      const y = headerBottom + r * rowHeight;
      drawRect(gray, width, colEdges[0], y, colEdges[colEdges.length - 1], y + 1, 200);
      if (r < rowCount) {
        const textY = y + Math.round(rowHeight * 0.35);
        // Username text ink
        drawRect(gray, width, colEdges[0] + 10, textY, colEdges[0] + 90, textY + 12, 35);
        // Client(P/L) text ink
        drawRect(gray, width, colEdges[3] + 12, textY, colEdges[3] + 72, textY + 12, 35);
      }
    }

    const header = detectTableHeader10Col(
      [
        makeWord("User", colEdges[0] + 8, headerBottom - 26, 36, 16),
        makeWord("Name", colEdges[0] + 48, headerBottom - 26, 44, 16),
        makeWord("CR", colEdges[1] + 10, headerBottom - 26, 22, 16),
        makeWord("Balance", colEdges[2] + 8, headerBottom - 26, 56, 16),
        makeWord("Client(P/L)", colEdges[3] + 8, headerBottom - 26, 84, 16),
        makeWord("Exposure", colEdges[4] + 8, headerBottom - 26, 68, 16),
      ],
      width,
      height,
    );
    assert.ok(header);

    const rules = detectTableGridLines(gray, width, height, header.headerBottom);
    const resolved = resolveColumnBoundaries({
      gray,
      width,
      height,
      header,
      verticalRules: rules.vertical,
    });
    assert.equal(resolved.source, "recognized-header-and-rules");
    assert.ok(Math.abs(resolved.username.left - colEdges[0]) <= 3);
    assert.ok(Math.abs(resolved.username.right - colEdges[1]) <= 3);
    assert.ok(Math.abs(resolved.clientPL.left - colEdges[3]) <= 3);
    assert.ok(Math.abs(resolved.clientPL.right - colEdges[4]) <= 3);

    const bands = detectDataRowBands({
      gray,
      width,
      height,
      horizontalRules: rules.horizontal,
      headerBottom: header.headerBottom,
      columns: resolved,
      words: [],
    });
    assert.equal(bands.length, rowCount);

    const norm = normalizeRowBox(bands[0], resolved, width, height);
    assert.ok(norm.top >= 0 && norm.bottom <= 1 && norm.usernameRight <= norm.clientPLLeft);
  }
});

test("borderless zebra table resolves columns from neighbor anchors and segments partial screenshots", () => {
  const width = 1200;
  const height = 500;
  const gray = new Uint8Array(width * height).fill(255);
  const headerBottom = 60;

  // Zebra stripes with NO vertical borders
  for (let r = 0; r < 5; r += 1) {
    const y0 = headerBottom + r * 40;
    const bg = r % 2 === 0 ? 255 : 242;
    drawRect(gray, width, 10, y0, 1190, y0 + 40, bg);
    // Username ink at x=20..180
    drawRect(gray, width, 20, y0 + 13, 180, y0 + 27, 30);
    // Balance ink at x=320..400
    drawRect(gray, width, 320, y0 + 13, 400, y0 + 27, 30);
    // Client(P/L) ink at x=450..550
    drawRect(gray, width, 450, y0 + 13, 550, y0 + 27, 30);
    // Exposure ink at x=620..690
    drawRect(gray, width, 620, y0 + 13, 690, y0 + 27, 30);
  }

  const header = detectTableHeader10Col(
    [
      makeWord("User", 20, 34, 38, 16),
      makeWord("Name", 62, 34, 46, 16),
      makeWord("CR", 240, 34, 22, 16),
      makeWord("Balance", 320, 34, 64, 16),
      makeWord("Client(P/L)", 446, 34, 92, 16),
      makeWord("Exposure", 618, 34, 72, 16),
    ],
    width,
    height,
  );
  assert.ok(header);

  const resolved = resolveColumnBoundaries({
    gray,
    width,
    height,
    header,
    verticalRules: [],
  });
  assert.equal(resolved.source, "recognized-header-coordinates");
  assert.ok(resolved.username.left <= 20 && resolved.username.right >= 180 && resolved.username.right <= 240);
  assert.ok(resolved.clientPL.left >= 400 && resolved.clientPL.left <= 450);
  assert.ok(resolved.clientPL.right >= 550 && resolved.clientPL.right <= 620);

  // Partial screenshot simulation (no header) using calibrated normalized coordinates
  const partialBands = detectDataRowBands({
    gray,
    width,
    height,
    horizontalRules: [],
    headerBottom: 0,
    columns: resolved,
    words: [],
    tableTop: 0.12,
    tableBottom: 0.6,
  });
  assert.equal(partialBands.length, 5);
});

test("cell preprocessing preserves thin negative minus sign, handles dark mode, and detects blank cells", () => {
  // Light-mode cell with a 1px tall '-' sign and digits
  const w = 60;
  const h = 20;
  const lightCell = new Uint8Array(w * h).fill(248);
  drawRect(lightCell, w, 6, 10, 14, 11, 20); // 1px minus bar
  drawRect(lightCell, w, 18, 4, 26, 16, 20); // digit block
  const preparedLight = prepareCellForOcr(lightCell, w, h, 3, 12);
  assert.equal(preparedLight.isBlank, false);
  // Verify minus bar region contains black (0) ink in the upscaled padded output
  let minusInk = 0;
  for (let y = 12 + 24; y < 12 + 40; y += 1) {
    for (let x = 12 + 15; x < 12 + 45; x += 1) {
      if (preparedLight.binary[y * preparedLight.width + x] === 0) minusInk += 1;
    }
  }
  assert.ok(minusInk > 10, "Thin minus sign stroke must survive cell binarization.");

  // Dark-mode cell (dark background, bright text)
  const darkCell = new Uint8Array(w * h).fill(22);
  drawRect(darkCell, w, 15, 5, 35, 15, 235);
  const preparedDark = prepareCellForOcr(darkCell, w, h, 2.5, 10);
  assert.equal(preparedDark.isBlank, false);
  assert.equal(preparedDark.binary[0], 255, "Padded outer border must remain white for Tesseract.");

  // Blank cell
  const blankCell = new Uint8Array(w * h).fill(252);
  const preparedBlank = prepareCellForOcr(blankCell, w, h, 2.5, 10);
  assert.equal(preparedBlank.isBlank, true);
});

test("summary rows, Unicode minus signs, decimals, and coordinate bounds are handled accurately", () => {
  assert.equal(classifyUsernameBand("Total", 5), "summary-or-empty-row");
  assert.equal(classifyUsernameBand("GRAND TOTAL", 8), "summary-or-empty-row");
  assert.equal(classifyUsernameBand("User Name", 0), "summary-or-empty-row");
  assert.equal(classifyUsernameBand("1RGANIL50MJA", 0), "data-row");

  assert.equal(parseClientPL("−2,450.75"), -2450.75);
  assert.equal(parseClientPL("- 1,200.50"), -1200.5);
  assert.equal(parseClientPL("0.00"), 0);
  assert.equal(normalizeClientPL("−0.00"), "0");

  assert.equal(validateUsernameCell("USER_01").valid, true);
  assert.equal(validateUsernameCell("1RG-50-MJA").valid, true);

  assert.equal(
    validateTableCoordinates({
      username: { left: 0.01, right: 0.2 },
      clientPL: { left: 0.35, right: 0.48 },
      tableTop: 0.1,
      tableBottom: 0.9,
    }),
    true,
  );
  assert.equal(
    validateTableCoordinates({
      username: { left: 0.01, right: 0.4 },
      clientPL: { left: 0.35, right: 0.48 },
    }),
    false,
  );
  assert.equal(parseTesseractTsv("level\tpage_num\n5\t1\t1\t1\t1\t1\t10\t10\t20\t15\t90\tOK").length, 1);
});
