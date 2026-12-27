import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { AppState, type View } from "react-native";
import { api } from "./api";

// The native screen includes a directory above the thread. Being on this
// route alone doesn't mean the user has scrolled down to the conversation.
export function useVisibleReceipt(
  id: string | undefined,
  at: number | undefined,
  confirm: (id: string, at: number) => void,
) {
  const viewport = useRef<View>(null);
  const bubble = useRef<View>(null);
  const schedule = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      if (!id || !at) return;
      let timer: ReturnType<typeof setTimeout>;
      let generation = 0;
      let disposed = false;
      let sending = false;
      let retry = 0;
      const check = () => {
        const seq = ++generation;
        clearTimeout(timer);
        if (disposed || sending || AppState.currentState !== "active") return;
        timer = setTimeout(() => {
          viewport.current?.measureInWindow((_x, top, _w, height) => {
            bubble.current?.measureInWindow((_left, y, width, h) => {
              if (
                disposed ||
                seq !== generation ||
                AppState.currentState !== "active" ||
                !height ||
                !width ||
                !h ||
                y + h <= top ||
                y + h > top + height + 1
              )
                return;
              sending = true;
              void api<{ lastReadAt: number }>(`/v1/chat/conversations/${id}/read`, {
                method: "POST",
                body: JSON.stringify({ at }),
              })
                .then((res) => {
                  if (!disposed) confirm(id, res.lastReadAt);
                })
                .catch(() => {
                  sending = false;
                  retry = Math.min(30000, retry ? retry * 2 : 2000);
                  check();
                });
            });
          });
        }, retry || 350);
      };
      schedule.current = check;
      const listener = AppState.addEventListener("change", check);
      check();
      return () => {
        disposed = true;
        clearTimeout(timer);
        schedule.current = () => {};
        listener.remove();
      };
    }, [id, at, confirm]),
  );
  return { viewport, bubble, check: () => schedule.current() };
}
