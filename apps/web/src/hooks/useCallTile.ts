import { useLayoutEffect, useRef, type HTMLAttributes, type RefObject } from "react";

export function useCallTile(
  ref: RefObject<HTMLVideoElement | null>,
  visible: boolean,
  restore: () => void,
) {
  const corner = useRef({ left: false, top: true });
  const dragged = useRef(false);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    dx: number;
    dy: number;
    moved: boolean;
  } | null>(null);

  function position(x?: number, y?: number) {
    const tile = ref.current;
    if (!tile) return;
    const viewport = window.visualViewport;
    const left = (viewport?.offsetLeft ?? 0) + 12;
    const top = Math.max(0, viewport?.offsetTop ?? 0);
    const height = viewport?.height ?? innerHeight;
    const start = top + (tile.closest("dialog")?.offsetHeight ?? 56) + (height >= 420 ? 66 : 8);
    const right = Math.max(left, left + (viewport?.width ?? innerWidth) - tile.offsetWidth - 24);
    // Leave room for the composer and the on-screen keyboard.
    const bottom = Math.max(
      start,
      top + (viewport?.height ?? innerHeight) - tile.offsetHeight - 86,
    );
    const c = corner.current;
    tile.style.left = Math.max(left, Math.min(x ?? (c.left ? left : right), right)) + "px";
    tile.style.top = Math.max(start, Math.min(y ?? (c.top ? start : bottom), bottom)) + "px";
  }

  useLayoutEffect(() => {
    const tile = ref.current;
    if (!tile || !visible) return;
    const snap = () => {
      drag.current = null;
      position();
    };
    snap();
    window.addEventListener("resize", snap);
    visualViewport?.addEventListener("resize", snap);
    visualViewport?.addEventListener("scroll", snap);
    return () => {
      drag.current = null;
      tile.style.left = tile.style.top = "";
      window.removeEventListener("resize", snap);
      visualViewport?.removeEventListener("resize", snap);
      visualViewport?.removeEventListener("scroll", snap);
    };
  }, [visible, ref]);

  const handlers: HTMLAttributes<HTMLVideoElement> = {
    onPointerDown(e) {
      if (!e.isPrimary || e.button !== 0) return;
      dragged.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      const { left, top } = e.currentTarget.getBoundingClientRect();
      drag.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        dx: e.clientX - left,
        dy: e.clientY - top,
        moved: false,
      };
    },
    onPointerMove(e) {
      const g = drag.current;
      if (!g || e.pointerId !== g.id) return;
      if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 7) return;
      g.moved = dragged.current = true;
      position(e.clientX - g.dx, e.clientY - g.dy);
    },
    onPointerUp(e) {
      const g = drag.current;
      if (!g || e.pointerId !== g.id) return;
      drag.current = null;
      if (!g.moved) return;
      const v = window.visualViewport;
      corner.current = {
        left: e.clientX < (v?.offsetLeft ?? 0) + (v?.width ?? innerWidth) / 2,
        top: e.clientY < (v?.offsetTop ?? 0) + (v?.height ?? innerHeight) / 2,
      };
      position();
    },
    onLostPointerCapture() {
      if (!drag.current) return;
      drag.current = null;
      position();
    },
    // Wait for click before changing layout so a synthesized touch click
    // cannot land on a control that appears underneath the preview.
    onClick(e) {
      if (!e.detail || !dragged.current) restore();
    },
    onKeyDown(e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        restore();
      }
    },
  };
  return visible ? handlers : {};
}
