import { rewriteVideoForLocalHost } from "./video-assets";
/** 운동 영상 폴더 (D1 `folders`) — 드라이브형 목록, 새 폴더, 빈 폴더 삭제. */
import {
  VIDEO_FOLDER_DEPTH_LIMIT_MESSAGE,
  VIDEO_FOLDER_DUPLICATE_MESSAGE,
  VIDEO_FOLDER_MAX_DEPTH,
  canCreateVideoFolderAt,
  validateVideoFolderName,
  videoFolderDeleteBlockedMessage,
  videoFolderKeyPrefix,
} from "@mvn/shared/video-folders";
import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestConflict, nestError } from "../http";
import { type VideoDbRow, presentVideo } from "./video-db";

export type FolderDbRow = {
  id: string;
  name: string;
  name_key: string;
  parent_id: string | null;
  depth: number;
  path: string;
  created_at: string;
  updated_at: string;
};

type FolderListRow = FolderDbRow & { video_count: number; folder_count: number };

export function presentFolder(row: FolderDbRow, counts?: { videoCount: number; folderCount: number }) {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    depth: row.depth,
    path: row.path,
    createdAt: row.created_at,
    ...(counts ?? {}),
  };
}

export async function loadFolder(env: CloudEnv, id: string): Promise<FolderDbRow | null> {
  return first<FolderDbRow>(env.DB, `SELECT * FROM folders WHERE id = ? LIMIT 1`, id);
}

/** 폴더 경로(이름 배열). path 는 "/" 로 이은 이름이고 이름에는 "/" 를 쓸 수 없다. */
export function folderPathNames(folder: FolderDbRow): string[] {
  return folder.path.split("/").filter(Boolean);
}

export function uploadPrefixForFolder(folder: FolderDbRow | null): string {
  return videoFolderKeyPrefix(folder ? folderPathNames(folder) : []);
}

async function breadcrumbFor(env: CloudEnv, folder: FolderDbRow): Promise<{ id: string; name: string }[]> {
  const chain: { id: string; name: string }[] = [{ id: folder.id, name: folder.name }];
  let parentId = folder.parent_id;
  for (let guard = 0; parentId && guard < VIDEO_FOLDER_MAX_DEPTH; guard += 1) {
    const parent = await loadFolder(env, parentId);
    if (!parent) break;
    chain.unshift({ id: parent.id, name: parent.name });
    parentId = parent.parent_id;
  }
  return chain;
}

function readFolderIdParam(url: URL): string | null {
  const raw = (url.searchParams.get("folderId") ?? "").trim();
  return raw && raw !== "root" ? raw : null;
}

