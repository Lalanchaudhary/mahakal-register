import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_USERNAME_PATTERN,
  EXPLICIT_PERCENT_MARKER_PATTERN,
  classifyUsernameBand,
  extractEmbeddedUsernamePercentage,
  groupDuplicateRows,
  normalizeClientPL,
  parseClientPL,
  parseTesseractTsv,
  parseUsernamePercentage,
  suggestUsernameMatches,
  validateUsernameCell,
  type ParsedScreenshotRow,
} from "./ocr-parser";
import { detectTableHeader } from "./table-ocr";

function tsvWord(line: number, word: number, left: number, top: number, text: string) {
  return `5\t1\t1\t1\t${line}\t${word}\t${left}\t${top}\t${Math.max(12, text.length * 8)}\t18\t96\t${text}`;
}

test("header locator identifies User Name and Client(P/L) from words and their bounding boxes", () => {
  const tsv = [
    "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
    [
      tsvWord(1, 1, 20, 12, "User"), tsvWord(1, 2, 55, 12, "Name"),
      tsvWord(1, 3, 310, 12, "CR"), tsvWord(1, 4, 390, 12, "Balance"),
      tsvWord(1, 5, 510, 12, "Client(P/L)"), tsvWord(1, 6, 650, 12, "Exposure"),
    ].join("\n"),
  ].join("\n");
  const words = parseTesseractTsv(tsv);
  const header = detectTableHeader(words, 700);
  assert.ok(header);
  assert.equal(header.username.left, 20);
  assert.ok(header.clientPL.left > 500);
});

test("username digits are not percentages unless an explicit marker pattern is configured", () => {
  assert.equal(parseUsernamePercentage("1RGANIL50MJA", DEFAULT_USERNAME_PATTERN).percentage, null);
  assert.equal(parseUsernamePercentage("AJ12TH", DEFAULT_USERNAME_PATTERN).percentage, null);
  assert.equal(parseUsernamePercentage("USER50%TH", EXPLICIT_PERCENT_MARKER_PATTERN).percentage, 50);
  assert.equal(parseUsernamePercentage("USER150%TH", EXPLICIT_PERCENT_MARKER_PATTERN).ambiguous, true);
});

test("extracts the first valid embedded percentage after the first two username characters", () => {
  const cases: Array<[string, string, number]> = [
    ["1PANKAJ60SCVNM", "1PANKAJ60SCVNM", 60],
    ["AJ12TH", "AJ12TH", 12],
    ["HARSH50BHAINMNM", "HARSH50BHAINMNM", 50],
    ["JITENDART5NMNM", "JITENDART5NMNM", 5],
    ["KARAN12TH", "KARAN12TH", 12],
    ["AAKASHTH", "AAKASHTH", 0],
    ["1RGRAHULMJA", "1RGRAHULMJA", 0],
    ["ABC150XYZ", "ABC150XYZ", 0],
    ["12RAHUL75XYZ", "12RAHUL75XYZ", 75],
    ["99ABC20XYZ", "99ABC20XYZ", 20],
    ["ABC0XYZ", "ABC0XYZ", 0],
  ];
  for (const [raw, username, percentage] of cases) {
    assert.deepEqual(extractEmbeddedUsernamePercentage(raw), { username, percentage }, raw);
  }
});

test("username cells remove OCR whitespace but flag digits-only or corrupted values", () => {
  assert.deepEqual(validateUsernameCell("  LALAN 11 TH "), { username: "LALAN11TH", valid: true, message: "" });
  assert.equal(validateUsernameCell("200000").valid, false);
  assert.equal(validateUsernameCell("AJ12?TH").valid, false);
});

test("source usernames remain valid OCR text without an ID Master lookup", () => {
  const sourceNames = [
    "AAKASHTH", "AJ12TH", "HARIKRISHNATH", "JAGANTH", "KARAN12TH", "KRISHNATH",
    "LALAN11TH", "LEDA11TH", "MAHI11TH", "NARENDRA11TH", "NITIN12TH", "PPPTH", "RANA1TH",
  ];
  for (const username of sourceNames) assert.equal(validateUsernameCell(username).valid, true, username);
});

test("removes only a single trailing lowercase j from OCR usernames", () => {
  assert.equal(validateUsernameCell("AAKASHTHj ").username, "AAKASHTH");
  assert.equal(validateUsernameCell("AJ12THj").username, "AJ12TH");
  for (const name of ["RAJ", "AJ12THjj", "JAGANTH", "Aj12TH"]) {
    assert.equal(validateUsernameCell(name).username, name);
  }
});

