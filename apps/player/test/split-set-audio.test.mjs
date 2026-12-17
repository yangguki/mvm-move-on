import assert from "node:assert/strict";
import { describe, it } from "node:test";

// 최소 DOM 대역 (재생 요청 기록)
const plays = [];
function makeEl(src = "") {
  const el = {
    src, loop: false, preload: "", volume: 1, currentTime: 0, dataset: {}, style: {},
    addEventListener() {}, play() { plays.push(el.src); return Promise.resolve(); },
    pause() {}, load() {}, removeAttribute() {}, remove() {},
  };
  return el;
}
globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
globalThis.document = { body: { appendChild() {} }, createElement: () => makeEl() };
globalThis.Audio = function Audio(url) { return makeEl(url); };

const { PlaybackAudio } = await import("../src/playback-audio.ts");
const { stepStartGoTag, tickAudioCues } = await import("../src/split-set-audio.ts");


describe("split set audio (player)", () => {
  it("3-split 12/10/10: GO at 0/12/22 and 5→1 per slot through PlaybackAudio", () => {
    const audio = new PlaybackAudio("/player/");
    audio.begin({});
    const item = { type: "exercise", durationSec: 32, slotDurationsSec: [12, 10, 10] };
    globalThis.__MVN_AUDIO_TRACE__ = [];
    assert.equal(stepStartGoTag(item), "slot0");
    audio.go("slot0");
    const startTrace = globalThis.__MVN_AUDIO_TRACE__.splice(0);
    assert.deepEqual(startTrace.map((e) => e.cue), ["go"]);
    const seq = [];
    for (let left = 32; left >= 1; left -= 1) {
      const cue = tickAudioCues(item, left, 7);
      if (left < 32 && cue.go) audio.go(cue.go);
      if (cue.countdown) audio.countdown(cue.countdown.key, cue.countdown.left);
      // 재시작/재개로 같은 틱을 다시 불러도 중복 재생 없음
      if (cue.countdown) audio.countdown(cue.countdown.key, cue.countdown.left);
      for (const e of globalThis.__MVN_AUDIO_TRACE__.splice(0)) seq.push(`${32 - left}:${e.cue}`);
    }
    assert.deepEqual(seq, [
      "7:5", "8:4", "9:3", "10:2", "11:1",
      "12:go", "17:5", "18:4", "19:3", "20:2", "21:1",
      "22:go", "27:5", "28:4", "29:3", "30:2", "31:1",
    ]);
    // 실제 재생 요청: GO 3회 + 숫자 15회 (기본 음성 파일)
    assert.equal(plays.filter((u) => u.endsWith("/go.mp3")).length, 3);
    assert.equal(plays.filter((u) => /countdown\/[1-5]\.mp3$/.test(u)).length, 15);
    audio.stop();
  });
  it("2-split 20/30 and non-split steps keep their rules; rest steps silent", () => {
    const split2 = { type: "exercise", durationSec: 50, slotDurationsSec: [20, 30] };
    const gos = [];
    for (let left = 50; left >= 1; left -= 1) {
      const c = tickAudioCues(split2, left, 1);
      if (c.go) gos.push([50 - left, c.go]);
    }
    assert.deepEqual(gos, [[20, "slot1"]]);
    assert.deepEqual(tickAudioCues(split2, 40, 1).countdown, null);
    assert.deepEqual(tickAudioCues(split2, 35, 1).countdown, { key: "1:slot0", left: 5 });
    // 1분할/이전 프로그램: 단계 남은 5→1, 키는 기존과 동일
    const single = { type: "exercise", durationSec: 20 };
    assert.equal(stepStartGoTag(single), "step");
    assert.deepEqual(tickAudioCues(single, 3, 9), { go: null, countdown: { key: "9", left: 3 }, slot: 0 });
    assert.equal(tickAudioCues(single, 6, 9).countdown, null);
    assert.equal(stepStartGoTag({ type: "exercise", durationSec: 5 }), null);
    assert.equal(stepStartGoTag({ type: "exercise", durationSec: 30, slotDurationsSec: [5, 25] }), null);
    assert.equal(stepStartGoTag({ type: "rest", durationSec: 30 }), null);
    assert.deepEqual(tickAudioCues({ type: "rest", durationSec: 30, slotDurationsSec: [15, 15] }, 15, 1), { go: null, countdown: null, slot: 0 });
  });
});
