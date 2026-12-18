import { parseUsernamePercentage } from "./ocr-parser";

type Decimal = { coefficient: bigint; scale: number };
export const FIXED_COMMISSION_PERCENT = 7 as const;

export type FinancialCalculation = {
  srNo: number;
  idName: string;
  clientPLPositive: string;
  clientPLNegative: string;
  percentage: string;
  afterPercentage: string;
  commissionPercent: number;
  commissionAmount: string;
  settlementAmount: string;
};

export type ClientPLColumns = { positive: string; negative: string; direction: "positive" | "negative" | "zero" };

export function formatClientPLColumns(sourceClientPL: string | number): ClientPLColumns | null {
  const value = parseDecimal(sourceClientPL, true);
  if (!value) return null;
  const zero = { coefficient: BigInt(0), scale: 0 };
  return {
    positive: roundMoney(value.coefficient > BigInt(0) ? value : zero),
    negative: roundMoney(value.coefficient < BigInt(0) ? absolute(value) : zero),
    direction: value.coefficient > BigInt(0) ? "positive" : value.coefficient < BigInt(0) ? "negative" : "zero",
  };
}

export type IDPercentageMapping = { idName: string; percentage: number };
export type PercentageResolution = {
  percentage: string | null;
  source: "ID Master" | "Username" | null;
  ambiguous: boolean;
  message: string;
};

export function resolveIDPercentage(
  username: string,
  mappings: IDPercentageMapping[],
  usernamePattern: string,
): PercentageResolution {
  const normalizedUsername = username.trim().toUpperCase();

  // 1. Prefer authoritative ID Master mapping when available.
  const matches = mappings.filter((mapping) => mapping.idName.trim().toUpperCase() === normalizedUsername);
  if (matches.length > 1) {
    return { percentage: null, source: null, ambiguous: true, message: "Multiple ID Master records match this username." };
  }
  if (matches.length === 1) {
    const value = matches[0].percentage;
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      return { percentage: null, source: null, ambiguous: true, message: "The ID Master percentage is invalid." };
    }
    return { percentage: String(value), source: "ID Master", ambiguous: false, message: "" };
  }

  // 2. Only fall back to username percentage parsing when an explicit pattern is configured.
  if (usernamePattern.trim()) {
    const parsed = parseUsernamePercentage(username, usernamePattern);
    if (!parsed.ambiguous && parsed.percentage !== null) {
      return { percentage: String(parsed.percentage), source: "Username", ambiguous: false, message: "" };
    }
    return { percentage: null, source: null, ambiguous: true, message: parsed.message };
  }

  return {
    percentage: null,
    source: null,
    ambiguous: true,
    message: "Missing Percentage (not mapped in ID Master).",
  };
}

function powerOfTen(scale: number) {
  return BigInt(10) ** BigInt(scale);
}

function parseDecimal(value: string | number, allowCurrency: boolean): Decimal | null {
  let source = String(value).trim();
  if (source.length > 64) return null;
  let parentheticalNegative = false;

  if (allowCurrency) {
    if (source.startsWith("(") && source.endsWith(")")) {
      parentheticalNegative = true;
      source = source.slice(1, -1).trim();
    }
    source = source.replace(/^(?:₹|rs\.?|inr)\s*/i, "").replace(/,/g, "").trim();
  }

  const match = source.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;

  const fraction = match[3] ?? "";
  if (match[2].replace(/^0+(?=\d)/, "").length + fraction.length > 15) return null;
  let coefficient: bigint;
  try {
    coefficient = BigInt(`${match[2]}${fraction}`);
  } catch {
    return null;
  }
  if (match[1] === "-" || parentheticalNegative) coefficient = -coefficient;
  return { coefficient, scale: fraction.length };
}

function alignScales(left: Decimal, right: Decimal): [bigint, bigint, number] {
  const scale = Math.max(left.scale, right.scale);
  return [
    left.coefficient * powerOfTen(scale - left.scale),
    right.coefficient * powerOfTen(scale - right.scale),
    scale,
  ];
}

function add(left: Decimal, right: Decimal): Decimal {
  const [a, b, scale] = alignScales(left, right);
  return { coefficient: a + b, scale };
}

