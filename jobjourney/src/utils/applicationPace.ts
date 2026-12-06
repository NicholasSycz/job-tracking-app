import { ApplicationStatus, JobApplication } from '../types';

export type PaceGranularity = 'day' | 'week' | 'month';

export interface PaceBucket {
  key: string;
  label: string;
  count: number;
}

export interface PaceSummary {
  today: number;
  thisWeek: number;
  thisMonth: number;
  perDay: number;
  perWeek: number;
  perMonth: number;
  /** First application date, or null when there are none. */
  since: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const AVG_DAYS_PER_MONTH = 365.25 / 12;
const DAYS_SHOWN = 30;
const WEEKS_SHOWN = 12;

// dateApplied is YYYY-MM-DD; parse it as a local date so it doesn't shift a day.
function parseDay(day: string): Date {
  const [y, m, d] = day.split('T')[0].split('-').map(Number);
  return new Date(y, m - 1, d);
}

function startOf(date: Date, granularity: PaceGranularity): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  if (granularity === 'week') {
    // Weeks start on Monday.
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  } else if (granularity === 'month') {
    d.setDate(1);
  }
  return d;
}

function addPeriods(date: Date, granularity: PaceGranularity, n: number): Date {
  const d = new Date(date);
  if (granularity === 'day') d.setDate(d.getDate() + n);
  else if (granularity === 'week') d.setDate(d.getDate() + 7 * n);
  else d.setMonth(d.getMonth() + n);
  return d;
}

function bucketKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function bucketLabel(date: Date, granularity: PaceGranularity): string {
  if (granularity === 'month') {
    return date.toLocaleString('default', { month: 'short' }) + " '" + String(date.getFullYear()).slice(2);
  }
  return date.toLocaleDateString('default', { month: 'short', day: 'numeric' });
}

/**
 * Dates of jobs actually applied to, up to today. "Interested" ones haven't been
 * sent yet, and a future date is a plan rather than an application.
 */
function appliedDates(applications: JobApplication[], now: Date): Date[] {
  const today = startOf(now, 'day');
  return applications
    .filter((app) => app.status !== ApplicationStatus.INTERESTED && app.dateApplied)
    .map((app) => parseDay(app.dateApplied))
    .filter((date) => date <= today);
}

/**
 * Application counts per period, including empty periods so gaps show up.
 * Days cover the last 30 days, weeks the last 12 weeks, and months run from the
 * first application to now.
 */
export function paceSeries(
  applications: JobApplication[],
  granularity: PaceGranularity,
  now: Date = new Date()
): PaceBucket[] {
  const dates = appliedDates(applications, now);
  const last = startOf(now, granularity);

  let first: Date;
  if (granularity === 'day') first = addPeriods(last, 'day', -(DAYS_SHOWN - 1));
  else if (granularity === 'week') first = addPeriods(last, 'week', -(WEEKS_SHOWN - 1));
  else {
    const earliest = dates.reduce<Date | null>((min, d) => (!min || d < min ? d : min), null);
    first = earliest && earliest < last ? startOf(earliest, 'month') : last;
  }

  const buckets = new Map<string, PaceBucket>();
  for (let d = first; d <= last; d = addPeriods(d, granularity, 1)) {
    buckets.set(bucketKey(d), { key: bucketKey(d), label: bucketLabel(d, granularity), count: 0 });
  }
  dates.forEach((date) => {
    const bucket = buckets.get(bucketKey(startOf(date, granularity)));
    if (bucket) bucket.count++;
  });
  return [...buckets.values()];
}

/** Counts for the current day/week/month and average rates since the first application. */
export function paceSummary(applications: JobApplication[], now: Date = new Date()): PaceSummary {
  const today = startOf(now, 'day');
  const dates = appliedDates(applications, now);

  const countSince = (start: Date) => dates.filter((d) => d >= start).length;
  const since = dates.reduce<Date | null>((min, d) => (!min || d < min ? d : min), null);

  // Inclusive span from the first application to today, so a first-day burst isn't divided by zero.
  const spanDays = since ? Math.round((today.getTime() - since.getTime()) / DAY_MS) + 1 : 0;
  const perDay = spanDays ? dates.length / spanDays : 0;

  return {
    today: countSince(today),
    thisWeek: countSince(startOf(now, 'week')),
    thisMonth: countSince(startOf(now, 'month')),
    perDay,
    perWeek: perDay * 7,
    perMonth: perDay * AVG_DAYS_PER_MONTH,
    since,
  };
}

/** Formats a rate with one decimal place, dropping a trailing ".0". */
export function formatRate(rate: number): string {
  return rate.toFixed(1).replace(/\.0$/, '');
}
