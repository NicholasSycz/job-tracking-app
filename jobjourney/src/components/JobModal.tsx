import React, { useState, useEffect } from 'react';
import { X, Save, Link2, MapPin, DollarSign, Calendar, Briefcase, Loader2, Bell, Clock } from 'lucide-react';
import { JobApplication, JobApplicationCreateInput, ApplicationStatus, InterviewRound } from '../types';
import { DEFAULT_JOB_SOURCES, DEFAULT_RECRUITING_SERVICES, resolveInterviewTypes } from '../constants';
import { getInterviews } from '../utils/interview';
import { findJobSource } from '../utils/jobSource';
import { localDay } from '../utils/date';
import { statusLabel } from '../utils/status';
import StatusHistory from './StatusHistory';
import InterviewRoundsEditor from './job/InterviewRoundsEditor';
import SalaryInput, { SalaryDraft, salaryDraftError } from './job/SalaryInput';
import { defaultCurrency, formatSalary, parseAmountInput, rememberCurrency } from '../utils/salary';

const PrivateResearch = React.lazy(() => import('./settings/OpportunityReview').then(module => ({ default: module.PrivateResearch })));

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (job: JobApplication | JobApplicationCreateInput) => Promise<void>;
  editingJob?: JobApplication;
  currentUserId: string;
  isSaving?: boolean;
  jobSources?: { value: string; label: string }[] | null;
  recruitingServices?: string[] | null;
  interviewTypes?: { value: string; label: string }[] | null;
}

function salaryDraftFor(job?: JobApplication): SalaryDraft {
  if (job?.salaryMin != null && job.salaryCurrency && job.salaryPeriod) {
    return {
      minText: job.salaryMin.toLocaleString(),
      maxText: job.salaryMax != null ? job.salaryMax.toLocaleString() : '',
      currency: job.salaryCurrency,
      period: job.salaryPeriod,
    };
  }
  return { minText: '', maxText: '', currency: defaultCurrency(), period: 'YEARLY' };
}

