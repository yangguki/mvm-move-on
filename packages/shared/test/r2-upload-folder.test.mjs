import assert from "node:assert/strict";
import test from "node:test";
import {
  parseR2NewFolderName,
  parseR2VideoUploadFolder,
  r2UploadSaveLocation,
  r2VideoUploadFolderBlockedReason,
  validateR2FolderSegment,
  R2_VIDEO_UPLOAD_FOLDER_MAX_LEN,
  validateR2ObjectKeyPath,
} from "../src/r2-upload-folder.ts";

test("parseR2VideoUploadFolder accepts videos paths and normalizes trailing slash", () => {
  assert.deepEqual(parseR2VideoUploadFolder("videos"), { ok: true, prefix: "videos/" });
  assert.deepEqual(parseR2VideoUploadFolder("videos/"), { ok: true, prefix: "videos/" });
  assert.deepEqual(parseR2VideoUploadFolder("videos/sub"), { ok: true, prefix: "videos/sub/" });
  assert.deepEqual(parseR2VideoUploadFolder("videos/sub/"), { ok: true, prefix: "videos/sub/" });
});

test("parseR2VideoUploadFolder rejects paths outside videos/", () => {
  assert.equal(parseR2VideoUploadFolder("").ok, false);
  assert.equal(parseR2VideoUploadFolder("   ").ok, false);
  assert.equal(parseR2VideoUploadFolder("QA-TEST-folder/").ok, false);
  assert.equal(parseR2VideoUploadFolder("other/").ok, false);
});

test("parseR2VideoUploadFolder reuses key path rules", () => {
  assert.match(parseR2VideoUploadFolder("videos/../evil").message, /\./);
  assert.match(parseR2VideoUploadFolder("videos\\sub").message, /백슬래시/);
  assert.match(validateR2ObjectKeyPath("videos\\sub", 512), /백슬래시/);
  assert.match(parseR2VideoUploadFolder("/videos/sub").message, /\//);
  assert.match(parseR2VideoUploadFolder("videos//sub").message, /연속/);
  assert.ok(parseR2VideoUploadFolder("videos/\x01sub").ok === false);
  const tooLong = `videos/${"a".repeat(R2_VIDEO_UPLOAD_FOLDER_MAX_LEN)}`;
  assert.match(parseR2VideoUploadFolder(tooLong).message, /길이/);
});

test("r2VideoUploadFolderBlockedReason for listing prefix", () => {
  assert.equal(r2VideoUploadFolderBlockedReason("videos/sub/"), null);
  assert.equal(r2VideoUploadFolderBlockedReason(""), "업로드는 videos/ 폴더 아래에서만 할 수 있어요");
  assert.ok(r2VideoUploadFolderBlockedReason("QA-TEST-folder/"));
});

test("validateR2ObjectKeyPath shared helper", () => {
  assert.equal(validateR2ObjectKeyPath("videos/ok", 1024), null);
  assert.ok(validateR2ObjectKeyPath("bad..key", 1024));
});

test("validateR2FolderSegment rejects empty, whitespace, slash, dots, control chars", () => {
  assert.equal(validateR2FolderSegment("하체"), null);
  assert.equal(validateR2FolderSegment("QA-TEST 1"), null);
  for (const bad of ["", "   ", "\t", "a/b", "a\\b", "..", ".", "a..b", "a\x00b", "a\nb", "\x7f"]) {
    assert.notEqual(validateR2FolderSegment(bad), null, JSON.stringify(bad));
  }
});

test("parseR2VideoUploadFolder rejects whitespace-only or dot segments server-side", () => {
  assert.equal(parseR2VideoUploadFolder("videos/ /").ok, false);
  assert.equal(parseR2VideoUploadFolder("videos/./x/").ok, false);
  assert.equal(parseR2VideoUploadFolder("videos/하체/").ok, true);
});

test("parseR2NewFolderName builds a prefix under videos/", () => {
  assert.deepEqual(parseR2NewFolderName("하체", "videos/"), { ok: true, name: "하체", prefix: "videos/하체/" });
  assert.deepEqual(parseR2NewFolderName("  상체  ", "videos/하체/"), { ok: true, name: "상체", prefix: "videos/하체/상체/" });
  assert.deepEqual(parseR2NewFolderName("a", ""), { ok: true, name: "a", prefix: "videos/a/" });
  assert.deepEqual(parseR2NewFolderName("a", "videos/x"), { ok: true, name: "a", prefix: "videos/x/a/" });
});

test("parseR2NewFolderName rejects bad names and parents outside videos/", () => {
  for (const bad of ["", "   ", "a/b", "../x", "..", "a\\b", "a\x01", "x".repeat(61)]) {
    assert.equal(parseR2NewFolderName(bad, "videos/").ok, false, JSON.stringify(bad));
  }
  assert.equal(parseR2NewFolderName("ok", "other/").ok, false);
});

test("r2UploadSaveLocation defaults to videos/", () => {
  assert.equal(r2UploadSaveLocation(""), "videos/");
  assert.equal(r2UploadSaveLocation("videos/하체/"), "videos/하체/");
});
