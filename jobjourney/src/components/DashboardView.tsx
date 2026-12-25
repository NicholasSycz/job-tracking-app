import React from 'react';
import {
  ArrowRight, BriefcaseBusiness, ChevronRight, Plus, Send, Target, Trophy, MessagesSquare, Timer,
} from 'lucide-react';
import { ApplicationStatus, AuthUser, CalendarEvent, JobApplication, MonthlyGoal, ViewType } from '../types';
import { hasInterview } from '../utils/interview';
import { CompanyMark, StatusBadge } from './applications/JobIdentity';
import ApplicationPaceCard from './dashboard/ApplicationPaceCard';
import Upcoming from './dashboard/Upcoming';
import Flight from './layout/Flight';

interface Props {
  applications: JobApplication[];
  user: AuthUser;
  events: CalendarEvent[];
  onEdit: (job: JobApplication) => void;
  onAdd: () => void;
  onNavigate: (view: ViewType) => void;
  onCalendar: (day?: Date) => void;
  currentGoal: MonthlyGoal | null;
}

const DashboardView: React.FC<Props> = ({ applications, user, events, onEdit, onAdd, onNavigate, onCalendar, currentGoal }) => {
  const today = new Date();
  const month = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
  const tracked = applications.filter(job => job.dateApplied.startsWith(month)).length;
  const target = Math.max(1, currentGoal?.target ?? 25);
  const progress = Math.min(1, tracked / target);
  const recent = [...applications].sort((a, b) => b.dateApplied.localeCompare(a.dateApplied)).slice(0, 5);
  const stats = [
    { label: 'Total applications', value: applications.length, icon: BriefcaseBusiness, color: 'blue' },
    { label: 'In progress', value: applications.filter(a => [ApplicationStatus.APPLIED, ApplicationStatus.CODING_CHALLENGE, ApplicationStatus.INTERVIEWING].includes(a.status)).length, icon: Timer, color: 'amber' },
    { label: 'Interviews', value: applications.filter(hasInterview).length, icon: MessagesSquare, color: 'lilac' },
    { label: 'Offers', value: applications.filter(a => a.status === ApplicationStatus.OFFER).length, icon: Trophy, color: 'teal' },
  ];

  return (
    <div className="dashboard">
      <section className="panel overview" aria-label="Application overview">
        <dl className="stat-strip">
          {stats.map(({ label, value, icon: Icon, color }) => (
            <div key={label}>
              <dt><Icon className={'stat-' + color} size={17} />{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <ApplicationPaceCard applications={applications} />
      </section>

      <section className="goal" aria-label="Monthly progress">
        <Flight progress={progress} />
        <h2><Target size={20} />{today.toLocaleString('default', { month: 'long' })} goal</h2>
        <strong>{tracked} <span>/ {target}</span></strong>
        <p>Opportunities tracked</p>
        <div className="goal-bar">
          <div>
            <span>{tracked >= target ? 'Goal reached!' : (target - tracked) + ' more to go'}</span>
            <b>{Math.min(progress === 1 ? 100 : 99, Math.round(progress * 100))}%</b>
          </div>
          <progress aria-label="Monthly goal" max={target} value={tracked} />
        </div>
      </section>

      <section className="panel recent-panel">
        <div className="panel-top">
          <h2>Recent applications</h2>
          <button onClick={() => onNavigate('applications')}>View all <ArrowRight size={15} /></button>
        </div>
        {!!recent.length && (
          <div className="recent-head" aria-hidden="true">
            <span>Position</span><span className="job-place">Location</span><span>Status</span><span>Applied</span>
          </div>
        )}
        {!recent.length ? (
          <div className="empty-panel">
            <Send size={30} />
            <h3>Track your first opportunity</h3>
            <p>Save a role you're considering or add an application you've sent.</p>
            <button onClick={onAdd}><Plus size={16} />Add a job</button>
          </div>
        ) : recent.map(job => {
          const editable = user.role === 'owner' || job.createdByUserId === user.id;
          return (
            <button key={job.id} className="recent-job" onClick={() => editable ? onEdit(job) : onNavigate('applications')}>
              <CompanyMark company={job.company} />
              <span className="job-title">
                <strong className="truncate">{job.role}</strong>
                <span className="truncate">{job.company}</span>
              </span>
              <span className="job-place truncate">{job.location || '—'}</span>
              <StatusBadge status={job.status} />
              <time dateTime={job.dateApplied}>{new Date(job.dateApplied.slice(0, 10) + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</time>
              <ChevronRight className="row-arrow" size={16} />
            </button>
          );
        })}
      </section>
      <Upcoming applications={applications} events={events} onCalendar={onCalendar} />
    </div>
  );
};

export default React.memo(DashboardView);
