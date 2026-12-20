// Positions are CSS pixels on the web and logical points in React Native.
// Once a finger leaves this radius the entire stroke belongs to scrolling,
// even if it returns to the same spot before release.
export class VerseTap {
  private origin: { x: number; y: number } | null = null;

  private lastScroll = -Infinity;
  private lastMotion = -Infinity;

  // One scroll event can be an instant jump to a reference. Consecutive
  // frames indicate motion, when touching the page should only stop it.
  scroll(now: number) {
    this.cancel();
    if (now - this.lastScroll < 90) this.lastMotion = now;
    this.lastScroll = now;
  }

  start(x: number, y: number, now = Infinity) {
    if (now - this.lastMotion < 90) {
      this.cancel();
      return;
    }
    this.origin = { x, y };
  }

  move(x: number, y: number) {
    const start = this.origin;
    if (start && Math.hypot(x - start.x, y - start.y) >= 8) this.cancel();
  }

  cancel() {
    this.origin = null;
  }

  finish(x: number, y: number) {
    this.move(x, y);
    const tapped = this.origin !== null;
    this.cancel();
    return tapped;
  }
}