export function sumMoney(values: string[]): string {
  let total: Decimal = { coefficient: BigInt(0), scale: 0 };
  for (const value of values) {
    const parsed = parseDecimal(value, false);
    if (!parsed) throw new Error("Cannot sum an invalid monetary value.");
    total = add(total, parsed);
  }
  return roundMoney(total);
}

function subtract(left: Decimal, right: Decimal): Decimal {
  const [a, b, scale] = alignScales(left, right);
  return { coefficient: a - b, scale };
}

function multiply(left: Decimal, right: Decimal): Decimal {
  return {
    coefficient: left.coefficient * right.coefficient,
    scale: left.scale + right.scale,
  };
}

function absolute(value: Decimal): Decimal {
  return { coefficient: value.coefficient < BigInt(0) ? -value.coefficient : value.coefficient, scale: value.scale };
}

function divideByHundred(value: Decimal): Decimal {
  return { coefficient: value.coefficient, scale: value.scale + 2 };
}

function roundMoney(value: Decimal): string {
  let cents: bigint;
  if (value.scale <= 2) {
    cents = value.coefficient * powerOfTen(2 - value.scale);
  } else {
    const divisor = powerOfTen(value.scale - 2);
    cents = value.coefficient / divisor;
    const remainder = value.coefficient % divisor;
    if ((remainder < BigInt(0) ? -remainder : remainder) * BigInt(2) >= divisor) {
      cents += value.coefficient < BigInt(0) ? BigInt(-1) : BigInt(1);
    }
  }

  const negative = cents < BigInt(0);
  const absoluteCents = negative ? -cents : cents;
  const major = absoluteCents / BigInt(100);
  const minor = String(absoluteCents % BigInt(100)).padStart(2, "0");
  return `${negative ? "-" : ""}${major}.${minor}`;
}

function formatDecimal(value: Decimal): string {
  if (value.coefficient === BigInt(0)) return "0";
  const negative = value.coefficient < BigInt(0);
  const digits = String(negative ? -value.coefficient : value.coefficient).padStart(value.scale + 1, "0");
  const whole = value.scale ? digits.slice(0, -value.scale) : digits;
  const fraction = value.scale ? digits.slice(-value.scale).replace(/0+$/, "") : "";
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

function compareWithInteger(value: Decimal, integer: bigint): number {
  const [a, b] = alignScales(value, { coefficient: integer, scale: 0 });
  return a < b ? -1 : a > b ? 1 : 0;
}

export function calculateFinancialRow(input: {
  srNo: number;
  idName: string;
  sourceClientPL: string | number;
  idPercentage: string | number;
  commissionPercent?: string | number;
}): FinancialCalculation | null {
  const clientPL = parseDecimal(input.sourceClientPL, true);
  const percentage = parseDecimal(input.idPercentage, false);
  const commissionPercent = parseDecimal(input.commissionPercent ?? FIXED_COMMISSION_PERCENT, false);
  if (!clientPL || !percentage || !commissionPercent || compareWithInteger(percentage, BigInt(0)) < 0 || compareWithInteger(percentage, BigInt(100)) > 0 || compareWithInteger(commissionPercent, BigInt(0)) < 0 || compareWithInteger(commissionPercent, BigInt(100)) > 0) {
    return null;
  }

  const afterPercentage = divideByHundred(multiply(clientPL, percentage));
  const calculatedCommission = divideByHundred(multiply(absolute(afterPercentage), {
    coefficient: commissionPercent.coefficient,
    scale: commissionPercent.scale,
  }));
  // The sheet charges commission only on losses. Keep the commission sign negative
  // so subtracting it brings a negative settlement back toward zero.
  const isLoss = afterPercentage.coefficient < BigInt(0);
  const commissionAmount: Decimal = isLoss
    ? { ...calculatedCommission, coefficient: -calculatedCommission.coefficient }
    : { coefficient: BigInt(0), scale: 0 };
  const settlementAmount = subtract(afterPercentage, commissionAmount);

  const columns = formatClientPLColumns(input.sourceClientPL)!;
  return {
    srNo: input.srNo,
    idName: input.idName,
    clientPLPositive: columns.positive,
    clientPLNegative: columns.negative,
    percentage: formatDecimal(percentage),
    afterPercentage: roundMoney(afterPercentage),
    commissionPercent: Number(formatDecimal(commissionPercent)),
    commissionAmount: roundMoney(commissionAmount),
    settlementAmount: roundMoney(settlementAmount),
  };
}
