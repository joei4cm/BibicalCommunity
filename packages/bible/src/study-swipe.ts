// Deliberate, single-finger flicks inside the passage only. Never capture
// the event: vertical scrolling, selection and pinch zoom belong to the OS.
type Point = { pageX: number; pageY: number };
export function studySwipe() {
  let start: { x: number; y: number; time: number } | undefined;
  return {
    start(point: Point | undefined) {
      start = point && { x: point.pageX, y: point.pageY, time: Date.now() };
    },
    move(point: Point | undefined) {
      if (!point || (start && Math.abs(point.pageY - start.y) > 30)) start = undefined;
    },
    end(point: Point | undefined) {
      const origin = start;
      start = undefined;
      if (!point || !origin || Date.now() - origin.time > 500) return 0;
      const dx = point.pageX - origin.x,
        dy = Math.abs(point.pageY - origin.y);
      return Math.abs(dx) >= 64 && dy <= 30 && Math.abs(dx) > dy * 3 ? (dx < 0 ? 1 : -1) : 0;
    },
  };
}