const JobModal: React.FC<Props> = ({ isOpen, onClose, onSave, editingJob, currentUserId, isSaving = false, jobSources, recruitingServices, interviewTypes }) => {
  const resolvedSources = jobSources ?? DEFAULT_JOB_SOURCES;
  const resolvedServices = recruitingServices ?? DEFAULT_RECRUITING_SERVICES;
  const resolvedInterviewTypes = resolveInterviewTypes(interviewTypes);
  const [salaryDraft, setSalaryDraft] = useState<SalaryDraft>(() => salaryDraftFor());
  const [initialSalaryDraft, setInitialSalaryDraft] = useState<SalaryDraft>(salaryDraft);
  const [formData, setFormData] = useState<Partial<JobApplication>>({
    company: '',
    role: '',
    status: ApplicationStatus.INTERESTED,
    dateApplied: localDay(),
    description: '',
    location: '',
    salary: '',
    link: '',
    notes: '',
    followUpDate: '',
    reminderEnabled: false,
    interviewReminderEnabled: false,
    interviews: [],
    recruitingService: '',
  });

  useEffect(() => {
    const draft = salaryDraftFor(editingJob);
    setSalaryDraft(draft);
    setInitialSalaryDraft(draft);
    if (editingJob) {
      setFormData({
        company: editingJob.company,
        role: editingJob.role,
        status: editingJob.status,
        dateApplied: editingJob.dateApplied,
        description: editingJob.description ?? '',
        location: editingJob.location ?? '',
        salary: editingJob.salary ?? '',
        link: editingJob.link ?? '',
        notes: editingJob.notes ?? '',
        externalJobId: editingJob.externalJobId,
        followUpDate: editingJob.followUpDate ?? '',
        reminderEnabled: editingJob.reminderEnabled ?? false,
        reminderSentAt: editingJob.reminderSentAt,
        interviewReminderEnabled: editingJob.interviewReminderEnabled ?? false,
        interviewReminderSentAt: editingJob.interviewReminderSentAt,
        // Seed rounds from the stored array, falling back to the legacy single-interview fields.
        interviews: getInterviews(editingJob).map(r => ({ ...r })),
        recruitingService: editingJob.recruitingService ?? '',
      });
    } else {
      setFormData({
        company: '',
        role: '',
        status: ApplicationStatus.INTERESTED,
        dateApplied: localDay(),
        description: '',
        location: '',
        salary: '',
        link: '',
        notes: '',
        followUpDate: '',
        reminderEnabled: false,
        interviewReminderEnabled: false,
        interviews: [],
        recruitingService: '',
      });
    }
  }, [editingJob, isOpen]);

  const interviews = formData.interviews ?? [];
  const updateRound = (id: string, patch: Partial<InterviewRound>) =>
    setFormData(p => ({ ...p, interviews: (p.interviews ?? []).map(r => r.id === id ? { ...r, ...patch } : r) }));
  const removeRound = (id: string) =>
    setFormData(p => ({ ...p, interviews: (p.interviews ?? []).filter(r => r.id !== id) }));
  const addRound = (type = '') =>
    setFormData(p => ({ ...p, interviews: [...(p.interviews ?? []), { id: crypto.randomUUID(), type, scheduledAt: '', outcome: undefined, notes: '' }] }));

  if (!isOpen) return null;

  const missingRoundDate = interviews.some(round => !round.scheduledAt && (round.type || round.outcome || round.notes?.trim()));
  const salaryError = salaryDraftError(salaryDraft);
  const storedSource = resolvedSources.find(s => s.value === editingJob?.source)
    ?? DEFAULT_JOB_SOURCES.find(s => s.value === editingJob?.source);

  // Preserve the original listing when editing unrelated fields.
  const salaryPayload = () => {
    const min = parseAmountInput(salaryDraft.minText);
    const max = parseAmountInput(salaryDraft.maxText);
    const structured = {
      salaryMin: min ?? max ?? undefined,
      salaryMax: min != null && max != null ? max : undefined,
      salaryCurrency: salaryDraft.currency,
      salaryPeriod: salaryDraft.period,
    };
    const edited = JSON.stringify(salaryDraft) !== JSON.stringify(initialSalaryDraft);
    // Omit unchanged pay on edits. A partial listing must not acquire a default period or currency.
    if (editingJob && !edited) return { salary: undefined, salaryMin: undefined, salaryCurrency: undefined };
    const salary = !edited
      ? (editingJob?.salary ?? '')
      : structured.salaryMin != null ? formatSalary(structured, false)! : '';
    return { ...structured, salary };
  };

  const handleSave = async () => {
    if (!formData.company?.trim() || !formData.role?.trim() || missingRoundDate || salaryError || isSaving) return;
    // Resolve the label only on submit so typing never replaces part of the input.
    // An untouched edit keeps the stored value, even if it was removed from Settings.
    const typed = formData.source?.trim();
    const source = typed === undefined
      ? editingJob?.source
      : findJobSource(resolvedSources, typed)?.value ?? typed;
    const salaryFields = salaryPayload();
    if (salaryFields.salaryMin != null && salaryFields.salaryCurrency) rememberCurrency(salaryFields.salaryCurrency);

    // Drop empty rounds (no date), normalize dates to ISO, ensure each has an id.
    const cleanInterviews: InterviewRound[] = (formData.interviews ?? [])
      .filter(r => r.scheduledAt)
      .map(r => ({
        id: r.id || crypto.randomUUID(),
        type: r.type ?? '',
        scheduledAt: new Date(r.scheduledAt).toISOString(),
        outcome: r.outcome,
        notes: r.notes ?? '',
      }));

    try {
      if (editingJob) {
        // Editing existing job - include the id. The backend derives the legacy
        // single-interview fields from `interviews`, so we don't send them.
        await onSave({
          ...formData,
          ...salaryFields,
          source,
          id: editingJob.id,
          interviews: cleanInterviews,
        } as JobApplication);
      } else {
        // Creating new job - let server generate id
        await onSave({
          company: formData.company!,
          role: formData.role!,
          status: formData.status || ApplicationStatus.INTERESTED,
          dateApplied: formData.dateApplied || localDay(),
          description: formData.description || '',
          location: formData.location || '',
          ...salaryFields,
          link: formData.link,
          notes: formData.notes,
          source: source || undefined,
          followUpDate: formData.followUpDate || undefined,
          reminderEnabled: formData.reminderEnabled,
          interviewReminderEnabled: formData.interviewReminderEnabled,
          interviews: cleanInterviews,
          recruitingService: formData.recruitingService,
        });
      }
      // Only close if save was successful
      onClose();
    } catch {
      // Error is already handled by parent - don't close modal on error
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="application-form-title" className="application-dialog fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 dark:bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-300">
      <div
        className="w-full max-w-3xl h-full md:max-h-[92dvh] md:rounded-2xl bg-white dark:bg-slate-950 shadow-2xl flex flex-col overflow-y-auto"
      >
        <div className="mobile-modal-header sticky top-0 bg-white/80 dark:bg-slate-950/80 backdrop-blur-md border-b border-slate-100 dark:border-slate-800 p-4 sm:px-6 sm:py-4 flex justify-between items-center gap-2 z-10 transition-colors">
          <h2 id="application-form-title" className="flex items-center gap-3 text-lg sm:text-xl font-bold tracking-tight text-slate-800 dark:text-white">
            <span className="hidden sm:grid place-items-center h-10 w-10 rounded-xl bg-emerald-50 text-emerald-700"><Briefcase size={19} /></span>
            {editingJob ? 'Refine Application' : 'Track New Opportunity'}
          </h2>
          <button onClick={onClose} aria-label="Close application form" className="shrink-0 p-2.5 hover:bg-slate-100 dark:hover:bg-slate-900 rounded-full text-slate-400 transition-colors">
            <X size={24} />
          </button>
        </div>

        <div className="application-fields p-4 sm:p-6 space-y-5 flex-1">
          {/* Main Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
            <div className="space-y-2">
              <label className="field-label" htmlFor="job-company">Company</label>
              <div className="relative">
                <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-600" size={16} />
                <input id="job-company"
                  type="text"
                  value={formData.company}
                  onChange={e => setFormData(p => ({ ...p, company: e.target.value }))}
                  placeholder="Acme Corp"
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-900/20 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="field-label" htmlFor="job-role">Role</label>
              <input id="job-role"
                type="text"
                value={formData.role}
                onChange={e => setFormData(p => ({ ...p, role: e.target.value }))}
                placeholder="Senior Engineer"
                className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-900/20 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6">
             <div className="space-y-2">
                <label className="field-label" htmlFor="job-status">Status</label>
                <select id="job-status"
                  value={formData.status}
                  onChange={e => setFormData(p => ({ ...p, status: e.target.value as ApplicationStatus }))}
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 rounded-xl outline-none text-slate-800 dark:text-slate-200 text-sm cursor-pointer"
                >
                  {Object.values(ApplicationStatus).map(s => (
                    <option key={s} value={s} className="bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200">
                      {statusLabel(s).charAt(0) + statusLabel(s).slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
             </div>
             <div className="space-y-2">
                <label className="field-label" htmlFor="job-source">Source</label>
                <input id="job-source"
                  type="text"
                  list="job-sources-datalist"
                  value={formData.source ?? storedSource?.label ?? editingJob?.source ?? ''}
                  onChange={e => setFormData(p => ({ ...p, source: e.target.value }))}
                  placeholder="Select or type a source…"
                  className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-900/20 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
                />
                <datalist id="job-sources-datalist">
                  {resolvedSources.map(({ value, label }) => (
                    <option key={value} value={label} />
                  ))}
                  {editingJob?.source === 'extension' && !storedSource && (
                    <option value="Extension" />
                  )}
                </datalist>
             </div>
             <div className="space-y-2">
                <label className="field-label" htmlFor="job-application-date">
                  {formData.status === ApplicationStatus.INTERESTED ? 'Date saved' : 'Application Date'}
                </label>
                <div className="relative">
                  <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-600" size={16} />
                  <input id="job-application-date"
                    type="date"
                    value={formData.dateApplied}
                    onChange={e => setFormData(p => ({ ...p, dateApplied: e.target.value }))}
                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
                  />
                </div>
             </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
            <div className="space-y-2">
              <label className="field-label" htmlFor="job-location">Location</label>
              <div className="relative">
                <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-600" size={16} />
                <input id="job-location"
                  type="text"
                  value={formData.location}
                  onChange={e => setFormData(p => ({ ...p, location: e.target.value }))}
                  placeholder="Remote / Hybrid"
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="field-label" htmlFor="job-recruiting-service">Recruiting Service</label>
              <input id="job-recruiting-service"
                type="text"
                list="recruiting-services-datalist"
                value={formData.recruitingService ?? ''}
                onChange={e => setFormData(p => ({ ...p, recruitingService: e.target.value }))}
                placeholder="Select or type a service…"
                className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 dark:focus:ring-emerald-900/20 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
              />
              <datalist id="recruiting-services-datalist">
                {resolvedServices.map(svc => (
                  <option key={svc} value={svc} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="space-y-2">
            <p className="field-label">Compensation</p>
            <SalaryInput
              value={salaryDraft}
              onChange={patch => setSalaryDraft(d => ({ ...d, ...patch }))}
              originalText={editingJob && !initialSalaryDraft.minText
                ? editingJob.salary || formatSalary(editingJob, false) || undefined : undefined}
            />
          </div>

          <div className="space-y-2">
            <label className="field-label" htmlFor="job-application-link">Application Link</label>
            <div className="relative">
              <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-600" size={16} />
              <input id="job-application-link"
                type="url"
                value={formData.link}
                onChange={e => setFormData(p => ({ ...p, link: e.target.value }))}
                placeholder="URL to posting..."
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 rounded-xl outline-none transition-all text-slate-800 dark:text-slate-200 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
            <div className="space-y-2">
              <label className="field-label" htmlFor="job-job-description">Job Description</label>
              <textarea id="job-job-description"
                rows={4}
                value={formData.description}
                onChange={e => setFormData(p => ({ ...p, description: e.target.value }))}
                placeholder="Paste job description here..."
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 rounded-2xl outline-none transition-all resize-none text-slate-800 dark:text-slate-200 text-sm leading-relaxed"
              />
            </div>

            <div className="space-y-2">
              <label className="field-label" htmlFor="job-application-notes">Application Notes</label>
              <textarea id="job-application-notes"
                rows={4}
                value={formData.notes}
                onChange={e => setFormData(p => ({ ...p, notes: e.target.value }))}
                placeholder="Contacts, referral info, timeline details..."
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-emerald-500 dark:focus:border-emerald-500 rounded-2xl outline-none transition-all resize-none text-slate-800 dark:text-slate-200 text-sm leading-relaxed"
              />
            </div>
          </div>

          {editingJob?.createdByUserId === currentUserId && <React.Suspense fallback={null}>
            <PrivateResearch key={editingJob.id} jobId={editingJob.id} />
          </React.Suspense>}

          {/* Follow-up Reminder */}
          <div className="space-y-4 p-4 bg-amber-50/50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-800/50 rounded-2xl">
            <div className="flex items-center gap-3">
              <Bell className="text-amber-600 dark:text-amber-500" size={18} />
              <span className="text-sm font-bold text-amber-800 dark:text-amber-400">Follow-up Reminder</span>
            </div>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.reminderEnabled || false}
                onChange={e => setFormData(p => ({ ...p, reminderEnabled: e.target.checked }))}
                className="w-5 h-5 rounded border-amber-300 dark:border-amber-700 text-amber-600 focus:ring-amber-500"
              />
              <span className="text-sm text-slate-700 dark:text-slate-300">Enable follow-up reminder</span>
            </label>

            {formData.reminderEnabled && (
              <div className="space-y-3">
                <div className="flex gap-2 flex-wrap">
                  {[
                    { label: '3 days', days: 3 },
                    { label: '1 week', days: 7 },
                    { label: '2 weeks', days: 14 },
                  ].map(preset => {
                    const presetDate = new Date();
                    presetDate.setDate(presetDate.getDate() + preset.days);
                    const isSelected = formData.followUpDate && localDay(new Date(formData.followUpDate)) === localDay(presetDate);

                    return (
                      <button
                        key={preset.days}
                        type="button"
                        onClick={() => setFormData(p => ({ ...p, followUpDate: presetDate.toISOString() }))}
                        className={`px-4 py-2 text-sm font-medium rounded-xl transition-colors ${
                          isSelected
                            ? 'bg-amber-600 text-white'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-amber-100 dark:hover:bg-amber-900/30 border border-amber-200 dark:border-amber-800'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  <Clock className="text-slate-400" size={16} />
                  <span className="text-xs text-slate-500 dark:text-slate-400">Or pick a date:</span>
                  <input
                    type="date"
                    aria-label="Follow-up date"
                    value={formData.followUpDate ? localDay(new Date(formData.followUpDate)) : ''}
                    onChange={e => {
                      const day = e.target.value;
                      setFormData(p => ({ ...p, followUpDate: day ? new Date(day + 'T00:00:00').toISOString() : '' }));
                    }}
                    min={localDay()}
                    className="px-3 py-1.5 text-sm bg-white dark:bg-slate-800 border border-amber-200 dark:border-amber-800 rounded-lg focus:border-amber-500 outline-none text-slate-700 dark:text-slate-300"
                  />
                </div>

                {formData.followUpDate && (
                  <p className="text-xs text-amber-600 dark:text-amber-500 flex items-center gap-1.5">
                    <Bell size={12} />
                    Reminder set for {new Date(formData.followUpDate).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
                  </p>
                )}
              </div>
            )}

            {editingJob?.reminderSentAt && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Last reminder sent: {new Date(editingJob.reminderSentAt).toLocaleDateString()}
              </p>
            )}
          </div>

          <InterviewRoundsEditor
            interviews={interviews}
            interviewTypes={resolvedInterviewTypes}
            reminderEnabled={formData.interviewReminderEnabled || false}
            reminderSentAt={editingJob?.interviewReminderSentAt}
            onAddRound={addRound}
            onUpdateRound={updateRound}
            onRemoveRound={removeRound}
            onReminderChange={enabled => setFormData(p => ({ ...p, interviewReminderEnabled: enabled }))}
          />
          {/* Status History - only show when editing */}
          {editingJob && (
            <StatusHistory applicationId={editingJob.id} isOpen={isOpen} />
          )}

        </div>

        <div className="sticky bottom-0 bg-white dark:bg-slate-950 border-t border-slate-100 dark:border-slate-800 p-4 sm:px-6 flex gap-3 justify-end transition-colors" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}>
          <button
            onClick={onClose}
            disabled={isSaving}
            className="min-w-0 flex-1 md:flex-none md:px-6 py-3 rounded-xl border border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!formData.company?.trim() || !formData.role?.trim() || missingRoundDate || !!salaryError || isSaving}
            className="min-w-0 flex-1 md:flex-none flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-3 sm:px-6 py-3 rounded-xl text-sm font-semibold transition-all disabled:opacity-50 shadow-sm"
          >
            {isSaving ? <Loader2 size={20} className="animate-spin" /> : <Save size={20} />}
            {isSaving ? 'Saving...' : 'Save Details'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default JobModal;
