import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import initSqlJs from "sql.js";
import { matchRoute } from "../src/router-match.ts";
import { newAccessPayload, signAccessToken } from "../src/auth/session.ts";
import { handleStoreProgramsGet, handleStoreProgramsPut } from "../src/routes/store-programs.ts";
import { handleStoreCreate, handleStoreDelete, handleStoreUpdate } from "../src/routes/stores.ts";

const __dirname = path.join(process.cwd(), "test");
const MIGRATIONS = ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql", "0004_audio.sql", "0005_store_programs.sql"];
const SECRET = "test-secret";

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
        sql,
        bind(...p) {
          params = p;
          return stmt;
        },
        params: () => params,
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
    async batch(stmts) {
      db.run("BEGIN");
      try {
        const out = [];
        for (const s of stmts) {
          db.run(s.sql, s.params());
          out.push({ meta: { changes: db.getRowsModified() } });
        }
        db.run("COMMIT");
        return out;
      } catch (e) {
        db.run("ROLLBACK");
        throw e;
      }
    },
  };
  const env = { DB, db, SESSION_SECRET: SECRET };
  const now = "2026-01-01T00:00:00.000Z";
  const prog = (id, name, published) =>
    db.run(
      `INSERT INTO programs (id, name, status, draft, draft_updated_at, published_version, created_at, updated_at, rev) VALUES (?, ?, ?, '{}', ?, ?, ?, ?, 0)`,
      [id, name, published ? "published" : "draft", now, published ? 1 : null, now, now],
    );
  prog("p-a", "A 프로그램", true);
  prog("p-b", "B 프로그램", true);
  prog("p-c", "C 프로그램", true);
  prog("p-draft", "D 초안", false);
  db.run(`INSERT INTO stores (id, name, code, is_active, program_id, created_at, updated_at) VALUES ('s1', '지점1', 'S1', 1, 'p-b', ?, ?)`, [now, now]);
  db.run(`INSERT INTO stores (id, name, code, is_active, program_id, created_at, updated_at) VALUES ('s2', '지점2', 'S2', 1, NULL, ?, ?)`, [now, now]);
  // 0005 이관 상태를 흉내: s1 의 stores.program_id 를 store_programs 에 옮긴 상태
  db.run(`INSERT INTO store_programs (store_id, program_id, sort_order, is_visible, created_at, updated_at) VALUES ('s1', 'p-b', 0, 1, ?, ?)`, [now, now]);
  return env;
}

