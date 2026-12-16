import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHtmlSkinStepPreviewDocument,
  collectMissingPublishSlotVideos,
  collectVideoRefs,
  expand,
  htmlSkinScreenVideoSlots,
  missingPublishSlotVideosMessage,
  normalizeBuilderDirtySteps,
  parseHtmlSkinVideoSlots,
  stripStaleHtmlProgramVideoIds,
  validateProgram,
  collectMp4PreloadTargets,
} from "../dist/index.js";
import { htmlSkinSlotKey } from "../dist/html-skin/slot-overlay.js";

const SPLIT3 =
  '<div class="st"><div data-mvn-video="0" data-mvn-slot-label="01" style="left:60px"></div>' +
  '<div data-mvn-video="1" data-mvn-slot-label="02"></div><div data-mvn-video="2" data-mvn-slot-label="03"></div></div>';
const PREVIEW2 =
  '<div><div data-mvn-next-video="0" data-mvn-slot-label="BASIC"></div><div data-mvn-next-video="1" data-mvn-slot-label="LEVEL UP"></div></div>';
const SINGLE = '<div><div data-mvn-video class="slot"></div><div data-mvn-next-video></div></div>';

const V = (id, url = `/v/${id}.mp4`) => ({ id, name: id, url, durationSec: 5, thumbnailUrl: "", width: 1920, height: 1080 });

function program(items, screens) {
  return {
    id: "p",
    name: "QA",
    status: "draft",
    draftUpdatedAt: "2026-12-16T00:00:00.000Z",
    publishedVersion: null,
    skin: { id: "space", kind: "html", options: { pointColor: "#fff", nextLeadSec: 10 }, screens },
    items,
  };
}

const screens = {
  ex3: { id: "ex3", title: "운동 3분할", html: SPLIT3, css: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, version: 1 },
  pv2: { id: "pv2", title: "미리보기 2분할", html: PREVIEW2, css: "", hasVideoSlot: false, hasNextVideoSlot: true, titleOnly: false, version: 1 },
  ex1: { id: "ex1", title: "운동", html: SINGLE, css: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, version: 1 },
};

describe("split slots: screen HTML parsing", () => {
  it("reads slot index + printed label; single slot stays index 0", () => {
    assert.deepEqual(parseHtmlSkinVideoSlots(SPLIT3), [
      { index: 0, label: "01" },
      { index: 1, label: "02" },
      { index: 2, label: "03" },
    ]);
    assert.deepEqual(parseHtmlSkinVideoSlots(PREVIEW2, "next").map((s) => s.label), ["BASIC", "LEVEL UP"]);
    assert.deepEqual(parseHtmlSkinVideoSlots(SINGLE), [{ index: 0, label: "01" }]);
    assert.deepEqual(parseHtmlSkinVideoSlots(SINGLE, "next"), [{ index: 0, label: "01" }]);
    // data-mvn-next-video 는 main 슬롯으로 세지 않음
    assert.equal(parseHtmlSkinVideoSlots(PREVIEW2, "main").length, 0);
    assert.equal(htmlSkinScreenVideoSlots(screens.ex1).length, 0);
    assert.equal(htmlSkinScreenVideoSlots(screens.ex3).length, 3);
  });
  it("slot rect key keeps the legacy main/next key for slot 0", () => {
    assert.equal(htmlSkinSlotKey("main", undefined), "main");
    assert.equal(htmlSkinSlotKey("main", 0), "main");
    assert.equal(htmlSkinSlotKey("next", 2), "next:2");
    assert.equal(htmlSkinSlotKey("main", "1"), "main");
  });
});

