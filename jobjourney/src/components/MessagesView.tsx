import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Send, MessageSquare } from 'lucide-react';
import { AuthUser, Conversation, Message } from '../types';
import { apiService } from '../services/apiService';
import { useToast } from '../contexts/ToastContext';
import type { ReadReceipt, useChat } from '../hooks/useChat';
import NewConversationModal from './NewConversationModal';
import { ChatAvatar } from './chat/ChatAvatar';
import MessageThread from './chat/MessageThread';

interface Props {
  currentUser: AuthUser;
  chat: ReturnType<typeof useChat>;
  search: string;
}

function previewTime(iso: string) {
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function MessagesView({ currentUser, chat, search }: Props) {
  const { socket, online } = chat;
  const { showError } = useToast();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [outgoing, setOutgoing] = useState<Record<string, { body: string; failed: boolean } | undefined>>({});
  const [showNewModal, setShowNewModal] = useState(false);
  const listRequest = useRef(0);
  const fetching = useRef(false);
  const selected = conversations.find(c => c.id === selectedId);
  const query = search.trim().toLowerCase();

  const load = useCallback(async (silent = false) => {
    const request = ++listRequest.current;
    fetching.current = true;
    try {
      const list = await apiService.fetchConversations();
      if (request === listRequest.current) setConversations(list);
    } catch {
      if (!silent) showError('Load failed', 'Unable to load conversations.');
    } finally {
      if (request === listRequest.current) {
        fetching.current = false;
        setLoading(false);
      }
    }
  }, [showError]);

  useEffect(() => {
    load();
    let timer: number;
    const sync = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => load(true), 150);
    };
    const resume = () => { if (!document.hidden) sync(); };
    // Patch ordinary previews locally. Reconcile snapshots that race with events.
    const receive = (message: Message) => {
      if (fetching.current || message.deletedAt) sync();
      setConversations(list => {
        const c = list.find(item => item.id === message.conversationId);
        if (!c || (c.lastMessageAt && c.lastMessageAt > message.createdAt)) return list;
        const incoming = !message.deletedAt && message.senderId !== currentUser.id &&
          c.lastMessage?.id !== message.id && (!c.lastReadAt || message.createdAt > c.lastReadAt);
        const updated = { ...c, lastMessage: message, lastMessageAt: message.createdAt,
          unreadCount: c.unreadCount + Number(incoming) };
        return [updated, ...list.filter(item => item.id !== c.id)];
      });
    };
    const read = ({ conversationId, userId, lastReadAt }: ReadReceipt) => {
      if (fetching.current) sync();
      setConversations(list => list.map(c => {
        if (c.id !== conversationId) return c;
        if (userId !== currentUser.id) return { ...c, otherLastReadAt: lastReadAt };
        const newer = c.lastMessage && c.lastMessage.senderId !== currentUser.id && c.lastMessage.createdAt > lastReadAt;
        return { ...c, lastReadAt, unreadCount: newer ? c.unreadCount : 0 };
      }));
    };
    socket?.on('connect', sync).on('message', receive).on('conversation', sync).on('read', read);
    document.addEventListener('visibilitychange', resume);
    const poll = window.setInterval(() => { if (!socket?.connected) resume(); }, 10000);
    return () => {
      socket?.off('connect', sync).off('message', receive).off('conversation', sync).off('read', read);
      document.removeEventListener('visibilitychange', resume);
      window.clearInterval(poll);
      window.clearTimeout(timer);
      listRequest.current++;
    };
  }, [socket, load, currentUser.id]);

  useEffect(() => {
    if (query && window.matchMedia('(max-width: 767px)').matches) setSelectedId(null);
  }, [query]);

  // An in-flight message belongs to its thread even when the user switches
  // conversations. Keep it separate from text composed while the POST is pending.
  const send = async (id: string, body: string, retry: boolean) => {
    if (!retry) setDrafts(prev => ({ ...prev, [id]: '' }));
    setOutgoing(prev => ({ ...prev, [id]: { body, failed: false } }));
    try {
      const saved = await apiService.sendMessage(id, body);
      setOutgoing(prev => ({ ...prev, [id]: undefined }));
      return saved;
    } catch {
      setOutgoing(prev => ({ ...prev, [id]: { body, failed: true } }));
    }
  };

  const start = async (userId: string) => {
    try {
      const conversation = await apiService.createConversation(userId);
      setShowNewModal(false);
      await load(true);
      setSelectedId(conversation.id);
    } catch (err) {
      showError('Unable to start conversation', err instanceof Error ? err.message : 'Please try again.');
    }
  };

  const filtered = conversations.filter(c => {
    const person = c.otherParticipants[0];
    return !query || [person?.name, person?.email, c.lastMessage?.body].some(s => s?.toLowerCase().includes(query));
  });

  return (
    <div className="inbox grid grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)]">
      <aside className={`min-h-0 flex-col md:flex ${selected ? 'hidden' : 'flex'}`}>
        <header className="chat-heading justify-between">
          <h2 className="font-bold">Conversations</h2>
          <button className="chat-primary" onClick={() => setShowNewModal(true)}><Plus size={16} /> New</button>
        </header>
        <div className="flex-1 overflow-y-auto">
          {loading ? <p className="chat-empty">Loading…</p> : !filtered.length ? (
            <div className="chat-empty">
              <MessageSquare size={24} className="mx-auto mb-2" />
              {query ? 'No matching conversations.' : 'Choose New to start a conversation.'}
            </div>
          ) : (
            <ul>
              {filtered.map(c => {
                const other = c.otherParticipants[0];
                const last = c.lastMessage;
                const pending = drafts[c.id]?.trim();
                return (
                  <li key={c.id}>
                    <button className="chat-preview" aria-current={selectedId === c.id ? 'true' : undefined}
                      onClick={() => setSelectedId(c.id)}>
                      <ChatAvatar person={other} online={online.has(other?.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <strong className="truncate">{other?.name || other?.email || 'Unknown user'}</strong>
                          {c.lastMessageAt && <time dateTime={c.lastMessageAt}>{previewTime(c.lastMessageAt)}</time>}
                        </span>
                        <span className="flex items-center justify-between gap-2 mt-1">
                          <span className="truncate text-xs">
                            {pending ? <><b>Draft</b> · {pending}</> : !last ? 'No messages yet' : last.deletedAt ?
                              'Message deleted' : (last.senderId === currentUser.id ? 'You: ' : '') + last.body}
                          </span>
                          {c.unreadCount > 0 && <span className="chat-badge" aria-label={c.unreadCount + ' unread'}>{c.unreadCount}</span>}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
      {selected ? (
        <MessageThread key={selected.id} conversation={selected} user={currentUser} chat={chat}
          draft={drafts[selected.id] ?? ''}
          onDraft={value => setDrafts(prev => ({ ...prev, [selected.id]: value }))}
          outgoing={outgoing[selected.id]} onSend={send}
          onDiscard={() => setOutgoing(prev => ({ ...prev, [selected.id]: undefined }))}
          onBack={() => setSelectedId(null)} reload={load} />
      ) : (
        <section className="empty-panel hidden md:flex flex-col">
          <Send size={36} />
          <h3>{conversations.length ? 'Select a conversation' : 'Start a conversation'}</h3>
          <p>Share job leads and interview updates with your team.</p>
          <button onClick={() => setShowNewModal(true)}><Plus size={16} />New message</button>
        </section>
      )}
      <NewConversationModal isOpen={showNewModal} currentUser={currentUser} onClose={() => setShowNewModal(false)} onStart={start} />
    </div>
  );
}
