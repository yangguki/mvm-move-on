import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";
import { handleSkinDeleteWithDb as handleSkinDelete, skinDeleteBlockReason } from "../src/skins-helpers.ts";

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
    async batch(stmts) {
      const out = [];
      db.run("BEGIN");
      try {
        for (const st of stmts) out.push(await st.run());
        db.run("COMMIT");
      } catch (e) {
        db.run("ROLLBACK");
        throw e;
      }
      return out;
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

const del = (env, id) => handleSkinDelete(req(`/skins/${id}`, { method: "DELETE" }), env, id);
const count = (env, sql) => Number(env.sql.exec(sql)[0].values[0][0]);

function addSkin(env, id, { builtin = 0 } = {}) {
  env.sql.run(
    `INSERT INTO skins (id, slug, name, tone, kind, tokens, is_active, is_builtin, created_at, updated_at) VALUES (?, ?, ?, 'dark', 'html', '{}', 1, ?, '2026-01-01', '2026-01-01')`,
    [id, id, `QA-TEST ${id}`, builtin],
  );
}
function addScreen(env, id, skinId) {
  env.sql.run(
    `INSERT INTO skin_screens (id, skin_id, title, html, css, created_at, updated_at) VALUES (?, ?, ?, '', '', '2026-01-01', '2026-01-01')`,
    [id, skinId, id],
  );
}

test("rule: in-use wins, last builtin blocked, builtin otherwise allowed", () => {
  assert.equal(skinDeleteBlockReason({ isBuiltin: true, builtinCount: 6, programCount: 0, deviceCount: 0 }), null);
  assert.equal(skinDeleteBlockReason({ isBuiltin: true, builtinCount: 1, programCount: 0, deviceCount: 0 }), "last_builtin");
  assert.equal(skinDeleteBlockReason({ isBuiltin: true, builtinCount: 1, programCount: 1, deviceCount: 0 }), "in_use");
  // 예전 TV(devices.skin_id) 연결은 더 이상 삭제를 막지 않는다
  assert.equal(skinDeleteBlockReason({ isBuiltin: false, builtinCount: 0, programCount: 0, deviceCount: 2 }), null);
  assert.equal(skinDeleteBlockReason({ isBuiltin: true, builtinCount: 1, programCount: 0, deviceCount: 2 }), "last_builtin");
  assert.equal(skinDeleteBlockReason({ isBuiltin: false, builtinCount: 0, programCount: 0, deviceCount: 0 }), null);
});

test("builtin skin can be deleted when another builtin remains; its screens go with it", async () => {
  const env = await createEnv();
  addSkin(env, "qa-b1", { builtin: 1 });
  addSkin(env, "qa-b2", { builtin: 1 });
  addScreen(env, "s1", "qa-b1");
  addScreen(env, "s2", "qa-b1");
  addScreen(env, "s3", "qa-b2");
  const r = await del(env, "qa-b1");
  assert.equal(r.status, 200);
  assert.equal(count(env, `SELECT COUNT(*) FROM skins WHERE id = 'qa-b1'`), 0);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id = 'qa-b1'`), 0);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id = 'qa-b2'`), 1);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id NOT IN (SELECT id FROM skins)`), 0);
});

test("last builtin skin is blocked with guidance and nothing is deleted", async () => {
  const env = await createEnv();
  addSkin(env, "qa-only", { builtin: 1 });
  addSkin(env, "qa-custom");
  addScreen(env, "s1", "qa-only");
  const r = await del(env, "qa-only");
  assert.equal(r.status, 409);
  const body = await r.json();
  assert.equal(body.reason, "last_builtin");
  assert.match(body.message, /마지막으로 남은 기본 제공 스킨/);
  assert.equal(count(env, `SELECT COUNT(*) FROM skins WHERE id = 'qa-only'`), 1);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id = 'qa-only'`), 1);
  // custom skin still deletable
  assert.equal((await del(env, "qa-custom")).status, 200);
});

