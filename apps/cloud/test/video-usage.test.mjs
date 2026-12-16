import assert from "node:assert/strict";
import test from "node:test";
import { findProgramsUsingVideo, itemsReferenceVideo, videoInUseMessage } from "../src/video-usage.ts";

const draftWith = (videoId) =>
  JSON.stringify({ items: [{ id: "g", type: "guide" }, { id: "grp", type: "group", steps: [{ id: "s", type: "exercise", videoId }] }] });
const snapshotWith = (videoId) => JSON.stringify({ items: [{ id: "e", type: "exercise", videoId }], skin: {} });

test("itemsReferenceVideo finds top-level and grouped steps", () => {
  assert.equal(itemsReferenceVideo(JSON.parse(draftWith("v1")).items, "v1"), true);
  assert.equal(itemsReferenceVideo(JSON.parse(snapshotWith("v1")).items, "v1"), true);
  assert.equal(itemsReferenceVideo(JSON.parse(snapshotWith("v2")).items, "v1"), false);
  assert.equal(itemsReferenceVideo(undefined, "v1"), false);
});

test("findProgramsUsingVideo covers draft, published snapshot, and ignores others", () => {
  const programs = [
    { id: "p1", name: "QA-TEST-draft", draft: draftWith("v1") },
    { id: "p2", name: "QA-TEST-published", draft: JSON.stringify({ items: [] }) },
    { id: "p3", name: "QA-TEST-other", draft: draftWith("v9") },
    { id: "p4", name: "QA-TEST-bad-json", draft: "{not json" },
  ];
  const published = [
    { program_id: "p2", snapshot: snapshotWith("v1") },
    { program_id: "p3", snapshot: snapshotWith("v9") },
  ];
  const usages = findProgramsUsingVideo("v1", programs, published);
  assert.deepEqual(
    usages.map((u) => [u.name, u.inDraft, u.inPublished]),
    [
      ["QA-TEST-draft", true, false],
      ["QA-TEST-published", false, true],
    ],
  );
  assert.deepEqual(findProgramsUsingVideo("zzz", programs, published), []);
});

test("videoInUseMessage names programs", () => {
  const msg = videoInUseMessage([
    { programId: "p1", name: "A", inDraft: true, inPublished: false },
    { programId: "p2", name: "B", inDraft: false, inPublished: true },
  ]);
  assert.match(msg, /A\(작업 중\)/);
  assert.match(msg, /B\(발행됨\)/);
});

test("itemsReferenceVideo finds split-screen slot videos (slotVideoIds)", () => {
  const items = [{ id: "s", type: "exercise", videoId: "v1", slotVideoIds: ["v1", "v2", "v3"] }];
  assert.equal(itemsReferenceVideo(items, "v3"), true);
  assert.equal(itemsReferenceVideo(items, "v4"), false);
});
