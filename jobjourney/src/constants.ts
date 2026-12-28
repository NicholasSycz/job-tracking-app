export const DEFAULT_JOB_SOURCES: { value: string; label: string }[] = [
  { value: 'other',          label: 'Other' },
  { value: 'ai_assistant', label: 'AI Assistant' },
  { value: 'email', label: 'Email' },
  { value: 'linkedin',       label: 'LinkedIn' },
  { value: 'indeed',         label: 'Indeed' },
  { value: 'ycombinator',    label: 'YCombinator' },
  { value: 'gittap',         label: 'GitTap' },
  { value: 'gaijinpot',      label: 'GaijinPot' },
  { value: 'weworkremotely', label: 'We Work Remotely' },
];

export const DEFAULT_RECRUITING_SERVICES: string[] = [
  'Hays',
  'Robert Half',
  'Michael Page',
  'Randstad',
  'Adecco',
];

export const CODING_CHALLENGE_TYPE = { value: 'coding_challenge', label: 'Coding Challenge' };

export const DEFAULT_INTERVIEW_TYPES: { value: string; label: string }[] = [
  { value: 'phone_screen',  label: 'Phone Screen' },
  { value: 'recruiter_call', label: 'Recruiter Call' },
  CODING_CHALLENGE_TYPE,
  { value: 'technical',     label: 'Technical' },
  { value: 'culture_fit',   label: 'Culture Fit' },
  { value: 'system_design', label: 'System Design' },
  { value: 'behavioral',    label: 'Behavioral' },
  { value: 'final',         label: 'Final / Onsite' },
];

export function isCodingChallengeType(type?: string) {
  return type?.trim().toLowerCase().replace(/[\s-]+/g, '_') === CODING_CHALLENGE_TYPE.value;
}

// Custom lists saved before the built-in challenge type should keep their own choices.
export function resolveInterviewTypes(types?: typeof DEFAULT_INTERVIEW_TYPES | null) {
  if (!types) return DEFAULT_INTERVIEW_TYPES;
  return types.some(type => isCodingChallengeType(type.value)) ? types : [...types, CODING_CHALLENGE_TYPE];
}
