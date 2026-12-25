import { ApplicationStatus, JobApplication } from '../types';
import { annualMidpoint } from './salary';

const sortLabels = {
  date: { desc: 'Newest First', asc: 'Oldest First' },
  company: { asc: 'Company (A-Z)', desc: 'Company (Z-A)' },
  role: { asc: 'Position (A-Z)', desc: 'Position (Z-A)' },
  location: { asc: 'Location (A-Z)', desc: 'Location (Z-A)' },
  salary: { desc: 'Salary (highest first)', asc: 'Salary (lowest first)' },
  status: { asc: 'Status (offers first)', desc: 'Status (ghosted first)' },
};

export type SortColumn = keyof typeof sortLabels;
type Direction = 'asc' | 'desc';
export type SortOption = `${SortColumn}-${Direction}`;

export const SORT_OPTIONS = Object.entries(sortLabels).flatMap(([column, directions]) =>
  Object.entries(directions).map(([direction, label]) => ({
    value: `${column}-${direction}` as SortOption, label,
  }))
);

export function savedSort(value: string | null): SortOption {
  if (value === 'status') return 'status-asc'; // Previous versions only had one status order.
  return SORT_OPTIONS.find(option => option.value === value)?.value ?? 'date-desc';
}

export function nextSort(column: SortColumn, current: SortOption): SortOption {
  if (current === `${column}-asc`) return `${column}-desc`;
  if (current === `${column}-desc`) return `${column}-asc`;
  return column === 'salary' || column === 'date' ? `${column}-desc` : `${column}-asc`;
}

const statusOrder = [
  ApplicationStatus.OFFER,
  ApplicationStatus.INTERVIEWING,
  ApplicationStatus.CODING_CHALLENGE,
  ApplicationStatus.APPLIED,
  ApplicationStatus.INTERESTED,
  ApplicationStatus.REJECTED,
  ApplicationStatus.GHOSTED,
];

const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareApplications(sort: SortOption) {
  const direction = sort.endsWith('-asc') ? 1 : -1;
  return (a: JobApplication, b: JobApplication): number => {
    switch (sort) {
      case 'company-asc':
      case 'company-desc':
        return direction * text.compare(a.company, b.company);
      case 'role-asc':
      case 'role-desc':
        return direction * (text.compare(a.role, b.role) || text.compare(a.company, b.company));
      case 'location-asc':
      case 'location-desc': {
        const left = a.location?.trim();
        const right = b.location?.trim();
        if (!left || !right) return Number(!left) - Number(!right);
        return direction * text.compare(left, right);
      }
      case 'salary-asc':
      case 'salary-desc': {
        // Use the same annual figures as Analytics. Never compare amounts across currencies.
        const left = annualMidpoint(a);
        const right = annualMidpoint(b);
        if (left == null || right == null) {
          if (left !== right) return left == null ? 1 : -1;
          const x = a.salary?.trim();
          const y = b.salary?.trim();
          if (!x || !y) return Number(!x) - Number(!y);
          return direction * text.compare(x, y);
        }
        return text.compare(a.salaryCurrency ?? '', b.salaryCurrency ?? '') || direction * (left - right);
      }
      case 'status-asc':
      case 'status-desc':
        return direction * (statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status));
      case 'date-desc':
      case 'date-asc':
        return direction * (Date.parse(a.dateApplied) - Date.parse(b.dateApplied));
    }
  };
}
