import assert from "node:assert/strict";
import test from "node:test";
import {
  parseReaderPattern,
  patternOpacity,
  PATTERN_WEIGHTS,
  PLAIN_PAGE,
  READER_PATTERNS,
} from "./reader-pattern.js";

test("paper starts plain and rejects corrupt, obsolete or external pattern settings", () => {
  for (const value of [
    null,
    "?",
    "null",
    "{}",
    '{"id":"linen","weight":1}',
    '{"id":"https://example.org","weight":"medium"}',
  ]) {
    assert.deepEqual(parseReaderPattern(value), PLAIN_PAGE);
  }
});

test("only bundled patterns round trip, with increasing ink strength and lighter nights", () => {
  for (const id of READER_PATTERNS) {
    let last = 0;
    for (const weight of PATTERN_WEIGHTS) {
      const pattern = { id, weight };
      assert.deepEqual(parseReaderPattern(JSON.stringify(pattern)), pattern);
      const day = patternOpacity(pattern, false);
      const night = patternOpacity(pattern, true);
      if (id === "none") {
        assert.equal(day, 0);
        assert.equal(night, 0);
      } else {
        assert.ok(day > last && day <= 0.15);
        assert.ok(night > 0 && night < day);
        last = day;
      }
    }
  }
});
