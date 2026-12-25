import React, { useMemo, useState } from 'react';
import { ChevronDown, Code2, Pencil } from 'lucide-react';
import { AuthUser, JobApplication } from '../../types';
import { challengeSummary } from '../../utils/interview';
import { StatusBadge } from '../applications/JobIdentity';
import AnalyticsCard from './AnalyticsCard';

interface Props {
  applications: JobApplication[];
  user: AuthUser;
  onEdit: (job: JobApplication) => void;
}

export default function ChallengeCard({ applications, user, onEdit }: Props) {
  const stats = useMemo(() => challengeSummary(applications), [applications]);
  const [expanded, setExpanded] = useState(false);
  const outcomes = [
    { label: 'Passed', count: stats.passed, color: '#10ad91' },
    { label: 'Failed', count: stats.failed, color: '#e96277' },
    { label: 'Pending', count: stats.pending, color: '#5466ed' },
    { label: 'Declined', count: stats.declined, color: '#e69b38' },
    { label: 'Status only', count: stats.stageOnly, color: '#9ba6c0' },
  ];

  return (
    <AnalyticsCard>
      <section className="challenges" aria-label="Coding challenges">
        <div className="challenge-header">
          <Code2 size={20} className="text-emerald-600 dark:text-emerald-300" />
          <h3 className="text-lg font-bold">Coding challenges</h3>
          {stats.total > 0 && (
            <button aria-expanded={expanded} aria-controls="challenge-list" onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Hide details' : 'View details'}
              <ChevronDown size={16} className={expanded ? 'rotate-180' : ''} />
            </button>
          )}
        </div>
        {stats.total > 0 ? (
          <>
            <div className="challenge-summary">
              <p><strong>{stats.total}</strong> across {stats.entries.length} {stats.entries.length === 1 ? 'application' : 'applications'}</p>
              <div>
                <div className="challenge-bar" aria-hidden="true">
                  {outcomes.map(({ label, count, color }) => count > 0 && (
                    <span key={label} style={{ flex: count, backgroundColor: color }} />
                  ))}
                </div>
                <dl>
                  {outcomes.map(({ label, count, color }) => (
                    <div key={label}>
                      <dt><span style={{ backgroundColor: color }} />{label}</dt>
                      <dd>{count}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
            <p className="challenge-note">Each logged challenge counts once. A current or past challenge status counts as one if no challenge rounds are logged.</p>
            <ul id="challenge-list" hidden={!expanded}>
              {expanded && stats.entries.map(({ job, rounds }) => (
                <li key={job.id}>
                  <div className="min-w-0">
                    <strong className="block truncate">{job.company}</strong>
                    <span className="block truncate">{job.role}</span>
                  </div>
                  <StatusBadge status={job.status} />
                  <div className="challenge-dates">
                    {rounds.length ? rounds.map(round => (
                      <div key={round.id}>
                        <time dateTime={round.scheduledAt}>{new Date(round.scheduledAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time>
                        <span className="capitalize">{round.outcome?.toLowerCase() || 'pending'}</span>
                      </div>
                    )) : 'Status only'}
                  </div>
                  {(user.role === 'owner' || job.createdByUserId === user.id) && (
                    <button onClick={() => onEdit(job)} aria-label={`Edit ${job.role} at ${job.company}`}>
                      <Pencil size={15} /> Edit
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="challenge-note">Choose Coding Challenge as a status or use Add challenge in an application. Your challenges stay here when the status changes.</p>
        )}
      </section>
    </AnalyticsCard>
  );
}
