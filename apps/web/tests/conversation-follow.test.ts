import assert from "node:assert/strict";
import test from "node:test";
import {
  followsAfterLayout,
  followsAfterScroll,
} from "../src/components/ai-elements/conversation/follow";

const THRESHOLD = 48;

test("reading back stops following, and only a scroll down into the threshold resumes it", () => {
  // Up and out of the threshold.
  assert.equal(
    followsAfterScroll(true, { top: 500, gap: 0 }, { top: 400, gap: 100 }, THRESHOLD),
    false,
  );
  // Down into it.
  assert.equal(
    followsAfterScroll(false, { top: 400, gap: 100 }, { top: 480, gap: 20 }, THRESHOLD),
    true,
  );
  // Down, still above it.
  assert.equal(
    followsAfterScroll(false, { top: 300, gap: 200 }, { top: 400, gap: 100 }, THRESHOLD),
    false,
  );
});

test("a scroll that is not moving down leaves following as it was, even at the end", () => {
  // A wheel turn up gliding through the threshold, after the wheel stopped following.
  assert.equal(
    followsAfterScroll(false, { top: 500, gap: 0 }, { top: 490, gap: 10 }, THRESHOLD),
    false,
  );
  // A trackpad stepping up a pixel.
  assert.equal(
    followsAfterScroll(false, { top: 500, gap: 0 }, { top: 499, gap: 1 }, THRESHOLD),
    false,
  );
  // A sub-pixel step up while following is noise.
  assert.equal(
    followsAfterScroll(true, { top: 500, gap: 60 }, { top: 499.5, gap: 60.5 }, THRESHOLD),
    true,
  );
  // No movement at all, as when content shrinks under the view.
  assert.equal(
    followsAfterScroll(false, { top: 500, gap: 0 }, { top: 500, gap: 0 }, THRESHOLD),
    false,
  );
});

test("a layout change that brings the end into the threshold resumes following", () => {
  // Content folds away under a view scrolled up.
  assert.equal(followsAfterLayout(false, 300, 20, THRESHOLD), true);
  // A streamed chunk below the view only widens the gap.
  assert.equal(followsAfterLayout(false, 20, 60, THRESHOLD), false);
  assert.equal(followsAfterLayout(false, 10, 30, THRESHOLD), false);
  // A change that leaves the end out of reach.
  assert.equal(followsAfterLayout(false, 300, 100, THRESHOLD), false);
  // Following stays on whatever the layout does.
  assert.equal(followsAfterLayout(true, 0, 400, THRESHOLD), true);
});
