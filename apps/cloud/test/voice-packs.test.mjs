import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import initSqlJs from "sql.js";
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

import { handleAudioUpload } from "../src/routes/audio.ts";
import {
  handleVoicePackCreate,
  handleVoicePackCueClear,
  handleVoicePackCueSet,
  handleVoicePackCuesPatch,
  handleVoicePackDelete,
  handleVoicePackGet,
  handleVoicePackUpdate,
  handleVoicePacksList,
} from "../src/routes/voice-packs.ts";

function mp3Bytes(size = 64) {
  const b = new Uint8Array(size);
  b.set([0x49, 0x44, 0x33, 0x04, 0x00]);
  return b;
}

async function uploadAudio(env, kind, name) {
  const body = mp3Bytes();
  const res = await handleAudioUpload(
    new Request(`https://x/api/admin/v1/audio/upload?kind=${kind}`, {
      method: "POST",
      headers: { "Content-Type": "audio/mpeg", "Content-Length": String(body.byteLength), "X-File-Name": name },
      body,
    }),
    env,
  );
  return (await res.json()).id;
}

const jsonReq = (method, body) => new Request("https://x", { method, body: JSON.stringify(body) });

async function createPack(env, body) {
  const res = await handleVoicePackCreate(jsonReq("POST", body), env);
  return { status: res.status, body: await res.json() };
}

test("voice pack routes are admin-only", () => {
  for (const [method, p, name] of [
    ["GET", "/api/admin/v1/voice-packs", "voice-packs-list"],
    ["POST", "/api/admin/v1/voice-packs", "voice-packs-create"],
    ["GET", "/api/admin/v1/voice-packs/abc", "voice-packs-detail"],
    ["PATCH", "/api/admin/v1/voice-packs/abc", "voice-packs-update"],
    ["DELETE", "/api/admin/v1/voice-packs/abc", "voice-packs-delete"],
    ["PATCH", "/api/admin/v1/voice-packs/abc/cues", "voice-packs-cues-patch"],
    ["PUT", "/api/admin/v1/voice-packs/abc/cues/go", "voice-packs-cue-set"],
    ["DELETE", "/api/admin/v1/voice-packs/abc/cues/go", "voice-packs-cue-clear"],
  ]) {
    const m = matchRoute(method, p);
    assert.equal(m?.name, name, `${method} ${p}`);
    assert.equal(m?.auth, "admin");
  }
  assert.equal(matchRoute("PUT", "/api/admin/v1/voice-packs/abc/cues/go")?.params.cue, "go");
});

test("create/list/get/rename; cues optional; resolved cue info", async () => {
  const env = await createEnv();
  const v5 = await uploadAudio(env, "voice", "QA-TEST-5.mp3");
  const empty = await createPack(env, { name: "QA-TEST-pack" });
  assert.equal(empty.status, 201);
  assert.deepEqual(empty.body.cues, {});
  assert.equal(empty.body.resolvedCues.go, null);

  const withCue = await createPack(env, { name: "QA-TEST-pack2", cues: { countdown5: v5 } });
  assert.equal(withCue.status, 201);
  assert.equal(withCue.body.resolvedCues.countdown5.id, v5);
  assert.equal(withCue.body.resolvedCues.countdown5.name, "QA-TEST-5");

  assert.equal((await createPack(env, { name: " " })).status, 400);
  const list = await (await handleVoicePacksList(new Request("https://x"), env)).json();
  assert.equal(list.items.length, 2);
  assert.equal((await handleVoicePackGet(new Request("https://x"), env, empty.body.id)).status, 200);
  assert.equal((await handleVoicePackGet(new Request("https://x"), env, "nope")).status, 404);

  const renamed = await handleVoicePackUpdate(jsonReq("PATCH", { name: "QA-TEST-renamed" }), env, empty.body.id);
  assert.equal((await renamed.json()).name, "QA-TEST-renamed");
  assert.equal((await handleVoicePackUpdate(jsonReq("PATCH", { name: "" }), env, empty.body.id)).status, 400);
});

