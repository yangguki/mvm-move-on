import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import initSqlJs from "sql.js";
import { handleAudioUpload } from "../src/routes/audio.ts";
import { handleVoicePackCreate } from "../src/routes/voice-packs.ts";
import { handleProgramPublish } from "../src/routes/programs.ts";
import { validateProgram } from "@mvn/shared";

const __dirname = path.join(process.cwd(), "test");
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

async function createEnv() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  for (const f of MIGRATIONS) db.run(fs.readFileSync(path.join(__dirname, "../d1/migrations", f), "utf8"));
  const make = (sql) => {
    let params = [];
    return {
      bind(...p) {
        params = p;
        return this;
      },
      async all() {
        return { results: sqlRows(db, sql, params) };
      },
      async run() {
        db.run(sql, params);
        return { meta: { changes: 1 } };
      },
      _exec() {
        db.run(sql, params);
      },
    };
  };
  const DB = {
    prepare: make,
    async batch(stmts) {
      for (const s of stmts) s._exec();
      return stmts.map(() => ({ meta: { changes: 1 } }));
    },
  };
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO skins (id, slug, name, tone, kind, tokens, created_at, updated_at) VALUES ('skin1', 'wod-chalkboard', 'WOD', 't', 'tokens', '{}', ?, ?)`,
    [now, now],
  );
  return { DB, db, VIDEOS_BUCKET: { async put() {}, async delete() {} }, R2_PUBLIC_BASE_URL: "https://cdn.example.com" };
}

async function uploadAudio(env, kind, name) {
  const body = new Uint8Array(64);
  body.set([0x49, 0x44, 0x33, 0x04, 0x00]);
  const res = await handleAudioUpload(
    new Request(`https://x/api/admin/v1/audio/upload?kind=${kind}&durationSec=2`, {
      method: "POST",
      headers: { "Content-Type": "audio/mpeg", "Content-Length": String(body.byteLength), "X-File-Name": name },
      body,
    }),
    env,
  );
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

async function createPack(env, body) {
  const res = await handleVoicePackCreate(new Request("https://x", { method: "POST", body: JSON.stringify(body) }), env);
  assert.equal(res.status, 201);
  return (await res.json()).id;
}

function insertProgram(env, id, options) {
  const now = new Date().toISOString();
  const draft = {
    skin: { id: "wod-chalkboard", options: { pointColor: "#C8F31D", nextLeadSec: 10, ...options } },
    items: [{ id: "guide-1", type: "guide", durationSec: 10, label: "시작 카운트다운" }],
  };
  env.db.run(
    `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at) VALUES (?, ?, 'draft', ?, ?, NULL, ?, ?)`,
    [id, "QA-TEST-prog", JSON.stringify(draft), now, now, now],
  );
}

async function publish(env, id) {
  const res = await handleProgramPublish(new Request("https://x", { method: "POST" }), env, id);
  const body = await res.json();
  const row = sqlRows(env.db, `SELECT snapshot FROM program_versions WHERE program_id = ? ORDER BY version DESC LIMIT 1`, [id])[0];
  return { status: res.status, body, snapshot: row ? JSON.parse(row.snapshot) : null };
}

const draftOf = (env, id) => JSON.parse(sqlRows(env.db, `SELECT draft FROM programs WHERE id = ?`, [id])[0].draft);

