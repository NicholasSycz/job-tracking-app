import { isCodingChallengeType } from '../constants';
import { JobApplication, InterviewRound, InterviewOutcome, ApplicationStatus } from '../types';

type StageLike = Partial<Pick<JobApplication, 'status' | 'stagesReached'>>;

type InterviewLike = Pick<
  JobApplication,
  'id' | 'interviews' | 'interviewDate' | 'interviewOutcome' | 'interviewNotes'
> & StageLike;

/** True when the application is in, or has ever been in, the given status. */
export const hasReachedStatus = (app: StageLike, status: ApplicationStatus): boolean =>
  app.status === status || !!app.stagesReached?.[status];

type ChallengeLike = StageLike & Pick<JobApplication, 'interviews'>;

export const hasCodingChallenge = (app: ChallengeLike): boolean =>
  hasReachedStatus(app, ApplicationStatus.CODING_CHALLENGE) ||
  !!app.interviews?.some(round => round.scheduledAt && isCodingChallengeType(round.type));

export function challengeSummary(applications: JobApplication[]) {
  const entries = applications.filter(hasCodingChallenge).map(job => {
    const rounds = getInterviews(job).filter(round => isCodingChallengeType(round.type));
    return { job, rounds };
  });
  // The audit records the first stage visit, not a separate attempt. Only use
  // that evidence when the application has no individually recorded challenges.
  const stageOnly = entries.filter(entry => !entry.rounds.length).length;
  const rounds = entries.flatMap(entry => entry.rounds);
  const count = (outcome: InterviewOutcome) => rounds.filter(r => r.outcome === outcome).length;
  const passed = count(InterviewOutcome.PASSED);
  const failed = count(InterviewOutcome.FAILED);
  const declined = count(InterviewOutcome.DECLINED);
  return {
    entries, total: rounds.length + stageOnly, stageOnly, passed, failed, declined,
    pending: rounds.length - passed - failed - declined,
  };
}

/**
 * Normalized list of interview rounds for an application.
 * Falls back to the legacy single-interview fields (as one round) for
 * applications that predate the multi-round model and haven't been migrated.
 */
export const getInterviews = (app: InterviewLike): InterviewRound[] => {
  if (app.interviews && app.interviews.length > 0) {
    return app.interviews.filter(r => r.scheduledAt);
  }
  if (app.interviewDate) {
    return [{
      id: app.id,
      type: '',
      scheduledAt: app.interviewDate,
      outcome: app.interviewOutcome,
      notes: app.interviewNotes,
    }];
  }
  return [];
};

// Keep challenges in the editor, calendar and exports, but separate their
// dates and outcomes from interview statistics.
const interviewRounds = (app: InterviewLike) =>
  getInterviews(app).filter(round => !isCodingChallengeType(round.type));

/**
 * An application counts as an interview when it has at least one non-challenge round,
 * or has ever had the INTERVIEWING status (even if it has since moved on, e.g. to REJECTED).
 */
export const hasInterview = (app: InterviewLike): boolean =>
  interviewRounds(app).length > 0 || hasReachedStatus(app, ApplicationStatus.INTERVIEWING);

/**
 * Earliest scheduled round date (ISO string). Falls back to when the application
 * first reached INTERVIEWING; null when neither is known.
 */
export const earliestInterviewDate = (app: InterviewLike): string | null => {
  const rounds = interviewRounds(app);
  if (rounds.length === 0) return app.stagesReached?.[ApplicationStatus.INTERVIEWING] ?? null;
  return rounds.reduce((earliest, r) =>
    new Date(r.scheduledAt).getTime() < new Date(earliest).getTime() ? r.scheduledAt : earliest,
    rounds[0].scheduledAt
  );
};

/** Outcome of the latest-dated round, used as the application's representative outcome. */
export const latestOutcome = (app: InterviewLike): InterviewOutcome | undefined => {
  const rounds = interviewRounds(app);
  if (rounds.length === 0) return undefined;
  const latest = rounds.reduce((a, b) =>
    new Date(b.scheduledAt).getTime() >= new Date(a.scheduledAt).getTime() ? b : a
  );
  return latest.outcome;
};
