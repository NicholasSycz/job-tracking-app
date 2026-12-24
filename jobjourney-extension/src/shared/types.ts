import type { SalaryPeriod } from '../../../jobjourney/src/types';

// Application status enum (matches backend)
export enum ApplicationStatus {
  INTERESTED = 'INTERESTED',
  APPLIED = 'APPLIED',
  CODING_CHALLENGE = 'CODING_CHALLENGE',
  INTERVIEWING = 'INTERVIEWING',
  OFFER = 'OFFER',
  REJECTED = 'REJECTED',
  GHOSTED = 'GHOSTED',
}

export interface SalaryFields {
  salary?: string;
  salaryMin?: number | null;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryPeriod?: SalaryPeriod;
}

// Scraped job data from content scripts
export interface ScrapedJobData extends SalaryFields {
  company: string;
  role: string;
  location?: string;
  description?: string;
  link: string;
  externalJobId?: string;
  source: JobSource;
}

export type JobSource = string;

// Full job application (matches backend response)
export interface JobApplication extends SalaryFields {
  id: string;
  company: string;
  role: string;
  status: ApplicationStatus;
  dateApplied: string;
  description: string;
  location: string;
  link?: string;
  notes?: string;
  source?: JobSource;
  externalJobId?: string;
  followUpDate?: string;
  reminderEnabled?: boolean;
  reminderSentAt?: string;
  interviewDate?: string;
  interviewReminderEnabled?: boolean;
  interviewReminderSentAt?: string;
}

// Create job request (for API)
export interface CreateJobRequest extends SalaryFields {
  company: string;
  role: string;
  status?: ApplicationStatus;
  dateApplied?: string;
  description?: string;
  location?: string;
  link?: string;
  notes?: string;
  source?: JobSource;
  externalJobId?: string;
  followUpDate?: string;
  reminderEnabled?: boolean;
  interviewDate?: string;
  interviewReminderEnabled?: boolean;
}

// Auth user
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatar?: string;
}

export interface ConnectedAccount {
  user: AuthUser;
  tenantId: string;
  origin: string;
}

// Extension settings
export interface ExtensionSettings {
  defaultReminderDays: number;
  notificationsEnabled: boolean;
  autoScrapeEnabled: boolean;
  darkMode: boolean;
}

// Message types for communication between content scripts and background worker
export type MessageType =
  | 'SAVE_JOB'
  | 'CONNECT'
  | 'LOGOUT'
  | 'GET_SETTINGS'
  | 'UPDATE_SETTINGS'
  | 'SET_REMINDER'
  | 'SNOOZE_REMINDER'
  | 'GET_RECENT_JOBS'
  | 'UPDATE_JOB_STATUS';

export interface Message<T = unknown> {
  type: MessageType;
  payload?: T;
}

export interface MessageResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

// Reminder data
export interface ReminderData {
  id: string;
  company: string;
  role: string;
  followUpDate: string;
}
