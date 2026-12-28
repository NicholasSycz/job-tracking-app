import React from 'react';

import { AuthUser, JobApplication, UserSettings } from '../types';
import ChallengeCard from './analytics/ChallengeCard';
import StatusDistributionCard from './analytics/StatusDistributionCard';
import ActivityTimelineCard from './analytics/ActivityTimelineCard';
import SourceAttributionCard from './analytics/SourceAttributionCard';
import RecruitingServicesCard from './analytics/RecruitingServicesCard';
import ConversionFunnelCard from './analytics/ConversionFunnelCard';
import ReportGeneratorCard from './analytics/ReportGeneratorCard';
import SalaryInsightsCard from './analytics/SalaryInsightsCard';

interface Props {
  applications: JobApplication[];
  jobSources?: UserSettings['jobSources'];
  user: AuthUser;
  onEdit: (job: JobApplication) => void;
}

// Each card owns its own derived data; this is just the page layout.
const AnalyticsView: React.FC<Props> = ({ applications, jobSources, user, onEdit }) => (
  <div className="space-y-5">
    <ChallengeCard applications={applications} user={user} onEdit={onEdit} />
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <StatusDistributionCard applications={applications} />
      <ActivityTimelineCard applications={applications} />
    </div>

    <SalaryInsightsCard applications={applications} />
    <SourceAttributionCard applications={applications} jobSources={jobSources} />
    <RecruitingServicesCard applications={applications} />
    <ConversionFunnelCard applications={applications} />
    <ReportGeneratorCard applications={applications} />
  </div>
);

export default React.memo(AnalyticsView);
