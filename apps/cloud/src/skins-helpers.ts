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
 * - 프로그램(초안·현재 게시본)이나 TV 가 쓰는 스킨은 삭제할 수 없다.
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
  deviceCount: number;
}): SkinDeleteBlockReason | null {
  if (input.programCount > 0 || input.deviceCount > 0) return "in_use";
  if (input.isBuiltin && input.builtinCount <= 1) return "last_builtin";
  return null;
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
    deviceCount: devices,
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
  // 화면(skin_screens)은 FK ON DELETE CASCADE 지만, FK 가 꺼진 환경에서도 고아가 남지 않게
  // 같은 batch(트랜잭션)에서 화면을 먼저 지운다. 두 문장 모두 같은 조건으로 막혀 있으면 아무것도 지우지 않는다.
  const guard = `NOT EXISTS (SELECT 1 FROM devices WHERE devices.skin_id = skins.id)
      AND (skins.is_builtin = 0 OR (SELECT COUNT(*) FROM skins AS b WHERE b.is_builtin = 1) > 1)`;
  const results = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM skin_screens WHERE skin_id IN (SELECT skins.id FROM skins WHERE skins.id = ? AND ${guard})`,
    ).bind(current.id),
    env.DB.prepare(`DELETE FROM skins WHERE skins.id = ? AND ${guard}`).bind(current.id),
  ]);
  const deleted = Number(results[1]?.meta?.changes ?? 0);
  if (deleted === 0) {
    const still = await findSkinByIdOrSlug(env.DB, current.id);
    if (still) {
      const devicesNow = await deviceCount(env.DB, still.id);
      if (devicesNow > 0) {
        return nestConflict({ message: SKIN_DELETE_IN_USE_MESSAGE, reason: "in_use", programs: usedIn, deviceCount: devicesNow });
      }
      return nestConflict({ message: SKIN_DELETE_LAST_BUILTIN_MESSAGE, reason: "last_builtin" });
    }
  }
  const leftoverScreens = await screenCount(env.DB, current.id);
  return json({ ok: true, deletedScreens: Number(results[0]?.meta?.changes ?? 0), leftoverScreens });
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
