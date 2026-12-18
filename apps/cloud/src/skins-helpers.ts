import type { ProgramScreenUsageRow } from "@mvn/shared";
import { first, parseJsonColumn, query } from "./db";
import type { CloudEnv } from "./env";
import { json, nestConflict, nestError } from "./http";

type SkinTokens = Record<string, unknown>;

type SkinRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  tone: string;
  thumbnail_url: string | null;
  kind: string;
  tokens: string;
  is_active: number;
  is_builtin: number;
  created_at: string;
};

export function presentSkinRow(
  row: SkinRow & { device_count?: number; screen_count?: number },
  extra?: { usedInPrograms?: string[] },
) {
  const base = {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    tone: row.tone,
    thumbnailUrl: row.thumbnail_url,
    kind: row.kind,
    tokens: parseJsonColumn<SkinTokens>(row.tokens, {}),
    isActive: !!row.is_active,
    isBuiltin: !!row.is_builtin,
    createdAt: row.created_at,
    storeCount: row.device_count ?? 0,
    screenCount: row.screen_count,
  };
  return extra ? { ...base, ...extra } : base;
}

export async function findSkinByIdOrSlug(db: D1Database, idOrSlug: string): Promise<SkinRow | null> {
  const rows = await query<SkinRow>(db, `SELECT * FROM skins WHERE id = ? OR slug = ? LIMIT 1`, idOrSlug, idOrSlug);
  return rows[0] ?? null;
}

export async function buildProgramUsageMap(db: D1Database): Promise<Map<string, string[]>> {
  const programs = await query<{ id: string; name: string; draft: string; published_version: number | null }>(
    db,
    `SELECT id, name, draft, published_version FROM programs`,
  );
  const withPublished = programs.filter((p) => p.published_version != null);
  const versions =
    withPublished.length === 0
      ? []
      : await query<{ program_id: string; snapshot: string }>(
          db,
          `SELECT program_id, snapshot FROM program_versions WHERE ${withPublished.map(() => "(program_id = ? AND version = ?)").join(" OR ")}`,
          ...withPublished.flatMap((p) => [p.id, p.published_version]),
        );
  const versionByProgram = new Map(versions.map((v) => [v.program_id, v.snapshot]));
  const map = new Map<string, string[]>();
  for (const program of programs) {
    const draft = parseJsonColumn<{ skin?: { id?: string } }>(program.draft, {});
    const published = parseJsonColumn<{ skin?: { id?: string } }>(versionByProgram.get(program.id) ?? null, {});
    const slugs = [draft?.skin?.id, published?.skin?.id].filter(Boolean) as string[];
    for (const slug of slugs) {
      const existing = map.get(slug) ?? [];
      if (!existing.includes(program.name)) {
        existing.push(program.name);
        map.set(slug, existing);
      }
    }
  }
  return map;
}

export async function findSkinUsage(db: D1Database, skinSlug: string): Promise<string[]> {
  const map = await buildProgramUsageMap(db);
  return map.get(skinSlug) ?? [];
}

export async function loadProgramScreenUsageRows(db: D1Database): Promise<ProgramScreenUsageRow[]> {
  const programs = await query<{ id: string; name: string; draft: string; published_version: number | null }>(
    db,
    `SELECT id, name, draft, published_version FROM programs`,
  );
  const withPublished = programs.filter((p) => p.published_version != null);
  const versions =
    withPublished.length === 0
      ? []
      : await query<{ program_id: string; snapshot: string }>(
          db,
          `SELECT program_id, snapshot FROM program_versions WHERE ${withPublished.map(() => "(program_id = ? AND version = ?)").join(" OR ")}`,
          ...withPublished.flatMap((p) => [p.id, p.published_version]),
        );
  const versionByProgram = new Map(versions.map((v) => [v.program_id, parseJsonColumn(v.snapshot, null)]));
  return programs.map((program) => ({
    name: program.name,
    draft: parseJsonColumn(program.draft, {}),
    publishedSnapshot: versionByProgram.get(program.id) ?? null,
  }));
}

export type ScreenRow = {
  id: string;
  skin_id: string;
  title: string;
  html: string;
  css: string;
  has_video_slot: number;
  has_next_video_slot: number;
  title_only: number;
  default_duration_sec: number | null;
  sort_order: number;
  version: number;
  updated_at: string;
};

export function previewFromScreen(row: ScreenRow) {
  return {
    id: row.id,
    title: row.title,
    html: row.html,
    css: row.css,
    hasVideoSlot: !!row.has_video_slot,
    hasNextVideoSlot: !!row.has_next_video_slot,
    titleOnly: !!row.title_only,
    version: row.version,
  };
}
/**
 * 스킨 삭제 차단 규칙 (서버·UI 공통 의미).
 * - 프로그램(초안·현재 게시본)이 쓰는 스킨은 삭제할 수 없다.
 * - 예전 TV(devices.skin_id) 연결은 삭제를 막지 않는다. 삭제할 때 그 TV 들을 다른 스킨으로 옮긴다.
 * - 기본 제공(builtin) 스킨은 삭제할 수 있지만, 마지막으로 남은 builtin 하나는 남긴다
 *   (새 TV 승인 시 첫 번째 builtin 을 기본 스킨으로 쓰기 때문).
 */
export const SKIN_DELETE_IN_USE_MESSAGE = "사용 중인 스킨은 삭제할 수 없어요";
export const SKIN_DELETE_LAST_BUILTIN_MESSAGE =
  "마지막으로 남은 기본 제공 스킨은 삭제할 수 없어요. 새 TV를 승인할 때 기본 스킨으로 쓰여요.";

