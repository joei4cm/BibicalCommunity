import assert from "node:assert/strict";
import { test } from "node:test";
import { VerseTap } from "./verse-tap.js";

test("a small finger tremor is allowed and release consumes the tap", () => {
  const tap = new VerseTap();
  tap.start(50, 50);
  tap.move(54, 47);
  assert.equal(tap.finish(52, 51), true);
  assert.equal(tap.finish(52, 51), false);
});

test("a drag, return to origin or cancellation cannot become a tap", () => {
  const tap = new VerseTap();
  tap.start(20, 20);
  assert.equal(tap.finish(20, 28), false);
  tap.start(20, 20);
  tap.move(14, 26);
  assert.equal(tap.finish(20, 20), false);
  tap.start(20, 20);
  tap.cancel();
  assert.equal(tap.finish(20, 20), false);
  tap.start(20, 20);
  assert.equal(tap.finish(20, 20), true);
});

test("distinguish an instant jump from stopping continuous scroll", () => {
  const tap = new VerseTap();
  tap.scroll(100);
  tap.start(10, 10, 115);
  assert.equal(tap.finish(10, 10), true);
  tap.start(20, 20, 240);
  tap.scroll(250);
  assert.equal(tap.finish(20, 20), false);
  tap.scroll(270);
  tap.start(20, 20, 285);
  assert.equal(tap.finish(20, 20), false);
  tap.start(20, 20, 500);
  assert.equal(tap.finish(20, 20), true);
});