async function req(method, url, body, role = "hq_admin") {
  const headers = { "content-type": "application/json" };
  if (role) {
    const token = await signAccessToken(SECRET, { ...newAccessPayload({ id: "u", email: "e", role, tokenVersion: 0 }), role });
    headers.cookie = `mvn_admin_session=${token}`;
  }
  return new Request(`http://localhost${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const rows = (env, sql, params = []) => sqlRows(env.db, sql, params);
const spRows = (env, store) =>
  rows(env, `SELECT program_id, sort_order, is_visible FROM store_programs WHERE store_id = ? ORDER BY sort_order, program_id`, [store]).map((r) => [
    r.program_id,
    r.sort_order,
    r.is_visible,
  ]);
const storeProgramId = (env, store) => rows(env, `SELECT program_id FROM stores WHERE id = ?`, [store])[0]?.program_id ?? null;

async function get(env, store, role) {
  const res = await handleStoreProgramsGet(await req("GET", `/api/admin/v1/stores/${store}/programs`, undefined, role), env, store);
  return { s: res.status, j: await res.json() };
}
async function put(env, store, body, role) {
  const res = await handleStoreProgramsPut(await req("PUT", `/api/admin/v1/stores/${store}/programs`, body, role), env, store);
  return { s: res.status, j: await res.json() };
}

test("routes are registered", () => {
  assert.equal(matchRoute("GET", "/api/admin/v1/stores/s1/programs")?.name, "store-programs-get");
  assert.equal(matchRoute("PUT", "/api/admin/v1/stores/s1/programs")?.name, "store-programs-put");
  assert.equal(matchRoute("GET", "/api/admin/v1/stores/s1/programs")?.auth, "admin");
  assert.equal(matchRoute("PATCH", "/api/admin/v1/stores/s1")?.name, "stores-update");
});

test("GET lists published programs with store exposure; ordered configured first", async () => {
  const env = await createEnv();
  const r = await get(env, "s1");
  assert.equal(r.s, 200);
  assert.equal(r.j.programId, "p-b");
  assert.deepEqual(
    r.j.items.map((i) => [i.programId, i.isVisible, i.sortOrder, i.exposed]),
    [
      ["p-b", true, 0, true],
      ["p-a", false, null, false],
      ["p-c", false, null, false],
    ],
  );
  assert.equal(r.j.items[0].publishedVersion, 1);
  const empty = await get(env, "s2");
  assert.ok(empty.j.items.every((i) => !i.exposed && i.sortOrder === null));
  assert.equal((await get(env, "nope")).s, 404);
});

test("hq only", async () => {
  const env = await createEnv();
  assert.equal((await get(env, "s1", "store_admin")).s, 403);
  assert.equal((await put(env, "s1", { items: [] }, "store_admin")).s, 403);
});

test("PUT replaces rows atomically and syncs stores.program_id to first visible", async () => {
  const env = await createEnv();
  const r = await put(env, "s1", {
    items: [
      { programId: "p-a", isVisible: false, sortOrder: 0 },
      { programId: "p-c", isVisible: true, sortOrder: 2 },
      { programId: "p-b", isVisible: true, sortOrder: 1 },
    ],
  });
  assert.equal(r.s, 200);
  assert.deepEqual(spRows(env, "s1"), [
    ["p-a", 0, 0],
    ["p-b", 1, 1],
    ["p-c", 2, 1],
  ]);
  assert.equal(storeProgramId(env, "s1"), "p-b");
  assert.equal(r.j.programId, "p-b");
  assert.deepEqual(
    r.j.items.map((i) => [i.programId, i.sortOrder, i.exposed]),
    [
      ["p-a", 0, false],
      ["p-b", 1, true],
      ["p-c", 2, true],
    ],
  );
  // 숨김만 남기면 NULL
  await put(env, "s1", { items: [{ programId: "p-a", isVisible: false, sortOrder: 0 }] });
  assert.equal(storeProgramId(env, "s1"), null);
  // 빈 목록이면 모두 삭제
  await put(env, "s1", { items: [] });
  assert.deepEqual(spRows(env, "s1"), []);
  // 다른 지점은 영향 없음
  assert.deepEqual(spRows(env, "s2"), []);
});

test("PUT validation", async () => {
  const env = await createEnv();
  const before = spRows(env, "s1");
  const cases = [
    {},
    { items: "x" },
    { items: [{ programId: "p-a", isVisible: true }] },
    { items: [{ programId: "p-a", isVisible: "yes", sortOrder: 0 }] },
    { items: [{ programId: "p-a", isVisible: true, sortOrder: -1 }] },
    { items: [{ programId: "p-a", isVisible: true, sortOrder: 1.5 }] },
    { items: [{ programId: "p-a", isVisible: true, sortOrder: 0 }, { programId: "p-a", isVisible: false, sortOrder: 1 }] },
    { items: [{ programId: "p-draft", isVisible: true, sortOrder: 0 }] },
    { items: [{ programId: "missing", isVisible: true, sortOrder: 0 }] },
  ];
  for (const body of cases) {
    const r = await put(env, "s1", body);
    assert.equal(r.s, 400, JSON.stringify(body));
  }
  assert.deepEqual(spRows(env, "s1"), before);
  assert.equal((await put(env, "nope", { items: [] })).s, 404);
});

test("PATCH /stores/:id programId keeps store_programs consistent", async () => {
  const env = await createEnv();
  await put(env, "s1", {
    items: [
      { programId: "p-b", isVisible: true, sortOrder: 0 },
      { programId: "p-c", isVisible: true, sortOrder: 5 },
    ],
  });
  let res = await handleStoreUpdate(await req("PATCH", "/api/admin/v1/stores/s1", { programId: "p-a" }), env, "s1");
  assert.equal(res.status, 200);
  assert.equal(storeProgramId(env, "s1"), "p-a");
  assert.deepEqual(spRows(env, "s1"), [
    ["p-a", 0, 1],
    ["p-b", 0, 0],
    ["p-c", 5, 0],
  ]);
  // 이름만 바꾸면 store_programs 그대로
  await handleStoreUpdate(await req("PATCH", "/api/admin/v1/stores/s1", { name: "지점1-수정" }), env, "s1");
  assert.equal(spRows(env, "s1").length, 3);
  // 해제: 모두 숨김, program_id NULL
  res = await handleStoreUpdate(await req("PATCH", "/api/admin/v1/stores/s1", { programId: null }), env, "s1");
  assert.equal(res.status, 200);
  assert.equal(storeProgramId(env, "s1"), null);
  assert.ok(spRows(env, "s1").every((r) => r[2] === 0));
});

test("new store starts empty", async () => {
  const env = await createEnv();
  const res = await handleStoreCreate(await req("POST", "/api/admin/v1/stores", { name: "QA-TEST 새 지점", code: "QANEW" }), env);
  assert.equal(res.status, 200);
  const id = (await res.json()).id;
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM store_programs WHERE store_id = ?`, [id])[0].n, 0);
});

