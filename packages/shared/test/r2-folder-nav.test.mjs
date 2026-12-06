import assert from "node:assert/strict";
import test from "node:test";
import {
  buildR2FolderListRows,
  r2FolderBreadcrumbFromPrefix,
  r2FolderParentPrefix,
  r2FolderDisplayNameFromPrefix,
  R2_BUCKET_ROOT_LABEL,
} from "../src/r2-folder-nav.ts";

test("r2FolderBreadcrumbFromPrefix", () => {
  assert.deepEqual(r2FolderBreadcrumbFromPrefix(""), [
    { label: R2_BUCKET_ROOT_LABEL, prefix: "" },
  ]);
  assert.deepEqual(r2FolderBreadcrumbFromPrefix("QA-TEST-folder/"), [
    { label: R2_BUCKET_ROOT_LABEL, prefix: "" },
    { label: "QA-TEST-folder", prefix: "QA-TEST-folder/" },
  ]);
  assert.deepEqual(r2FolderBreadcrumbFromPrefix("a/b/"), [
    { label: R2_BUCKET_ROOT_LABEL, prefix: "" },
    { label: "a", prefix: "a/" },
    { label: "b", prefix: "a/b/" },
  ]);
});

test("r2FolderParentPrefix", () => {
  assert.equal(r2FolderParentPrefix(""), null);
  assert.equal(r2FolderParentPrefix("folder/"), "");
  assert.equal(r2FolderParentPrefix("a/b/"), "a/");
});

test("r2FolderDisplayNameFromPrefix", () => {
  assert.equal(r2FolderDisplayNameFromPrefix("QA-TEST-folder/"), "QA-TEST-folder");
});

test("buildR2FolderListRows sorts folders first then files", () => {
  const rows = buildR2FolderListRows(["z-folder/", "a-folder/"], [
    { key: "x/b.mp4" },
    { key: "x/note.txt" },
  ]);
  assert.equal(rows[0].kind, "folder");
  assert.equal(rows[0].name, "a-folder");
  assert.equal(rows[2].kind, "file");
  assert.equal(rows[2].isMp4, true);
  assert.equal(rows[3].kind, "file");
  assert.equal(rows[3].isMp4, false);
});