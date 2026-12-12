import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

// --- 최소 DOM 대역 ---
const created = []; // { url, el }
function makeEl(src = "") {
  const listeners = {};
  const el = {
    src,
    loop: false,
    preload: "",
    volume: 1,
    currentTime: 0,
    dataset: {},
    style: {},
    plays: [],
    addEventListener(type, fn) {
      (listeners[type] ??= []).push(fn);
    },
    fire(type) {
      (listeners[type] ?? []).forEach((fn) => fn());
    },
    play() {
      el.plays.push(el.src);
      return Promise.resolve();
    },
    pause() {},
    load() {},
    removeAttribute() {},
    remove() {},
  };
  created.push(el);
  return el;
}
globalThis.window = { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
globalThis.document = {
  body: { appendChild() {} },
  createElement: () => makeEl(),
};
globalThis.Audio = function Audio(url) {
  return makeEl(url);
};

const { PlaybackAudio } = await import("../src/playback-audio.ts");

const ref = (id, url) => ({ id, name: id, url, durationSec: 1 });
const BASE = "/player/";
const D = (n) => `/player/audio/countdown/${n}.mp3`;
const DBGM = "/player/audio/default-bgm.mp3";
const cue = (url) => created.filter((e) => e.src === url);
const bgmEl = () => created.find((e) => e.dataset?.mvnBgm === "1");
const played = (url) => created.reduce((n, e) => n + e.plays.filter((u) => u === url).length, 0);

beforeEach(() => {
  created.length = 0;
});

describe("PlaybackAudio", () => {
  it("default audio when skin has neither music nor voicePack", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({});
    assert.equal(bgmEl().src, DBGM);
    assert.equal(bgmEl().loop, true);
    assert.equal(bgmEl().volume, 0.35);
    a.countdown("s", 5);
    a.go();
    assert.equal(played(D(5)), 1);
    assert.equal(played(D("go")), 1);
  });

  it("custom music is played looping at 0.35", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({ music: ref("m", "https://cdn/m.mp3") });
    assert.equal(bgmEl().src, "https://cdn/m.mp3");
    assert.equal(bgmEl().loop, true);
    assert.equal(bgmEl().volume, 0.35);
    assert.equal(played("https://cdn/m.mp3"), 1);
  });

  it("custom music error falls back to default bgm once", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({ music: ref("m", "https://cdn/missing.mp3") });
    const el = bgmEl();
    el.fire("error");
    assert.equal(el.src, DBGM);
    el.fire("error"); // 기본 음악도 실패해도 다시 바꾸지 않음
    assert.equal(el.src, DBGM);
    // 같은 음악으로 begin 을 다시 불러도 요소를 새로 만들지 않음
    a.begin({ music: ref("m", "https://cdn/missing.mp3") });
    assert.equal(created.filter((e) => e.dataset?.mvnBgm === "1").length, 1);
  });

  it("partial pack: set cues use pack urls, missing numbers use default voice, go from pack", () => {
    const skin = {
      voicePack: {
        id: "v",
        name: "v",
        cues: { countdown5: ref("c5", "https://cdn/c5.mp3"), countdown3: ref("c3", "https://cdn/c3.mp3"), go: ref("g", "https://cdn/go.mp3") },
      },
    };
    const a = new PlaybackAudio(BASE);
    a.begin(skin);
    for (const n of [5, 4, 3, 2, 1]) a.countdown("s", n);
    a.go();
    assert.equal(played("https://cdn/c5.mp3"), 1);
    assert.equal(played(D(4)), 1);
    assert.equal(played("https://cdn/c3.mp3"), 1);
    assert.equal(played(D(2)), 1);
    assert.equal(played(D(1)), 1);
    assert.equal(played("https://cdn/go.mp3"), 1);
    assert.equal(played(D("go")), 0);
  });

  it("pack without go uses the default go", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({ voicePack: { id: "v", name: "v", cues: { countdown5: ref("c5", "https://cdn/c5.mp3") } } });
    a.go();
    assert.equal(played(D("go")), 1);
  });

  it("failed custom cue falls back to that number's default, now and next time", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({ voicePack: { id: "v", name: "v", cues: { countdown5: ref("c5", "https://cdn/bad5.mp3"), go: ref("g", "https://cdn/badgo.mp3") } } });
    // 미리 불러오기 단계에서 실패
    cue("https://cdn/bad5.mp3")[0].fire("error");
    cue("https://cdn/badgo.mp3")[0].fire("error");
    a.countdown("s", 5);
    a.go();
    assert.equal(played("https://cdn/bad5.mp3"), 0);
    assert.equal(played(D(5)), 1);
    assert.equal(played(D("go")), 1);
    a.countdown("t", 5);
    assert.equal(played(D(5)), 2);
  });

  it("cue that fails while being played is replaced by the default immediately", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({ voicePack: { id: "v", name: "v", cues: { countdown2: ref("c2", "https://cdn/bad2.mp3") } } });
    a.countdown("s", 2);
    cue("https://cdn/bad2.mp3")[0].fire("error");
    assert.equal(played(D(2)), 1);
  });

  it("paused or stopped audio plays nothing", () => {
    const a = new PlaybackAudio(BASE);
    a.begin({});
    a.setPaused(true);
    a.countdown("s", 3);
    a.go();
    assert.equal(played(D(3)), 0);
    assert.equal(played(D("go")), 0);
  });
});
