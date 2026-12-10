import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";
import { handleFolderCreate, handleFolderDelete, handleVideoBrowse } from "../src/routes/folders.ts";
import { handleVideoUpload } from "../src/routes/video-r2.ts";
import { handleVideoCreate, handleVideoDelete } from "../src/routes/videos.ts";
import { matchRoute } from "../src/router-match.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** sql.js 위에 실제 SQL을 실행하는 최소 D1 어댑터 */
async function createEnv() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys = ON");
  for (const f of ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql"]) {
    db.run(fs.readFileSync(path.join(root, "d1/migrations", f), "utf8"));
  }
  const D1 = {
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) {
          params = p.map((v) => (v === undefined ? null : v));
          return stmt;
        },
        async all() {
          const s = db.prepare(sql);
          try {
            if (params.length) s.bind(params);
            const results = [];
            while (s.step()) results.push(s.getAsObject());
            return { results };
          } finally {
            s.free();
          }
        },
        async run() {
          db.run(sql, params);
          return { meta: { changes: db.getRowsModified() } };
        },
      };
      return stmt;
    },
  };
  const objects = new Map();
  const bucket = {
    objects,
    async put(key, body) {
      let size = 0;
      if (body && typeof body.getReader === "function") {
        const reader = body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
        }
      }
      objects.set(key, { size });
    },
  };
  return { DB: D1, VIDEOS_BUCKET: bucket, R2_PUBLIC_BASE_URL: "https://pub.example.r2.dev", sql: db };
}

const req = (url, init) => new Request(`http://localhost/api/admin/v1${url}`, init);
const post = (url, body) =>
  req(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const browse = async (env, folderId) =>
  (await handleVideoBrowse(req(`/videos/browse${folderId ? `?folderId=${folderId}` : ""}`), env)).json();

function uploadReq(query, fileName = "QA-TEST 스쿼트.mp4") {
  const bytes = new Uint8Array(16);
  return req(`/videos/upload?${query}`, {
    method: "POST",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(bytes.byteLength),
      "X-File-Name": encodeURIComponent(fileName),
    },
    body: bytes,
    duplex: "half",
  });
}

test("routes: browse/folders are admin routes and browse is not captured by videos/:id", () => {
  assert.equal(matchRoute("GET", "/api/admin/v1/videos/browse").name, "videos-browse");
  assert.equal(matchRoute("GET", "/api/admin/v1/videos/browse").auth, "admin");
  assert.equal(matchRoute("POST", "/api/admin/v1/folders").auth, "admin");
  const del = matchRoute("DELETE", "/api/admin/v1/folders/abc");
  assert.equal(del.name, "folders-delete");
  assert.equal(del.auth, "admin");
  assert.equal(del.params.id, "abc");
});

test("create folders: validation, case-insensitive duplicate, depth limit 3", async () => {
  const env = await createEnv();
  const a = await handleFolderCreate(post("/folders", { name: " 하체 " }), env);
  assert.equal(a.status, 201);
  const fa = await a.json();
  assert.equal(fa.name, "하체");
  assert.equal(fa.depth, 1);

  const dup = await handleFolderCreate(post("/folders", { name: "하체" }), env);
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).message, "이미 있는 폴더예요");
  await handleFolderCreate(post("/folders", { name: "Legs" }), env);
  assert.equal((await handleFolderCreate(post("/folders", { name: "LEGS" }), env)).status, 409);

  assert.equal((await handleFolderCreate(post("/folders", { name: "" }), env)).status, 400);
  assert.equal((await handleFolderCreate(post("/folders", { name: "a/b" }), env)).status, 400);
  assert.equal((await handleFolderCreate(post("/folders", { name: "가".repeat(61) }), env)).status, 400);
  assert.equal((await handleFolderCreate(post("/folders", { name: "x", parentId: "nope" }), env)).status, 404);

  const b = await (await handleFolderCreate(post("/folders", { name: "스쿼트", parentId: fa.id }), env)).json();
  assert.equal(b.depth, 2);
  assert.equal(b.path, "하체/스쿼트");
  // 같은 이름이라도 다른 위치면 허용
  assert.equal((await handleFolderCreate(post("/folders", { name: "하체", parentId: fa.id }), env)).status, 201);
  const c = await (await handleFolderCreate(post("/folders", { name: "변형", parentId: b.id }), env)).json();
  assert.equal(c.depth, 3);
  const tooDeep = await handleFolderCreate(post("/folders", { name: "4단계", parentId: c.id }), env);
  assert.equal(tooDeep.status, 400);
  assert.match((await tooDeep.json()).message, /3단계까지/);

  const rootList = await browse(env);
  assert.deepEqual(rootList.folders.map((f) => f.name), ["legs", "하체"].map((n) => (n === "legs" ? "Legs" : n)));
  assert.equal(rootList.canCreateFolder, true);
  const inC = await browse(env, c.id);
  assert.equal(inC.canCreateFolder, false);
  assert.deepEqual(inC.breadcrumb.map((x) => x.name), ["하체", "스쿼트", "변형"]);
  assert.equal(inC.uploadPrefix, "videos/folder/folder/folder/");
  const notFound = await handleVideoBrowse(req("/videos/browse?folderId=missing"), env);
  assert.equal(notFound.status, 404);
});

