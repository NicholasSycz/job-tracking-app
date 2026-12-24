import {
  CURRENCIES, SALARY_PERIODS, defaultCurrency, formatSalary, parseAmountInput,
} from '../../../../jobjourney/src/utils/salary';
import type { SalaryFields } from '../../shared/types';

export interface SalaryDraft {
  from: string;
  to: string;
  currency: string;
  period: NonNullable<SalaryFields['salaryPeriod']>;
  original?: string;
}

function amountText(amount?: number | null) {
  return amount == null ? '' : amount.toLocaleString('en-US', { maximumFractionDigits: 10 });
}

export function salaryDraft(job: SalaryFields = {}): SalaryDraft {
  return {
    from: amountText(job.salaryMin), to: amountText(job.salaryMax),
    currency: job.salaryCurrency || defaultCurrency(), period: job.salaryPeriod || 'YEARLY',
    original: job.salary,
  };
}

export function salaryPayload(draft: SalaryDraft): SalaryFields | null {
  const amounts = [parseAmountInput(draft.from), parseAmountInput(draft.to)]
    .filter((value): value is number => value != null).sort((a, b) => a - b);
  if (!amounts.every(Number.isFinite)) return null;
  if (!amounts.length) return draft.original ? { salary: draft.original, salaryMin: null } : {};
  const fields = {
    salaryMin: amounts[0], salaryMax: amounts[1] !== amounts[0] ? amounts[1] : undefined,
    salaryCurrency: draft.currency, salaryPeriod: draft.period,
  };
  return { ...fields, salary: draft.original || formatSalary(fields, false) || undefined };
}

interface Props {
  value: SalaryDraft;
  onChange: (draft: SalaryDraft) => void;
}

export default function SalaryEditor({ value, onChange }: Props) {
  const pay = salaryPayload(value);
  const preview = pay?.salaryMin != null ? formatSalary({ ...pay, salaryMin: pay.salaryMin }, false) : null;
  const update = (patch: Partial<SalaryDraft>) => onChange({ ...value, original: undefined, ...patch });

  function amount(key: 'from' | 'to') {
    return (
      <input aria-label={'Salary ' + key} inputMode="decimal" placeholder={key === 'from' ? 'From' : 'To (optional)'}
        value={value[key]} maxLength={30} onChange={event => update({ [key]: event.target.value })}
        onBlur={() => {
          const parsed = parseAmountInput(value[key]);
          if (parsed != null && Number.isFinite(parsed) && amountText(parsed) !== value[key]) {
            onChange({ ...value, [key]: amountText(parsed) });
          }
        }} />
    );
  }

  return (
    <fieldset className="text-xs">
      <div className="flex items-center justify-between">
        <span className="font-medium text-slate-600 dark:text-slate-300">Salary</span>
        {(value.from || value.to || value.original) && (
          <button type="button" aria-label="Clear salary" className="text-emerald-700 dark:text-emerald-400 font-medium"
            onClick={() => update({ from: '', to: '' })}>Clear</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        {amount('from')}
        {amount('to')}
        <select aria-label="Currency" value={value.currency} onChange={e => update({ currency: e.target.value })}>
          {CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
        </select>
        <select aria-label="Pay period" value={value.period} onChange={e => update({ period: e.target.value as SalaryDraft['period'] })}>
          {SALARY_PERIODS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </div>
      {!pay ? <p role="alert" className="mt-1.5 text-rose-700 dark:text-rose-400">Enter a number like 120000, 120k or 9.5m.</p> :
        <p className="mt-1.5 break-words text-slate-500 dark:text-slate-400">
          {preview || (value.original ? 'Saved as text · ' + value.original : 'You can use 120k, 9.5m or 900万.')}
        </p>}
    </fieldset>
  );
}
