import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";
import { folderBackfillStatements, planFolderBackfill } from "../src/folder-backfill.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://pub.example.r2.dev";
const enc = (s) => encodeURIComponent(s);

async function freshDb() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys = ON");
  for (const f of ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql"]) {
    db.run(fs.readFileSync(path.join(root, "d1/migrations", f), "utf8"));
  }
  return db;
}

function addVideo(db, id, url, sourceType = "r2") {
  db.run(
    `INSERT INTO videos (id, name, url, duration_sec, thumbnail_url, width, height, status, source_type, created_at, updated_at)
     VALUES (?, ?, ?, 10, '', 0, 0, 'ready', ?, 't', 't')`,
    [id, id, url, sourceType],
  );
}

function rows(db, sql) {
  const r = db.exec(sql)[0];
  if (!r) return [];
  return r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, v[i]])));
}

function runBackfill(db) {
  const videos = rows(db, "SELECT id, url, source_type, folder_id FROM videos");
  const plan = planFolderBackfill(videos);
  let n = 0;
  const stmts = folderBackfillStatements(plan, "2026-12-10T00:00:00.000Z", () => `fld-${Date.now()}-${n++}-${Math.random()}`);
  for (const s of stmts) db.run(s);
  return plan;
}

test("planFolderBackfill groups prefixes, keeps url/youtube at top level", () => {
  const plan = planFolderBackfill([
    { id: "a", url: `${BASE}/videos/Legs/Squat/a.mp4`, source_type: "r2", folder_id: null },
    { id: "b", url: `${BASE}/videos/legs/b.mp4`, source_type: "r2", folder_id: null },
    { id: "c", url: `${BASE}/videos/c.mp4`, source_type: "r2", folder_id: null },
    { id: "d", url: "https://youtu.be/x", source_type: "url", folder_id: null },
    { id: "e", url: `${BASE}/videos/X/e.mp4`, source_type: "r2", folder_id: "f1" },
  ]);
  assert.deepEqual(plan.folders, [["Legs"], ["Legs", "Squat"]]);
  assert.deepEqual(plan.assignments.map((a) => a.videoId), ["a", "b"]);
  assert.deepEqual(plan.topLevel, ["c", "d"]);
  assert.deepEqual(plan.alreadyAssigned, ["e"]);
});

test("backfill creates folders, links videos, never changes urls, and is idempotent", async () => {
  const db = await freshDb();
  const urls = {
    v1: `${BASE}/videos/${enc("하체")}/${enc("스쿼트 류")}/20261201T000000Z-squat.mp4`,
    v2: `${BASE}/videos/${enc("하체")}/20261201T000000Z-lunge.mp4`,
    v3: `${BASE}/videos/20261201T000000Z-root.mp4`,
    v4: "https://www.youtube.com/watch?v=abc",
    v5: `${BASE}/videos/Upper/20261201T000000Z-a.mp4`,
    v6: `${BASE}/videos/upper/20261201T000000Z-b.mp4`,
    v7: `${BASE}/videos/a/b/c/d/20261201T000000Z-deep.mp4`,
  };
  for (const [id, url] of Object.entries(urls)) addVideo(db, id, url, id === "v4" ? "url" : "r2");
  runBackfill(db);
  const snapshot1 = rows(db, "SELECT id, url, folder_id FROM videos ORDER BY id");
  const folders1 = rows(db, "SELECT id, name, parent_id, depth, path FROM folders ORDER BY path");
  assert.deepEqual(
    folders1.map((f) => [f.path, f.depth]),
    [["Upper", 1], ["a", 1], ["a/b", 2], ["a/b/c", 3], ["하체", 1], ["하체/스쿼트 류", 2]],
  );
  const byPath = Object.fromEntries(folders1.map((f) => [f.path, f]));
  assert.equal(byPath["하체/스쿼트 류"].parent_id, byPath["하체"].id);
  const vf = Object.fromEntries(snapshot1.map((v) => [v.id, v.folder_id]));
  assert.equal(vf.v1, byPath["하체/스쿼트 류"].id);
  assert.equal(vf.v2, byPath["하체"].id);
  assert.equal(vf.v3, null);
  assert.equal(vf.v4, null);
  assert.equal(vf.v5, byPath["Upper"].id);
  assert.equal(vf.v6, byPath["Upper"].id, "case-insensitive same folder");
  assert.equal(vf.v7, byPath["a/b/c"].id, "deeper than 3 levels uses first 3");
  for (const v of snapshot1) assert.equal(v.url, urls[v.id], "url unchanged");

  runBackfill(db);
  assert.deepEqual(rows(db, "SELECT id, url, folder_id FROM videos ORDER BY id"), snapshot1);
  assert.deepEqual(rows(db, "SELECT id, name, parent_id, depth, path FROM folders ORDER BY path"), folders1);
});

test("backfill reuses an existing folder created in the UI and skips already-linked videos", async () => {
  const db = await freshDb();
  db.run(`INSERT INTO folders VALUES ('ui-legs', 'LEGS', 'legs', NULL, 1, 'LEGS', 't', 't')`);
  db.run(`INSERT INTO folders VALUES ('ui-other', 'Other', 'other', NULL, 1, 'Other', 't', 't')`);
  addVideo(db, "v1", `${BASE}/videos/Legs/a.mp4`);
  addVideo(db, "v2", `${BASE}/videos/Legs/b.mp4`);
  db.run(`UPDATE videos SET folder_id = 'ui-other' WHERE id = 'v2'`);
  runBackfill(db);
  assert.equal(rows(db, "SELECT COUNT(*) AS n FROM folders")[0].n, 2);
  assert.deepEqual(rows(db, "SELECT id, folder_id FROM videos ORDER BY id"), [
    { id: "v1", folder_id: "ui-legs" },
    { id: "v2", folder_id: "ui-other" },
  ]);
});

test("rollback SQL removes folders and folder_id", async () => {
  const db = await freshDb();
  db.run("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)");
  addVideo(db, "v1", `${BASE}/videos/Legs/a.mp4`);
  runBackfill(db);
  db.run(fs.readFileSync(path.join(root, "d1/rollback/0003_video_folders.down.sql"), "utf8"));
  const cols = rows(db, "SELECT name FROM pragma_table_info('videos')").map((r) => r.name);
  assert.equal(cols.includes("folder_id"), false);
  assert.equal(rows(db, "SELECT name FROM sqlite_master WHERE name LIKE 'folders%'").length, 0);
  assert.equal(rows(db, "SELECT url FROM videos")[0].url, `${BASE}/videos/Legs/a.mp4`);
});
