import { useEffect, useRef, type HTMLAttributes } from "react";

type Gesture = {
  element: HTMLElement;
  pointerId: number;
  x: number;
  y: number;
  timer: number;
  dragging: boolean;
};

function clear(g: Gesture | null) {
  if (!g) return;
  clearTimeout(g.timer);
  g.element.classList.remove("is-dragging", "reply-ready", "reply-left");
  g.element.style.removeProperty("--swipe");
  g.element.parentElement?.style.removeProperty("--row-offset");
}

// One pointer and one timer across the whole thread. Movement only updates the
// touched element, without re-rendering the timeline or blocking native scrolling.
export function useChatGestures() {
  const gesture = useRef<Gesture | null>(null);
  const consumed = useRef<HTMLElement | null>(null);
  function cancel() {
    clear(gesture.current);
    gesture.current = null;
  }
  useEffect(() => cancel, []);

  return function bind(
    mode: "row" | "message",
    swipe: ((left: boolean) => void) | undefined,
    hold: (x: number, y: number) => void,
  ): HTMLAttributes<HTMLElement> {
    const row = mode === "row";
    const ignore = (target: EventTarget) =>
      !row && !!(target as Element).closest("button,input,a,audio,video,.voice-track");
    return {
      onPointerDown(e) {
        cancel();
        consumed.current = null;
        if (e.pointerType === "mouse" || !e.isPrimary || ignore(e.target)) return;
        const { currentTarget: element, clientX: x, clientY: y, pointerId } = e;
        const timer = window.setTimeout(() => {
          cancel();
          if (!element.isConnected) return;
          consumed.current = element;
          hold(x, y);
        }, 480);
        gesture.current = { element, x, y, pointerId, timer, dragging: false };
      },
      onPointerMove(e) {
        const g = gesture.current;
        if (!g || g.pointerId !== e.pointerId || g.element !== e.currentTarget) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (!g.dragging) {
          if (Math.hypot(dx, dy) < 9) return;
          if (!swipe || Math.abs(dx) < Math.abs(dy) * 1.4) return cancel();
          clearTimeout(g.timer);
          g.dragging = true;
          g.element.setPointerCapture(e.pointerId);
          g.element.classList.add("is-dragging");
          consumed.current = g.element;
        }
        const offset = row
          ? Math.max(-144, Math.min(0, dx - (g.element.closest(".row-open") ? 144 : 0)))
          : Math.max(-72, Math.min(72, dx * 0.82));
        g.element.style.setProperty("--swipe", offset + "px");
        if (row) g.element.parentElement?.style.setProperty("--row-offset", offset + "px");
        if (!row) {
          g.element.classList.toggle("reply-left", dx < 0);
          g.element.classList.toggle("reply-ready", Math.abs(dx) >= 56);
        }
      },
      onPointerUp(e) {
        const g = gesture.current;
        cancel();
        if (!g?.dragging || g.pointerId !== e.pointerId) return;
        const dx = e.clientX - g.x;
        if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(e.clientY - g.y) * 1.4) swipe?.(dx < 0);
      },
      onPointerCancel: cancel,
      onClickCapture(e) {
        if (e.detail && consumed.current === e.currentTarget) {
          e.preventDefault();
          e.stopPropagation();
        }
        consumed.current = null;
      },
      onContextMenu(e) {
        if (ignore(e.target) || window.getSelection()?.toString()) return;
        e.preventDefault();
        cancel();
        if (consumed.current !== e.currentTarget) hold(e.clientX, e.clientY);
      },
    };
  };
}

// A browser may suppress the synthesized click immediately after a fast flick.
// Accept a touch release inside the same button. The action closes the row or thread,
// so the subsequent compatibility click cannot activate the action twice.
export function rowAction(open: boolean, activate: () => void): HTMLAttributes<HTMLButtonElement> {
  return {
    tabIndex: open ? 0 : -1,
    onPointerUp(e) {
      if (!open || !e.isPrimary || e.pointerType !== "touch" || e.currentTarget.disabled) return;
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (e.currentTarget.contains(target)) activate();
    },
    onClick() {
      if (open) activate();
    },
  };
}