/** GET /videos/browse?folderId= — 현재 폴더의 하위 폴더 + 영상. folderId 없으면 최상위. */
export async function handleVideoBrowse(request: Request, env: CloudEnv): Promise<Response> {
  const folderId = readFolderIdParam(new URL(request.url));
  let folder: FolderDbRow | null = null;
  if (folderId) {
    folder = await loadFolder(env, folderId);
    if (!folder) return nestError("폴더를 찾을 수 없어요", 404);
  }
  const parentCond = folder ? "f.parent_id = ?" : "f.parent_id IS NULL";
  const folderRows = await query<FolderListRow>(
    env.DB,
    `SELECT f.*,
            (SELECT COUNT(*) FROM videos v WHERE v.folder_id = f.id) AS video_count,
            (SELECT COUNT(*) FROM folders c WHERE c.parent_id = f.id) AS folder_count
       FROM folders f
      WHERE ${parentCond}
      ORDER BY f.name_key ASC, f.created_at ASC`,
    ...(folder ? [folder.id] : []),
  );
  const videoRows = await query<VideoDbRow>(
    env.DB,
    folder
      ? `SELECT * FROM videos WHERE folder_id = ? ORDER BY created_at DESC`
      : `SELECT * FROM videos WHERE folder_id IS NULL ORDER BY created_at DESC`,
    ...(folder ? [folder.id] : []),
  );
  const depth = folder?.depth ?? 0;
  return json({
    folder: folder ? presentFolder(folder) : null,
    breadcrumb: folder ? await breadcrumbFor(env, folder) : [],
    folders: folderRows.map((r) =>
      presentFolder(r, { videoCount: Number(r.video_count) || 0, folderCount: Number(r.folder_count) || 0 }),
    ),
    videos: videoRows.map((row) => rewriteVideoForLocalHost(presentVideo(row), env.R2_PUBLIC_BASE_URL, request)),
    maxDepth: VIDEO_FOLDER_MAX_DEPTH,
    canCreateFolder: canCreateVideoFolderAt(depth),
    uploadPrefix: uploadPrefixForFolder(folder),
  });
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

/** POST /folders { name, parentId? } — 빈 폴더도 DB 행으로 바로 만든다. */
export async function handleFolderCreate(request: Request, env: CloudEnv): Promise<Response> {
  let body: { name?: unknown; parentId?: unknown } = {};
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    body = {};
  }
  const checked = validateVideoFolderName(body.name);
  if (!checked.ok) return nestError(checked.message, 400);

  const parentId = typeof body.parentId === "string" && body.parentId.trim() ? body.parentId.trim() : null;
  let parent: FolderDbRow | null = null;
  if (parentId) {
    parent = await loadFolder(env, parentId);
    if (!parent) return nestError("상위 폴더를 찾을 수 없어요", 404);
  }
  const parentDepth = parent?.depth ?? 0;
  if (!canCreateVideoFolderAt(parentDepth)) return nestError(VIDEO_FOLDER_DEPTH_LIMIT_MESSAGE, 400);

  const dup = await first<{ id: string }>(
    env.DB,
    parent
      ? `SELECT id FROM folders WHERE parent_id = ? AND name_key = ? LIMIT 1`
      : `SELECT id FROM folders WHERE parent_id IS NULL AND name_key = ? LIMIT 1`,
    ...(parent ? [parent.id, checked.nameKey] : [checked.nameKey]),
  );
  if (dup) return nestConflict({ message: VIDEO_FOLDER_DUPLICATE_MESSAGE, folderId: dup.id });

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const path = parent ? `${parent.path}/${checked.name}` : checked.name;
  try {
    await run(
      env.DB,
      `INSERT INTO folders (id, name, name_key, parent_id, depth, path, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      checked.name,
      checked.nameKey,
      parent?.id ?? null,
      parentDepth + 1,
      path,
      now,
      now,
    );
  } catch (error) {
    if (isUniqueViolation(error)) return nestConflict({ message: VIDEO_FOLDER_DUPLICATE_MESSAGE });
    throw error;
  }
  const row = await loadFolder(env, id);
  return json(presentFolder(row!, { videoCount: 0, folderCount: 0 }), 201);
}

/** DELETE /folders/:id — 영상이나 하위 폴더가 있으면 409. R2 파일은 건드리지 않는다. */
export async function handleFolderDelete(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const folder = await loadFolder(env, id);
  if (!folder) return nestError("폴더를 찾을 수 없어요", 404);
  const counts = await first<{ video_count: number; folder_count: number }>(
    env.DB,
    `SELECT (SELECT COUNT(*) FROM videos WHERE folder_id = ?) AS video_count,
            (SELECT COUNT(*) FROM folders WHERE parent_id = ?) AS folder_count`,
    id,
    id,
  );
  const videoCount = Number(counts?.video_count) || 0;
  const folderCount = Number(counts?.folder_count) || 0;
  const blocked = videoFolderDeleteBlockedMessage(videoCount, folderCount);
  if (blocked) return nestConflict({ message: blocked, videoCount, folderCount });
  // 확인과 삭제 사이에 영상·하위 폴더가 생기는 경쟁을 막기 위해 비어 있을 때만 지운다.
  await run(
    env.DB,
    `DELETE FROM folders
      WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM videos WHERE folder_id = ?)
        AND NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = ?)`,
    id,
    id,
    id,
  );
  // D1 의 changes 값에 기대지 않고 행이 남았는지로 결과를 확인한다.
  if (await loadFolder(env, id)) {
    return nestConflict({ message: "폴더에 내용이 생겨 삭제하지 못했어요. 새로고침 후 다시 확인해 주세요." });
  }
  return json({ ok: true });
}

/** 업로드·URL 등록용: folderId → 폴더(없으면 null=최상위). 잘못된 id 는 오류 메시지. */
export async function resolveTargetFolder(
  env: CloudEnv,
  rawFolderId: unknown,
): Promise<{ ok: true; folder: FolderDbRow | null } | { ok: false; message: string }> {
  const id = typeof rawFolderId === "string" ? rawFolderId.trim() : "";
  if (!id || id === "root") return { ok: true, folder: null };
  const folder = await loadFolder(env, id);
  if (!folder) return { ok: false, message: "폴더를 찾을 수 없어요" };
  return { ok: true, folder };
}