describe("split slots: program JSON compatibility", () => {
  it("old programs (no slotVideoIds) validate and expand exactly as before", () => {
    const items = [{ id: "s1", type: "exercise", durationSec: 10, videoId: "a", screenId: "ex1" }];
    const checked = validateProgram(program(items, screens));
    assert.equal("slotVideoIds" in checked.items[0], false);
    const play = expand(checked, { a: V("a") });
    assert.equal("slotVideos" in play[0], false);
    assert.equal(play[0].video.id, "a");
  });
  it("slotVideoIds[0] always mirrors videoId; empty slots kept as \"\"", () => {
    const items = [{ id: "s1", type: "exercise", durationSec: 10, videoId: "a", slotVideoIds: ["zzz", "b", null], screenId: "ex3" }];
    const checked = validateProgram(program(items, screens));
    assert.deepEqual(checked.items[0].slotVideoIds, ["a", "b", ""]);
    assert.equal(checked.items[0].videoId, "a");
    assert.throws(() => validateProgram(program([{ ...items[0], slotVideoIds: "a" }], screens)), /slotVideoIds/);
  });
  it("expand gives per-slot videos to the step and to the previous step's NEXT", () => {
    const items = [
      { id: "p", type: "rest", durationSec: 10, screenId: "pv2" },
      { id: "s1", type: "exercise", durationSec: 10, videoId: "a", slotVideoIds: ["a", "b", "c"], screenId: "ex3" },
    ];
    const videos = { a: V("a"), b: V("b"), c: V("c") };
    const play = expand(validateProgram(program(items, screens)), videos);
    assert.deepEqual(play[1].slotVideos.map((v) => v.id), ["a", "b", "c"]);
    assert.deepEqual(play[0].next.slotVideos.map((v) => v.id), ["a", "b", "c"]);
    assert.equal(play[0].next.video.id, "a");
    assert.deepEqual(collectMp4PreloadTargets(play).map((t) => t.id), ["a", "b", "c"]);
    assert.deepEqual(collectVideoRefs(items).map((r) => r.videoId), ["a", "b", "c"]);
  });
  it("strips slotVideoIds when the step's screen is single-slot or has no video slot", () => {
    const refs = [
      { id: "ex1", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, videoSlotCount: 1 },
      { id: "pv2", hasVideoSlot: false, hasNextVideoSlot: true, titleOnly: false, videoSlotCount: 0 },
      { id: "ex3", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, videoSlotCount: 3 },
    ];
    const out = stripStaleHtmlProgramVideoIds(
      [
        { id: "1", type: "exercise", durationSec: 5, videoId: "a", slotVideoIds: ["a", "b"], screenId: "ex1" },
        { id: "2", type: "rest", durationSec: 5, videoId: "a", slotVideoIds: ["a", "b"], screenId: "pv2" },
        { id: "3", type: "exercise", durationSec: 5, videoId: "a", slotVideoIds: ["a", "b", "c"], screenId: "ex3" },
      ],
      refs,
    );
    assert.deepEqual(out[0], { id: "1", type: "exercise", durationSec: 5, videoId: "a", screenId: "ex1" });
    assert.deepEqual(out[1], { id: "2", type: "rest", durationSec: 5, screenId: "pv2" });
    assert.deepEqual(out[2].slotVideoIds, ["a", "b", "c"]);
  });
  it("builder dirty key unchanged for steps without extra slot videos", () => {
    const base = { kind: "exercise", label: "x", subtitle: null, seconds: 5, videoId: "a", screenId: "ex1", groupKey: null, groupLabel: null, groupRepeat: null };
    assert.deepEqual(normalizeBuilderDirtySteps([base]), normalizeBuilderDirtySteps([{ ...base, slotVideoIds: [null, null] }]));
    assert.deepEqual(normalizeBuilderDirtySteps([{ ...base, slotVideoIds: ["a", "b"] }])[0].slotVideoIds, [null, "b"]);
  });
});

describe("split slots: publish blocking", () => {
  const refs = Object.values(screens).map((s) => ({ id: s.id, hasVideoSlot: s.hasVideoSlot, videoSlots: htmlSkinScreenVideoSlots(s) }));
  it("blocks when any slot of a split screen is empty (labels in message)", () => {
    const items = [
      { id: "1", type: "exercise", durationSec: 5, videoId: "a", screenId: "ex1" },
      { id: "2", type: "exercise", durationSec: 5, videoId: "a", slotVideoIds: ["a", "", ""], screenId: "ex3", label: "3분할" },
    ];
    const missing = collectMissingPublishSlotVideos(items, { skinKind: "html", screens: refs });
    assert.deepEqual(missing, [{ stepNumber: 2, label: "3분할", slotLabels: ["02", "03"] }]);
    assert.match(missingPublishSlotVideosMessage(missing), /2단계 "3분할"\(02·03\)/);
  });
  it("passes when all slots filled; ignores single-slot screens and tokens skins", () => {
    const items = [{ id: "2", type: "exercise", durationSec: 5, videoId: "a", slotVideoIds: ["a", "b", "c"], screenId: "ex3" }];
    assert.deepEqual(collectMissingPublishSlotVideos(items, { skinKind: "html", screens: refs }), []);
    assert.deepEqual(collectMissingPublishSlotVideos([{ ...items[0], slotVideoIds: undefined }], { skinKind: "tokens", screens: refs }), []);
    assert.equal(missingPublishSlotVideosMessage([]), null);
  });
});

describe("split slots: builder preview", () => {
  it("injects one video per slot on split screens; single-slot screens unchanged", () => {
    const base = { tokens: {}, baseHref: "/" };
    const doc = buildHtmlSkinStepPreviewDocument({
      ...base,
      screens,
      screenId: "ex3",
      videoUrl: "/a.mp4",
      slotVideoUrls: [null, "/b.mp4", "/c.mp4"],
    });
    assert.equal((doc.match(/<video /g) ?? []).length, 3);
    assert.ok(doc.indexOf("/a.mp4") < doc.indexOf("/b.mp4") && doc.indexOf("/b.mp4") < doc.indexOf("/c.mp4"));
    const pv = buildHtmlSkinStepPreviewDocument({ ...base, screens, screenId: "pv2", nextVideoUrl: "/a.mp4", nextSlotVideoUrls: ["/a.mp4", "/b.mp4"] });
    assert.equal((pv.match(/<video /g) ?? []).length, 2);
    const single = buildHtmlSkinStepPreviewDocument({ ...base, screens, screenId: "ex1", videoUrl: "/a.mp4" });
    const singleWithSlots = buildHtmlSkinStepPreviewDocument({ ...base, screens, screenId: "ex1", videoUrl: "/a.mp4", slotVideoUrls: ["/a.mp4", "/b.mp4"] });
    assert.equal(single, singleWithSlots);
  });
});