test("parses the supplied OCR acceptance rows without inferring username percentages", () => {
  const expectations: Array<[string, string]> = [
    ["AAKASHTH", "1000"], ["AJ12TH", "-4499"], ["HARIKRISHNATH", "-3000"],
    ["JAGANTH", "0"], ["KARAN12TH", "-9999"], ["KRISHNATH", "0"],
    ["LALAN11TH", "0"], ["LEDA11TH", "0"], ["MAHI11TH", "0"],
    ["NARENDRA11TH", "0"], ["NITIN12TH", "0"], ["PPPTH", "0"],
  ];
  for (const [username, clientPL] of expectations) {
    assert.equal(validateUsernameCell(username).username, username);
    assert.equal(parseClientPL(clientPL), Number(clientPL), username);
    assert.equal(parseUsernamePercentage(username, DEFAULT_USERNAME_PATTERN).percentage, null, username);
  }
  assert.equal(classifyUsernameBand("TOTAL", 0, { hasNumericSummaryValues: true }), "summary-or-empty-row");
});

test("only the first blank band is treated as a summary; later blank usernames remain review rows", () => {
  assert.equal(classifyUsernameBand("", 0), "summary-or-empty-row");
  assert.equal(classifyUsernameBand("", 0, { hasHeader: false, isBlankCell: false }), "manual-review");
  assert.equal(classifyUsernameBand("AJ", 0, { hasHeader: false, confidence: 32 }), "manual-review");
  assert.equal(classifyUsernameBand("", 1), "manual-review");
  assert.equal(classifyUsernameBand("AJ12TH", 1), "data-row");
});

test("Client(P/L) parsing preserves signs, decimals, and grouped thousands, and rejects unrelated text", () => {
  assert.equal(parseClientPL("-2,345.67"), -2345.67);
  assert.equal(parseClientPL("1,00,000.25"), 100000.25);
  assert.equal(parseClientPL("₹1,250.50"), 1250.5);
  assert.equal(parseClientPL("(24.50)"), -24.5);
  assert.equal(parseClientPL("0"), 0);
  assert.equal(parseClientPL("Balance 98765"), null);
  assert.equal(normalizeClientPL("+1,000.00"), "1000");
  assert.equal(normalizeClientPL("(0.00)"), "0");
});

test("duplicate warnings retain every row and distinguish same-username conflicts", () => {
  const rows: ParsedScreenshotRow[] = [
    { username: "AAKASHTH", rawAmount: "0", amount: 0, usernameConfidence: 92, amountConfidence: 97, confidence: 94.5, source: "a.png", sourceId: "a", sourceRowNumber: 1, rowPreview: "", issues: [] },
    { username: "AAKASHTH", rawAmount: "0.00", amount: 0, usernameConfidence: 88, amountConfidence: 91, confidence: 89.5, source: "b.png", sourceId: "b", sourceRowNumber: 1, rowPreview: "", issues: [] },
    { username: "AAKASHTH", rawAmount: "1", amount: 1, usernameConfidence: 90, amountConfidence: 88, confidence: 89, source: "c.png", sourceId: "c", sourceRowNumber: 1, rowPreview: "", issues: [] },
    { username: "OTHERID", rawAmount: "0", amount: 0, usernameConfidence: 90, amountConfidence: 90, confidence: 90, source: "d.png", sourceId: "d", sourceRowNumber: 1, rowPreview: "", issues: [] },
  ];
  const annotated = groupDuplicateRows(rows);
  assert.equal(annotated.length, 4);
  assert.equal(annotated[0].duplicateKind, "same-row");
  assert.equal(annotated[1].duplicateKind, "same-row");
  assert.equal(annotated[2].duplicateKind, "username-conflict");
  assert.equal(annotated[3].duplicateKind, null);
});

test("fuzzy ID Master matches are suggestions and never mutate the OCR username", () => {
  const suggestions = suggestUsernameMatches("AAKASHTH", ["AAKASHTH", "AAKASHT", "AJ12TH"]);
  assert.equal(suggestions[0].username, "AAKASHT");
  assert.equal(suggestions[0].distance, 1);
  assert.equal(validateUsernameCell("AAKASHTH").username, "AAKASHTH");
});
