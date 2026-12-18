import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import initSqlJs from "sql.js";
import { matchRoute } from "../src/router-match.ts";
import { buildProgramUsageMap, skinDeleteBlockReason } from "../src/skins-helpers.ts";

test("skin and screen route matching", () => {
  assert.equal(matchRoute("GET", "/api/admin/v1/skins")?.name, "skins-list");
  assert.equal(matchRoute("POST", "/api/admin/v1/skins")?.name, "skins-create");
  assert.equal(matchRoute("GET", "/api/admin/v1/skins/neon-arcade")?.name, "skins-detail");
  assert.equal(matchRoute("PATCH", "/api/admin/v1/skins/neon-arcade")?.name, "skins-update");
  assert.equal(matchRoute("DELETE", "/api/admin/v1/skins/neon-arcade")?.name, "skins-delete");

  const skinId = "11111111-1111-1111-1111-111111111111";
  const screenId = "22222222-2222-2222-2222-222222222222";
  const base = `/api/admin/v1/skins/${skinId}/screens`;
  assert.equal(matchRoute("GET", base)?.name, "screens-list");
  assert.equal(matchRoute("POST", `${base}/reorder`)?.name, "screens-reorder");
  assert.equal(matchRoute("POST", base)?.name, "screens-create");
  assert.equal(matchRoute("GET", `${base}/${screenId}/usage`)?.name, "screens-usage");
  assert.equal(matchRoute("POST", `${base}/${screenId}/duplicate`)?.name, "screens-duplicate");
  assert.equal(matchRoute("POST", `${base}/${screenId}/move`)?.name, "screens-move");
  assert.equal(matchRoute("GET", `${base}/${screenId}`)?.name, "screens-detail");
  assert.equal(matchRoute("PATCH", `${base}/${screenId}`)?.name, "screens-update");
  assert.equal(matchRoute("DELETE", `${base}/${screenId}`)?.name, "screens-delete");
});

test("video and program route matching", () => {
  assert.equal(matchRoute("GET", "/api/admin/v1/videos")?.name, "videos-list");
  assert.equal(matchRoute("POST", "/api/admin/v1/videos/upload")?.name, "videos-upload");
  assert.equal(matchRoute("GET", "/api/admin/v1/videos/bucket")?.name, "videos-bucket-list");
  assert.equal(matchRoute("POST", "/api/admin/v1/videos/bucket/register")?.name, "videos-bucket-register");
  assert.equal(matchRoute("GET", "/api/admin/v1/videos/vid-1")?.name, "videos-detail");
  assert.equal(matchRoute("POST", "/api/admin/v1/programs/p1/publish")?.name, "programs-publish");
  assert.equal(matchRoute("GET", "/api/admin/v1/programs/p1/versions")?.name, "programs-versions");
  assert.equal(matchRoute("PUT", "/api/admin/v1/programs/p1")?.name, "programs-save");
});
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
  return { DB: D1, sql: db };
}

/** GET /api/admin/v1/skins 와 같은 목록: 라우트 소스에 적힌 ORDER BY 를 그대로 실행하고, 삭제 차단 사유를 같은 규칙으로 계산한다. */
async function listSkins(env) {
  const src = fs.readFileSync(path.join(root, "src/routes/skins.ts"), "utf8");
  const m = src.match(/SELECT \* FROM skins (ORDER BY [^`]*)`/);
  assert.ok(m, "skins list ORDER BY not found");
  const res = env.sql.exec(`SELECT * FROM skins ${m[1]}`)[0];
  const skins = (res?.values ?? []).map((v) => Object.fromEntries(res.columns.map((c, i) => [c, v[i]])));
  const usage = await buildProgramUsageMap(env.DB);
  const builtinCount = skins.filter((r) => r.is_builtin).length;
  return {
    items: skins.map((row) => ({
      slug: row.slug,
      isActive: !!row.is_active,
      deleteBlockedReason: skinDeleteBlockReason({
        isBuiltin: !!row.is_builtin,
        builtinCount,
        programCount: (usage.get(row.slug) ?? []).length,
      }),
    })),
  };
}

function addSkin(env, id, { builtin = 0, createdAt = "2026-01-01", active = 1 } = {}) {
  env.sql.run(
    `INSERT INTO skins (id, slug, name, tone, kind, tokens, is_active, is_builtin, created_at, updated_at) VALUES (?, ?, ?, 'dark', 'html', '{}', ?, ?, ?, ?)`,
    [id, id, `QA-TEST ${id}`, active, builtin, createdAt, createdAt],
  );
}

test("skins list: custom skins first (newest first), then builtin skins", async () => {
  const env = await createEnv();
  addSkin(env, "builtin-a", { builtin: 1, createdAt: "2026-11-19T04:35:34.695+00:00" });
  addSkin(env, "builtin-old", { builtin: 1, createdAt: "2026-11-13T07:52:32.688+00:00" });
  addSkin(env, "custom-old", { createdAt: "2026-11-18T05:30:12.127+00:00" });
  addSkin(env, "custom-mid", { createdAt: "2026-12-16T11:29:42.873Z" });
  // 비활성으로 등록된 베타 스킨도 맨 위에 온다
  addSkin(env, "custom-newest-inactive", { createdAt: "2026-12-18T02:42:12.949Z", active: 0 });
  const { items } = await listSkins(env);
  assert.deepEqual(
    items.map((s) => s.slug),
    ["custom-newest-inactive", "custom-mid", "custom-old", "builtin-a", "builtin-old"],
  );
});

test("skins list: a TV-only reference no longer marks a skin as delete-blocked", async () => {
  const env = await createEnv();
  addSkin(env, "builtin-a", { builtin: 1 });
  addSkin(env, "custom-tv", { createdAt: "2026-12-18T00:00:00Z" });
  env.sql.run(
    `INSERT INTO stores (id, name, code, created_at, updated_at) VALUES ('st1', 'QA-TEST 지점', 'QAT', '2026-01-01', '2026-01-01')`,
  );
  env.sql.run(
    `INSERT INTO devices (id, store_id, skin_id, name, code, status, status_label, app_version, seen_label, created_at, updated_at) VALUES ('d1', 'st1', 'custom-tv', 'QA TV', 'TV-QAT1', 'ok', 'ok', '1', '방금 전', '2026-01-01', '2026-01-01')`,
  );
  const { items } = await listSkins(env);
  assert.equal(items.find((s) => s.slug === "custom-tv").deleteBlockedReason, null);
});
