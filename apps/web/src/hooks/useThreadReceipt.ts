import { useEffect, type RefObject } from "react";
import { api } from "../lib/api";

// A successful fetch is not a read. Wait until the latest page has settled
// in the foreground. Cancel on navigation, scrolling up or a newer arrival.
export function useThreadReceipt(
  id: string | undefined,
  at: number | undefined,
  list: RefObject<HTMLElement | null>,
  confirm: (id: string, at: number) => void,
) {
  useEffect(() => {
    const el = list.current;
    if (!id || !at || !el) return;
    const controller = new AbortController();
    let timer: number;
    let sending = false;
    let retry = 0;
    function visible() {
      return (
        !controller.signal.aborted &&
        !document.hidden &&
        el!.clientHeight > 0 &&
        el!.scrollHeight - el!.scrollTop - el!.clientHeight <= 8
      );
    }
    function schedule() {
      window.clearTimeout(timer);
      if (!sending && visible()) timer = window.setTimeout(send, retry || 350);
    }
    async function send() {
      if (!visible()) return;
      sending = true;
      try {
        const result = await api<{ lastReadAt: number }>(`/v1/chat/conversations/${id}/read`, {
          method: "POST",
          body: JSON.stringify({ at }),
          signal: controller.signal,
        });
        if (!controller.signal.aborted) confirm(id!, result.lastReadAt);
      } catch {
        sending = false;
        retry = Math.min(30000, retry ? retry * 2 : 2000);
        schedule();
      }
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(el);
    el.addEventListener("scroll", schedule, { passive: true });
    document.addEventListener("visibilitychange", schedule);
    schedule();
    return () => {
      controller.abort();
      observer.disconnect();
      window.clearTimeout(timer);
      el.removeEventListener("scroll", schedule);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [id, at, list, confirm]);
}
