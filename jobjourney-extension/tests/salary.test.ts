import { describe, expect, it } from 'vitest';
import { readSalary, salaryInDescription } from '../src/content/salary';
import { salaryDraft, salaryPayload } from '../src/popup/components/SalaryFields';

describe('posted pay', () => {
  it.each([
    ['$110K – $140K per year', 'USD', 'YEARLY', 110000, 140000],
    ['$120-160K', 'USD', 'YEARLY', 120000, 160000],
    ['$25.50/hr - $32/hr', 'USD', 'HOURLY', 25.5, 32],
    ['CA$35.50 an hour', 'CAD', 'HOURLY', 35.5, undefined],
    ['€5,000 to €6,500 / month', 'EUR', 'MONTHLY', 5000, 6500],
    ['JPY 7,000,000 – 9,500,000 / year', 'JPY', 'YEARLY', 7000000, 9500000],
    ['年収６００〜９００万円', 'JPY', 'YEARLY', 6000000, 9000000],
    ['月給 ３０万円～４０万円', 'JPY', 'MONTHLY', 300000, 400000],
    ['時給 1,800円', 'JPY', 'HOURLY', 1800, undefined],
    ['¥8.5m - ¥11m', 'JPY', 'YEARLY', 8500000, 11000000],
    ['GBP 72,000 + 10% bonus', 'GBP', 'YEARLY', 72000, undefined],
    ['Base salary for 2026 is $145,000 – $170,000', 'USD', 'YEARLY', 145000, 170000],
    ['120–160k USD', 'USD', 'YEARLY', 120000, 160000],
    ['CNY ¥20,000 / month', 'CNY', 'MONTHLY', 20000, undefined],
  ] as const)('recognizes %s', (text, salaryCurrency, salaryPeriod, salaryMin, salaryMax) => {
    expect(readSalary(text)).toEqual({ salary: text, salaryCurrency, salaryPeriod, salaryMin, salaryMax });
  });

  it.each(['$1,250 a week', '日給 15,000円', 'Negotiable', 'Competitive, 401(k)', '5000 PLN', '$120/day'])(
    'keeps unsupported pay as text for %s', salary => {
      expect(readSalary(salary)).toEqual({ salary, salaryMin: null });
    });
  it('finds pay in the description without capturing an unrelated number or perk', () => {
    const description = '3 years of experience\n$500 training budget\n401(k) match\nThe base salary range is $125k–$150k per year.';
    expect(readSalary(salaryInDescription(description))).toMatchObject({ salaryMin: 125000, salaryMax: 150000 });
    expect(readSalary(salaryInDescription('Our hourly pay is $45.50.'))).toMatchObject({ salaryMin: 45.5, salaryPeriod: 'HOURLY' });
    expect(salaryInDescription('5+ years\n$3,000 signing bonus\n401(k) match')).toBe('');
    expect(readSalary('')).toEqual({});
  });
});

describe('salary editor', () => {
  const pay = readSalary('年収 600万円〜900万円');
  const draft = salaryDraft(pay);

  it('preserves the exact posted salary when correcting other fields', () => {
    expect(salaryPayload(draft)).toEqual(pay);
  });
  it('handles shorthand, a single amount, a cleared range and invalid input', () => {
    const edited = { ...draft, original: undefined };
    expect(salaryPayload({ ...edited, from: '800万', to: '9.5m' })).toMatchObject({ salaryMin: 8000000, salaryMax: 9500000 });
    expect(salaryPayload({ ...edited, from: '' })).toMatchObject({ salaryMin: 9000000, salaryMax: undefined });
    expect(salaryPayload({ ...edited, from: '', to: '' })).toEqual({});
    expect(salaryPayload({ ...edited, from: 'bad' })).toBeNull();
  });
});
