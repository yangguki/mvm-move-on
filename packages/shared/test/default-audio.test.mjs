import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countdownCueKey,
  defaultBgmUrl,
  defaultCountdownUrl,
  pickDefaultAudioExt,
  resolveBgmUrl,
  resolveCountdownCueUrl,
  resolveGoCueUrl,
  shouldPlayCountdownForStep,
} from "../dist/default-audio.js";

describe("default audio", () => {
  it("picks mp3 first, ogg when mp3 is unsupported", () => {
    assert.equal(pickDefaultAudioExt(() => true), "mp3");
    assert.equal(pickDefaultAudioExt((m) => m.startsWith("audio/ogg")), "ogg");
    assert.equal(pickDefaultAudioExt(() => false), "mp3");
  });

  it("builds urls against base (root and /player/)", () => {
    assert.equal(defaultBgmUrl("/", "mp3"), "/audio/default-bgm.mp3");
    assert.equal(defaultBgmUrl("/player/", "ogg"), "/player/audio/default-bgm.ogg");
    assert.equal(defaultBgmUrl("/player", "ogg"), "/player/audio/default-bgm.ogg");
    assert.equal(defaultCountdownUrl("/player/", "go", "mp3"), "/player/audio/countdown/go.mp3");
  });

  it("falls back to default bgm when music is missing, explicit music wins", () => {
    assert.equal(resolveBgmUrl(undefined, "/player/", "mp3"), "/player/audio/default-bgm.mp3");
    assert.equal(resolveBgmUrl({}, "/", "ogg"), "/audio/default-bgm.ogg");
    assert.equal(resolveBgmUrl({ music: { id: "m", name: "m", url: "/x/song.mp3", durationSec: 1 } }, "/", "mp3"), "/x/song.mp3");
  });

  it("maps countdown 5..1 only", () => {
    assert.equal(countdownCueKey(5), "countdown5");
    assert.equal(countdownCueKey(1), "countdown1");
    assert.equal(countdownCueKey(0), null);
    assert.equal(countdownCueKey(6), null);
    assert.equal(resolveCountdownCueUrl(undefined, 6, "/", "mp3"), null);
    assert.equal(resolveCountdownCueUrl(undefined, 3, "/player/", "mp3"), "/player/audio/countdown/3.mp3");
  });

  it("voice pack cues win; missing cue falls back to default; go only without pack", () => {
    const pack = {
      id: "v",
      name: "v",
      cues: { countdown3: { id: "c", name: "c", url: "/v/3.mp3", durationSec: 1 } },
    };
    assert.equal(resolveCountdownCueUrl({ voicePack: pack }, 3, "/", "mp3"), "/v/3.mp3");
    assert.equal(resolveCountdownCueUrl({ voicePack: pack }, 2, "/", "mp3"), "/audio/countdown/2.mp3");
    assert.equal(resolveGoCueUrl({ voicePack: pack }, "/", "mp3"), null);
    assert.equal(resolveGoCueUrl(undefined, "/player/", "ogg"), "/player/audio/countdown/go.ogg");
  });

  it("default countdown voice only on exercise steps", () => {
    assert.equal(shouldPlayCountdownForStep(undefined, "exercise"), true);
    assert.equal(shouldPlayCountdownForStep({}, "exercise"), true);
    assert.equal(shouldPlayCountdownForStep(undefined, "rest"), false);
    assert.equal(shouldPlayCountdownForStep(undefined, "guide"), false);
    assert.equal(shouldPlayCountdownForStep({}, undefined), false);
  });

  it("voice pack countdown is also exercise-only", () => {
    const voicePack = { id: "v", name: "v", cues: {} };
    assert.equal(shouldPlayCountdownForStep({ voicePack }, "exercise"), true);
    assert.equal(shouldPlayCountdownForStep({ voicePack }, "rest"), false);
    assert.equal(shouldPlayCountdownForStep({ voicePack }, "guide"), false);
    assert.equal(shouldPlayCountdownForStep({ voicePack }, undefined), false);
  });
});
