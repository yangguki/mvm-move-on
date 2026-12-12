import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import initSqlJs from "sql.js";
import { buildAudioKey, isAudioObjectKey, looksLikeMp3 } from "../src/r2-audio.ts";
import {
  handleAudioDelete,
  handleAudioGet,
  handleAudioList,
  handleAudioUpdate,
  handleAudioUpload,
} from "../src/routes/audio.ts";
import { matchRoute } from "../src/router-match.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql", "0004_audio.sql"];

function sqlRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function createFakeBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, body) {
      objects.set(key, body instanceof Uint8Array ? body : new Uint8Array(0));
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

async function createEnv() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  for (const f of MIGRATIONS) db.run(fs.readFileSync(path.join(__dirname, "../d1/migrations", f), "utf8"));
  const DB = {
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) {
          params = p;
          return stmt;
        },
        async all() {
          return { results: sqlRows(db, sql, params) };
        },
        async run() {
          db.run(sql, params);
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  return { DB, db, VIDEOS_BUCKET: createFakeBucket(), R2_PUBLIC_BASE_URL: "https://cdn.example.com" };
}

// 합성 mp3 바이트 (ID3 헤더 + 채움)
function mp3Bytes(size = 64) {
  const b = new Uint8Array(size);
  b.set([0x49, 0x44, 0x33, 0x04, 0x00]);
  return b;
}

function uploadReq({ kind = "music", name = "QA-TEST-song.mp3", type = "audio/mpeg", body = mp3Bytes(), length } = {}) {
  const headers = { "Content-Type": type, "X-File-Name": encodeURIComponent(name) };
  if (length !== null) headers["Content-Length"] = String(length ?? body.byteLength);
  return new Request(`https://x/api/admin/v1/audio/upload?kind=${kind}`, { method: "POST", headers, body });
}

async function upload(env, opts) {
  const res = await handleAudioUpload(uploadReq(opts), env);
  return { status: res.status, body: await res.json() };
}

test("audio routes are admin-only", () => {
  for (const [method, p, name] of [
    ["GET", "/api/admin/v1/audio", "audio-list"],
    ["POST", "/api/admin/v1/audio/upload", "audio-upload"],
    ["GET", "/api/admin/v1/audio/abc", "audio-detail"],
    ["PATCH", "/api/admin/v1/audio/abc", "audio-update"],
    ["DELETE", "/api/admin/v1/audio/abc", "audio-delete"],
  ]) {
    const m = matchRoute(method, p);
    assert.equal(m?.name, name);
    assert.equal(m?.auth, "admin");
  }
});

test("key helpers: audio/ prefix, mp3 only, videos/ untouched", () => {
  assert.match(buildAudioKey("QA-TEST 곡.mp3", 123), /^audio\/123-QA-TEST\.mp3$/);
  assert.equal(buildAudioKey("한글.mp3", 5), "audio/5-audio.mp3");
  assert.equal(isAudioObjectKey("audio/1-a.mp3"), true);
  assert.equal(isAudioObjectKey("videos/1-a.mp4"), false);
  assert.equal(isAudioObjectKey("audio/../videos/a.mp3"), false);
  assert.equal(isAudioObjectKey("audio/1-a.wav"), false);
  assert.equal(looksLikeMp3(new Uint8Array([0xff, 0xfb, 0x90])), true);
  assert.equal(looksLikeMp3(new Uint8Array([0x00, 0x01, 0x02, 0x03])), false);
});

test("upload: registers audio/{ts}-{name}.mp3 and lists/gets it", async () => {
  const env = await createEnv();
  const up = await upload(env, { name: "QA-TEST-song.mp3" });
  assert.equal(up.status, 201);
  assert.match(up.body.key, /^audio\/\d+-QA-TEST-song\.mp3$/);
  assert.equal(up.body.kind, "music");
  assert.equal(up.body.name, "QA-TEST-song");
  assert.equal(up.body.url, `https://cdn.example.com/${up.body.key}`);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 1);

  const voice = await upload(env, { kind: "voice", name: "QA-TEST-5.mp3" });
  assert.equal(voice.status, 201);

  const all = await (await handleAudioList(new Request("https://x/api/admin/v1/audio"), env)).json();
  assert.equal(all.items.length, 2);
  const onlyVoice = await (await handleAudioList(new Request("https://x/api/admin/v1/audio?kind=voice"), env)).json();
  assert.deepEqual(onlyVoice.items.map((i) => i.id), [voice.body.id]);
  const bad = await handleAudioList(new Request("https://x/api/admin/v1/audio?kind=other"), env);
  assert.equal(bad.status, 400);

  const got = await handleAudioGet(new Request("https://x"), env, up.body.id);
  assert.equal(got.status, 200);
  assert.equal((await handleAudioGet(new Request("https://x"), env, "nope")).status, 404);
});

