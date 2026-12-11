import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveLegacyNextVideoUrl } from "../dist/legacy-next-video.js";

const mk = (label, video, afterRest = false) => ({ next: { label, video, afterRest } });

describe("resolveLegacyNextVideoUrl", () => {
  const items = [
    mk("스쿼트", { id: "a", url: "https://r2.example/a.mp4", thumbnailUrl: "" }),
    mk("런지", { id: "b", url: "https://r2.example/b.mp4", thumbnailUrl: "https://x/b.jpg" }),
    mk("푸시업", { id: "c", url: "https://youtu.be/dQw4w9WgXcQ", thumbnailUrl: "" }),
    mk("플랭크", { id: "d", url: "https://r2.example/d.mp4", thumbnailUrl: "" }, true),
    { next: undefined },
  ];
  it("returns the mp4 url when thumbnail is empty", () => {
    assert.equal(resolveLegacyNextVideoUrl(items, "스쿼트"), "https://r2.example/a.mp4");
  });
  it("keeps the image path when a thumbnail exists", () => {
    assert.equal(resolveLegacyNextVideoUrl(items, "런지"), null);
  });
  it("skips YouTube and unknown labels", () => {
    assert.equal(resolveLegacyNextVideoUrl(items, "푸시업"), null);
    assert.equal(resolveLegacyNextVideoUrl(items, "없음"), null);
    assert.equal(resolveLegacyNextVideoUrl(items, ""), null);
    assert.equal(resolveLegacyNextVideoUrl(undefined, "스쿼트"), null);
  });
  it("matches afterRest when given", () => {
    assert.equal(resolveLegacyNextVideoUrl(items, "플랭크", true), "https://r2.example/d.mp4");
    assert.equal(resolveLegacyNextVideoUrl(items, "플랭크", false), null);
  });
});