test("store delete: blocked while a program is exposed; hidden-only rows do not block and cascade", async () => {
  const env = await createEnv();
  let res = await handleStoreDelete(await req("DELETE", "/api/admin/v1/stores/s1"), env, "s1");
  assert.equal(res.status, 409);
  await put(env, "s2", { items: [{ programId: "p-a", isVisible: true, sortOrder: 0 }] });
  res = await handleStoreDelete(await req("DELETE", "/api/admin/v1/stores/s2"), env, "s2");
  assert.equal(res.status, 409);
  await put(env, "s2", { items: [{ programId: "p-a", isVisible: false, sortOrder: 0 }] });
  res = await handleStoreDelete(await req("DELETE", "/api/admin/v1/stores/s2"), env, "s2");
  assert.equal(res.status, 200);
  assert.deepEqual(spRows(env, "s2"), []);
});

test("program delete blocked while exposed in store_programs; hidden-only rows are cleaned up and deleted", async () => {
  const { handleProgramDelete } = await import("../src/routes/programs.ts");
  const env = await createEnv();
  const del = async (id) => (await handleProgramDelete(await req("DELETE", `/api/admin/v1/programs/${id}`), env, id)).status;
  assert.equal(await del("p-b"), 409); // s1 에 노출
  await put(env, "s1", { items: [{ programId: "p-b", isVisible: false, sortOrder: 0 }] });
  assert.equal(storeProgramId(env, "s1"), null);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM store_programs WHERE program_id = 'p-b' AND is_visible = 0`)[0].n, 1);
  assert.equal(await del("p-b"), 200); // 숨김 행만 남으면 삭제 가능
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM store_programs WHERE program_id = 'p-b'`)[0].n, 0);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM programs WHERE id = 'p-b'`)[0].n, 0);
  assert.equal(await del("p-a"), 200);
  // 게시해도 자동 노출 없음
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM store_programs WHERE program_id = 'p-c'`)[0].n, 0);
});

test("stores list includes exposedCount (visible+published; fallback to stores.program_id when no rows)", async () => {
  const { handleStoresList } = await import("../src/routes/stores.ts");
  const env = await createEnv();
  const counts = async () =>
    Object.fromEntries((await (await handleStoresList(new Request("http://localhost/api/admin/v1/stores"), env)).json()).items.map((s) => [s.id, s.exposedCount]));
  let c = await counts();
  assert.equal(c.s1, 1); // 행 있음: p-b 노출
  assert.equal(c.s2, 0);
  await put(env, "s2", {
    items: [
      { programId: "p-a", isVisible: true, sortOrder: 0 },
      { programId: "p-c", isVisible: true, sortOrder: 1 },
      { programId: "p-b", isVisible: false, sortOrder: 2 },
    ],
  });
  c = await counts();
  assert.equal(c.s2, 2);
  await put(env, "s1", { items: [{ programId: "p-b", isVisible: false, sortOrder: 0 }] });
  c = await counts();
  assert.equal(c.s1, 0); // 모두 숨김 → 예전 지정으로 돌아가지 않음
});

