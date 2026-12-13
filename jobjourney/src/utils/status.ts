import { ApplicationStatus } from '../types';

/** Display text for a status, e.g. CODING_CHALLENGE -> "CODING CHALLENGE". */
export const statusLabel = (status: ApplicationStatus): string => status.replace(/_/g, ' ');