test("upload: rejects bad kind, content-type, extension, non-mp3 bytes, size", async () => {
  const env = await createEnv();
  assert.equal((await upload(env, { kind: "other" })).status, 400);
  assert.equal((await upload(env, { type: "audio/wav" })).status, 415);
  assert.equal((await upload(env, { name: "QA-TEST.wav" })).status, 415);
  assert.equal((await upload(env, { body: new Uint8Array([1, 2, 3, 4, 5]) })).status, 415);
  assert.equal((await upload(env, { kind: "voice", body: mp3Bytes(2 * 1024 * 1024 + 1) })).status, 413);
  assert.equal((await upload(env, { kind: "music", body: mp3Bytes(2 * 1024 * 1024 + 1) })).status, 201);
  assert.equal((await upload(env, { kind: "music", body: mp3Bytes(20 * 1024 * 1024 + 1) })).status, 413);
  const noLen = await handleAudioUpload(uploadReq({ length: null }), env);
  assert.equal(noLen.status, 411);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 1);
});

test("rename: validates name", async () => {
  const env = await createEnv();
  const up = await upload(env, {});
  const patch = (body) =>
    handleAudioUpdate(new Request("https://x", { method: "PATCH", body: JSON.stringify(body) }), env, up.body.id);
  const ok = await patch({ name: "  QA-TEST-새이름  " });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).name, "QA-TEST-새이름");
  assert.equal((await patch({ name: "   " })).status, 400);
  assert.equal((await patch({})).status, 400);
  assert.equal(
    (await handleAudioUpdate(new Request("https://x", { method: "PATCH", body: JSON.stringify({ name: "a" }) }), env, "nope")).status,
    404,
  );
});

test("delete: removes row and audio/ object; refuses non-audio key", async () => {
  const env = await createEnv();
  const up = await upload(env, {});
  const del = await handleAudioDelete(new Request("https://x", { method: "DELETE" }), env, up.body.id);
  assert.equal(del.status, 200);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 0);
  assert.equal(sqlRows(env.db, "SELECT COUNT(*) AS n FROM audio_assets")[0].n, 0);
  assert.equal((await handleAudioDelete(new Request("https://x", { method: "DELETE" }), env, up.body.id)).status, 404);

  const other = await upload(env, {});
  env.db.run("UPDATE audio_assets SET r2_key = 'videos/1-x.mp4' WHERE id = ?", [other.body.id]);
  env.VIDEOS_BUCKET.objects.set("videos/1-x.mp4", new Uint8Array(1));
  const refused = await handleAudioDelete(new Request("https://x", { method: "DELETE" }), env, other.body.id);
  assert.equal(refused.status, 400);
  assert.equal(env.VIDEOS_BUCKET.objects.has("videos/1-x.mp4"), true);
});

function insertProgram(db, id, name, options, publishedOptions) {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at) VALUES (?, ?, 'published', ?, ?, ?, ?, ?)`,
    [id, name, JSON.stringify({ skin: { options }, items: [] }), now, publishedOptions ? 1 : null, now, now],
  );
  if (publishedOptions) {
    db.run(`INSERT INTO program_versions (id, program_id, version, published_at, snapshot) VALUES (?, ?, 1, ?, ?)`, [
      `${id}-v1`,
      id,
      now,
      JSON.stringify({ skin: { options: publishedOptions }, items: [] }),
    ]);
  }
}

test("delete in use: music referenced by draft or published snapshot -> 409 with programs", async () => {
  const env = await createEnv();
  const music = await upload(env, {});
  insertProgram(env.db, "QA-TEST-p1", "QA-TEST-draft", { musicId: music.body.id }, null);
  insertProgram(env.db, "QA-TEST-p2", "QA-TEST-published", {}, { musicId: music.body.id });
  const res = await handleAudioDelete(new Request("https://x", { method: "DELETE" }), env, music.body.id);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(body.programs.map((p) => p.id).sort(), ["QA-TEST-p1", "QA-TEST-p2"]);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 1);

  env.db.run("DELETE FROM programs");
  assert.equal((await handleAudioDelete(new Request("https://x", { method: "DELETE" }), env, music.body.id)).status, 200);
});

test("delete in use: voice cue used by a pack -> 409; pack used by program is listed", async () => {
  const env = await createEnv();
  const cue = await upload(env, { kind: "voice", name: "QA-TEST-go.mp3" });
  const now = new Date().toISOString();
  env.db.run(`INSERT INTO voice_packs (id, name, cues, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [
    "QA-TEST-pack",
    "QA-TEST-pack",
    JSON.stringify({ go: cue.body.id }),
    now,
    now,
  ]);
  insertProgram(env.db, "QA-TEST-p3", "QA-TEST-voiceprog", { voicePackId: "QA-TEST-pack" }, null);
  const res = await handleAudioDelete(new Request("https://x", { method: "DELETE" }), env, cue.body.id);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(body.voicePacks.map((p) => p.id), ["QA-TEST-pack"]);
  assert.deepEqual(body.programs.map((p) => p.id), ["QA-TEST-p3"]);
});