test("upload into folder: ASCII key prefix from folder path, registered with folder_id", async () => {
  const env = await createEnv();
  const legs = await (await handleFolderCreate(post("/folders", { name: "Lower Body" }), env)).json();
  const sq = await (await handleFolderCreate(post("/folders", { name: "스쿼트 Day1", parentId: legs.id }), env)).json();

  const res = await handleVideoUpload(uploadReq(`folderId=${sq.id}&register=1&durationSec=8`), env);
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.match(out.key, /^videos\/Lower-Body\/Day1\/\d+-QA-TEST\.mp4$/);
  assert.match(out.key, /^[A-Za-z0-9_\/.-]+$/);
  assert.equal(out.video.name, "QA-TEST 스쿼트");
  assert.equal(out.video.folderId, sq.id);
  assert.equal(out.video.durationSec, 8);

  const rootUp = await (await handleVideoUpload(uploadReq("folderId=&register=1", "QA-TEST-root.mp4"), env)).json();
  assert.match(rootUp.key, /^videos\/\d+-QA-TEST-root\.mp4$/);
  assert.equal(rootUp.video.folderId, null);

  const bad = await handleVideoUpload(uploadReq("folderId=missing&register=1"), env);
  assert.equal(bad.status, 404);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 2, "no object written for unknown folder");

  // 빌더의 R2 접두사 업로드는 그대로 (폴더 미지정 = 최상위)
  const legacy = await (await handleVideoUpload(uploadReq("folder=videos%2Fold%2F&register=1", "QA-TEST-old.mp4"), env)).json();
  assert.match(legacy.key, /^videos\/old\/\d+-QA-TEST-old\.mp4$/);
  assert.equal(legacy.video.folderId, null);

  const inSq = await browse(env, sq.id);
  assert.deepEqual(inSq.videos.map((v) => v.name), ["QA-TEST 스쿼트"]);
  const rootList = await browse(env);
  assert.deepEqual(rootList.folders.map((f) => [f.name, f.videoCount, f.folderCount]), [["Lower Body", 0, 1]]);
  assert.deepEqual(rootList.videos.map((v) => v.name).sort(), ["QA-TEST-old", "QA-TEST-root"]);
});

test("URL video registers into the current folder", async () => {
  const env = await createEnv();
  const f = await (await handleFolderCreate(post("/folders", { name: "QA-TEST" }), env)).json();
  const res = await handleVideoCreate(
    post("/videos", { name: "QA-TEST url", url: "https://example.com/a.mp4", durationSec: 5, folderId: f.id }),
    env,
  );
  assert.equal(res.status, 201);
  assert.equal((await res.json()).folderId, f.id);
  const bad = await handleVideoCreate(
    post("/videos", { name: "x", url: "https://example.com/b.mp4", durationSec: 5, folderId: "missing" }),
    env,
  );
  assert.equal(bad.status, 404);
});

