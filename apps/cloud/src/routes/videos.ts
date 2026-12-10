import { validateVideoInput } from "@mvn/shared";
import { validateVideoName } from "@mvn/shared/video-name";
import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestConflict, nestError } from "../http";
import { findProgramsUsingVideo, videoInUseMessage } from "../video-usage";

import { type VideoDbRow, presentVideo } from "./video-db";

export type { VideoDbRow } from "./video-db";
export { presentVideo } from "./video-db";

export async function handleVideosList(_request: Request, env: CloudEnv): Promise<Response> {
  const rows = await query<VideoDbRow>(env.DB, `SELECT * FROM videos ORDER BY created_at DESC`);
  return json({ items: rows.map(presentVideo) });
}

export async function handleVideoGet(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ? LIMIT 1`, id);
  if (!row) return nestError("영상을 찾을 수 없어요", 404);
  return json(presentVideo(row));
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
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await run(
    env.DB,
    `INSERT INTO videos (id, name, url, duration_sec, thumbnail_url, width, height, status, source_type, error, size_bytes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', 'url', NULL, NULL, ?, ?)`,
    id,
    input.name,
    input.url,
    input.durationSec,
    input.thumbnailUrl,
    input.width,
    input.height,
    now,
    now,
  );
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ?`, id);
  return json(presentVideo(row!), 201);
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
  try {
    input = validateVideoInput({ ...presentVideo(current), ...(typeof body === "object" && body ? body : {}) });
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
    input.thumbnailUrl,
    input.width,
    input.height,
    now,
    id,
  );
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ?`, id);
  return json(presentVideo(row!));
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