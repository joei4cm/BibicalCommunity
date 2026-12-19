import { useLayoutEffect, type RefObject } from "react";

// On iOS the visual viewport can both shrink and scroll above the keyboard.
// Keep the thread inside it and follow the bottom only for readers already there.
export function useThreadViewport(
  id: string | null,
  messages: RefObject<HTMLElement | null>,
  following: RefObject<boolean>,
) {
  useLayoutEffect(() => {
    const list = messages.current;
    const shell = list?.closest<HTMLElement>(".im-shell");
    if (!id || !list || !shell) return;
    const viewport = window.visualViewport;
    const resize = () => {
      if (!viewport || viewport.scale !== 1) return;
      shell.style.setProperty("--thread-top", viewport.offsetTop + "px");
      shell.style.setProperty("--thread-height", viewport.height + "px");
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    const observer = new ResizeObserver(() => {
      if (following.current && list.clientHeight > 0) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      shell.style.removeProperty("--thread-height");
      shell.style.removeProperty("--thread-top");
    };
  }, [id, messages, following]);
}
