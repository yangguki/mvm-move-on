import assert from "node:assert/strict";
import test from "node:test";
import { decideListMode, initialFocusIndex, sameProgramList } from "../src/program-list.ts";

test("decideListMode: 0 guidance, 1 autoplay, 2+ list", () => {
  assert.equal(decideListMode(0), "guidance");
  assert.equal(decideListMode(1), "autoplay");
  assert.equal(decideListMode(2), "list");
});

test("initialFocusIndex prefers previous focus, then last played, then first", () => {
  const ids = ["a", "b", "c"];
  assert.equal(initialFocusIndex(ids, "b", "c"), 1);
  assert.equal(initialFocusIndex(ids, "x", "c"), 2);
  assert.equal(initialFocusIndex(ids, null, null), 0);
  assert.equal(initialFocusIndex(ids, "x", "y"), 0);
  assert.equal(initialFocusIndex([], null, null), -1);
});

test("sameProgramList compares order, name and version", () => {
  const a = [{ id: "a", name: "A", publishedVersion: 1 }, { id: "b", name: "B", publishedVersion: 1 }];
  assert.equal(sameProgramList(a, [...a]), true);
  assert.equal(sameProgramList(a, [a[1], a[0]]), false);
  assert.equal(sameProgramList(a, [a[0], { ...a[1], publishedVersion: 2 }]), false);
  assert.equal(sameProgramList(a, [a[0]]), false);
});
