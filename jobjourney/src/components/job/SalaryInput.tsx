import React from 'react';

import { SalaryPeriod } from '../../types';
import { CURRENCIES, SALARY_PERIODS, formatAmount, formatSalary, parseAmountInput } from '../../utils/salary';

export interface SalaryDraft {
  minText: string;
  maxText: string;
  currency: string;
  period: SalaryPeriod;
}

interface Props {
  value: SalaryDraft;
  onChange: (patch: Partial<SalaryDraft>) => void;
  /** Free text saved before structured salaries existed, shown when it couldn't be read. */
  originalText?: string;
}

const FIELD_CLASS =
  'py-2.5 bg-slate-50 dark:bg-slate-900 border focus:border-emerald-500 dark:focus:border-emerald-500 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm';

function borderFor(text: string): string {
  return Number.isNaN(parseAmountInput(text))
    ? 'border-rose-400 dark:border-rose-500'
    : 'border-slate-200 dark:border-slate-800';
}

/** Reformat a readable amount with separators once the field loses focus ("120k" -> "120,000"). */
function tidy(text: string): string {
  const amount = parseAmountInput(text);
  return amount == null || Number.isNaN(amount) ? text : amount.toLocaleString();
}

/** Why the draft can't be saved, or null if it can. A lone "To" amount is fine: it's saved as a single amount. */
export function salaryDraftError(draft: SalaryDraft): string | null {
  const min = parseAmountInput(draft.minText);
  const max = parseAmountInput(draft.maxText);
  if (Number.isNaN(min) || Number.isNaN(max)) return 'Use a number like 120000, 120k or 9.5m.';
  return null;
}

const SalaryInput: React.FC<Props> = ({ value, onChange, originalText }) => {
  const min = parseAmountInput(value.minText);
  const max = parseAmountInput(value.maxText);
  const error = salaryDraftError(value);
  const preview = !error && (min != null || max != null)
    ? formatSalary({
        salaryMin: (min ?? max)!,
        salaryMax: min != null && max != null && max !== min ? max : undefined,
        salaryCurrency: value.currency,
        salaryPeriod: value.period,
      }, false)
    : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Currency"
          value={value.currency}
          onChange={(e) => onChange({ currency: e.target.value })}
          className={`${FIELD_CLASS} border-slate-200 dark:border-slate-800 px-2`}
        >
          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
        </select>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Salary from"
          placeholder={value.currency === 'JPY' ? '6,000,000' : '120,000'}
          value={value.minText}
          onChange={(e) => onChange({ minText: e.target.value })}
          onBlur={() => onChange({ minText: tidy(value.minText) })}
          className={`${FIELD_CLASS} ${borderFor(value.minText)} min-w-0 flex-1 px-3`}
        />
        <span className="text-slate-400">–</span>
        <input
          type="text"
          inputMode="decimal"
          aria-label="Salary to"
          placeholder="optional"
          value={value.maxText}
          onChange={(e) => onChange({ maxText: e.target.value })}
          onBlur={() => onChange({ maxText: tidy(value.maxText) })}
          className={`${FIELD_CLASS} ${borderFor(value.maxText)} min-w-0 flex-1 px-3`}
        />
        <select
          aria-label="Pay period"
          value={value.period}
          onChange={(e) => onChange({ period: e.target.value as SalaryPeriod })}
          className={`${FIELD_CLASS} border-slate-200 dark:border-slate-800 px-2`}
        >
          {SALARY_PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </div>
      <p className={`text-xs ${error ? 'text-rose-500' : 'text-slate-400 dark:text-slate-500'}`}>
        {error
          ?? preview
          ?? (originalText
            ? `Previously entered as “${originalText}”. Fill in the amounts to include it in salary analytics.`
            : `Shorthand works: 120k, 9.5m. Example: ${formatAmount(value.currency === 'JPY' ? 9000000 : 120000, value.currency)}.`)}
      </p>
    </div>
  );
};

export default SalaryInput;