test("program delete 409 lists store names", async () => {
  const { handleProgramDelete } = await import("../src/routes/programs.ts");
  const env = await createEnv();
  const res = await handleProgramDelete(await req("DELETE", "/api/admin/v1/programs/p-b"), env, "p-b");
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(body.stores, ["지점1"]);
  assert.match(body.message, /지점: 지점1/);
});

test("program delete: active store link -> 409 naming the active store", async () => {
  const { handleProgramDelete } = await import("../src/routes/programs.ts");
  const env = await createEnv();
  const res = await handleProgramDelete(await req("DELETE", "/api/admin/v1/programs/p-b"), env, "p-b");
  assert.equal(res.status, 409);
  assert.deepEqual((await res.json()).stores, ["지점1"]);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM programs WHERE id = 'p-b'`)[0].n, 1);
});

test("program delete: mix of active + disabled store links -> 409 naming only the active store", async () => {
  const { handleProgramDelete } = await import("../src/routes/programs.ts");
  const env = await createEnv();
  // s2 에는 숨김으로만 연결
  await put(env, "s2", { items: [{ programId: "p-b", isVisible: false, sortOrder: 0 }] });
  const res = await handleProgramDelete(await req("DELETE", "/api/admin/v1/programs/p-b"), env, "p-b");
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.deepEqual(body.stores, ["지점1"]);
  assert.doesNotMatch(body.message, /지점2/);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM store_programs WHERE program_id = 'p-b'`)[0].n, 2);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM programs WHERE id = 'p-b'`)[0].n, 1);
});

test("program delete: disabled-only store links -> cleans up rows and deletes program (200)", async () => {
  const { handleProgramDelete } = await import("../src/routes/programs.ts");
  const env = await createEnv();
  await put(env, "s1", { items: [{ programId: "p-b", isVisible: false, sortOrder: 0 }] });
  await put(env, "s2", { items: [{ programId: "p-b", isVisible: false, sortOrder: 0 }] });
  env.db.run(
    `INSERT INTO program_versions (id, program_id, version, snapshot, published_at) VALUES ('pv-qa-b', 'p-b', 1, '{}', '2026-01-01')`,
  );
  const res = await handleProgramDelete(await req("DELETE", "/api/admin/v1/programs/p-b"), env, "p-b");
  assert.equal(res.status, 200);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM store_programs WHERE program_id = 'p-b'`)[0].n, 0);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM program_versions WHERE program_id = 'p-b'`)[0].n, 0);
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM programs WHERE id = 'p-b'`)[0].n, 0);
  // 다른 프로그램의 행은 그대로
  assert.equal(rows(env, `SELECT COUNT(*) AS n FROM programs WHERE id IN ('p-a', 'p-c')`)[0].n, 2);
});

test("program delete: legacy stores.program_id pointing at the program still blocks", async () => {
  const { handleProgramDelete } = await import("../src/routes/programs.ts");
  const env = await createEnv();
  // s1 은 예전 방식 stores.program_id = p-b 가 남아 있음. store_programs 행을 모두 지워도 막혀야 한다.
  env.db.run(`DELETE FROM store_programs WHERE program_id = 'p-b'`);
  env.db.run(`UPDATE stores SET program_id = 'p-b' WHERE id = 's2'`);
  const res = await handleProgramDelete(await req("DELETE", "/api/admin/v1/programs/p-b"), env, "p-b");
  assert.equal(res.status, 409);
  assert.deepEqual((await res.json()).stores, ["지점1", "지점2"]);
});
