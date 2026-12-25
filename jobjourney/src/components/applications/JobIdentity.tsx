import React from 'react';
import { ApplicationStatus } from '../../types';
import { statusLabel } from '../../utils/status';

export function CompanyMark({ company }: { company: string }) {
  const name = company.trim();
  const tone = Array.from(name).reduce((sum, char) => (sum * 31 + char.codePointAt(0)!) % 7, 0);
  return <span aria-hidden="true" className={'company-mark tone-' + tone}>{Array.from(name)[0]?.toUpperCase()}</span>;
}

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  return <span className={'status-badge status-' + status}><span>{statusLabel(status)}</span></span>;
}
