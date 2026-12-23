import type { UserSettings } from '../types';

/** The form shows labels, but applications store the corresponding values. */
export function findJobSource(sources: NonNullable<UserSettings['jobSources']>, input: string) {
  const key = input.trim().toLowerCase();
  return sources.find(s => s.label.trim().toLowerCase() === key)
    ?? sources.find(s => s.value.trim().toLowerCase() === key);
}
