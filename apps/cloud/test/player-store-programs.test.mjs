import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import initSqlJs from "sql.js";
import { signDeviceToken } from "../src/auth/device-token.ts";
import { handlePlayerProgramsList } from "../src/routes/player-device.ts";
import { handlePlayerProgramDetail } from "../src/routes/player.ts";

const __dirname = path.join(process.cwd(), "test");
const MIGRATIONS = ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql", "0004_audio.sql", "0005_store_programs.sql"];
const DEVICE_SECRET = "test-device-secret";
const NOW = "2026-01-01T00:00:00.000Z";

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
  db.run("PRAGMA foreign_keys = ON");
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
          return { meta: { changes: db.getRowsModified() } };
        },
      };
      return stmt;
    },
  };
  const prog = (id, name, published) => {
    db.run(
      `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at, rev) VALUES (?, ?, ?, '{}', ?, ?, ?, ?, 0)`,
      [id, name, published ? "published" : "draft", NOW, published ? 1 : null, NOW, NOW],
    );
    if (published) {
      db.run(`INSERT INTO program_versions (id, program_id, version, published_at, snapshot) VALUES (?, ?, 1, ?, ?)`, [
        `v-${id}`,
        id,
        NOW,
        JSON.stringify({ id, name, items: [], skin: { id: "x", options: {} } }),
      ]);
    }
  };
  prog("p-a", "A 프로그램", true);
  prog("p-b", "B 프로그램", true);
  prog("p-c", "C 프로그램", true);
  prog("p-draft", "D 초안", false);
  prog("p-legacy", "L 예전 배정", true);
  const store = (id, programId) =>
    db.run(`INSERT INTO stores (id, name, code, is_active, program_id, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)`, [id, id, id, programId, NOW, NOW]);
  const device = (id, storeId) =>
    db.run(
      `INSERT INTO devices (id, store_id, skin_id, name, code, status, status_label, app_version, seen_label, created_at, updated_at)
       SELECT ?, ?, id, ?, ?, 'ok', 'ok', '1', '방금 전', ?, ? FROM skins LIMIT 1`,
      [id, storeId, id, id, NOW, NOW],
    );
  db.run(`INSERT INTO skins (id, slug, name, tone, tokens, is_active, created_at, updated_at) VALUES ('sk', 'sk', 'sk', 'dark', '{}', 1, ?, ?)`, [NOW, NOW]);
  store("s-multi", null);
  store("s-hidden", "p-legacy");
  store("s-fallback", "p-legacy");
  store("s-empty", null);
  for (const s of ["s-multi", "s-hidden", "s-fallback", "s-empty"]) device(`d-${s}`, s);
  const sp = (storeId, programId, order, visible) =>
    db.run(`INSERT INTO store_programs (store_id, program_id, sort_order, is_visible, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, [storeId, programId, order, visible, NOW, NOW]);
  // s-multi: C(0), A(1), B(1, 이름 순으로 A 다음), 숨김 없음. 초안은 노출로 넣어도 제외돼야 함
  sp("s-multi", "p-c", 0, 1);
  sp("s-multi", "p-b", 1, 1);
  sp("s-multi", "p-a", 1, 1);
  sp("s-multi", "p-draft", 2, 1);
  // s-hidden: 행은 있지만 모두 숨김. stores.program_id 는 p-legacy
  sp("s-hidden", "p-a", 0, 0);
  return { DB, db, JWT_DEVICE_SECRET: DEVICE_SECRET };
}

async function deviceReq(store, p) {
  const token = await signDeviceToken({ JWT_DEVICE_SECRET: DEVICE_SECRET }, store, `d-${store}`);
  return new Request(`http://local/api/player/v1${p}`, { headers: { "X-Device-Token": token } });
}
async function list(env, store) {
  const res = await handlePlayerProgramsList(await deviceReq(store, "/programs"), env);
  return { s: res.status, j: await res.json() };
}
async function detail(env, store, id) {
  return (await handlePlayerProgramDetail(await deviceReq(store, `/programs/${id}`), env, id)).status;
}

test("list: multiple exposed programs ordered by sort_order then name; unpublished excluded; item shape unchanged", async () => {
  const env = await createEnv();
  const r = await list(env, "s-multi");
  assert.equal(r.s, 200);
  assert.deepEqual(r.j.items.map((i) => i.id), ["p-c", "p-a", "p-b"]);
  assert.deepEqual(Object.keys(r.j.items[0]).sort(), ["id", "name", "publishedAt", "publishedVersion"]);
});

test("detail: allowed only for exposed programs", async () => {
  const env = await createEnv();
  assert.equal(await detail(env, "s-multi", "p-a"), 200);
  assert.equal(await detail(env, "s-multi", "p-c"), 200);
  assert.equal(await detail(env, "s-multi", "p-draft"), 404);
  assert.equal(await detail(env, "s-multi", "p-legacy"), 404);
  assert.equal(await detail(env, "s-multi", "missing"), 404);
});

test("hidden rows are excluded; all hidden means empty list without fallback", async () => {
  const env = await createEnv();
  env.db.run(`UPDATE store_programs SET is_visible = 0 WHERE store_id = 's-multi' AND program_id = 'p-a'`);
  assert.deepEqual((await list(env, "s-multi")).j.items.map((i) => i.id), ["p-c", "p-b"]);
  assert.equal(await detail(env, "s-multi", "p-a"), 404);

  const hidden = await list(env, "s-hidden");
  assert.deepEqual(hidden.j.items, []);
  assert.equal(await detail(env, "s-hidden", "p-legacy"), 404);
  assert.equal(await detail(env, "s-hidden", "p-a"), 404);
});

test("fallback to stores.program_id only when the store has zero store_programs rows", async () => {
  const env = await createEnv();
  assert.deepEqual((await list(env, "s-fallback")).j.items.map((i) => i.id), ["p-legacy"]);
  assert.equal(await detail(env, "s-fallback", "p-legacy"), 200);
  assert.equal(await detail(env, "s-fallback", "p-a"), 404);
  assert.deepEqual((await list(env, "s-empty")).j.items, []);
  assert.equal(await detail(env, "s-empty", "p-a"), 404);
  // 예전 배정 프로그램이 미발행이면 빈 목록
  env.db.run(`UPDATE programs SET published_version = NULL WHERE id = 'p-legacy'`);
  assert.deepEqual((await list(env, "s-fallback")).j.items, []);
});
