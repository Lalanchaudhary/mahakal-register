/**
 * By default, trailing/embedded numbers in usernames (e.g. AJ12TH, LALAN11TH) are NOT
 * interpreted as percentages. Only an explicitly configured regex pattern is applied.
 */
export const DEFAULT_USERNAME_PATTERN = "";
export const EXPLICIT_PERCENT_MARKER_PATTERN = "^(?<prefix>[A-Z0-9_-]+?)(?<percentage>\\d{1,3})%(?<suffix>[A-Z0-9_-]*)$";

export type OcrWord = { text: string; confidence: number | null; left: number; top: number; width: number; height: number };
export type NormalizedColumnCoordinates = {
  username: { left: number; right: number };
  clientPL: { left: number; right: number };
  tableTop?: number;
  tableBottom?: number;
};
export const DEFAULT_TABLE_COORDINATES: NormalizedColumnCoordinates = {
  username: { left: 0.005, right: 0.44 },
  clientPL: { left: 0.775, right: 0.995 },
  tableTop: 0,
  tableBottom: 1,
};

export function isLegacyDefaultTableCoordinates(value: NormalizedColumnCoordinates) {
  return value.username.left === 0.008 && value.username.right === 0.216
    && value.clientPL.left === 0.357 && value.clientPL.right === 0.465;
}

export type NormalizedRowBox = {
  top: number;
  bottom: number;
  usernameLeft: number;
  usernameRight: number;
  clientPLLeft: number;
  clientPLRight: number;
};

export type ParsedScreenshotRow = {
  username: string;
  embeddedPercentage?: number;
  rawAmount: string;
  amount: number | null;
  usernameConfidence: number | null;
  amountConfidence: number | null;
  confidence: number | null;
  source: string;
  sourceId: string;
  sourceRowNumber: number;
  rowPreview: string;
  usernameCropPreview?: string;
  amountCropPreview?: string;
  normalizedBox?: NormalizedRowBox;
  extractionMethod?: "tesseract" | "ai-vision" | "manual";
  issues: string[];
};

export type AnnotatedScreenshotRow = ParsedScreenshotRow & {
  id: string;
  duplicateCount: number;
  duplicateSources: string[];
  duplicateKind: "same-row" | "username-conflict" | null;
};

export type SkippedTableRow = {
  source: string;
  sourceId: string;
  sourceRowNumber: number;
  rowPreview: string;
  extractedClientPL: string;
  reason: "summary-or-empty-row" | "unclassified-row";
};

export type TableExtractionResult = {
  rows: ParsedScreenshotRow[];
  skippedRows: SkippedTableRow[];
  warnings: string[];
  layoutSource: "recognized-header-and-rules" | "recognized-header-coordinates" | "configured-fallback";
  detectedRowCount: number;
};

export function parseTesseractTsv(tsv: string): OcrWord[] {
  const rows = tsv.split(/\r?\n/);
  const words: OcrWord[] = [];
  for (const row of rows.slice(1)) {
    const values = row.split("\t");
    if (values.length < 12 || values[0] !== "5") continue;
    const text = values.slice(11).join("\t").trim();
    if (!text) continue;
    const [left, top, width, height, confidence] = [6, 7, 8, 9, 10].map((index) => Number(values[index]));
    if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    words.push({ text, left, top, width, height, confidence: Number.isFinite(confidence) && confidence >= 0 ? confidence : null });
  }
  return words;
}

export function normalizeHeaderToken(value: string) {
  return value.normalize("NFKD").replace(/[^a-z0-9]/gi, "").toUpperCase();
}

export function parseClientPL(value: string): number | null {
  let cleaned = value
    .trim()
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/^(?:₹|rs\.?|inr)\s*/i, "")
    .replace(/\s*(?:rs\.?|inr)$/i, "")
    .replace(/^([+-])\s+/, "$1")
    .trim();
  const parenthetical = cleaned.startsWith("(") && cleaned.endsWith(")");
  if (parenthetical) cleaned = cleaned.slice(1, -1).trim();
  const match = cleaned.match(/^([+-]?)(?:(\d{1,3}(?:,\d{2,3})+)|\d+)(?:\.(\d{1,2}))?$/);
  if (!match || (parenthetical && match[1] !== "")) return null;
  const digits = cleaned.replace(/[₹,()\s]/g, "").replace(/^(?:rs\.?|inr)/i, "");
  if (digits.replace(/\D/g, "").length > 15) return null;
  const numeric = Number(cleaned.replace(/,/g, "").replace(/[()]/g, ""));
  if (!Number.isFinite(numeric)) return null;
  return parenthetical ? -Math.abs(numeric) : numeric;
}

