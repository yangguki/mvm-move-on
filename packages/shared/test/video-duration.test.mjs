import assert from "node:assert/strict";
import test from "node:test";
import {
  clampVideoDurationSecFromMetadata,
  formatVideoDuration,
} from "../dist/video-duration.js";

test("formatVideoDuration", () => {
  assert.equal(formatVideoDuration(0), "-");
  assert.equal(formatVideoDuration(null), "-");
  assert.equal(formatVideoDuration(undefined), "-");
  assert.equal(formatVideoDuration(NaN), "-");
  assert.equal(formatVideoDuration(8), "0:08");
  assert.equal(formatVideoDuration(65), "1:05");
  assert.equal(formatVideoDuration(3600), "60:00");
});

test("clampVideoDurationSecFromMetadata", () => {
  assert.equal(clampVideoDurationSecFromMetadata(0), null);
  assert.equal(clampVideoDurationSecFromMetadata(8.4), 8);
  assert.equal(clampVideoDurationSecFromMetadata(3601), 3600);
  assert.equal(clampVideoDurationSecFromMetadata(0.4), 1);
});