import assert from "node:assert/strict";
import test from "node:test";
import {
  VIDEO_FOLDER_MAX_DEPTH,
  canCreateVideoFolderAt,
  hasSameVideoName,
  validateVideoFolderName,
  videoFolderDeleteBlockedMessage,
  videoFolderKeyPrefix,
  videoFolderKeySegment,
  videoFolderNameKey,
  videoFolderPathFromUrl,
} from "../dist/video-folders.js";

test("validateVideoFolderName reuses R2 segment rules and 60-char limit", () => {
  assert.deepEqual(validateVideoFolderName("  하체 "), { ok: true, name: "하체", nameKey: "하체" });
  assert.equal(validateVideoFolderName("Legs").nameKey, "legs");
  assert.equal(validateVideoFolderName("").ok, false);
  assert.equal(validateVideoFolderName("   ").ok, false);
  assert.equal(validateVideoFolderName("a/b").ok, false);
  assert.equal(validateVideoFolderName("..").ok, false);
  assert.equal(validateVideoFolderName("a\u0001").ok, false);
  assert.equal(validateVideoFolderName(null).ok, false);
  assert.equal(validateVideoFolderName("가".repeat(60)).ok, true);
  const long = validateVideoFolderName("가".repeat(61));
  assert.equal(long.ok, false);
  assert.match(long.message, /60자/);
});

test("videoFolderNameKey is case-insensitive and NFC", () => {
  assert.equal(videoFolderNameKey("Upper Body"), videoFolderNameKey("upper body "));
  assert.equal(videoFolderNameKey("\u1112\u1161"), videoFolderNameKey("하"));
});

test("depth limit is 3", () => {
  assert.equal(VIDEO_FOLDER_MAX_DEPTH, 3);
  assert.equal(canCreateVideoFolderAt(0), true);
  assert.equal(canCreateVideoFolderAt(2), true);
  assert.equal(canCreateVideoFolderAt(3), false);
});

test("R2 key prefix follows folder path but stays ASCII-safe", () => {
  assert.equal(videoFolderKeyPrefix([]), "videos/");
  assert.equal(videoFolderKeyPrefix(["Lower Body", "Squat 2"]), "videos/Lower-Body/Squat-2/");
  assert.equal(videoFolderKeySegment("하체"), "folder");
  assert.equal(videoFolderKeySegment("하체 Day1"), "Day1");
  assert.match(videoFolderKeyPrefix(["하체", "스쿼트", "A_b"]), /^videos\/[A-Za-z0-9_\/-]+\/$/);
  assert.equal(videoFolderKeySegment("x".repeat(80)).length, 40);
});

test("delete blocked message counts videos and folders", () => {
  assert.equal(videoFolderDeleteBlockedMessage(0, 0), null);
  assert.match(videoFolderDeleteBlockedMessage(2, 0), /영상 2개/);
  assert.match(videoFolderDeleteBlockedMessage(0, 1), /폴더 1개/);
  assert.match(videoFolderDeleteBlockedMessage(3, 4), /영상 3개, 폴더 4개.*삭제할 수 없어요/);
});

test("hasSameVideoName ignores case and surrounding spaces", () => {
  assert.equal(hasSameVideoName(["Squat", "런지"], " squat "), true);
  assert.equal(hasSameVideoName(["Squat"], "Squats"), false);
});

test("videoFolderPathFromUrl reads folders after videos/ for r2 only", () => {
  const base = "https://pub.example.r2.dev";
  assert.deepEqual(videoFolderPathFromUrl(`${base}/videos/a.mp4`, "r2"), null);
  assert.deepEqual(videoFolderPathFromUrl(`${base}/videos/Legs/a.mp4`, "r2"), ["Legs"]);
  assert.deepEqual(
    videoFolderPathFromUrl(`${base}/videos/${encodeURIComponent("하체")}/${encodeURIComponent("스쿼트 류")}/a.mp4`, "r2"),
    ["하체", "스쿼트 류"],
  );
  assert.deepEqual(videoFolderPathFromUrl(`${base}/videos/a/b/c/d/x.mp4`, "r2"), ["a", "b", "c"]);
  assert.equal(videoFolderPathFromUrl(`${base}/videos/Legs/a.mp4`, "url"), null);
  assert.equal(videoFolderPathFromUrl("https://youtu.be/x", "url"), null);
  assert.equal(videoFolderPathFromUrl(`${base}/other/Legs/a.mp4`, "r2"), null);
  assert.equal(videoFolderPathFromUrl("not a url", "r2"), null);
  assert.deepEqual(videoFolderPathFromUrl("https://pub.r2.dev/bucket/videos/Legs/a.mp4?x=1", "r2"), ["Legs"]);
  assert.equal(videoFolderPathFromUrl(`${base}/videos/%E0%A4%A/a.mp4`, "r2"), null);
});

test("isRealImageThumbnail rejects empty, same-as-video and video-extension thumbnails", async () => {
  const { isRealImageThumbnail } = await import("../dist/video-folders.js");
  assert.equal(isRealImageThumbnail("", "https://x/a.mp4"), false);
  assert.equal(isRealImageThumbnail(null, "https://x/a.mp4"), false);
  assert.equal(isRealImageThumbnail("https://x/a.mp4", "https://x/a.mp4"), false);
  assert.equal(isRealImageThumbnail("https://x/b.mp4?v=1", "https://x/a.mp4"), false);
  assert.equal(isRealImageThumbnail("https://x/thumb.jpg", "https://x/a.mp4"), true);
  assert.equal(isRealImageThumbnail("https://i.ytimg.com/vi/abc/hqdefault.jpg", "https://youtu.be/abc"), true);
});

test("videoFolderPathFromUrl with publicBase only reads the key after that base", async () => {
  const { videoFolderPathFromUrl } = await import("../dist/video-folders.js");
  const base = "https://pub.example.r2.dev/media/videos";
  assert.deepEqual(videoFolderPathFromUrl(`${base}/videos/Legs/a.mp4`, "r2", base), ["Legs"]);
  assert.equal(videoFolderPathFromUrl(`${base}/x.mp4`, "r2", base), null);
  assert.equal(videoFolderPathFromUrl("https://other.example/videos/Legs/a.mp4", "r2", base), null);
  assert.deepEqual(videoFolderPathFromUrl(`${base}/videos/Legs/a.mp4`, "r2", null), ["videos", "Legs"]);
});