export function normalizeClientPL(value: string) {
  let cleaned = value
    .trim()
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/^(?:₹|rs\.?|inr)\s*/i, "")
    .replace(/\s*(?:rs\.?|inr)$/i, "")
    .replace(/,/g, "")
    .replace(/^([+-])\s+/, "$1")
    .trim();
  const parenthetical = cleaned.startsWith("(") && cleaned.endsWith(")");
  if (parenthetical) cleaned = cleaned.slice(1, -1).trim();
  const match = cleaned.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!match) return cleaned.toUpperCase().replace(/\s+/g, " ");
  const whole = match[2].replace(/^0+(?=\d)/, "");
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  const zero = /^0+$/.test(whole) && !fraction;
  const negative = parenthetical || match[1] === "-";
  return `${negative && !zero ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function cleanUsernameCell(value: string) {
  return value.normalize("NFKC").trim().replace(/[\s\u00a0]+/g, "").replace(/([^j])j$/, "$1");
}

export function validateUsernameCell(value: string) {
  const username = cleanUsernameCell(value);
  if (!username) return { username, valid: false, message: "Username was not detected in the User Name column." };
  if (username.length > 80 || !/[a-z]/i.test(username) || !/^[a-z0-9_-]+$/i.test(username)) {
    return { username, valid: false, message: "Username contains unreadable or non-ID characters. Check the source row." };
  }
  return { username, valid: true, message: "" };
}

const SUMMARY_USERNAME_TOKENS = new Set([
  "TOTAL",
  "GRANDTOTAL",
  "SUBTOTAL",
  "PAGETOTAL",
  "SUMMARY",
  "TOTALS",
  "USERNAME",
]);

export function isSummaryOrHeaderUsername(username: string): boolean {
  const token = normalizeHeaderToken(username);
  return SUMMARY_USERNAME_TOKENS.has(token);
}

export function classifyUsernameBand(
  username: string,
  zeroBasedRowIndex: number,
  options?: { confidence?: number | null; isBlankCell?: boolean; hasNumericSummaryValues?: boolean; hasHeader?: boolean },
): "data-row" | "summary-or-empty-row" | "manual-review" {
  const cleaned = cleanUsernameCell(username);
  if (!cleaned || options?.isBlankCell) {
    if (options?.hasHeader === false && !options.isBlankCell) return "manual-review";
    return zeroBasedRowIndex === 0 ? "summary-or-empty-row" : "manual-review";
  }
  if (isSummaryOrHeaderUsername(cleaned)) return "summary-or-empty-row";
  // First band immediately below header with only 1-2 noisy low-confidence characters (e.g. border artifact)
  // is structurally the top summary/totals row, not a real user ID.
  if (
    zeroBasedRowIndex === 0 &&
    cleaned.length <= 2 &&
    options?.confidence !== undefined &&
    options.confidence !== null &&
    options.confidence < 55
  ) {
    if (options.hasHeader === false) return "manual-review";
    return "summary-or-empty-row";
  }
  return "data-row";
}

export function parseUsernamePercentage(username: string, pattern: string) {
  try {
    if (!pattern.trim() || pattern.length > 240) return { percentage: null, ambiguous: true, message: "Parser pattern is empty or too long." };
    const expression = new RegExp(pattern, "i");
    const match = expression.exec(username);
    if (!match || match[0] !== username || !match.groups?.prefix || !match.groups.percentage || !match.groups.suffix) {
      return { percentage: null, ambiguous: true, message: "Username has no valid configured percentage segment." };
    }
    const percentage = Number(match.groups.percentage);
    if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
      return { percentage: null, ambiguous: true, message: "Parsed percentage is outside the 0–100 range." };
    }
    return { percentage, ambiguous: false, message: "" };
  } catch {
    return { percentage: null, ambiguous: true, message: "Parser pattern is not a valid regular expression." };
  }
}
export function extractEmbeddedUsernamePercentage(value: string): {
  username: string;
  percentage: number;
} {
  const searchable = value.slice(2);
  const match = searchable.match(/\d+/);

  if (!match) return { username: value, percentage: 0 };

  const percentage = Number(match[0]);

  return {
    username: value,
    percentage: percentage >= 0 && percentage <= 100 ? percentage : 0,
  };
}

/** @deprecated Use extractEmbeddedUsernamePercentage for screenshot OCR usernames. */
export const extractUsernamePercentage = extractEmbeddedUsernamePercentage;

export function normalizeUsername(username: string) {
  return cleanUsernameCell(username).toLocaleUpperCase("en-US").replace(/[^A-Z0-9]/g, "");
}

export function usernameDistance(left: string, right: string) {
  const a = normalizeUsername(left);
  const b = normalizeUsername(right);
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[b.length];
}

export function suggestUsernameMatches(username: string, knownUsernames: string[], maxSuggestions = 3) {
  const target = normalizeUsername(username);
  if (!target) return [];
  return knownUsernames.map((candidate) => ({ username: candidate, distance: usernameDistance(target, candidate) }))
    .filter((candidate) => candidate.distance > 0 && candidate.distance <= Math.max(1, Math.floor(target.length * 0.2)))
    .sort((left, right) => left.distance - right.distance || left.username.localeCompare(right.username))
    .slice(0, maxSuggestions);
}

export function groupDuplicateRows(rows: ParsedScreenshotRow[]): AnnotatedScreenshotRow[] {
  const exact = new Map<string, ParsedScreenshotRow[]>();
  const byUsername = new Map<string, ParsedScreenshotRow[]>();
  for (const row of rows) {
    const username = normalizeUsername(row.username);
    if (!username) continue;
    const rowKey = `${username}::${normalizeClientPL(row.rawAmount)}`;
    exact.set(rowKey, [...(exact.get(rowKey) ?? []), row]);
    byUsername.set(username, [...(byUsername.get(username) ?? []), row]);
  }

  return rows.map((row, index) => {
    const username = normalizeUsername(row.username);
    const rowKey = `${username}::${normalizeClientPL(row.rawAmount)}`;
    const exactMatches = username ? exact.get(rowKey) ?? [] : [];
    const sameName = username ? byUsername.get(username) ?? [] : [];
    const matches = exactMatches.length > 1 ? exactMatches : sameName.length > 1 ? sameName : [];
    const duplicateKind = exactMatches.length > 1 ? "same-row" : sameName.length > 1 ? "username-conflict" : null;
    return {
      ...row,
      id: `${row.sourceId || "source"}-${row.sourceRowNumber || index + 1}`,
      duplicateCount: matches.length,
      duplicateSources: [...new Set(matches.map((match) => match.source))],
      duplicateKind,
    };
  });
}
