import { JobApplication, SalaryPeriod } from '../types';

export const CURRENCIES: { code: string; label: string }[] = [
  { code: 'USD', label: 'USD $' },
  { code: 'JPY', label: 'JPY ¥' },
  { code: 'EUR', label: 'EUR €' },
  { code: 'GBP', label: 'GBP £' },
  { code: 'CAD', label: 'CAD $' },
  { code: 'AUD', label: 'AUD $' },
  { code: 'NZD', label: 'NZD $' },
  { code: 'SGD', label: 'SGD $' },
  { code: 'HKD', label: 'HKD $' },
  { code: 'CNY', label: 'CNY ¥' },
  { code: 'KRW', label: 'KRW ₩' },
  { code: 'INR', label: 'INR ₹' },
  { code: 'CHF', label: 'CHF' },
];

export const SALARY_PERIODS: { value: SalaryPeriod; label: string; short: string }[] = [
  { value: 'YEARLY', label: 'per year', short: 'yr' },
  { value: 'MONTHLY', label: 'per month', short: 'mo' },
  { value: 'HOURLY', label: 'per hour', short: 'hr' },
];

// Full-time year: 40 hours x 52 weeks.
const HOURS_PER_YEAR = 2080;

const LAST_CURRENCY_KEY = 'last_salary_currency';

/** The currency to preselect for a new job: the last one used, else a locale guess. */
export function defaultCurrency(): string {
  try {
    const last = localStorage.getItem(LAST_CURRENCY_KEY);
    if (last && CURRENCIES.some((c) => c.code === last)) return last;
  } catch { /* Fall through to the locale guess. */ }
  return navigator.language.toLowerCase().startsWith('ja') ? 'JPY' : 'USD';
}

export function rememberCurrency(code: string) {
  try { localStorage.setItem(LAST_CURRENCY_KEY, code); } catch { /* Not worth surfacing. */ }
}

const SHORTHAND: Record<string, number> = { k: 1_000, m: 1_000_000, '万': 10_000 };

/**
 * Reads an amount as typed: "120000", "120,000", "120k", "9.5m", "900万".
 * Returns null for an empty field and NaN for something unreadable.
 */
export function parseAmountInput(input: string): number | null {
  const text = input.normalize('NFKC').trim().toLowerCase().replace(/[,\s]/g, '');
  if (!text) return null;
  const match = text.match(/^(\d+(?:\.\d+)?)(k|m|万)?$/);
  if (!match) return NaN;
  return parseFloat(match[1]) * (match[2] ? SHORTHAND[match[2]] : 1);
}

export function formatAmount(amount: number, currency: string, compact = false): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      notation: compact ? 'compact' : 'standard',
      minimumFractionDigits: 0,
      maximumFractionDigits: compact ? 1 : amount < 1000 ? 2 : 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

/** "¥9M – ¥12M / yr", or null when the job has no structured salary. */
export function formatSalary(job: Pick<JobApplication, 'salaryMin' | 'salaryMax' | 'salaryCurrency' | 'salaryPeriod'>, compact = true): string | null {
  if (job.salaryMin == null && job.salaryMax == null) return null;
  const period = SALARY_PERIODS.find(p => p.value === job.salaryPeriod);
  const amount = (n: number) => job.salaryCurrency ? formatAmount(n, job.salaryCurrency, compact) : n.toLocaleString();
  const range = job.salaryMin == null ? `Up to ${amount(job.salaryMax!)}`
    : job.salaryMax != null ? `${amount(job.salaryMin)} – ${amount(job.salaryMax)}` : amount(job.salaryMin);
  return period ? `${range} / ${period.short}` : range;
}

export function annualize(amount: number, period: SalaryPeriod = 'YEARLY'): number {
  if (period === 'HOURLY') return amount * HOURS_PER_YEAR;
  if (period === 'MONTHLY') return amount * 12;
  return amount;
}

/** Midpoint of the range (or the single amount), as a yearly figure. */
export function annualMidpoint(job: JobApplication): number | null {
  if (job.salaryMin == null || !job.salaryPeriod) return null;
  const mid = job.salaryMax != null ? (job.salaryMin + job.salaryMax) / 2 : job.salaryMin;
  return annualize(mid, job.salaryPeriod);
}
