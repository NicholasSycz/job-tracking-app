import React, { useMemo } from 'react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';

import { JobApplication, ApplicationStatus } from '../../types';
import { useChartTheme } from './chartTheme';
import AnalyticsCard from './AnalyticsCard';
import { statusLabel } from '../../utils/status';

const StatusDistributionCard: React.FC<{ applications: JobApplication[] }> = ({ applications }) => {
  const { colors, tooltipStyle, tooltipItemStyle } = useChartTheme();

  const statusData = useMemo(() => {
    const counts: Record<string, number> = {};
    Object.values(ApplicationStatus).forEach(s => counts[s] = 0);
    applications.forEach(app => counts[app.status]++);
    return Object.entries(counts).map(([status, value]) => ({ name: statusLabel(status as ApplicationStatus), value }));
  }, [applications]);

  return (
    <AnalyticsCard>
      <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-1">Current Application Status</h3>
      <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">Each application appears once, under its current status.</p>
      <div className="relative h-56">
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-xs text-slate-500 dark:text-slate-400">
          <strong className="text-3xl text-slate-900 dark:text-white tracking-tight">{applications.length}</strong>
          Applications
        </div>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={statusData}
              cx="50%"
              cy="50%"
              innerRadius="62%"
              outerRadius="84%"
              paddingAngle={2}
              isAnimationActive={false}
              dataKey="value"
              stroke="none"
            >
              {statusData.map((_entry, index) => (
                <Cell key={`cell-${index}`} fill={colors[index % colors.length]} />
              ))}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} itemStyle={tooltipItemStyle} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="grid grid-cols-2 gap-4 mt-4">
        {statusData.map((s, idx) => (
          <div key={s.name} className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: colors[idx % colors.length] }} />
            <span className="text-sm text-slate-600 dark:text-slate-400">{s.name.charAt(0) + s.name.slice(1).toLowerCase()}</span>
            <strong className="ml-auto text-sm">{s.value}</strong>
          </div>
        ))}
      </div>
    </AnalyticsCard>
  );
};

export default React.memo(StatusDistributionCard);
