import React from 'react';
import { API_BASE_URL } from '../../config';

interface Person { email: string; avatarUrl: string | null; name: string | null }

export function ChatAvatar({ person, online }: { person?: Person; online?: boolean }) {
  const name = person?.name || person?.email || '?';
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return (
    <span aria-hidden="true" className="chat-avatar">
      {person?.avatarUrl ? <img src={API_BASE_URL + person.avatarUrl} alt="" /> : initials}
      {online && <span className="chat-online" />}
    </span>
  );
}
