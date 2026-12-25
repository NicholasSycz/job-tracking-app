import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

import { ApplicationStatus, JobApplication } from '../../types';
import { annualMidpoint, formatAmount } from '../../utils/salary';
import { useChartTheme } from './chartTheme';
import AnalyticsCard from './AnalyticsCard';

const BIN_TARGET = 6;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// A round bucket width (1, 2, 2.5 or 5 x 10^n) giving roughly BIN_TARGET buckets.
function niceStep(span: number): number {
  const raw = span / BIN_TARGET || 1;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * magnitude >= raw)!;
  return step * magnitude;
}

const SalaryInsightsCard: React.FC<{ applications: JobApplication[] }> = ({ applications }) => {
  const { axisStyle, gridColor, tooltipStyle, tooltipCursorFill } = useChartTheme();

  // Salaries in different currencies can't be compared, so each gets its own view.
  const byCurrency = useMemo(() => {
    const groups = new Map<string, { job: JobApplication; annual: number }[]>();
    applications.forEach((job) => {
      const annual = annualMidpoint(job);
      if (annual == null || !job.salaryCurrency) return;
      groups.set(job.salaryCurrency, [...(groups.get(job.salaryCurrency) ?? []), { job, annual }]);
    });
    return [...groups.entries()].sort(([, a], [, b]) => b.length - a.length);
  }, [applications]);

  const [selected, setSelected] = useState<string | null>(null);
  const currency = byCurrency.some(([code]) => code === selected) ? selected! : byCurrency[0]?.[0];
  const entries = byCurrency.find(([code]) => code === currency)?.[1] ?? [];

  const stats = useMemo(() => {
    if (!entries.length) return null;
    const values = entries.map((e) => e.annual);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const step = niceStep(high - low);
    const start = Math.floor(low / step) * step;
    const bins = Array.from({ length: Math.floor((high - start) / step) + 1 }, (_, i) => ({
      from: start + i * step,
      count: 0,
    }));
    values.forEach((v) => bins[Math.min(bins.length - 1, Math.floor((v - start) / step))].count++);

    const byStatus = Object.values(ApplicationStatus)
      .map((status) => {
        const forStatus = entries.filter((e) => e.job.status === status).map((e) => e.annual);
        return { status, count: forStatus.length, median: forStatus.length ? median(forStatus) : 0 };
      })
      .filter((s) => s.count > 0);

    return { median: median(values), low, high, bins, byStatus, top: Math.max(...byStatus.map((s) => s.median)) };
  }, [entries]);

  const withText = applications.filter((a) => a.salary && annualMidpoint(a) == null).length;
  const money = (n: number) => formatAmount(n, currency!, true);

  return (
    <AnalyticsCard>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h3 className="text-lg font-bold text-slate-800 dark:text-white">Salary Insights</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Yearly figures: hourly pay × 2,080 hours, monthly × 12, ranges at their midpoint
          </p>
        </div>
        {byCurrency.length > 1 && (
          <div className="flex flex-wrap rounded-xl bg-slate-100 dark:bg-slate-900 p-1" role="group" aria-label="Currency">
            {byCurrency.map(([code, list]) => (
              <button
                key={code}
                type="button"
                onClick={() => setSelected(code)}
                aria-pressed={code === currency}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                  code === currency
                    ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                {code} · {list.length}
              </button>
            ))}
          </div>
        )}
      </div>

      {!stats ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          No salaries yet. Add a salary range to an application to see insights here.
        </p>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-3 gap-3">
            {[
              ['Median', stats.median],
              ['Lowest', stats.low],
              ['Highest', stats.high],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-3 py-2">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">{label}</p>
                <p className="text-xl font-bold text-slate-800 dark:text-white">{money(value as number)}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div>
              <h4 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-3">Distribution</h4>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.bins.map((b) => ({ label: money(b.from), count: b.count }))}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={axisStyle} />
                    <YAxis axisLine={false} tickLine={false} fontSize={11} tick={axisStyle} allowDecimals={false} />
                    <Tooltip
                      cursor={{ fill: tooltipCursorFill }}
                      contentStyle={tooltipStyle}
                      labelFormatter={(label) => `From ${label}`}
                      formatter={(value) => [value, 'Applications']}
                    />
                    <Bar dataKey="count" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={48} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-3">Median by status</h4>
              <ul className="space-y-3">
                {stats.byStatus.map((s) => (
                  <li key={s.status}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-semibold text-slate-600 dark:text-slate-400">
                        {s.status.charAt(0) + s.status.slice(1).toLowerCase()} · {s.count}
                      </span>
                      <span className="font-bold text-slate-800 dark:text-slate-200">{money(s.median)}</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(s.median / stats.top) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <p className="text-xs text-slate-400 dark:text-slate-500">
            Based on {entries.length} application{entries.length === 1 ? '' : 's'} in {currency}.
            {withText > 0 && ` ${withText} more ha${withText === 1 ? 's a' : 've'} salary text that couldn't be read as an amount.`}
          </p>
        </div>
      )}
    </AnalyticsCard>
  );
};

export default React.memo(SalaryInsightsCard);
