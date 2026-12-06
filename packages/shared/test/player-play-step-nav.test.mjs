import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePlayStepNav } from "../dist/player-play-step-nav.js";

test("resolvePlayStepNav next within program", () => {
  assert.deepEqual(resolvePlayStepNav(0, 5, "next"), { kind: "goto", index: 1 });
  assert.deepEqual(resolvePlayStepNav(3, 5, "next"), { kind: "goto", index: 4 });
});

test("resolvePlayStepNav next on last item finishes", () => {
  assert.deepEqual(resolvePlayStepNav(4, 5, "next"), { kind: "done" });
});

test("resolvePlayStepNav prev within program", () => {
  assert.deepEqual(resolvePlayStepNav(2, 5, "prev"), { kind: "goto", index: 1 });
});

test("resolvePlayStepNav prev on first item restarts", () => {
  assert.deepEqual(resolvePlayStepNav(0, 5, "prev"), { kind: "restart" });
});

test("resolvePlayStepNav empty program", () => {
  assert.deepEqual(resolvePlayStepNav(0, 0, "next"), { kind: "done" });
});