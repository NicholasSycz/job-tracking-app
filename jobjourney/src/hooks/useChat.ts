import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

import { AuthUser, Message } from "../types";
import { API_BASE_URL } from "../config";
import { apiService } from "../services/apiService";

export type ReadReceipt = { conversationId: string; userId: string; lastReadAt: string };
export type Typing = { conversationId: string; userId: string; active: boolean };
export type ChatSocket = Socket<{
  "assistant:finished": () => void;
  presence: (ids: string[]) => void;
  message: (message: Message) => void;
  conversation: (id: string) => void;
  read: (receipt: ReadReceipt) => void;
  typing: (event: Typing) => void;
}, { typing: (id: string, active: boolean) => void }>;

/** One connection per signed-in workspace, including when the inbox is closed. */
export function useChat(user: AuthUser | null) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [socket, setSocket] = useState<ChatSocket | null>(null);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [connected, setConnected] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const request = useRef(0);
  const userId = user?.id;
  const tenantId = localStorage.getItem("tenant_id");
  const token = localStorage.getItem("auth_token");

  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const count = await apiService.fetchUnreadCount();
      if (request.current === id) setUnreadCount(count);
    } catch (err) {
      console.error("Failed to fetch unread count:", err);
    }
  }, []);

  useEffect(() => {
    if (!userId || !tenantId || !token) return;
    const client: ChatSocket = io(API_BASE_URL, {
      path: "/api/socket.io",
      auth: { tenantId, token },
      autoConnect: false,
    });
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 200);
    };
    client.on("connect", () => { setConnected(true); setUnavailable(false); update(); });
    client.on("connect_error", () => setUnavailable(true));
    client.on("disconnect", () => { setConnected(false); setUnavailable(true); setOnline(new Set()); });
    client.on("presence", ids => setOnline(new Set(ids)));
    client.on("message", message => { if (message.senderId !== userId) update(); });
    client.on("read", receipt => { if (receipt.userId === userId) update(); });
    setSocket(client);
    client.connect();
    refresh();
    const id = window.setInterval(() => {
      if (!client.connected && document.visibilityState === "visible") refresh();
    }, 15000);
    return () => {
      client.removeAllListeners();
      client.disconnect();
      window.clearInterval(id);
      window.clearTimeout(timer);
      request.current++;
      setSocket(null);
      setUnreadCount(0);
      setConnected(false);
      setUnavailable(false);
      setOnline(new Set());
    };
  }, [userId, tenantId, token, refresh]);

  return { unreadCount, refresh, socket, online, connected, unavailable };
}
