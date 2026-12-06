import React, { useMemo } from 'react';
import { Activity } from 'lucide-react';

import { JobApplication } from '../../types';
import { formatRate, paceSummary } from '../../utils/applicationPace';

/** How many applications went out today / this week / this month, next to the usual rate. */
const ApplicationPaceCard: React.FC<{ applications: JobApplication[] }> = ({ applications }) => {
  const pace = useMemo(() => paceSummary(applications), [applications]);

  const periods = [
    { label: 'Today', count: pace.today, average: pace.perDay, unit: 'day' },
    { label: 'This week', count: pace.thisWeek, average: pace.perWeek, unit: 'week' },
    { label: 'This month', count: pace.thisMonth, average: pace.perMonth, unit: 'month' },
  ];

  return (
    <div className="bg-white dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 shadow-sm transition-colors">
      <div className="flex items-center gap-2 mb-4">
        <Activity size={18} className="text-emerald-600 dark:text-emerald-400" />
        <h2 className="text-lg font-bold text-slate-800 dark:text-white">Application Pace</h2>
      </div>
      <div className="grid grid-cols-3 gap-3 sm:gap-6">
        {periods.map((p) => (
          <div key={p.label} className="min-w-0">
            <p className="text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400">{p.label}</p>
            <p className="text-2xl sm:text-3xl font-bold text-slate-800 dark:text-white">{p.count}</p>
            <p className="text-[11px] sm:text-xs text-slate-400 dark:text-slate-500">
              avg {formatRate(p.average)} / {p.unit}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
};

export default React.memo(ApplicationPaceCard);
