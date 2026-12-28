import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, Check, CheckCheck, Copy, Ellipsis, Loader2, Send, Trash2 } from 'lucide-react';
import { AuthUser, Conversation, Message } from '../../types';
import { apiService } from '../../services/apiService';
import { useToast } from '../../contexts/ToastContext';
import type { useChat } from '../../hooks/useChat';
import ConfirmModal from '../ConfirmModal';
import { ChatAvatar } from './ChatAvatar';
import { useThread } from './useThread';
import './chat.css';

interface Props {
  conversation: Conversation;
  user: AuthUser;
  chat: ReturnType<typeof useChat>;
  draft: string;
  onDraft: (value: string) => void;
  outgoing?: { body: string; failed: boolean };
  onSend: (id: string, body: string, retry: boolean) => Promise<Message | undefined>;
  onDiscard: () => void;
  onBack: () => void;
  reload: (silent: boolean) => Promise<void>;
}

function dayLabel(date: Date) {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return 'Today';
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function linkify(body: string) {
  return body.split(/(https?:\/\/[^\s<>"']+)/gi).map((text, index) =>
    index % 2 ? <a key={index} href={text} target="_blank" rel="noopener noreferrer">{text}</a> : text);
}

export default function MessageThread({ conversation, user, chat, draft, onDraft, outgoing, onSend, onDiscard, onBack, reload }: Props) {
  const { id, otherLastReadAt } = conversation;
  const other = conversation.otherParticipants[0];
  const name = other?.name || other?.email || 'Unknown user';
  const online = chat.online.has(other?.id);
  const { showError, showSuccess } = useToast();
  const thread = useThread(conversation, user.id, chat, reload);
  const { messages, sendTyping } = thread;
  const sending = outgoing && !outgoing.failed;
  const [actions, setActions] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Message | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastSent = [...messages].reverse().find(m => m.senderId === user.id && !m.deletedAt);
  const seen = lastSent && otherLastReadAt && lastSent.createdAt <= otherLastReadAt;

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const list = thread.viewport.current;
    const atEnd = list && list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    el.style.height = 'auto';
    el.style.height = (el.scrollHeight + el.offsetHeight - el.clientHeight) + 'px';
    if (atEnd) thread.jump();
  }, [draft, thread.jump, thread.viewport]);

  const send = async (retry = false) => {
    const body = retry ? outgoing?.body : draft.trim();
    if (!body || sending || (outgoing && !retry)) return;
    sendTyping(false);
    input.current?.focus();
    const message = await onSend(id, body, retry);
    if (message) thread.apply(message);
  };

  const remove = async () => {
    if (!deleting) return;
    setDeleting(null);
    try {
      await apiService.deleteMessage(deleting.id);
      thread.apply({ ...deleting, body: '', deletedAt: new Date().toISOString() });
    } catch {
      showError('Delete failed', 'Unable to delete this message.');
    }
  };

  const copy = async (message: Message) => {
    setActions(null);
    try {
      await navigator.clipboard.writeText(message.body);
      showSuccess('Message copied');
    } catch {
      showError('Copy failed', 'Select the message text to copy it manually.');
    }
  };

  return (
    <section className="chat-thread" aria-label={'Conversation with ' + name} onKeyDown={e => {
      if (e.key === 'Escape') { setActions(null); setDeleting(null); }
    }}>
      <header className="chat-heading">
        <button aria-label="Back to conversations" className="md:hidden p-3 -ml-3" onClick={onBack}>
          <ArrowLeft size={20} />
        </button>
        <ChatAvatar person={other} online={online} />
        <div className="min-w-0">
          <h2 className="font-bold truncate text-sm">{name}</h2>
          <p role="status" className="chat-status truncate">
            {chat.unavailable ? 'Live updates paused · Checking periodically' : !chat.connected ?
              'Connecting to live chat…' : thread.typing ? 'Typing…' : online ? 'Online' : 'Offline'}
          </p>
        </div>
      </header>
      <div className="relative flex-1 min-h-0">
        <div className="chat-history" ref={thread.viewport} onScroll={thread.onScroll}
          role="log" aria-label="Message history" aria-relevant="additions" tabIndex={0}>
          {thread.loading ? <p className="chat-empty">Loading…</p> : thread.failed ? (
            <button className="history-button" onClick={thread.sync}>Unable to refresh · Retry</button>
          ) : thread.hasOlder ? (
            <button className="history-button" disabled={thread.loadingOlder} onClick={thread.older}>
              {thread.loadingOlder ? 'Loading…' : 'Load earlier messages'}
            </button>
          ) : !messages.length && <p className="chat-empty">No messages yet. Say hello.</p>}
          {messages.map((m, i) => {
            const date = new Date(m.createdAt);
            const prev = messages[i - 1];
            const newDay = !prev || date.toDateString() !== new Date(prev.createdAt).toDateString();
            const grouped = !newDay && prev.senderId === m.senderId && date.getTime() - Date.parse(prev.createdAt) < 300000;
            const mine = m.senderId === user.id;
            return (
              <React.Fragment key={m.id}>
                {newDay && <div className="chat-day">{dayLabel(date)}</div>}
                <div className={'chat-row' + (mine ? ' mine' : '') + (grouped ? ' grouped' : '')}>
                  <div className={'chat-bubble' + (m.deletedAt ? ' removed' : '')}>
                    <span className="sr-only">{mine ? 'You' : name}: </span>
                    {m.deletedAt ? 'Message deleted' : linkify(m.body)}
                    <span className="chat-meta">
                      <time dateTime={m.createdAt}>{date.toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'})}</time>
                      {m.id === lastSent?.id && (seen ?
                        <><CheckCheck size={14} /> Read</> : <><Check size={13} /> Sent</>)}
                    </span>
                  </div>
                  {!m.deletedAt && <div className="relative">
                    <button aria-expanded={actions === m.id} aria-label="Message actions" className="chat-actions"
                      onClick={() => setActions(actions === m.id ? null : m.id)}>
                      <Ellipsis size={17} />
                    </button>
                    {actions === m.id && <>
                      <button tabIndex={-1} aria-label="Close message actions" className="fixed inset-0 z-10 cursor-default" onClick={() => setActions(null)} />
                      <div className={'chat-menu ' + (mine ? 'right-0' : 'left-0')} role="group" aria-label="Actions">
                        <button onClick={() => copy(m)}><Copy size={15} /> Copy</button>
                        {(mine || user.role === 'owner') &&
                          <button onClick={() => { setActions(null); setDeleting(m); }}><Trash2 size={15} /> Delete</button>}
                      </div>
                    </>}
                  </div>}
                </div>
              </React.Fragment>
            );
          })}
        </div>
        {thread.unseen && <button className="chat-jump" onClick={() => { thread.jump(); thread.markRead(); }}>
          <ArrowDown size={15} /> New messages
        </button>}
      </div>
      <div className="chat-compose">
        {outgoing?.failed && <p role="alert">
          <span className="block truncate">Message failed to send · {outgoing.body}</span>
          <button onClick={() => send(true)}>Retry</button>{' '}
          <button onClick={onDiscard}>Discard</button>
        </p>}
        <div className="flex items-end gap-2">
          <textarea ref={input} value={draft} rows={1} maxLength={5000} aria-label="Write a message"
            placeholder="Write a message..." onChange={e => {
              onDraft(e.target.value);
              sendTyping(!!e.target.value.trim());
            }}
            onBlur={() => sendTyping(false)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }} />
          <button className="chat-primary" aria-label="Send" onClick={() => send()} disabled={!!outgoing || !draft.trim()}>
            {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>
      </div>
      <ConfirmModal isOpen={!!deleting} title="Delete message?" message="This removes the message for everyone in the conversation."
        onCancel={() => setDeleting(null)} confirmLabel="Delete" onConfirm={remove} />
    </section>
  );
}
