import React, { useEffect, useState } from 'react';
import { Archive, ChevronDown, ChevronRight, Loader2, RotateCcw } from 'lucide-react';

import { AuthUser, JobApplication, JobSearchArchive } from '../../types';
import { apiService } from '../../services/apiService';
import { useToast } from '../../contexts/ToastContext';
import ConfirmModal from '../ConfirmModal';
import SettingsSection from './SettingsSection';

interface Props {
  user: AuthUser;
  onArchiveChange: () => void;
}

const INPUT_CLASS =
  'w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-900/20 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm';
const LABEL_CLASS = 'text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-[0.2em]';

// Parse YYYY-MM-DD as a local date so the day doesn't shift across timezones.
function formatDay(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

const ArchivesSection: React.FC<Props> = ({ user, onArchiveChange }) => {
  const { showSuccess, showError } = useToast();
  const isOwner = user.role === 'owner';

  const [archives, setArchives] = useState<JobSearchArchive[]>([]);
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [notes, setNotes] = useState('');
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [archivedJobs, setArchivedJobs] = useState<Record<string, JobApplication[]>>({});
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<JobSearchArchive | null>(null);

  useEffect(() => {
    apiService.fetchArchives()
      .then(setArchives)
      .catch((err) => {
        console.error(err);
        showError('Load failed', 'Unable to load your archived job searches.');
      });
  }, [showError]);

  const rangeValid = !!startDate && !!endDate && startDate <= endDate;

  // Live count of how many current applications the chosen range would archive.
  useEffect(() => {
    if (!rangeValid) {
      setPreviewCount(null);
      return;
    }
    let stale = false;
    const timer = window.setTimeout(() => {
      apiService.previewArchive(startDate, endDate)
        .then(({ count }) => { if (!stale) setPreviewCount(count); })
        .catch(() => { if (!stale) setPreviewCount(null); });
    }, 300);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [startDate, endDate, rangeValid]);

  const handleArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !rangeValid || !previewCount) return;
    setIsArchiving(true);
    try {
      const archive = await apiService.createArchive({
        name: name.trim(),
        notes: notes.trim() || undefined,
        startDate,
        endDate,
      });
      setArchives((prev) => [archive, ...prev].sort((a, b) => b.endDate.localeCompare(a.endDate)));
      setName('');
      setStartDate('');
      setEndDate('');
      setNotes('');
      onArchiveChange();
      showSuccess('Job search archived', `Moved ${plural(archive.jobCount, 'application')} into "${archive.name}".`);
    } catch (err) {
      showError('Archive failed', err instanceof Error ? err.message : 'Unable to archive applications.');
    } finally {
      setIsArchiving(false);
    }
  };

  const toggleExpanded = async (archive: JobSearchArchive) => {
    if (expandedId === archive.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(archive.id);
    if (archivedJobs[archive.id]) return;
    try {
      const jobs = await apiService.fetchArchivedApplications(archive.id);
      setArchivedJobs((prev) => ({ ...prev, [archive.id]: jobs }));
    } catch (err) {
      showError('Load failed', err instanceof Error ? err.message : 'Unable to load archived applications.');
    }
  };

  const restore = async (archive: JobSearchArchive, job?: JobApplication) => {
    setRestoringKey(job ? job.id : archive.id);
    try {
      const result = await apiService.restoreArchive(archive.id, job ? [job.id] : undefined);
      if (result.archiveDeleted) {
        setArchives((prev) => prev.filter((a) => a.id !== archive.id));
        setExpandedId((curr) => (curr === archive.id ? null : curr));
      } else {
        const restoredIds = new Set(result.applications.map((a) => a.id));
        setArchives((prev) => prev.map((a) => (a.id === archive.id ? { ...a, jobCount: a.jobCount - result.restored } : a)));
        setArchivedJobs((prev) => ({
          ...prev,
          [archive.id]: (prev[archive.id] ?? []).filter((j) => !restoredIds.has(j.id)),
        }));
      }
      onArchiveChange();
      showSuccess(
        'Restored',
        job ? `${job.role} at ${job.company} is back in your current search.` : `Restored ${plural(result.restored, 'application')} from "${archive.name}".`
      );
    } catch (err) {
      showError('Restore failed', err instanceof Error ? err.message : 'Unable to restore applications.');
    } finally {
      setRestoringKey(null);
    }
  };

  return (
    <SettingsSection
      icon={<Archive className="text-amber-600 dark:text-amber-400" size={20} />}
      iconClass="bg-amber-100 dark:bg-amber-900/30"
      title="Job Search Archives"
      description="File away a past job search so the app only shows your current one"
    >
      <div className="space-y-6">
        {isOwner ? (
          <form onSubmit={handleArchive} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="archive-name" className={LABEL_CLASS}>Name</label>
              <input
                id="archive-name"
                type="text"
                maxLength={100}
                placeholder="e.g. Spring 2025 search"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="archive-start" className={LABEL_CLASS}>Applied from</label>
                <input
                  id="archive-start"
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="archive-end" className={LABEL_CLASS}>Applied to</label>
                <input
                  id="archive-end"
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="archive-notes" className={LABEL_CLASS}>Notes (optional)</label>
              <textarea
                id="archive-notes"
                rows={2}
                maxLength={2000}
                placeholder="How it went, where you landed, lessons learned…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={`${INPUT_CLASS} resize-y`}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {!startDate || !endDate
                  ? 'Pick the date range of the search you want to archive.'
                  : !rangeValid
                    ? 'The start date must be on or before the end date.'
                    : previewCount === null
                      ? 'Counting applications…'
                      : previewCount === 0
                        ? 'No current applications were applied in that range.'
                        : `${plural(previewCount, 'application')} will be moved out of your current search.`}
              </p>
              <button
                type="submit"
                disabled={isArchiving || !name.trim() || !rangeValid || !previewCount}
                className="flex items-center gap-2 px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white rounded-xl font-bold text-sm transition-all disabled:cursor-not-allowed"
              >
                {isArchiving ? <Loader2 size={16} className="animate-spin" /> : <Archive size={16} />}
                Archive
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Only workspace owners can archive or restore applications.
          </p>
        )}

        {archives.length > 0 && (
          <div className="space-y-3">
            {archives.map((archive) => {
              const expanded = expandedId === archive.id;
              const jobs = archivedJobs[archive.id];
              return (
                <div
                  key={archive.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50"
                >
                  <div className="flex flex-wrap items-center gap-3 p-4">
                    <button
                      type="button"
                      onClick={() => toggleExpanded(archive)}
                      aria-expanded={expanded}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      {expanded
                        ? <ChevronDown size={16} className="mt-0.5 shrink-0 text-slate-400" />
                        : <ChevronRight size={16} className="mt-0.5 shrink-0 text-slate-400" />}
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {archive.name}
                        </span>
                        <span className="block text-xs text-slate-500 dark:text-slate-400">
                          {formatDay(archive.startDate)} – {formatDay(archive.endDate)} · {plural(archive.jobCount, 'application')}
                        </span>
                        {archive.notes && (
                          <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400 whitespace-pre-line">
                            {archive.notes}
                          </span>
                        )}
                      </span>
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        onClick={() => setConfirmRestore(archive)}
                        disabled={restoringKey !== null}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600 transition-colors disabled:opacity-50"
                      >
                        {restoringKey === archive.id ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                        Restore all
                      </button>
                    )}
                  </div>

                  {expanded && (
                    <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-3">
                      {!jobs ? (
                        <Loader2 size={16} className="animate-spin text-slate-400" />
                      ) : (
                        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                          {jobs.map((job) => (
                            <li key={job.id} className="flex items-center justify-between gap-3 py-2">
                              <div className="min-w-0">
                                <p className="text-sm text-slate-800 dark:text-slate-200 truncate">
                                  {job.role} <span className="text-slate-500 dark:text-slate-400">at {job.company}</span>
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                  {formatDay(job.dateApplied)} · {job.status.charAt(0) + job.status.slice(1).toLowerCase()}
                                </p>
                              </div>
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => restore(archive, job)}
                                  disabled={restoringKey !== null}
                                  title="Move back to your current search"
                                  className="shrink-0 flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline disabled:opacity-50"
                                >
                                  {restoringKey === job.id ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                                  Restore
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={confirmRestore !== null}
        title="Restore job search"
        message={confirmRestore
          ? `Move all ${plural(confirmRestore.jobCount, 'application')} from "${confirmRestore.name}" back into your current search? The archive will be removed.`
          : ''}
        confirmLabel="Restore all"
        variant="warning"
        onConfirm={() => {
          const archive = confirmRestore;
          setConfirmRestore(null);
          if (archive) restore(archive);
        }}
        onCancel={() => setConfirmRestore(null)}
      />
    </SettingsSection>
  );
};

export default React.memo(ArchivesSection);
