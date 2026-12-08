import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseStepSecondsInput,
  resolveVideoStepTiming,
  resolveVideoStepTimingOnScreenChange,
  timingPatchResetToVideoLength,
  timingPatchWhenRepeatChanged,
  timingPatchWhenSecondsTyped,
  timingPatchWhenVideoChanged,
  STEP_DURATION_SEC_MAX,
} from "../dist/step-duration.js";
import { expand, validateProgram } from "../dist/index.js";

const defaultTiming = { repeatCount: 1, durationSec: 10 };

describe("manual step seconds", () => {
  it("parses typed input: blank/NaN -> null, else clamped 1..max integer", () => {
    assert.equal(parseStepSecondsInput(""), null);
    assert.equal(parseStepSecondsInput("  "), null);
    assert.equal(parseStepSecondsInput("abc"), null);
    assert.equal(parseStepSecondsInput("45"), 45);
    assert.equal(parseStepSecondsInput(" 45 "), 45);
    assert.equal(parseStepSecondsInput("0"), 1);
    assert.equal(parseStepSecondsInput("12.9"), 12);
    assert.equal(parseStepSecondsInput("99999"), STEP_DURATION_SEC_MAX);
  });

  it("typing seconds marks manual and edited", () => {
    assert.deepEqual(timingPatchWhenSecondsTyped(45), { seconds: 45, durationManual: true, durationUserEdited: true });
    assert.equal(timingPatchWhenSecondsTyped(0).seconds, 1);
  });

  it("repeat change keeps manual seconds, otherwise video length x repeat", () => {
    assert.deepEqual(timingPatchWhenRepeatChanged({ repeatCount: 3, durationManual: true, videoDurationSec: 10 }), {
      repeatCount: 3,
      durationUserEdited: true,
    });
    assert.deepEqual(timingPatchWhenRepeatChanged({ repeatCount: 3, videoDurationSec: 10 }), {
      repeatCount: 3,
      durationUserEdited: true,
      seconds: 30,
    });
  });

  it("video change keeps manual seconds untouched", () => {
    assert.deepEqual(
      timingPatchWhenVideoChanged({ durationManual: true, durationUserEdited: true, currentRepeatCount: 2, videoDurationSec: 7, defaultTiming }),
      {},
    );
  });

  it("video change after only repeat edit keeps repeat and recomputes seconds", () => {
    assert.deepEqual(
      timingPatchWhenVideoChanged({ durationUserEdited: true, currentRepeatCount: 3, videoDurationSec: 7, defaultTiming }),
      { repeatCount: 3, seconds: 21 },
    );
  });

  it("video change with no edits fills defaults and clears flags", () => {
    assert.deepEqual(timingPatchWhenVideoChanged({ videoDurationSec: 10, defaultTiming }), {
      seconds: 10,
      repeatCount: 1,
      durationUserEdited: false,
      durationManual: false,
    });
  });

  it("reset to video length uses current repeat and clears manual", () => {
    assert.deepEqual(timingPatchResetToVideoLength({ repeatCount: 3, durationSec: 100, videoDurationSec: 10 }), {
      seconds: 30,
      repeatCount: 3,
      durationManual: false,
    });
    // repeat unknown -> inferred from seconds
    assert.deepEqual(timingPatchResetToVideoLength({ durationSec: 20, videoDurationSec: 10 }), {
      seconds: 20,
      repeatCount: 2,
      durationManual: false,
    });
  });

  it("resolveVideoStepTiming honors manual seconds (longer or shorter than the video)", () => {
    const base = { repeatCount: 1, videoDurationSec: 10, hasVideoSlot: true };
    assert.equal(resolveVideoStepTiming({ ...base, durationSec: 45 }).durationSec, 10, "without flag: recomputed");
    assert.equal(resolveVideoStepTiming({ ...base, durationSec: 45, durationManual: true }).durationSec, 45, "longer -> loop");
    assert.equal(resolveVideoStepTiming({ ...base, durationSec: 4, durationManual: true }).durationSec, 4, "shorter -> cut");
  });

  it("auto-assign screen keeps manual seconds", () => {
    const timing = resolveVideoStepTimingOnScreenChange({
      reason: "auto_assign_screen",
      currentDurationSec: 45,
      currentRepeatCount: 1,
      durationUserEdited: true,
      durationManual: true,
      screenDefaultDurationSec: 20,
      hasVideoSlot: true,
      videoDurationSec: 10,
    });
    assert.equal(timing.durationSec, 45);
    // user picking another screen still resets to that screen's default
    const picked = resolveVideoStepTimingOnScreenChange({
      reason: "user_picked_screen",
      currentDurationSec: 45,
      durationManual: true,
      screenDefaultDurationSec: 20,
      hasVideoSlot: true,
      videoDurationSec: 10,
    });
    assert.equal(picked.durationSec, 20);
  });
});

const program = (step) => ({
  id: "p",
  name: "p",
  status: "draft",
  draftUpdatedAt: "2026-12-01T00:00:00.000Z",
  publishedVersion: null,
  skin: { id: "neon-arcade", options: { pointColor: "#C8F31D", nextLeadSec: 10 } },
  items: [step],
});
const video = { id: "v1", name: "v", url: "u.mp4", durationSec: 10, thumbnailUrl: "t", width: 1, height: 1 };

describe("expand + validate with durationManual", () => {
  it("expand uses manual seconds for video steps; recomputes without the flag", () => {
    const manual = expand(program({ id: "s", type: "exercise", durationSec: 45, repeatCount: 1, videoId: "v1", durationManual: true }), [video]);
    assert.equal(manual[0].durationSec, 45);
    const short = expand(program({ id: "s", type: "exercise", durationSec: 4, repeatCount: 1, videoId: "v1", durationManual: true }), [video]);
    assert.equal(short[0].durationSec, 4);
    const auto = expand(program({ id: "s", type: "exercise", durationSec: 45, repeatCount: 1, videoId: "v1" }), [video]);
    assert.equal(auto[0].durationSec, 10);
  });

  it("validateProgram keeps durationManual=true, drops false, rejects non-boolean", () => {
    const withFlag = validateProgram(program({ id: "s", type: "exercise", durationSec: 45, videoId: "v1", durationManual: true }));
    assert.equal(withFlag.items[0].durationManual, true);
    const falseFlag = validateProgram(program({ id: "s", type: "exercise", durationSec: 45, videoId: "v1", durationManual: false }));
    assert.equal("durationManual" in falseFlag.items[0], false);
    assert.throws(() => validateProgram(program({ id: "s", type: "exercise", durationSec: 45, durationManual: "yes" })));
  });
});
