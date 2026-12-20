// Positions are CSS pixels on the web and logical points in React Native.
// Once a finger leaves this radius the entire stroke belongs to scrolling,
// even if it returns to the same spot before release.
export class VerseTap {
  private origin: { x: number; y: number } | null = null;

  start(x: number, y: number) {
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
