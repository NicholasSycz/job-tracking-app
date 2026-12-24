import { CURRENCIES, parseAmountInput } from '../../../jobjourney/src/utils/salary';
import type { SalaryFields } from '../shared/types';

const currencyCodes = new RegExp('(?:^|[^a-z])(' + CURRENCIES.map(c => c.code).join('|') + ')(?![a-z])', 'i');
const symbols: [RegExp, string][] = [
  [/\bCA?\$/i, 'CAD'], [/\bAU?\$/i, 'AUD'], [/\bNZ\$/i, 'NZD'],
  [/\bHK\$/i, 'HKD'], [/\bS\$/i, 'SGD'], [/\bRMB\b|元/i, 'CNY'],
  [/[¥円万]|年収|月給|時給/, 'JPY'], [/€/, 'EUR'], [/£/, 'GBP'],
  [/₩/, 'KRW'], [/₹/, 'INR'], [/\$/, 'USD'],
];

function currencyOf(text: string) {
  return text.match(currencyCodes)?.[1].toUpperCase() || symbols.find(([pattern]) => pattern.test(text))?.[1];
}

function periodOf(text: string) {
  if (/\b(?:weekly|weeks?|daily|days?|biweekly|fortnightly|quarterly)\b|\/\s*(?:wk|d)\b|日給|週給|[\/毎][日週]/i.test(text)) return null;
  const hour = /\bhour(?:s|ly)?\b|\bhrs?\b|\/\s*h\b|時給|[\/毎]時/i.test(text);
  const month = /\bmonths?\b|\bmonthly\b|\/\s*(?:mo|m)\b|月給|月収|月額|[\/毎]月/i.test(text);
  const year = /\byears?\b|\byearly\b|\bannual(?:ly)?\b|\bannum\b|\byrs?\b|年収|年俸|年額|[\/毎]年/i.test(text);
  if ([hour, month, year].filter(Boolean).length > 1) return null;
  return hour ? 'HOURLY' : month ? 'MONTHLY' : 'YEARLY';
}

// Only join amounts separated by a range marker. A bonus, 401(k) or years of
// experience near the salary should never become the other end of the range.
const amount = /(?<![\d.,])((?:\d{1,3}(?:[ ,]\d{3})+|\d+)(?:\.\d+)?)(?:\s*(million|mil|k|m|万))?(?![\d.,]\d|[a-z]|\s*%)/gi;
const range = /^(?:(?:[a-z]{3}|円|元|\/\s*[a-z]+)\s*)?(?:[-–—−~〜]|to|から)\s*(?:(?:[a-z]{1,3})?\s*[$¥€£₩₹]?)?$/i;

function payRange(text: string) {
  const matches = [...text.matchAll(amount)];
  const paired = (i: number) => matches[i] && matches[i + 1] &&
    range.test(text.slice(matches[i].index! + matches[i][0].length, matches[i + 1].index).trim());
  // Prefer amounts next to currency markers over unrelated numbers earlier in the sentence.
  const marked = matches.findIndex(m => {
    const before = text.slice(0, m.index).trimEnd().slice(-3);
    const after = text.slice(m.index! + m[0].length).trimStart().slice(0, 3);
    return currencyOf(before) || currencyOf(after);
  });
  const i = Math.max(0, paired(marked - 1) ? marked - 1 : marked);
  const first = matches[i];
  if (!first) return;
  const second = paired(i) ? matches[i + 1] : undefined;
  const suffix = (m: RegExpMatchArray) => (m[2] || '').replace(/^mil(?:lion)?$/i, 'm');
  // The final suffix is often shared, e.g. "$120–160K" and "600〜900万円".
  const shared = second && parseAmountInput(first[1])! <= parseAmountInput(second[1])! ? suffix(second) : '';
  const a = parseAmountInput(first[1] + (suffix(first) || shared));
  const b = second ? parseAmountInput(second[1] + suffix(second)) : a;
  if (!a || !b || !Number.isFinite(a) || !Number.isFinite(b)) return;
  return { salaryMin: Math.min(a, b), salaryMax: a === b ? undefined : Math.max(a, b) };
}

export function readSalary(input: string): SalaryFields {
  const salary = input.replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!salary) return {};
  // Null keeps the API from reinterpreting unsupported pay as a yearly amount.
  const raw = { salary, salaryMin: null };
  const text = salary.normalize('NFKC').replace(/\b401\s*\(k\)/gi, '').trim();
  const salaryCurrency = currencyOf(text);
  const salaryPeriod = periodOf(text);
  if (!salaryCurrency || !salaryPeriod) return raw;

  const amounts = payRange(text);
  return amounts ? { salary, salaryCurrency, salaryPeriod, ...amounts } : raw;
}

// Search within the posting only. Require a salary cue as well as money so a
// line mentioning a training budget or signing bonus doesn't look like pay.
export function salaryInDescription(description: string) {
  for (const line of description.normalize('NFKC').split('\n')) {
    const cue = line.match(/\b(?:(?:annual|monthly|hourly|daily|weekly|base) (?:pay|wage|salary|compensation)|salary|pay range|compensation)\b|年収|年俸|月給|時給|給与/i);
    const part = line.slice(cue?.index || 0).trim().slice(0, 180);
    if (!currencyOf(part) || !/\d/.test(part)) continue;
    if (!cue && !/^(?:[A-Z]{1,3}\s*)?[$¥€£₩₹]?\s*\d.*(?:\/\s*(?:yr|mo|hr|year|month|hour)|per (?:year|month|hour)|(?:a|an) (?:year|month|hour)|\d\s*[k万]?\s*[-–—~〜])/i.test(part)) continue;
    return part.replace(/^(?:base )?(?:salary|pay|compensation)(?: range)?\s*(?:[:：]|is\b)?\s*/i, '');
  }
  return '';
}