test("publish resolves musicId -> skin.music and voicePackId -> skin.voicePack (with go); draft unchanged", async () => {
  const env = await createEnv();
  const music = await uploadAudio(env, "music", "QA-TEST-bgm.mp3");
  const v5 = await uploadAudio(env, "voice", "QA-TEST-5.mp3");
  const go = await uploadAudio(env, "voice", "QA-TEST-go.mp3");
  const pack = await createPack(env, { name: "QA-TEST-pack", cues: { countdown5: v5, go } });
  insertProgram(env, "p1", { musicId: music, voicePackId: pack });
  const before = draftOf(env, "p1");

  const r = await publish(env, "p1");
  assert.equal(r.status, 200);
  const skin = r.snapshot.skin;
  assert.equal(skin.music.id, music);
  assert.equal(skin.music.url.startsWith("https://cdn.example.com/audio/"), true);
  assert.equal(skin.music.mimeType, "audio/mpeg");
  assert.equal(skin.voicePack.id, pack);
  assert.equal(skin.voicePack.name, "QA-TEST-pack");
  assert.equal(skin.voicePack.cues.countdown5.id, v5);
  assert.equal(skin.voicePack.cues.go.id, go);
  assert.deepEqual(Object.keys(skin.voicePack.cues).sort(), ["countdown5", "go"]);
  assert.equal(skin.options.musicId, music);
  assert.deepEqual(draftOf(env, "p1"), before);
  assert.equal("music" in draftOf(env, "p1").skin, false);
});

test("partial cues: missing cues omitted; cue pointing to deleted audio omitted", async () => {
  const env = await createEnv();
  const v3 = await uploadAudio(env, "voice", "QA-TEST-3.mp3");
  const v1 = await uploadAudio(env, "voice", "QA-TEST-1.mp3");
  const pack = await createPack(env, { name: "QA-TEST-partial", cues: { countdown3: v3, countdown1: v1 } });
  env.db.run(`DELETE FROM audio_assets WHERE id = ?`, [v1]);
  insertProgram(env, "p2", { voicePackId: pack });
  const r = await publish(env, "p2");
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.snapshot.skin.voicePack.cues), ["countdown3"]);
  assert.equal(r.snapshot.skin.music, undefined);
});

test("deleted / wrong-kind ids: no music or voicePack in snapshot, publish still succeeds", async () => {
  const env = await createEnv();
  const voice = await uploadAudio(env, "voice", "QA-TEST-5.mp3");
  const music = await uploadAudio(env, "music", "QA-TEST-bgm.mp3");
  insertProgram(env, "p3", { musicId: "deleted-id", voicePackId: "deleted-pack" });
  let r = await publish(env, "p3");
  assert.equal(r.status, 200);
  assert.equal(r.snapshot.skin.music, undefined);
  assert.equal(r.snapshot.skin.voicePack, undefined);
  assert.equal(r.snapshot.skin.options.musicId, "deleted-id");

  // 종류가 다른 id: musicId 에 voice, voicePackId 에 audio id
  insertProgram(env, "p4", { musicId: voice, voicePackId: music });
  r = await publish(env, "p4");
  assert.equal(r.status, 200);
  assert.equal(r.snapshot.skin.music, undefined);
  assert.equal(r.snapshot.skin.voicePack, undefined);

  // 오디오 설정이 없는 프로그램
  insertProgram(env, "p5", {});
  r = await publish(env, "p5");
  assert.equal(r.status, 200);
  assert.equal(r.snapshot.skin.music, undefined);
  assert.equal(r.snapshot.skin.voicePack, undefined);
});

test("validateProgram keeps go cue and tolerates partial cues; legacy full packs unchanged", () => {
  const ref = (id) => ({ id, name: id, url: `https://x/${id}.mp3`, durationSec: 1 });
  const base = {
    id: "x", name: "n", status: "published", draftUpdatedAt: "t", publishedVersion: 1,
    items: [], skin: { id: "s", options: { pointColor: "#fff", nextLeadSec: 10 } },
  };
  const partial = validateProgram({ ...base, skin: { ...base.skin, voicePack: { id: "p", name: "P", cues: { countdown5: ref("a"), go: ref("g") } } } });
  assert.deepEqual(Object.keys(partial.skin.voicePack.cues).sort(), ["countdown5", "go"]);
  const legacyCues = Object.fromEntries(["countdown5", "countdown4", "countdown3", "countdown2", "countdown1", "restStart"].map((k) => [k, ref(k)]));
  const legacy = validateProgram({ ...base, skin: { ...base.skin, voicePack: { id: "p", name: "P", cues: legacyCues } } });
  assert.equal(Object.keys(legacy.skin.voicePack.cues).length, 6);
  assert.equal(legacy.skin.voicePack.cues.go, undefined);
});
