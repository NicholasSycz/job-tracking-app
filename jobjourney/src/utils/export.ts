import { JobApplication } from '../types';
import { getInterviews } from './interview';
import { localDay } from './date';
import { DEFAULT_INTERVIEW_TYPES } from '../constants';

/** Human-readable one-cell summary of an application's interview rounds. */
function summarizeInterviews(app: JobApplication): string {
  return getInterviews(app)
    .map((r) => {
      const typeLabel = r.type
        ? (DEFAULT_INTERVIEW_TYPES.find((t) => t.value === r.type)?.label ?? r.type)
        : 'Interview';
      const date = localDay(new Date(r.scheduledAt));
      const outcome = r.outcome ? ` (${r.outcome})` : '';
      return `${typeLabel} ${date}${outcome}`;
    })
    .join('; ');
}

/**
 * Export applications to CSV format
 */
export function exportToCSV(applications: JobApplication[]): void {
  const headers = [
    'Company',
    'Role',
    'Status',
    'Date Applied',
    'Location',
    'Salary',
    'Salary Min',
    'Salary Max',
    'Salary Currency',
    'Salary Period',
    'Source',
    'Recruiting Service',
    'Description',
    'Link',
    'Notes',
    'Interviews',
  ];

  const rows = applications.map((app) => [
    escapeCSVField(app.company),
    escapeCSVField(app.role),
    app.status,
    app.dateApplied,
    escapeCSVField(app.location || ''),
    escapeCSVField(app.salary || ''),
    app.salaryMin ?? '',
    app.salaryMax ?? '',
    app.salaryCurrency || '',
    app.salaryPeriod || '',
    escapeCSVField(app.source || ''),
    escapeCSVField(app.recruitingService || ''),
    escapeCSVField(app.description || ''),
    escapeCSVField(app.link || ''),
    escapeCSVField(app.notes || ''),
    escapeCSVField(summarizeInterviews(app)),
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map((row) => row.join(',')),
  ].join('\n');

  downloadFile(csvContent, 'applications.csv', 'text/csv');
}

/**
 * Export applications to JSON format
 */
export function exportToJSON(applications: JobApplication[]): void {
  const data = applications.map((app) => ({
    company: app.company,
    role: app.role,
    status: app.status,
    dateApplied: app.dateApplied,
    location: app.location || null,
    salary: app.salary || null,
    salaryMin: app.salaryMin ?? null,
    salaryMax: app.salaryMax ?? null,
    salaryCurrency: app.salaryCurrency || null,
    salaryPeriod: app.salaryPeriod || null,
    source: app.source || null,
    recruitingService: app.recruitingService || null,
    externalJobId: app.externalJobId,
    followUpDate: app.followUpDate,
    reminderEnabled: app.reminderEnabled,
    interviewReminderEnabled: app.interviewReminderEnabled,
    stagesReached: app.stagesReached,
    description: app.description || null,
    link: app.link || null,
    notes: app.notes || null,
    interviews: getInterviews(app),
  }));

  const jsonContent = JSON.stringify(data, null, 2);
  downloadFile(jsonContent, 'applications.json', 'application/json');
}

/**
 * Escape a field for CSV format
 */
function escapeCSVField(field: string): string {
  // Spreadsheet programs can interpret pasted job descriptions as formulas.
  if (/^\s*[=+@-]/.test(field)) field = "'" + field;
  if (/[,\r\n"]/.test(field)) {
    // Escape existing quotes by doubling them
    const escaped = field.replace(/"/g, '""');
    return `"${escaped}"`;
  }
  return field;
}

/**
 * Trigger a file download in the browser
 */
function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