test("delete folder: blocked with counts when not empty, allowed when empty", async () => {
  const env = await createEnv();
  const parent = await (await handleFolderCreate(post("/folders", { name: "QA-TEST-p" }), env)).json();
  const child = await (await handleFolderCreate(post("/folders", { name: "c", parentId: parent.id }), env)).json();
  const up = await (await handleVideoUpload(uploadReq(`folderId=${child.id}&register=1`), env)).json();

  const r1 = await handleFolderDelete(req(`/folders/${parent.id}`, { method: "DELETE" }), env, parent.id);
  assert.equal(r1.status, 409);
  const b1 = await r1.json();
  assert.equal(b1.folderCount, 1);
  assert.equal(b1.videoCount, 0);
  assert.match(b1.message, /폴더 1개.*삭제할 수 없어요/);

  const r2 = await handleFolderDelete(req(`/folders/${child.id}`, { method: "DELETE" }), env, child.id);
  assert.equal(r2.status, 409);
  assert.match((await r2.json()).message, /영상 1개/);

  assert.equal((await handleVideoDelete(req(`/videos/${up.video.id}`, { method: "DELETE" }), env, up.video.id)).status, 200);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 1, "R2 object untouched");
  assert.equal((await handleFolderDelete(req("/", { method: "DELETE" }), env, child.id)).status, 200);
  assert.equal((await handleFolderDelete(req("/", { method: "DELETE" }), env, parent.id)).status, 200);
  assert.equal((await handleFolderDelete(req("/", { method: "DELETE" }), env, parent.id)).status, 404);
  assert.equal((await browse(env)).folders.length, 0);
});

test("new R2 uploads store an empty thumbnail; rename keeps it; PATCH with thumbnailUrl updates it", async () => {
  const env = await createEnv();
  const up = await (await handleVideoUpload(uploadReq("folderId=&register=1", "QA-TEST-thumb.mp4"), env)).json();
  assert.equal(up.video.thumbnailUrl, "");

  const { handleVideoUpdate } = await import("../src/routes/videos.ts");
  const patch = (body) =>
    req(`/videos/${up.video.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const renamed = await handleVideoUpdate(
    patch({ name: "QA-TEST-renamed" }),
    env,
    up.video.id,
  );
  const renamedJson = await renamed.json();
  assert.equal(renamed.status, 200, JSON.stringify(renamedJson));
  assert.equal(renamedJson.thumbnailUrl, "", "rename must not write the video URL as thumbnail");

  const durationPatch = await handleVideoUpdate(
    patch({ name: "QA-TEST-renamed", url: up.video.url, durationSec: 8, thumbnailUrl: "", width: 1920, height: 1080 }),
    env,
    up.video.id,
  );
  assert.equal(durationPatch.status, 200, "duration backfill PATCH sends thumbnailUrl: '' ");
  assert.equal((await durationPatch.json()).thumbnailUrl, "");

  const withThumb = await handleVideoUpdate(
    patch({ thumbnailUrl: "https://img.example/t.jpg" }),
    env,
    up.video.id,
  );
  assert.equal((await withThumb.json()).thumbnailUrl, "https://img.example/t.jpg");
});

test("URL register with unknown folder is 404; valid folder is stored", async () => {
  const env = await createEnv();
  const f = await (await handleFolderCreate(post("/folders", { name: "QA-TEST-url" }), env)).json();
  const ok = await handleVideoCreate(
    post("/videos", { name: "QA-TEST u", url: "https://example.com/u.mp4", durationSec: 5, folderId: f.id }),
    env,
  );
  assert.equal((await ok.json()).folderId, f.id);
  const bad = await handleVideoCreate(
    post("/videos", { name: "QA-TEST v", url: "https://example.com/v.mp4", durationSec: 5, folderId: "gone" }),
    env,
  );
  assert.equal(bad.status, 404);
});

test("folder delete is atomic: only deletes when empty in the same statement", async () => {
  const env = await createEnv();
  const f = await (await handleFolderCreate(post("/folders", { name: "QA-TEST-del" }), env)).json();
  await handleVideoUpload(uploadReq(`folderId=${f.id}&register=1`), env);
  const r = await handleFolderDelete(req(`/folders/${f.id}`, { method: "DELETE" }), env, f.id);
  assert.equal(r.status, 409);
  const list = await browse(env);
  assert.equal(list.folders.length, 1);
});