test("skin used by a program is blocked with 409; a TV-only reference does not block", async () => {
  const env = await createEnv();
  addSkin(env, "qa-prog");
  addSkin(env, "qa-tv");
  addSkin(env, "qa-b", { builtin: 1 });
  addScreen(env, "s1", "qa-prog");
  env.sql.run(
    `INSERT INTO programs (id, name, status, draft, draft_updated_at, created_at, updated_at) VALUES ('p1', 'QA-TEST 프로그램', 'draft', ?, '2026-01-01', '2026-01-01', '2026-01-01')`,
    [JSON.stringify({ skin: { id: "qa-prog" }, items: [] })],
  );
  env.sql.run(
    `INSERT INTO stores (id, name, code, created_at, updated_at) VALUES ('st1', 'QA-TEST 지점', 'QAT', '2026-01-01', '2026-01-01')`,
  );
  env.sql.run(
    `INSERT INTO devices (id, store_id, skin_id, name, code, status, status_label, app_version, seen_label, created_at, updated_at) VALUES ('d1', 'st1', 'qa-tv', 'QA TV', 'TV-QAT1', 'ok', 'ok', '1', '방금 전', '2026-01-01', '2026-01-01')`,
  );
  const r1 = await del(env, "qa-prog");
  assert.equal(r1.status, 409);
  assert.equal((await r1.json()).reason, "in_use");
  assert.equal(count(env, `SELECT COUNT(*) FROM skins WHERE id IN ('qa-prog','qa-tv')`), 2);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id = 'qa-prog'`), 1);
});

test("skin referenced only by devices.skin_id is deleted and its TV moves to the fallback skin", async () => {
  const env = await createEnv();
  addSkin(env, "qa-tv");
  addSkin(env, "qa-other");
  addSkin(env, "qa-builtin", { builtin: 1 });
  addSkin(env, "qa-builtin-2", { builtin: 1 });
  addScreen(env, "s1", "qa-tv");
  env.sql.run(
    `INSERT INTO stores (id, name, code, created_at, updated_at) VALUES ('st1', 'QA-TEST 지점', 'QAT', '2026-01-01', '2026-01-01')`,
  );
  env.sql.run(
    `INSERT INTO devices (id, store_id, skin_id, name, code, status, status_label, app_version, seen_label, created_at, updated_at) VALUES ('d1', 'st1', 'qa-tv', 'QA TV', 'TV-QAT1', 'ok', 'ok', '1', '방금 전', '2026-01-01', '2026-01-01')`,
  );
  const r = await del(env, "qa-tv");
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.reassignedDevices, 1);
  assert.equal(body.fallbackSkinId, "qa-builtin");
  assert.equal(count(env, `SELECT COUNT(*) FROM skins WHERE id = 'qa-tv'`), 0);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id = 'qa-tv'`), 0);
  assert.equal(count(env, `SELECT COUNT(*) FROM devices WHERE id = 'd1' AND skin_id = 'qa-builtin'`), 1);
  assert.equal(count(env, `SELECT COUNT(*) FROM devices`), 1);
});

test("inactive builtin fallback is skipped in favour of an active builtin", async () => {
  const env = await createEnv();
  addSkin(env, "qa-tv");
  addSkin(env, "qa-b-old", { builtin: 1 });
  env.sql.run(`UPDATE skins SET is_active = 0, created_at = '2025-01-01' WHERE id = 'qa-b-old'`);
  addSkin(env, "qa-b-active", { builtin: 1 });
  env.sql.run(
    `INSERT INTO stores (id, name, code, created_at, updated_at) VALUES ('st1', 'QA-TEST 지점', 'QAT', '2026-01-01', '2026-01-01')`,
  );
  env.sql.run(
    `INSERT INTO devices (id, store_id, skin_id, name, code, status, status_label, app_version, seen_label, created_at, updated_at) VALUES ('d1', 'st1', 'qa-tv', 'QA TV', 'TV-QAT1', 'ok', 'ok', '1', '방금 전', '2026-01-01', '2026-01-01')`,
  );
  const r = await del(env, "qa-tv");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).fallbackSkinId, "qa-b-active");
});

test("builtin skin referenced by a TV can be deleted when another builtin remains; TV moves to that builtin", async () => {
  const env = await createEnv();
  addSkin(env, "qa-b1", { builtin: 1 });
  addSkin(env, "qa-b2", { builtin: 1 });
  env.sql.run(
    `INSERT INTO stores (id, name, code, created_at, updated_at) VALUES ('st1', 'QA-TEST 지점', 'QAT', '2026-01-01', '2026-01-01')`,
  );
  env.sql.run(
    `INSERT INTO devices (id, store_id, skin_id, name, code, status, status_label, app_version, seen_label, created_at, updated_at) VALUES ('d1', 'st1', 'qa-b1', 'QA TV', 'TV-QAT1', 'ok', 'ok', '1', '방금 전', '2026-01-01', '2026-01-01')`,
  );
  assert.equal((await del(env, "qa-b1")).status, 200);
  assert.equal(count(env, `SELECT COUNT(*) FROM devices WHERE skin_id = 'qa-b2'`), 1);
  // 마지막 builtin 은 TV 가 없어도 여전히 막힌다
  assert.equal((await del(env, "qa-b2")).status, 409);
  assert.equal(count(env, `SELECT COUNT(*) FROM devices WHERE skin_id = 'qa-b2'`), 1);
});


test("inactive beta-registered skin (is_active = 0) with 19 screens can be deleted; screens go with it", async () => {
  const env = await createEnv();
  addSkin(env, "qa-b", { builtin: 1 });
  addSkin(env, "qa-beta-inactive");
  env.sql.run(`UPDATE skins SET is_active = 0 WHERE id = 'qa-beta-inactive'`);
  for (let i = 0; i < 19; i += 1) addScreen(env, `beta-s${i}`, "qa-beta-inactive");
  const r = await del(env, "qa-beta-inactive");
  assert.equal(r.status, 200);
  assert.equal(count(env, `SELECT COUNT(*) FROM skins WHERE id = 'qa-beta-inactive'`), 0);
  assert.equal(count(env, `SELECT COUNT(*) FROM skin_screens WHERE skin_id = 'qa-beta-inactive'`), 0);
  assert.equal(count(env, `SELECT COUNT(*) FROM skins WHERE id = 'qa-b'`), 1);
});
