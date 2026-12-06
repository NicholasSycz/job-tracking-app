import { SalaryPeriod } from "@prisma/client";

export interface StructuredSalary {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: SalaryPeriod | null;
}

export const EMPTY_SALARY: StructuredSalary = {
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: null,
  salaryPeriod: null,
};

const SALARY_PERIODS = Object.values(SalaryPeriod) as string[];
const CURRENCY_CODE = /^[A-Z]{3}$/;

// Checked in order: the prefixed dollar forms must win over a bare "$".
const CURRENCY_MARKERS: [RegExp, string][] = [
  [/\b(?:CA?\$|CAD)/i, "CAD"],
  [/\b(?:AU?\$|AUD)/i, "AUD"],
  [/\b(?:S\$|SGD)/i, "SGD"],
  [/\b(?:HK\$|HKD)/i, "HKD"],
  [/\b(?:NZ\$|NZD)/i, "NZD"],
  [/[¥￥円]|\bJPY\b/i, "JPY"],
  [/€|\bEUR\b/i, "EUR"],
  [/£|\bGBP\b/i, "GBP"],
  [/₩|\bKRW\b/i, "KRW"],
  [/₹|\bINR\b/i, "INR"],
  [/\bCNY\b|\bRMB\b/i, "CNY"],
  [/\bCHF\b/i, "CHF"],
  [/\$|\bUSD\b/i, "USD"],
];

const MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  m: 1_000_000,
  mil: 1_000_000,
  million: 1_000_000,
  万: 10_000,
};

function detectPeriod(text: string): SalaryPeriod {
  if (/\/\s*h\b|\bhr\b|hour|時給/i.test(text)) return SalaryPeriod.HOURLY;
  if (/\/\s*m\b|\/\s*mo\b|month|月/i.test(text)) return SalaryPeriod.MONTHLY;
  return SalaryPeriod.YEARLY;
}

/**
 * Guesses the currency of an amount written without one. Amounts that would be
 * implausible in dollars (a million a year, 100k a month) are taken as yen;
 * everything else as US dollars.
 */
function inferCurrency(amount: number, period: SalaryPeriod): string {
  const yenThreshold = { YEARLY: 1_000_000, MONTHLY: 100_000, HOURLY: 1_000 }[period];
  return amount >= yenThreshold ? "JPY" : "USD";
}

/**
 * Best-effort parse of free-text salaries such as "$120K – $240K",
 * "¥10,000,000 ~ ¥15,000,000 / Annually", "350k - 400k / month" or "$70/hr".
 * Returns null when the text has no usable amount ("Unknown", "0").
 */
export function parseSalaryText(input: string | null | undefined): StructuredSalary | null {
  if (!input) return null;
  const text = input.normalize("NFKC");

  const amounts: { raw: number; multiplier: number }[] = [];
  const pattern = /(\d[\d,]*(?:\.\d+)?)\s*(million|mil|k|m|万)?(?![a-z\d])/gi;
  for (const match of text.matchAll(pattern)) {
    const raw = parseFloat(match[1].replace(/,/g, ""));
    if (isNaN(raw)) continue;
    const suffix = match[2]?.toLowerCase();
    amounts.push({ raw, multiplier: suffix ? MULTIPLIERS[suffix] : 1 });
    if (amounts.length === 2) break;
  }
  if (amounts.length === 0 || amounts[0].raw <= 0) return null;

  const [low, high] = amounts;
  // "120-160K": the upper bound's suffix applies to a bare lower bound of the same scale.
  if (high && low.multiplier === 1 && high.multiplier > 1 && low.raw <= high.raw) {
    low.multiplier = high.multiplier;
  }

  let min = low.raw * low.multiplier;
  let max = high && high.raw > 0 ? high.raw * high.multiplier : null;
  if (max !== null && max < min) [min, max] = [max, min];
  if (max === min) max = null;

  const period = detectPeriod(text);
  const currency = CURRENCY_MARKERS.find(([marker]) => marker.test(text))?.[1]
    ?? inferCurrency(max ?? min, period);

  return { salaryMin: min, salaryMax: max, salaryCurrency: currency, salaryPeriod: period };
}

/** Validates structured salary fields from a request body; throws a message on bad input. */
export function structuredSalaryFrom(body: Record<string, unknown>): StructuredSalary {
  const amount = (key: string): number | null => {
    const value = body[key];
    if (value === undefined || value === null || value === "") return null;
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${key} must be a positive number`);
    return n;
  };

  let salaryMin = amount("salaryMin");
  let salaryMax = amount("salaryMax");
  if (salaryMin === null && salaryMax !== null) [salaryMin, salaryMax] = [salaryMax, null];
  if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) [salaryMin, salaryMax] = [salaryMax, salaryMin];
  if (salaryMax === salaryMin) salaryMax = null;

  if (salaryMin === null) return { ...EMPTY_SALARY };

  const currency = typeof body.salaryCurrency === "string" ? body.salaryCurrency.toUpperCase() : "";
  if (!CURRENCY_CODE.test(currency)) throw new Error("salaryCurrency must be a 3-letter currency code");
  const period = body.salaryPeriod ?? SalaryPeriod.YEARLY;
  if (typeof period !== "string" || !SALARY_PERIODS.includes(period)) {
    throw new Error(`salaryPeriod must be one of: ${SALARY_PERIODS.join(", ")}`);
  }

  return { salaryMin, salaryMax, salaryCurrency: currency, salaryPeriod: period as SalaryPeriod };
}

const STRUCTURED_KEYS = ["salaryMin", "salaryMax", "salaryCurrency", "salaryPeriod"];

export function hasStructuredSalary(body: Record<string, unknown>): boolean {
  return STRUCTURED_KEYS.some((key) => body[key] !== undefined);
}
