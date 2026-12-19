import { useRef, useState, type HTMLAttributes } from "react";

// A tap moves the preview across. A drag snaps it to the nearest safe corner.
export function useCallPreview() {
  const [corner, setCorner] = useState({ left: false, top: false });
  const drag = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
  const across = () => setCorner((c) => ({ ...c, left: !c.left }));
  const handlers: HTMLAttributes<HTMLVideoElement> = {
    onPointerDown(e) {
      if (!e.isPrimary || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
    },
    onPointerMove(e) {
      const g = drag.current;
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) < 6) return;
      g.moved = true;
      e.currentTarget.style.translate = dx + "px " + dy + "px";
    },
    onPointerUp(e) {
      const g = drag.current;
      if (!g || g.id !== e.pointerId) return;
      drag.current = null;
      e.currentTarget.style.translate = "";
      if (!g.moved) across();
      else setCorner({ left: e.clientX < innerWidth / 2, top: e.clientY < innerHeight / 2 });
    },
    onLostPointerCapture(e) {
      drag.current = null;
      e.currentTarget.style.translate = "";
    },
    onKeyDown(e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        across();
      }
    },
  };
  return { handlers, corner };
}
