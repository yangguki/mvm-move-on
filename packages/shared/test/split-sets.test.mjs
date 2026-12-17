import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  collectMissingPublishSlotVideos,
  expand,
  htmlSkinScreenVideoSlots,
  normalizeBuilderDirtySteps,
  resolveBuilderSlotTiming,
  resolveSplitSlotTick,
  splitSlotAudioTimeline,
  splitSlotTickCues,
  stepHasSlotTimings,
  stripStaleBuilderStepVideoIds,
  sumSlotDurationsSec,
  validateProgram,
} from "../dist/index.js";
import { normalizeHtmlSkinSlotBorderRadius, splitSlotHighlightStyle } from "../dist/html-skin/slot-overlay.js";

const SPLIT3 =
  '<div><div data-mvn-video="0" data-mvn-slot-label="01"></div><div data-mvn-video="1" data-mvn-slot-label="02"></div><div data-mvn-video="2" data-mvn-slot-label="03"></div></div>';
const SPLIT2 = '<div><div data-mvn-video="0" data-mvn-slot-label="BASIC"></div><div data-mvn-video="1" data-mvn-slot-label="LEVEL UP"></div></div>';
const SINGLE = '<div><div data-mvn-video class="slot"></div></div>';
const V = (id, durationSec = 4) => ({ id, name: id, url: `/v/${id}.mp4`, durationSec, thumbnailUrl: "", width: 1920, height: 1080 });
const screens = {
  ex3: { id: "ex3", title: "운동 3분할", html: SPLIT3, css: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, version: 1 },
  ex2: { id: "ex2", title: "운동 2분할", html: SPLIT2, css: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, version: 1 },
  ex1: { id: "ex1", title: "운동", html: SINGLE, css: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false, version: 1 },
};
const program = (items) => ({
  id: "p",
  name: "QA",
  status: "draft",
  draftUpdatedAt: "2026-12-17T00:00:00.000Z",
  publishedVersion: null,
  skin: { id: "space", kind: "html", options: { pointColor: "#c8f31d" }, screens },
  items,
});

describe("split sets: slot tick", () => {
  it("SET/remaining follow the active slot; last slot absorbs overflow", () => {
    const d = [12, 10, 10];
    assert.deepEqual(resolveSplitSlotTick(d, 32), { slot: 0, slotRemainingSec: 12, slotStarted: true });
    assert.deepEqual(resolveSplitSlotTick(d, 21), { slot: 0, slotRemainingSec: 1, slotStarted: false });
    assert.deepEqual(resolveSplitSlotTick(d, 20), { slot: 1, slotRemainingSec: 10, slotStarted: true });
    assert.deepEqual(resolveSplitSlotTick(d, 10), { slot: 2, slotRemainingSec: 10, slotStarted: true });
    assert.deepEqual(resolveSplitSlotTick(d, 1), { slot: 2, slotRemainingSec: 1, slotStarted: false });
    assert.equal(resolveSplitSlotTick(d, 0).slot, 2);
  });
  it("audio timeline: GO at each slot start (>5s), 5→1 at the end of every slot", () => {
    assert.deepEqual(splitSlotAudioTimeline([20, 30]), [
      { atSec: 0, cue: "go", slot: 0 },
      { atSec: 15, cue: "5", slot: 0 },
      { atSec: 16, cue: "4", slot: 0 },
      { atSec: 17, cue: "3", slot: 0 },
      { atSec: 18, cue: "2", slot: 0 },
      { atSec: 19, cue: "1", slot: 0 },
      { atSec: 20, cue: "go", slot: 1 },
      { atSec: 45, cue: "5", slot: 1 },
      { atSec: 46, cue: "4", slot: 1 },
      { atSec: 47, cue: "3", slot: 1 },
      { atSec: 48, cue: "2", slot: 1 },
      { atSec: 49, cue: "1", slot: 1 },
    ]);
    const three = splitSlotAudioTimeline([12, 10, 10]);
    assert.deepEqual(three.filter((c) => c.cue === "go").map((c) => [c.atSec, c.slot]), [[0, 0], [12, 1], [22, 2]]);
    assert.equal(three.filter((c) => c.cue === "5").length, 3);
    assert.deepEqual(three.filter((c) => c.slot === 2 && c.cue !== "go").map((c) => [c.atSec, c.cue]), [[27, "5"], [28, "4"], [29, "3"], [30, "2"], [31, "1"]]);
  });
  it("slot of 5s or less: no GO (countdown only), same as the step rule", () => {
    const cue = splitSlotTickCues([10, 5], 5);
    assert.deepEqual(cue, { go: false, countdown: 5, slot: 1 });
    assert.deepEqual(splitSlotTickCues([10, 10], 10), { go: true, countdown: null, slot: 1 });
  });
});

