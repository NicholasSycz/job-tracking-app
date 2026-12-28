import React, { useEffect, useRef, useState } from 'react';
import { UserRound, BriefcaseBusiness, SlidersHorizontal, Bell, ShieldCheck, Plug } from 'lucide-react';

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
const IntegrationsSection = React.lazy(() => import('./settings/IntegrationsSection'));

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
}) => {
  const groups = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState('profile');

  useEffect(() => {
    const container = groups.current;
    const main = container?.closest('main');
    if (!container || !main) return;
    const update = () => {
      const threshold = main.getBoundingClientRect().top + parseFloat(getComputedStyle(container.firstElementChild!).scrollMarginTop) + 8;
      const visible = Array.from(container.children).filter(el => el.getBoundingClientRect().top <= threshold);
      const last = main.scrollHeight - main.clientHeight - main.scrollTop <= 2;
      const section = last ? container.lastElementChild : visible.at(-1);
      setActive(section?.id.slice('settings-'.length) || 'profile');
    };
    update();
    main.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      main.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const sections = [
    { id: 'profile', icon: UserRound, label: 'Account', content: <ProfileSection user={user} onUpdateUser={onUpdateUser} /> },
    { id: 'search', icon: BriefcaseBusiness, label: 'Job search', content: <>
      <GoalsSection
        currentGoal={currentGoal}
        goalHistory={goalHistory}
        onUpdateGoal={onUpdateGoal}
        onUpdateGoalMet={onUpdateGoalMet}
      />
      <ArchivesSection user={user} onArchiveChange={onArchiveChange} />
      <MembersSettings currentUser={user} />
    </> },
    { id: 'preferences', icon: SlidersHorizontal, label: 'Preferences', content: <>
      <JobSourcesSection userSettings={userSettings} onUpdateSettings={onUpdateSettings} />
      <RecruitingServicesSection userSettings={userSettings} onUpdateSettings={onUpdateSettings} />
      <InterviewTypesSection userSettings={userSettings} onUpdateSettings={onUpdateSettings} />
    </> },
    { id: 'alerts', icon: Bell, label: 'Alerts & reports', content: <>
      <NotificationsSection userId={user.id} />
      <DailyReportSection />
    </> },
    { id: 'integrations', icon: Plug, label: 'Integrations', content:
      <React.Suspense fallback={<p>Loading integrations…</p>}>
        <IntegrationsSection onRefresh={onArchiveChange} />
      </React.Suspense> },
    { id: 'security', icon: ShieldCheck, label: 'Security', content: <>
      <SecuritySection />
      <DangerZoneSection />
    </> },
  ];
  return (
    <div className="settings-layout">
      <nav className="settings-index" aria-label="Settings sections">
        {sections.map(({ id, label, icon: Icon }) => (
          <button key={id} aria-current={id === active ? 'location' : undefined} aria-controls={'settings-' + id} onClick={() => {
            const section = document.getElementById('settings-' + id);
            section?.focus({ preventScroll: true });
            section?.scrollIntoView({ block: 'start' });
          }}><Icon size={17} />{label}</button>
        ))}
      </nav>
      <div className="settings-groups" ref={groups}>
        {sections.map(({ id, content }) => (
          <div key={id} id={'settings-' + id} tabIndex={-1}>{content}</div>
        ))}
      </div>
    </div>
  );
};

export default React.memo(SettingsView);
