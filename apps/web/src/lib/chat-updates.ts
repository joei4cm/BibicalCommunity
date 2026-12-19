import { api, apiWsUrl } from "./api";

// One receive-only connection per visible thread. Content is always fetched
// through the ordinary authenticated message endpoint.
export function watchChat(id: string, onConnection: (open: boolean) => void, changed: () => void) {
  let socket: WebSocket | undefined;
  let pending: AbortController | undefined;
  let timer: number;
  let failures = 0;
  let stopped = false;
  function reconnect() {
    if (stopped || document.hidden) return;
    onConnection(false);
    window.clearTimeout(timer);
    timer = window.setTimeout(connect, Math.min(60000, 3000 * 2 ** failures++));
  }
  async function connect() {
    if (stopped || socket || pending || document.hidden) return;
    window.clearTimeout(timer);
    const attempt = new AbortController();
    pending = attempt;
    try {
      const { ticket } = await api<{ ticket: string }>(`/v1/chat/conversations/${id}/watch`, {
        method: "POST",
        signal: attempt.signal,
      });
      if (attempt.signal.aborted) return;
      const ws = new WebSocket(apiWsUrl("/v1/chat-stream/" + id), ticket);
      socket = ws;
      ws.onopen = () => {
        if (socket !== ws) return;
        failures = 0;
        onConnection(true);
        // Renew membership before the room stops sending updates.
        timer = window.setTimeout(() => {
          disconnect();
          void connect();
        }, 540000);
      };
      ws.onmessage = (e) => {
        if (socket === ws && e.data === "changed") changed();
      };
      ws.onclose = () => {
        if (socket !== ws) return;
        socket = undefined;
        reconnect();
      };
    } catch {
      if (!attempt.signal.aborted) reconnect();
    } finally {
      if (pending === attempt) pending = undefined;
    }
  }
  function disconnect() {
    window.clearTimeout(timer);
    pending?.abort();
    pending = undefined;
    const ws = socket;
    socket = undefined;
    ws?.close();
    if (!stopped) onConnection(false);
  }
  function visibility() {
    if (document.hidden) disconnect();
    else void connect();
  }
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("online", connect);
  timer = window.setTimeout(connect, 150);
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("online", connect);
    disconnect();
  };
}