test("cue validation: unknown key, missing audio, music kind -> 400; missing cues allowed", async () => {
  const env = await createEnv();
  const voice = await uploadAudio(env, "voice", "QA-TEST-go.mp3");
  const music = await uploadAudio(env, "music", "QA-TEST-bgm.mp3");
  const pack = (await createPack(env, { name: "QA-TEST-pack" })).body;

  assert.equal((await createPack(env, { name: "QA-TEST-x", cues: { restStart: voice } })).status, 400);
  assert.equal((await createPack(env, { name: "QA-TEST-x", cues: { go: "missing" } })).status, 400);
  assert.equal((await createPack(env, { name: "QA-TEST-x", cues: { go: music } })).status, 400);

  const patch = (body) => handleVoicePackCuesPatch(jsonReq("PATCH", body), env, pack.id);
  const ok = await patch({ cues: { go: voice, countdown1: voice } });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).cues, { go: voice, countdown1: voice });
  const cleared = await patch({ countdown1: null });
  assert.deepEqual((await cleared.json()).cues, { go: voice });
  assert.equal((await patch({ bogus: voice })).status, 400);
  assert.equal((await patch({ go: music })).status, 400);
  assert.equal((await handleVoicePackCuesPatch(jsonReq("PATCH", { go: voice }), env, "nope")).status, 404);

  const set = await handleVoicePackCueSet(jsonReq("PUT", { audioId: voice }), env, pack.id, "countdown3");
  assert.equal(set.status, 200);
  assert.equal((await set.json()).cues.countdown3, voice);
  assert.equal((await handleVoicePackCueSet(jsonReq("PUT", { audioId: voice }), env, pack.id, "rest10")).status, 400);
  assert.equal((await handleVoicePackCueSet(jsonReq("PUT", {}), env, pack.id, "go")).status, 400);
  const clr = await handleVoicePackCueClear(new Request("https://x", { method: "DELETE" }), env, pack.id, "countdown3");
  assert.equal((await clr.json()).cues.countdown3, undefined);
  assert.equal((await handleVoicePackCueClear(new Request("https://x", { method: "DELETE" }), env, pack.id, "nope")).status, 400);
});

function insertProgram(db, id, name, options, publishedOptions) {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at) VALUES (?, ?, 'published', ?, ?, ?, ?, ?)`,
    [id, name, JSON.stringify({ skin: { options }, items: [] }), now, publishedOptions ? 1 : null, now, now],
  );
  if (publishedOptions) {
    db.run(`INSERT INTO program_versions (id, program_id, version, published_at, snapshot) VALUES (?, ?, 1, ?, ?)`, [
      `${id}-v1`, id, now, JSON.stringify({ skin: { options: publishedOptions }, items: [] }),
    ]);
  }
}

test("delete: blocked 409 when a program uses the pack (draft or published); keeps cue audio", async () => {
  const env = await createEnv();
  const voice = await uploadAudio(env, "voice", "QA-TEST-go.mp3");
  const pack = (await createPack(env, { name: "QA-TEST-pack", cues: { go: voice } })).body;
  insertProgram(env.db, "QA-TEST-p1", "QA-TEST-draft", { voicePackId: pack.id }, null);
  insertProgram(env.db, "QA-TEST-p2", "QA-TEST-published", {}, { voicePackId: pack.id });
  const del = () => handleVoicePackDelete(new Request("https://x", { method: "DELETE" }), env, pack.id);
  const blocked = await del();
  assert.equal(blocked.status, 409);
  assert.deepEqual((await blocked.json()).programs.map((p) => p.id).sort(), ["QA-TEST-p1", "QA-TEST-p2"]);

  env.db.run("DELETE FROM programs");
  assert.equal((await del()).status, 200);
  assert.equal((await del()).status, 404);
  // cue 음원 행·객체는 그대로
  assert.equal(sqlRows(env.db, "SELECT COUNT(*) AS n FROM audio_assets")[0].n, 1);
  assert.equal(env.VIDEOS_BUCKET.objects.size, 1);
  assert.equal(sqlRows(env.db, "SELECT COUNT(*) AS n FROM voice_packs")[0].n, 0);
});