describe("split sets: program JSON", () => {
  const step = {
    id: "s",
    type: "exercise",
    durationSec: 30,
    durationManual: true,
    videoId: "a",
    slotVideoIds: ["a", "b", "c"],
    slotTimings: [{ repeatCount: 3, durationSec: 12 }, { durationSec: 10, durationManual: true }, { repeatCount: 2, durationSec: 8 }],
    screenId: "ex3",
  };
  it("validate keeps aligned slotTimings and drops mismatched ones (fallback = simultaneous)", () => {
    const ok = validateProgram(program([step])).items[0];
    assert.deepEqual(ok.slotTimings, [{ repeatCount: 3, durationSec: 12 }, { durationSec: 10, durationManual: true }, { repeatCount: 2, durationSec: 8 }]);
    assert.equal(stepHasSlotTimings(ok), true);
    const bad = validateProgram(program([{ ...step, slotTimings: step.slotTimings.slice(0, 2) }])).items[0];
    assert.equal("slotTimings" in bad, false);
    const noSlots = validateProgram(program([{ ...step, slotVideoIds: undefined, screenId: "ex1" }])).items[0];
    assert.equal("slotTimings" in noSlots, false);
    assert.throws(() => validateProgram(program([{ ...step, slotTimings: [{ durationSec: 0 }, { durationSec: 1 }, { durationSec: 1 }] }])), /slotTimings/);
  });
  it("expand: per-slot durations (video × repeat unless manual), step = sum", () => {
    const play = expand(validateProgram(program([step])), { a: V("a", 4), b: V("b", 3), c: V("c", 5) });
    assert.deepEqual(play[0].slotDurationsSec, [12, 10, 10]);
    assert.equal(play[0].durationSec, 32);
    assert.equal(sumSlotDurationsSec([3000, 3000]), 3600);
  });
  it("old split programs (slotVideoIds only) and 1-split steps keep the previous single timer", () => {
    const old = { id: "s", type: "exercise", durationSec: 20, videoId: "a", slotVideoIds: ["a", "b"], screenId: "ex2" };
    const play = expand(validateProgram(program([old, { id: "t", type: "exercise", durationSec: 8, videoId: "a", screenId: "ex1" }])), { a: V("a", 4), b: V("b", 4) });
    assert.equal("slotDurationsSec" in play[0], false);
    assert.equal(play[0].slotVideos.length, 2);
    assert.equal("slotDurationsSec" in play[1], false);
    assert.equal(play[1].durationSec, 8);
  });
  it("publish blocking for empty slots still applies with slotTimings", () => {
    const refs = Object.values(screens).map((s) => ({ id: s.id, hasVideoSlot: s.hasVideoSlot, videoSlots: htmlSkinScreenVideoSlots(s) }));
    const missing = collectMissingPublishSlotVideos([{ ...step, slotVideoIds: ["a", "", "c"], label: "3분할" }], { skinKind: "html", screens: refs });
    assert.deepEqual(missing, [{ stepNumber: 1, label: "3분할", slotLabels: ["02"] }]);
  });
});

describe("split sets: builder", () => {
  it("slot timing: video × repeat, manual override, unknown video length → seconds", () => {
    assert.deepEqual(resolveBuilderSlotTiming({ repeatCount: 3 }, 4, 30), { repeatCount: 3, durationSec: 12, durationManual: false });
    assert.deepEqual(resolveBuilderSlotTiming({ repeatCount: 3, seconds: 20, durationManual: true }, 4, 30), { repeatCount: 3, durationSec: 20, durationManual: true });
    assert.equal(resolveBuilderSlotTiming({ seconds: 12 }, 4, 30).repeatCount, 3);
    assert.equal(resolveBuilderSlotTiming(null, null, 25).durationSec, 25);
    assert.equal(resolveBuilderSlotTiming({ seconds: 9 }, 0, 25).durationSec, 9);
  });
  it("dirty key: slotTimings tracked only when set; dropped with stale slot videos", () => {
    const base = { kind: "exercise", label: "x", subtitle: null, seconds: 5, videoId: "a", screenId: "ex3", groupKey: null, groupLabel: null, groupRepeat: null, slotVideoIds: [null, "b", "c"] };
    assert.deepEqual(normalizeBuilderDirtySteps([base]), normalizeBuilderDirtySteps([{ ...base, slotTimings: [null, null, null] }]));
    assert.notDeepEqual(normalizeBuilderDirtySteps([base]), normalizeBuilderDirtySteps([{ ...base, slotTimings: [{ repeatCount: 2 }, null, null] }]));
    const stripped = stripStaleBuilderStepVideoIds([{ ...base, slotTimings: [{ repeatCount: 2 }, null, null], screenId: "pv" }], [{ id: "pv", hasVideoSlot: false }]);
    assert.equal("slotTimings" in stripped[0], false);
    assert.equal("slotVideoIds" in stripped[0], false);
  });
});

describe("split sets: TV highlight", () => {
  it("active slot glows in the point color, inactive slots are dimmed", () => {
    const on = splitSlotHighlightStyle(true, "#c8f31d");
    assert.equal(on.filter, "none");
    assert.match(on.boxShadow, /#c8f31d/);
    const off = splitSlotHighlightStyle(false, "#c8f31d");
    assert.match(off.filter, /brightness\(0\.42\)/);
    assert.equal(off.boxShadow, "none");
    assert.ok(Number(on.zIndex) > Number(off.zIndex));
  });
  it("border radius from the slot's computed style: px values only", () => {
    assert.equal(normalizeHtmlSkinSlotBorderRadius("24px"), "24px");
    assert.equal(normalizeHtmlSkinSlotBorderRadius("10px 20px"), "10px 20px");
    assert.equal(normalizeHtmlSkinSlotBorderRadius("url(x)"), "");
    assert.equal(normalizeHtmlSkinSlotBorderRadius(undefined), "");
  });
});
