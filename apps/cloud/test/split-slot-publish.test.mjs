import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import initSqlJs from "sql.js";
import { handleProgramPublish } from "../src/routes/programs.ts";
import { presentPlayerProgramSnapshot } from "@mvn/shared";

// 분할(2·3분할) 화면 슬롯별 영상: 서버 게시 검사 + 스냅샷 호환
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

const SPLIT3 =
  '<div><div data-mvn-video="0" data-mvn-slot-label="01"></div><div data-mvn-video="1" data-mvn-slot-label="02"></div><div data-mvn-video="2" data-mvn-slot-label="03"></div></div>';
const SINGLE = '<div><div data-mvn-video></div></div>';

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
      async first() {
        return sqlRows(db, sql, params)[0] ?? null;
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
  db.run(`INSERT INTO skins (id, slug, name, tone, kind, tokens, created_at, updated_at) VALUES ('sk', 'space', '스페이스', 't', 'html', '{}', ?, ?)`, [now, now]);
  const screen = (id, html, order) =>
    db.run(
      `INSERT INTO skin_screens (id, skin_id, title, html, css, has_video_slot, has_next_video_slot, title_only, sort_order, version, created_at, updated_at) VALUES (?, 'sk', ?, ?, '', 1, 0, 0, ?, 1, ?, ?)`,
      [id, id, html, order, now, now],
    );
  screen("ex1", SINGLE, 0);
  screen("ex3", SPLIT3, 1);
  for (const id of ["va", "vb", "vc"]) {
    db.run(
      `INSERT INTO videos (id, name, url, duration_sec, thumbnail_url, width, height, status, source_type, created_at, updated_at) VALUES (?, ?, ?, 4, '', 1920, 1080, 'ready', 'url', ?, ?)`,
      [id, `QA-TEST-${id}`, `/v/${id}.mp4`, now, now],
    );
  }
  return { DB, db, VIDEOS_BUCKET: { async put() {}, async delete() {} }, R2_PUBLIC_BASE_URL: "https://cdn.example.com" };
}

function insertProgram(env, id, items) {
  const now = new Date().toISOString();
  const draft = { skin: { id: "space", options: { pointColor: "#C8F31D", nextLeadSec: 10 } }, items };
  env.db.run(
    `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at) VALUES (?, 'QA-TEST-prog', 'draft', ?, ?, NULL, ?, ?)`,
    [id, JSON.stringify(draft), now, now, now],
  );
}

async function publish(env, id) {
  const res = await handleProgramPublish(new Request("https://x", { method: "POST" }), env, id);
  const body = await res.json();
  const row = sqlRows(env.db, `SELECT snapshot FROM program_versions WHERE program_id = ? ORDER BY version DESC LIMIT 1`, [id])[0];
  return { status: res.status, body, snapshot: row ? JSON.parse(row.snapshot) : null };
}

test("publish is blocked (400, slot labels) when a split-screen slot has no video", async () => {
  const env = await createEnv();
  insertProgram(env, "p1", [
    { id: "s1", type: "exercise", durationSec: 8, videoId: "va", slotVideoIds: ["va", "vb", ""], screenId: "ex3", label: "3분할" },
  ]);
  const r = await publish(env, "p1");
  assert.equal(r.status, 400);
  assert.match(JSON.stringify(r.body), /분할 화면/);
  assert.match(JSON.stringify(r.body), /03/);
  assert.equal(r.snapshot, null);
});

test("split step with all slots publishes; snapshot keeps videoId + slotVideoIds and freezes every slot video", async () => {
  const env = await createEnv();
  insertProgram(env, "p2", [
    { id: "s1", type: "exercise", durationSec: 8, videoId: "va", slotVideoIds: ["va", "vb", "vc"], screenId: "ex3" },
  ]);
  const r = await publish(env, "p2");
  assert.equal(r.status, 200);
  const step = r.snapshot.items[0];
  assert.equal(step.videoId, "va"); // 기존 단일 필드 유지 → 현재 플레이어도 슬롯 0 은 재생
  assert.deepEqual(step.slotVideoIds, ["va", "vb", "vc"]);
  assert.deepEqual(Object.keys(r.snapshot.videos).sort(), ["va", "vb", "vc"]);
  const played = presentPlayerProgramSnapshot(r.snapshot, { publishedVersion: 1, publishedAt: "x" });
  assert.deepEqual(played.playItems[0].slotVideos.map((v) => v.id), ["va", "vb", "vc"]);
});

test("single-slot (1분할) program snapshot is unchanged: no slotVideoIds, no slotVideos", async () => {
  const env = await createEnv();
  insertProgram(env, "p3", [{ id: "s1", type: "exercise", durationSec: 8, videoId: "va", screenId: "ex1" }]);
  const r = await publish(env, "p3");
  assert.equal(r.status, 200);
  assert.equal("slotVideoIds" in r.snapshot.items[0], false);
  assert.deepEqual(Object.keys(r.snapshot.videos), ["va"]);
  const played = presentPlayerProgramSnapshot(r.snapshot, { publishedVersion: 1, publishedAt: "x" });
  assert.equal("slotVideos" in played.playItems[0], false);
});
