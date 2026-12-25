import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, ResponsiveContainer } from 'recharts';

import { JobApplication } from '../../types';
import { PaceGranularity, formatRate, paceSeries, paceSummary } from '../../utils/applicationPace';
import { useChartTheme } from './chartTheme';
import AnalyticsCard from './AnalyticsCard';

const GRANULARITIES: { value: PaceGranularity; label: string; caption: string }[] = [
  { value: 'day', label: 'Daily', caption: 'Last 30 days' },
  { value: 'week', label: 'Weekly', caption: 'Last 12 weeks' },
  { value: 'month', label: 'Monthly', caption: 'Since your first application' },
];

const ActivityTimelineCard: React.FC<{ applications: JobApplication[] }> = ({ applications }) => {
  const { axisStyle, gridColor, tooltipStyle, tooltipCursorFill, isDarkMode } = useChartTheme();
  const [granularity, setGranularity] = useState<PaceGranularity>('week');

  const series = useMemo(() => paceSeries(applications, granularity), [applications, granularity]);
  const summary = useMemo(() => paceSummary(applications), [applications]);

  const average = series.length ? series.reduce((sum, b) => sum + b.count, 0) / series.length : 0;
  const caption = GRANULARITIES.find((g) => g.value === granularity)!.caption;

  return (
    <AnalyticsCard>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-800 dark:text-white">Application Pace</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">{caption} · excludes jobs marked Interested</p>
        </div>
        <div className="flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1" role="group" aria-label="Group applications by">
          {GRANULARITIES.map((g) => (
            <button
              key={g.value}
              type="button"
              onClick={() => setGranularity(g.value)}
              aria-pressed={granularity === g.value}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                granularity === g.value
                  ? 'bg-white dark:bg-slate-700 text-slate-800 dark:text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 mb-6">
        <PaceStat label="Per day" value={formatRate(summary.perDay)} />
        <PaceStat label="Per week" value={formatRate(summary.perWeek)} />
        <PaceStat label="Per month" value={formatRate(summary.perMonth)} />
      </div>

      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={series}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
            <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={axisStyle} minTickGap={8} />
            <YAxis axisLine={false} tickLine={false} fontSize={11} tick={axisStyle} allowDecimals={false} />
            <Tooltip cursor={{ fill: tooltipCursorFill }} contentStyle={tooltipStyle} formatter={(value) => [value, 'Applications']} />
            {average > 0 && (
              <ReferenceLine
                y={average}
                stroke={isDarkMode ? '#64748b' : '#94a3b8'}
                strokeDasharray="4 4"
                label={{ value: `avg ${formatRate(average)}`, position: 'insideTopRight', fontSize: 11, fill: axisStyle.fill }}
              />
            )}
            <Bar dataKey="count" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={40} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {summary.since && (
        <p className="mt-3 text-xs text-slate-400 dark:text-slate-500">
          Averages are measured from your first application on {summary.since.toLocaleDateString()}.
        </p>
      )}
    </AnalyticsCard>
  );
};

const PaceStat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 px-3 py-2">
    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">{label}</p>
    <p className="text-xl font-bold text-slate-800 dark:text-white">{value}</p>
  </div>
);

export default React.memo(ActivityTimelineCard);
