import React from 'react';

import { AuthUser, MonthlyGoal, UserSettings } from '../types';
import MembersSettings from './MembersSettings';
import ProfileSection from './settings/ProfileSection';
import GoalsSection from './settings/GoalsSection';
import JobSourcesSection from './settings/JobSourcesSection';
import RecruitingServicesSection from './settings/RecruitingServicesSection';
import InterviewTypesSection from './settings/InterviewTypesSection';
import NotificationsSection from './settings/NotificationsSection';
import DailyReportSection from './settings/DailyReportSection';
import SecuritySection from './settings/SecuritySection';
import DangerZoneSection from './settings/DangerZoneSection';
import ArchivesSection from './settings/ArchivesSection';

interface Props {
  user: AuthUser;
  onUpdateUser: (updates: Partial<AuthUser>) => void;
  currentGoal: MonthlyGoal | null;
  goalHistory: MonthlyGoal[];
  onUpdateGoal: (target: number) => void;
  onUpdateGoalMet: (goalId: string, met: boolean) => void;
  userSettings: UserSettings | null;
  onUpdateSettings: (settings: UserSettings) => void;
  /** Called after jobs move in or out of an archive so the current list can refresh. */
  onArchiveChange: () => void;
}

// Each section owns its own state; this is just the page layout.
const SettingsView: React.FC<Props> = ({
  user,
  onUpdateUser,
  currentGoal,
  goalHistory,
  onUpdateGoal,
  onUpdateGoalMet,
  userSettings,
  onUpdateSettings,
  onArchiveChange,
}) => (
  <div className="space-y-8 animate-in fade-in duration-500 max-w-3xl">
    <ProfileSection user={user} onUpdateUser={onUpdateUser} />

    <GoalsSection
      currentGoal={currentGoal}
      goalHistory={goalHistory}
      onUpdateGoal={onUpdateGoal}
      onUpdateGoalMet={onUpdateGoalMet}
    />

    <ArchivesSection user={user} onArchiveChange={onArchiveChange} />

    <MembersSettings currentUser={user} />

    <JobSourcesSection userSettings={userSettings} onUpdateSettings={onUpdateSettings} />
    <RecruitingServicesSection userSettings={userSettings} onUpdateSettings={onUpdateSettings} />
    <InterviewTypesSection userSettings={userSettings} onUpdateSettings={onUpdateSettings} />

    <NotificationsSection userId={user.id} />
    <DailyReportSection />
    <SecuritySection />
    <DangerZoneSection />
  </div>
);

export default React.memo(SettingsView);
