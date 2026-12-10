import assert from "node:assert/strict";
import test from "node:test";
import {
  VIDEO_NAME_MAX_LEN,
  sanitizeVideoKeyStem,
  validateVideoName,
  videoDisplayNameFromFileName,
} from "../src/video-name.ts";

test("videoDisplayNameFromFileName keeps Korean and drops extension", () => {
  assert.equal(videoDisplayNameFromFileName("스쿼트 영상.mp4"), "스쿼트 영상");
  assert.equal(videoDisplayNameFromFileName("  하체/런지.MP4 "), "런지");
  assert.equal(videoDisplayNameFromFileName("C:\\tmp\\힙 쓰러스트.mp4"), "힙 쓰러스트");
  assert.equal(videoDisplayNameFromFileName(".mp4"), "video");
  assert.equal(videoDisplayNameFromFileName("한글".normalize("NFD") + ".mp4"), "한글");
});

test("videoDisplayNameFromFileName caps at 100 chars", () => {
  const long = "가".repeat(150);
  assert.equal(Array.from(videoDisplayNameFromFileName(`${long}.mp4`)).length, VIDEO_NAME_MAX_LEN);
});

test("sanitizeVideoKeyStem is ASCII-only: replaces Korean, dots and unsafe chars with '-'", () => {
  assert.equal(sanitizeVideoKeyStem("스쿼트 영상.mp4"), "video");
  assert.equal(sanitizeVideoKeyStem("영상.mp4".normalize("NFD")), "video");
  assert.equal(sanitizeVideoKeyStem("폴더\\파일.mp4"), "video");
  assert.equal(sanitizeVideoKeyStem("Squat 스쿼트 v2.mp4"), "Squat-v2");
  assert.equal(sanitizeVideoKeyStem("Squat #1?v2%.mp4"), "Squat-1-v2");
  assert.equal(sanitizeVideoKeyStem('a"b\'c`d.mp4'), "a-b-c-d");
  assert.equal(sanitizeVideoKeyStem("../../etc/passwd.mp4"), "passwd"); // 경로 부분은 버리고 파일명만 사용
  assert.equal(sanitizeVideoKeyStem("a\u0001b\u200bc.mp4"), "a-b-c");
  assert.equal(sanitizeVideoKeyStem("###.mp4"), "video");
  assert.equal(sanitizeVideoKeyStem("___.mp4"), "video");
  assert.equal(sanitizeVideoKeyStem("-_- 한글 -_-.mp4"), "video"); // 영문·숫자가 없으면 video
  assert.equal(sanitizeVideoKeyStem("-_- a -_-.mp4"), "_-a-_");
  assert.equal(sanitizeVideoKeyStem("QA-TEST-My Clip!!.mp4"), "QA-TEST-My-Clip");
  assert.equal(sanitizeVideoKeyStem("a_b-c.d.mp4"), "a_b-c-d");
  assert.match(sanitizeVideoKeyStem("혼합 Mixed 123 한글!.mp4"), /^[A-Za-z0-9_-]+$/);
});

test("sanitizeVideoKeyStem caps length at 80", () => {
  assert.equal(sanitizeVideoKeyStem("a".repeat(200) + ".mp4").length, 80);
  assert.equal(sanitizeVideoKeyStem("한글".repeat(200) + ".mp4"), "video");
});

test("validateVideoName rejects empty/whitespace/too long/control and trims", () => {
  assert.deepEqual(validateVideoName("  스쿼트  "), { ok: true, name: "스쿼트" });
  for (const bad of ["", "   ", "\u0001abc", "x".repeat(101), 42, null, undefined]) {
    assert.equal(validateVideoName(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(validateVideoName("x".repeat(100)).ok, true);
});
