import React, { useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { Layers } from 'lucide-react';

import { JobApplication, ApplicationStatus, UserSettings } from '../../types';
import { DEFAULT_JOB_SOURCES } from '../../constants';
import { hasCodingChallenge, hasInterview, hasReachedStatus } from '../../utils/interview';
import { useChartTheme } from './chartTheme';
import AnalyticsCard from './AnalyticsCard';

const SOURCE_LABELS: Record<string, string> = {
  ...Object.fromEntries(DEFAULT_JOB_SOURCES.map(s => [s.value, s.label])),
  extension: 'Extension',
  // legacy values
  manual: 'Manual',
  glassdoor: 'Glassdoor',
};

interface Props {
  applications: JobApplication[];
  jobSources?: UserSettings['jobSources'];
}

const SourceAttributionCard: React.FC<Props> = ({ applications, jobSources }) => {
  const { axisStyle, gridColor, tooltipStyle, tooltipCursorFill } = useChartTheme();

  const sourceData = useMemo(() => {
    const labels = new Map(Object.entries(SOURCE_LABELS));
    jobSources?.forEach(({ value, label }) => labels.set(value, label));
    const sources: Record<string, { apps: number; challenges: number; interviews: number; offers: number }> = Object.create(null);
    applications.forEach(app => {
      const src = app.source || 'other';
      if (!sources[src]) sources[src] = { apps: 0, challenges: 0, interviews: 0, offers: 0 };
      sources[src].apps++;
      if (hasCodingChallenge(app)) sources[src].challenges++;
      if (hasInterview(app)) sources[src].interviews++;
      if (hasReachedStatus(app, ApplicationStatus.OFFER)) sources[src].offers++;
    });
    return Object.entries(sources)
      .map(([key, v]) => ({
        name: labels.get(key) ?? key,
        Applications: v.apps,
        Challenges: v.challenges,
        Interviews: v.interviews,
        Offers: v.offers,
      }))
      .sort((a, b) => b.Applications - a.Applications);
  }, [applications, jobSources]);

  if (sourceData.length === 0) return null;

  return (
    <AnalyticsCard>
      <div className="flex items-center gap-3 mb-6">
        <Layers className="text-violet-600 dark:text-violet-400" size={20} />
        <h3 className="text-lg font-bold text-slate-800 dark:text-white">Source Performance</h3>
        <span className="text-xs text-slate-400 dark:text-slate-500 ml-auto">Which job board converts best?</span>
      </div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={sourceData} barGap={4}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
            <XAxis dataKey="name" axisLine={false} tickLine={false} fontSize={11} tick={axisStyle} />
            <YAxis axisLine={false} tickLine={false} fontSize={11} tick={axisStyle} allowDecimals={false} />
            <Tooltip cursor={{ fill: tooltipCursorFill }} contentStyle={tooltipStyle} />
            <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
            <Bar dataKey="Applications" fill="#5265f6" radius={[4, 4, 0, 0]} maxBarSize={24} />
            <Bar dataKey="Challenges" fill="#e69b38" radius={[4, 4, 0, 0]} maxBarSize={24} />
            <Bar dataKey="Interviews" fill="#9463e6" radius={[4, 4, 0, 0]} maxBarSize={24} />
            <Bar dataKey="Offers" fill="#12ad95" radius={[4, 4, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </AnalyticsCard>
  );
};

export default React.memo(SourceAttributionCard);
