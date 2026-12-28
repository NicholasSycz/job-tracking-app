export enum ApplicationStatus {
  INTERESTED = 'INTERESTED',
  APPLIED = 'APPLIED',
  CODING_CHALLENGE = 'CODING_CHALLENGE',
  INTERVIEWING = 'INTERVIEWING',
  OFFER = 'OFFER',
  REJECTED = 'REJECTED',
  GHOSTED = 'GHOSTED'
}

export enum InterviewOutcome {
  PENDING = 'PENDING',
  PASSED = 'PASSED',
  FAILED = 'FAILED',
  DECLINED = 'DECLINED',
}


export type SalaryPeriod = 'HOURLY' | 'MONTHLY' | 'YEARLY';

export interface InterviewRound {
  id: string;                   // stable id (crypto.randomUUID())
  type: string;                 // value from configurable interview types; '' = unspecified
  scheduledAt: string;          // ISO datetime
  outcome?: InterviewOutcome;
  notes?: string;
}

export interface JobApplication {
  id: string;
  company: string;
  role: string;
  status: ApplicationStatus;
  dateApplied: string;
  description: string;
  location: string;
  createdByUserId: string;
  salary?: string;              // as originally written
  salaryMin?: number;           // structured salary, per salaryPeriod
  salaryMax?: number;
  salaryCurrency?: string;      // ISO 4217, e.g. 'USD', 'JPY'
  salaryPeriod?: SalaryPeriod;
  link?: string;
  notes?: string;
  source?: string;              // configured source value or a free-text entry
  externalJobId?: string;
  followUpDate?: string;
  reminderEnabled?: boolean;
  reminderSentAt?: string;
  interviewDate?: string;
  interviewReminderEnabled?: boolean;
  interviewReminderSentAt?: string;
  interviewOutcome?: InterviewOutcome;
  interviewNotes?: string;
  interviews?: InterviewRound[];
  recruitingService?: string;
  /** First time the job reached each status (ISO datetime), from the server's audit table.
   *  Survives later status changes, so a rejected job can still count as interviewed. */
  stagesReached?: Partial<Record<ApplicationStatus, string>>;
}

/** A past job search whose applications are filed away from the main views. */
export interface JobSearchArchive {
  id: string;
  name: string;
  notes?: string;
  startDate: string;  // YYYY-MM-DD, inclusive
  endDate: string;    // YYYY-MM-DD, inclusive
  createdAt: string;
  jobCount: number;
}

export interface JobSearchArchiveCreateInput {
  name: string;
  notes?: string;
  startDate: string;
  endDate: string;
}

export type TenantRole = 'owner' | 'member';

export type JobApplicationCreateInput = Omit<JobApplication, 'id' | 'createdByUserId'>;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string | null;
  role: TenantRole | null;
}

export interface MonthlyGoal {
  id: string;
  userId: string;
  month: number;
  year: number;
  target: number;
  met: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ViewType = 'dashboard' | 'applications' | 'analytics' | 'calendar' | 'messages' | 'assistant' | 'inbox' | 'settings';

export type AssistantProvider = 'openai' | 'anthropic' | 'groq';
export type AssistantTurn = { role: 'user' | 'assistant'; content: string };
export type AssistantConversation = { connectionId: string | null; turns: AssistantTurn[] };
export interface SearchPlan {
  role: string;
  location: string;
  preferences: string;
  maxResults: number;
  enabled: boolean;
  days: number[];
  minute: number;
  timeZone: string;
}

export interface AssistantStatus {
  ready: boolean;
  connected: boolean;
  tavilyConnected: boolean;
  connectionId: string | null;
  planVersion: string | null;
  provider: AssistantProvider;
  model: string;
  modelOptions: Record<AssistantProvider, string[]>;
  settings: SearchPlan | null;
  running: boolean;
  lastRunAt: string | null;
  lastError: string | null;
  lastResults: { added: Pick<JobApplication, 'id' | 'company' | 'role' | 'location' | 'link'>[]; skipped: number } | null;
}

export enum EventType {
  INTERVIEW = 'INTERVIEW',
  RECRUITER_CALL = 'RECRUITER_CALL',
  NETWORKING = 'NETWORKING',
  OTHER = 'OTHER',
}

export interface CalendarEvent {
  id: string;
  tenantId: string;
  createdByUserId: string;
  title: string;
  description?: string;
  startAt: string;
  endAt?: string;
  type: EventType;
  jobId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserSettings {
  applicationGoal: number | null;
  jobSources: { value: string; label: string }[] | null;
  recruitingServices: string[] | null;
  interviewTypes: { value: string; label: string }[] | null;
}

export interface NotificationPreferences {
  followUps: boolean;
  interviews: boolean;
  jobsAdded: boolean;
  jobsUpdated: boolean;
}

export interface DailyReportSettings {
  /** False when the server has no SMTP settings. */
  configured: boolean;
  enabled: boolean;
  /** Send time, in minutes after local midnight. */
  minute: number;
  timeZone: string | null;
  email: string;
}

export interface WebPushConfig {
  configured: boolean;
  publicKey: string | null;
  preferences: NotificationPreferences;
  endpoints: string[];
}

export interface TenantMember {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  isActive: boolean;
  role: TenantRole;
  joinedAt: string;
}

export interface TenantInvite {
  id: string;
  tenantId: string;
  email: string;
  token: string;
  link: string;
  role: TenantRole;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface ConversationParticipantSummary {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface Conversation {
  id: string;
  tenantId: string;
  otherParticipants: ConversationParticipantSummary[];
  lastMessage: Message | null;
  lastMessageAt: string | null;
  lastReadAt: string | null;
  otherLastReadAt: string | null;
  unreadCount: number;
}
