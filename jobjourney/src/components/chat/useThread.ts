import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useToast } from '../../contexts/ToastContext';
import type { useChat } from '../../hooks/useChat';
import { apiService } from '../../services/apiService';
import type { Conversation, Message } from '../../types';

const PAGE_SIZE = 50;

// The same message may arrive over HTTP, a socket and a reconnect snapshot.
// Tombstones always win over an older copy of a message.
function merge(current: Message[], incoming: Message[]) {
  const byId = new Map(current.map(m => [m.id, m]));
  for (const m of incoming) {
    if (!byId.get(m.id)?.deletedAt) byId.set(m.id, m);
  }
  return [...byId.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

// MessageThread is keyed by conversation ID so switching threads discards in-flight UI work.
export function useThread(conversation: Conversation, userId: string, chat: ReturnType<typeof useChat>,
  reload: (silent: boolean) => Promise<void>) {
  const { id } = conversation;
  const { socket, refresh } = chat;
  const { showError } = useToast();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [firstId, setFirstId] = useState<string>();
  const hasOlder = messages.length >= PAGE_SIZE && messages[0].id !== firstId;
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [typing, setTyping] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const previousHeight = useRef(0);
  const readThrough = useRef(conversation.lastReadAt || '');
  const requestId = useRef(0);
  const typingUntil = useRef(0);

  const sync = useCallback(async () => {
    const request = ++requestId.current;
    try {
      const latest = await apiService.fetchMessages(id);
      if (request !== requestId.current) return;
      setMessages(previous => {
        // A long disconnect can leave a gap. Restart at the most recent page in that case.
        const gap = latest.length >= PAGE_SIZE && previous.length &&
          previous[previous.length - 1].createdAt < latest[0].createdAt;
        return gap ? latest : merge(previous, latest);
      });
      if (latest.length < PAGE_SIZE) setFirstId(latest[0]?.id);
      setFailed(false);
    } catch {
      if (request === requestId.current) setFailed(true);
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    sync();
    const poll = window.setInterval(() => {
      if (!socket?.connected && !document.hidden) sync();
    }, 5000);
    let typingTimer: number;
    const showTyping = (active: boolean) => {
      window.clearTimeout(typingTimer);
      setTyping(active);
      if (active) typingTimer = window.setTimeout(() => setTyping(false), 4000);
    };
    const receive = (message: Message) => {
      if (message.conversationId !== id) return;
      if (message.senderId !== userId && !message.deletedAt) showTyping(false);
      setMessages(prev => message.deletedAt && !prev.some(m => m.id === message.id) ? prev : merge(prev, [message]));
    };
    const indicate = (event: { conversationId: string; active: boolean }) => {
      if (event.conversationId === id) showTyping(event.active);
    };
    const resume = () => { if (!document.hidden && !socket?.connected) sync(); };
    socket?.on('connect', sync).on('message', receive).on('typing', indicate);
    document.addEventListener('visibilitychange', resume);
    return () => {
      requestId.current++;
      window.clearInterval(poll);
      window.clearTimeout(typingTimer);
      document.removeEventListener('visibilitychange', resume);
      socket?.off('connect', sync).off('message', receive).off('typing', indicate);
      if (socket?.connected && typingUntil.current) socket.volatile.emit('typing', id, false);
    };
  }, [socket, id, userId, sync]);

  const sendTyping = (active: boolean) => {
    if (!socket?.connected || (active && Date.now() < typingUntil.current)) return;
    if (!active && !typingUntil.current) return;
    typingUntil.current = active ? Date.now() + 1800 : 0;
    socket.volatile.emit('typing', id, active);
  };

  const older = async () => {
    if (loadingOlder || !messages.length || !hasOlder) return;
    setLoadingOlder(true);
    try {
      const batch = await apiService.fetchMessages(id, messages[0].id);
      previousHeight.current = viewport.current?.scrollHeight ?? 0;
      setMessages(prev => merge(prev, batch));
      if (batch.length < PAGE_SIZE) setFirstId(batch[0]?.id ?? messages[0].id);
    } catch {
      showError('History unavailable', 'Try loading earlier messages again.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const markRead = useCallback(async () => {
    if (document.hidden || !document.hasFocus() || !following.current || loading) return;
    const incoming = [...messages].reverse().find(m => m.senderId !== userId && !m.deletedAt);
    if (!incoming || incoming.createdAt <= readThrough.current) return;
    const previous = readThrough.current;
    readThrough.current = incoming.createdAt;
    try {
      await apiService.markConversationRead(id, incoming.id);
      if (!socket?.connected) { reload(true); refresh(); }
    } catch {
      if (readThrough.current === incoming.createdAt) readThrough.current = previous;
    }
  }, [messages, loading, id, userId, reload, refresh, socket]);

  const latest = messages[messages.length - 1];
  const lastId = useRef<string | undefined>(undefined);
  const jump = useCallback(() => {
    following.current = true;
    if (viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
    setUnseen(false);
  }, []);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    if (previousHeight.current) {
      el.scrollTop += el.scrollHeight - previousHeight.current;
      previousHeight.current = 0;
    } else if (following.current) jump();
    else if (latest && latest.id !== lastId.current && latest.senderId !== userId) setUnseen(true);
    lastId.current = latest?.id;
  }, [messages, latest, jump, userId]);

  useEffect(() => {
    const timer = window.setTimeout(markRead, 180);
    window.addEventListener('focus', markRead);
    document.addEventListener('visibilitychange', markRead);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', markRead);
      document.removeEventListener('visibilitychange', markRead);
    };
  }, [markRead]);

  const onScroll = () => {
    const el = viewport.current;
    if (!el) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (following.current) { setUnseen(false); markRead(); }
    else if (el.scrollTop < 50) older();
  };

  const apply = (message: Message) => {
    if (!message.deletedAt) jump();
    setMessages(prev => merge(prev, [message]));
    if (!socket?.connected) reload(true);
  };

  return { messages, apply, loading, failed, sync, older, hasOlder, loadingOlder, viewport,
    unseen, jump, markRead, onScroll, typing, sendTyping };
}
