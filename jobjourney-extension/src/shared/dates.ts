import { localDay } from '../../../jobjourney/src/utils/date';

/** Application dates are calendar days. Compare day numbers, including across DST. */
export function recentJobDate(value: string, now = new Date()): string {
  const day = value.slice(0, 10);
  const diffDays = (Date.parse(localDay(now)) - Date.parse(day)) / 86_400_000;
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays > 1 && diffDays < 7) return `${diffDays} days ago`;
  return new Date(day + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
