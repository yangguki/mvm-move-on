import assert from "node:assert/strict";
import test from "node:test";
import {
  displayNameFromR2ObjectKey,
  filterUnregisteredR2BucketItems,
  registeredVideoForR2BucketItem,
} from "../src/r2-bucket-picker.ts";

test("registeredVideoForR2BucketItem matches by registeredVideoId then url", () => {
  const videos = [
    { id: "v1", url: "https://cdn/a.mp4" },
    { id: "v2", url: "https://cdn/b.mp4" },
  ];
  assert.equal(
    registeredVideoForR2BucketItem({ key: "videos/x.mp4", url: "https://cdn/x.mp4", registeredVideoId: "v2" }, videos)?.id,
    "v2",
  );
  assert.equal(
    registeredVideoForR2BucketItem({ key: "videos/a.mp4", url: "https://cdn/a.mp4", registeredVideoId: null }, videos)?.id,
    "v1",
  );
  assert.equal(
    registeredVideoForR2BucketItem({ key: "videos/z.mp4", url: "https://cdn/z.mp4", registeredVideoId: null }, videos),
    undefined,
  );
});

test("filterUnregisteredR2BucketItems excludes registered rows", () => {
  const videos = [{ id: "v1", url: "https://cdn/a.mp4" }];
  const items = [
    { key: "videos/a.mp4", url: "https://cdn/a.mp4", registeredVideoId: null },
    { key: "videos/b.mp4", url: "https://cdn/b.mp4", registeredVideoId: null },
    { key: "videos/c.mp4", url: null, registeredVideoId: "v1" },
  ];
  const out = filterUnregisteredR2BucketItems(items, videos);
  assert.deepEqual(
    out.map((i) => i.key),
    ["videos/b.mp4"],
  );
});

test("displayNameFromR2ObjectKey strips videos/ prefix segment and timestamp", () => {
  assert.equal(displayNameFromR2ObjectKey("videos/12345-qa-test-foo.mp4"), "qa-test-foo");
});