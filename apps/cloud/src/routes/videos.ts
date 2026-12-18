import { rewriteVideoForLocalHost } from "./video-assets";
import { validateVideoInput } from "@mvn/shared/validate";
import { validateVideoName } from "@mvn/shared/video-name";
import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestConflict, nestError } from "../http";
import { findProgramsUsingVideo, videoInUseMessage } from "../video-usage";

import { resolveTargetFolder } from "./folders";
import { type VideoDbRow, presentVideo } from "./video-db";

export type { VideoDbRow } from "./video-db";
export { presentVideo } from "./video-db";

export async function handleVideosList(request: Request, env: CloudEnv): Promise<Response> {
  const rows = await query<VideoDbRow>(env.DB, `SELECT * FROM videos ORDER BY created_at DESC`);
  return json({ items: rows.map((row) => rewriteVideoForLocalHost(presentVideo(row), env.R2_PUBLIC_BASE_URL, request)) });
}

export async function handleVideoGet(request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ? LIMIT 1`, id);
  if (!row) return nestError("영상을 찾을 수 없어요", 404);
  return json(rewriteVideoForLocalHost(presentVideo(row), env.R2_PUBLIC_BASE_URL, request));
}

export async function handleVideoCreate(request: Request, env: CloudEnv): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  let input;
  try {
    input = validateVideoInput(body);
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "영상 정보가 올바르지 않아요", 400);
  }
  const target = await resolveTargetFolder(env, (body as { folderId?: unknown } | null)?.folderId);
  if (!target.ok) return nestError(target.message, 404);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await run(
    env.DB,
    `INSERT INTO videos (id, name, url, duration_sec, thumbnail_url, width, height, status, source_type, error, size_bytes, folder_id, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, 'ready', 'url', NULL, NULL,
            CASE WHEN ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM folders WHERE id = ?) THEN NULL ELSE ? END,
            ?, ?`,
    id,
    input.name,
    input.url,
    input.durationSec,
    input.thumbnailUrl,
    input.width,
    input.height,
    target.folder?.id ?? null,
    target.folder?.id ?? null,
    target.folder?.id ?? null,
    now,
    now,
  );
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ?`, id);
  return json(rewriteVideoForLocalHost(presentVideo(row!), env.R2_PUBLIC_BASE_URL, request), 201);
}

export { handleVideoUpload } from "./video-r2";

export async function handleVideoUpdate(request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ? LIMIT 1`, id);
  if (!current) return nestError("영상을 찾을 수 없어요", 404);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  // 이름 변경 등 수정 요청: 이름은 공용 검증기(빈 값·공백·100자 초과·제어 문자 거부)를 거칩니다.
  if (typeof body === "object" && body && "name" in body) {
    const checked = validateVideoName((body as { name: unknown }).name);
    if (!checked.ok) return nestError(checked.message, 400);
    body = { ...(body as Record<string, unknown>), name: checked.name };
  }
  let input;
  const bodyRecord = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  // 빈 문자열은 "썸네일 없음" 요청으로 본다(검증기는 빈 문자열을 거부한다).
  const bodyHasThumbnail =
    !!bodyRecord && "thumbnailUrl" in bodyRecord && (typeof bodyRecord.thumbnailUrl !== "string" || !!bodyRecord.thumbnailUrl.trim());
  try {
    const merged: Record<string, unknown> = { ...presentVideo(current), ...(bodyRecord ?? {}) };
    // R2 업로드처럼 썸네일이 빈 값인 행: 요청이 썸네일을 바꾸지 않으면 검증기의 "thumbnailUrl가 필요해요"에 걸리지 않게 한다.
    if (typeof merged.thumbnailUrl === "string" && !merged.thumbnailUrl.trim()) {
      delete merged.thumbnailUrl;
    }
    input = validateVideoInput(merged);
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "영상 정보가 올바르지 않아요", 400);
  }
  const now = new Date().toISOString();
  await run(
    env.DB,
    `UPDATE videos SET name = ?, url = ?, duration_sec = ?, thumbnail_url = ?, width = ?, height = ?, updated_at = ? WHERE id = ?`,
    input.name,
    input.url,
    input.durationSec,
    // 요청에 thumbnailUrl 이 없으면 기존 값을 그대로 둔다(예: R2 업로드는 썸네일이 비어 있음).
    // 검증기의 기본값(영상 주소)으로 덮어쓰지 않는다.
    bodyHasThumbnail ? input.thumbnailUrl : current.thumbnail_url,
    input.width,
    input.height,
    now,
    id,
  );
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ?`, id);
  return json(rewriteVideoForLocalHost(presentVideo(row!), env.R2_PUBLIC_BASE_URL, request));
}

export async function handleVideoDelete(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ? LIMIT 1`, id);
  if (!current) return nestError("영상을 찾을 수 없어요", 404);

  const programs = await query<{ id: string; name: string; draft: string }>(
    env.DB,
    `SELECT id, name, draft FROM programs`,
  );
  const published = await query<{ program_id: string; snapshot: string }>(
    env.DB,
    `SELECT p.id AS program_id, v.snapshot AS snapshot
       FROM programs p
       JOIN program_versions v ON v.program_id = p.id AND v.version = p.published_version
      WHERE p.published_version IS NOT NULL`,
  );
  const usages = findProgramsUsingVideo(id, programs, published);
  if (usages.length > 0) {
    return nestConflict({
      message: videoInUseMessage(usages),
      programs: usages.map((u) => ({ id: u.programId, name: u.name })),
    });
  }

  await run(env.DB, `DELETE FROM videos WHERE id = ?`, id);
  return json({ ok: true });
}