export type SkinDeleteBlockReason = "in_use" | "last_builtin";

export function skinDeleteBlockReason(input: {
  isBuiltin: boolean;
  builtinCount: number;
  programCount: number;
  /** 예전 호환용. TV(devices.skin_id) 수는 더 이상 삭제를 막지 않는다. */
  deviceCount?: number;
}): SkinDeleteBlockReason | null {
  if (input.programCount > 0) return "in_use";
  if (input.isBuiltin && input.builtinCount <= 1) return "last_builtin";
  return null;
}

/**
 * devices.skin_id 는 NOT NULL + FK(ON DELETE RESTRICT) 라서, 지울 스킨을 가리키는 TV 는
 * 먼저 다른 스킨으로 옮겨야 한다. 대체 스킨 우선순위:
 * 활성 builtin → builtin → 활성 스킨 → 나머지, 같은 순위면 먼저 만들어진 것.
 */
export async function findFallbackSkinForDevices(db: D1Database, deletedSkinId: string): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT id FROM skins WHERE id <> ?
     ORDER BY CASE WHEN is_builtin = 1 AND is_active = 1 THEN 0
                   WHEN is_builtin = 1 THEN 1
                   WHEN is_active = 1 THEN 2
                   ELSE 3 END,
              created_at ASC, name ASC
     LIMIT 1`,
    deletedSkinId,
  );
  return row?.id ?? null;
}

export async function handleSkinDeleteWithDb(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await findSkinByIdOrSlug(env.DB, id);
  if (!current) return nestError("스킨을 찾을 수 없어요", 404);
  const usedIn = await findSkinUsage(env.DB, current.slug);
  const devices = await deviceCount(env.DB, current.id);
  const builtinCount = await countBuiltinSkins(env.DB);
  const blocked = skinDeleteBlockReason({
    isBuiltin: !!current.is_builtin,
    builtinCount,
    programCount: usedIn.length,
  });
  if (blocked === "in_use") {
    return nestConflict({
      message: SKIN_DELETE_IN_USE_MESSAGE,
      reason: blocked,
      programs: usedIn,
      deviceCount: devices,
    });
  }
  if (blocked === "last_builtin") {
    return nestConflict({ message: SKIN_DELETE_LAST_BUILTIN_MESSAGE, reason: blocked });
  }
  const fallbackSkinId = devices > 0 ? await findFallbackSkinForDevices(env.DB, current.id) : null;
  if (devices > 0 && !fallbackSkinId) {
    return nestConflict({
      message: "TV가 이 스킨을 쓰고 있는데 옮길 다른 스킨이 없어 삭제할 수 없어요.",
      reason: "no_fallback",
      programs: usedIn,
      deviceCount: devices,
    });
  }
  // 화면(skin_screens)은 FK ON DELETE CASCADE 지만, FK 가 꺼진 환경에서도 고아가 남지 않게
  // 같은 batch(트랜잭션)에서 화면을 먼저 지운다. 모든 문장은 같은 조건으로 막혀 있으면 아무것도 바꾸지 않는다.
  const guard = `(skins.is_builtin = 0 OR (SELECT COUNT(*) FROM skins AS b WHERE b.is_builtin = 1) > 1)`;
  const statements = [];
  let reassignedDevices = 0;
  if (fallbackSkinId) {
    // devices.skin_id FK 때문에 스킨을 지우기 전에 TV 를 대체 스킨으로 옮긴다 (DB 마이그레이션 없음).
    statements.push(
      env.DB.prepare(
        `UPDATE devices SET skin_id = ?, updated_at = ?
         WHERE skin_id = ?
           AND EXISTS (SELECT 1 FROM skins WHERE skins.id = ?)
           AND EXISTS (SELECT 1 FROM skins WHERE skins.id = ? AND ${guard})`,
      ).bind(fallbackSkinId, new Date().toISOString(), current.id, fallbackSkinId, current.id),
    );
  }
  const screensIndex = statements.length;
  statements.push(
    env.DB.prepare(
      `DELETE FROM skin_screens WHERE skin_id IN (SELECT skins.id FROM skins WHERE skins.id = ? AND ${guard})`,
    ).bind(current.id),
  );
  statements.push(env.DB.prepare(`DELETE FROM skins WHERE skins.id = ? AND ${guard}`).bind(current.id));
  const results = await env.DB.batch(statements);
  if (fallbackSkinId) reassignedDevices = Number(results[0]?.meta?.changes ?? 0);
  const deleted = Number(results[screensIndex + 1]?.meta?.changes ?? 0);
  if (deleted === 0) {
    const still = await findSkinByIdOrSlug(env.DB, current.id);
    if (still) {
      return nestConflict({ message: SKIN_DELETE_LAST_BUILTIN_MESSAGE, reason: "last_builtin" });
    }
  }
  const leftoverScreens = await screenCount(env.DB, current.id);
  return json({
    ok: true,
    deletedScreens: Number(results[screensIndex]?.meta?.changes ?? 0),
    leftoverScreens,
    reassignedDevices,
    fallbackSkinId: reassignedDevices > 0 ? fallbackSkinId : null,
  });
}

export async function countBuiltinSkins(db: D1Database): Promise<number> {
  const row = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM skins WHERE is_builtin = 1`);
  return Number(row?.n ?? 0);
}

export async function deviceCount(db: D1Database, skinId: string): Promise<number> {
  const row = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM devices WHERE skin_id = ?`, skinId);
  return Number(row?.n ?? 0);
}

export async function screenCount(db: D1Database, skinId: string): Promise<number> {
  const row = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM skin_screens WHERE skin_id = ?`, skinId);
  return Number(row?.n ?? 0);
}
