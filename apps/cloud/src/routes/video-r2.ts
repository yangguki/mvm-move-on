import { rewriteVideoForLocalHost, rewriteVideoUrlForLocalHost } from "./video-assets";
import { parseR2VideoUploadFolder } from "@mvn/shared/r2-upload-folder";
import { videoDisplayNameFromFileName } from "@mvn/shared/video-name";
import { validateVideoInput } from "@mvn/shared/validate";
import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestError } from "../http";
import {
  defaultDisplayNameFromKey,
  isRegisterableMp4ObjectKey,
  isVideoObjectKey,
  MAX_UPLOAD_BYTES,
  parseContentLength,
  parseOptionalUploadDurationSec,
  publicUrlForKey,
  resolveUploadFileName,
  sanitizeVideoKey,
  validateR2ObjectKeyPath,
} from "../r2-videos";
import { resolveTargetFolder, uploadPrefixForFolder } from "./folders";
import { type VideoDbRow, presentVideo } from "./video-db";
import { isLocalRequestHost, localVideoAssetUrlForKey } from "./video-assets";

const LIST_LIMIT = 100;

export async function insertRegisteredR2Video(
  env: CloudEnv,
  key: string,
  sizeBytes: number,
  overrides: {
    name?: string;
    durationSec?: number;
    width?: number;
    height?: number;
    thumbnailUrl?: string;
    /** 등록할 폴더 (NULL/생략 = 최상위) */
    folderId?: string | null;
    /** 저장할 재생 URL 을 직접 지정 (로컬 호스트: /api/videos/assets/...) */
    playbackUrl?: string | null;
  } = {},
): Promise<VideoDbRow> {
  const publicBase = (env.R2_PUBLIC_BASE_URL ?? "").trim();
  if (!overrides.playbackUrl && !publicBase) {
    throw new Error("R2_PUBLIC_BASE_URL이 설정되지 않아 재생 URL을 만들 수 없어요");
  }
  const url = overrides.playbackUrl || publicUrlForKey(publicBase, key);
  if (!url) {
    throw new Error("R2_PUBLIC_BASE_URL이 설정되지 않아 재생 URL을 만들 수 없어요");
  }

  const existing = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE url = ? LIMIT 1`, url);
  if (existing) return existing;

  const name = overrides.name?.trim() || defaultDisplayNameFromKey(key);
  const durationSec = overrides.durationSec ?? 1;
  const width = overrides.width ?? 1920;
  const height = overrides.height ?? 1080;
  let input;
  try {
    input = validateVideoInput({
      name,
      url,
      durationSec,
      width,
      height,
      thumbnailUrl: overrides.thumbnailUrl,
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "영상 정보가 올바르지 않아요");
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await run(
    env.DB,
    `INSERT INTO videos (id, name, url, duration_sec, thumbnail_url, width, height, status, source_type, error, size_bytes, folder_id, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, 'ready', 'r2', NULL, ?,
            CASE WHEN ? IS NOT NULL AND NOT EXISTS (SELECT 1 FROM folders WHERE id = ?) THEN NULL ELSE ? END,
            ?, ?`,
    id,
    input.name,
    input.url,
    input.durationSec,
    // R2 업로드에는 별도 썸네일이 없다. 예전처럼 영상 주소를 넣으면 관리자 카드가 깨진 이미지가 되므로
    // 명시된 썸네일이 없으면 빈 값으로 둔다(화면은 <video> 첫 프레임 사용). 기존 행은 바꾸지 않는다.
    overrides.thumbnailUrl?.trim() || "",
    input.width,
    input.height,
    sizeBytes,
    overrides.folderId ?? null,
    overrides.folderId ?? null,
    overrides.folderId ?? null,
    now,
    now,
  );
  const row = await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE id = ?`, id);
  if (!row) throw new Error("영상 등록에 실패했어요");
  return row;
}

export async function handleVideoUpload(request: Request, env: CloudEnv): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }

  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "video/mp4") {
    return nestError("Content-Type은 video/mp4 여야 해요", 415);
  }

  const contentLength = parseContentLength(request);
  if (contentLength == null) {
    return nestError("Content-Length 헤더가 필요해요", 411);
  }
  if (contentLength > MAX_UPLOAD_BYTES) {
    return nestError(`업로드 크기는 ${MAX_UPLOAD_BYTES}바이트 이하여야 해요`, 413);
  }
  if (!request.body) {
    return nestError("요청 본문이 필요해요", 400);
  }

  const url = new URL(request.url);
  const fileName = resolveUploadFileName(request, url);
  if (!fileName || !fileName.toLowerCase().endsWith(".mp4")) {
    return nestError("파일 이름은 .mp4로 끝나야 해요", 415);
  }

  let uploadFolderPrefix = "videos/";
  let targetFolderId: string | null = null;
  if (url.searchParams.has("folderId")) {
    // 운동 영상 화면: DB 폴더 기준. R2 접두사는 폴더 경로를 따르되 ASCII 로 만든다.
    const target = await resolveTargetFolder(env, url.searchParams.get("folderId"));
    if (!target.ok) return nestError(target.message, 404);
    targetFolderId = target.folder?.id ?? null;
    uploadFolderPrefix = uploadPrefixForFolder(target.folder);
  } else if (url.searchParams.has("folder")) {
    // 프로그램 빌더의 R2 폴더 선택 업로드 (R2 접두사 직접 지정, 폴더 미지정 = 최상위)
    const parsed = parseR2VideoUploadFolder(url.searchParams.get("folder") ?? "");
    if (!parsed.ok) {
      return nestError(parsed.message, 400);
    }
    uploadFolderPrefix = parsed.prefix;
  }

  const key = sanitizeVideoKey(fileName, Date.now(), uploadFolderPrefix);
  const keyErr = validateR2ObjectKeyPath(key, 1024);
  if (keyErr) {
    return nestError(keyErr, 400);
  }

  const uploadedIso = new Date().toISOString();

  await env.VIDEOS_BUCKET.put(key, request.body, {
    httpMetadata: { contentType: "video/mp4" },
    customMetadata: { originalName: fileName },
  });

  const localPlaybackUrl = isLocalRequestHost(url.hostname) ? localVideoAssetUrlForKey(key) : null;
  const publicUrl = localPlaybackUrl ?? publicUrlForKey(env.R2_PUBLIC_BASE_URL, key);
  const payload: Record<string, unknown> = {
    key,
    size: contentLength,
    uploaded: uploadedIso,
    url: publicUrl ? rewriteVideoUrlForLocalHost(publicUrl, env.R2_PUBLIC_BASE_URL, request) : publicUrl,
  };

  if (url.searchParams.get("register") === "1") {
    try {
      const durationSec = parseOptionalUploadDurationSec(url.searchParams.get("durationSec"));
      const overrides: { durationSec?: number; folderId?: string | null } = { folderId: targetFolderId };
      if (durationSec != null) overrides.durationSec = durationSec;
      // 등록 이름은 원본 파일명(확장자 제외, 한글 유지)을 사용합니다.
      const row = await insertRegisteredR2Video(env, key, contentLength, {
        ...overrides,
        name: videoDisplayNameFromFileName(fileName),
        playbackUrl: localPlaybackUrl,
      });
      payload.video = rewriteVideoForLocalHost(presentVideo(row), env.R2_PUBLIC_BASE_URL, request);
    } catch (error) {
      return nestError(error instanceof Error ? error.message : "영상 등록에 실패했어요", 400);
    }
  }

  return json(payload, 201);
}

export async function handleVideoBucketList(request: Request, env: CloudEnv): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }

  const url = new URL(request.url);
  const delimiterRaw = url.searchParams.get("delimiter");
  const cursor = url.searchParams.get("cursor") ?? undefined;

  let prefix: string;
  let listOptions: { prefix: string; limit: number; cursor?: string; delimiter?: string };

  if (delimiterRaw != null && delimiterRaw !== "") {
    if (delimiterRaw !== "/") {
      return nestError("delimiter는 / 만 지원해요", 400);
    }
    prefix = url.searchParams.has("prefix") ? (url.searchParams.get("prefix") ?? "") : "";
    const prefixErr = validateR2ObjectKeyPath(prefix, 512);
    if (prefixErr) {
      return nestError(prefixErr, 400);
    }
    if (prefix && !prefix.endsWith("/")) {
      prefix = `${prefix}/`;
    }
    listOptions = { prefix, limit: LIST_LIMIT, cursor, delimiter: "/" };
  } else {
    prefix = url.searchParams.get("prefix") ?? "videos/";
    const prefixErr = validateR2ObjectKeyPath(prefix, 512);
    if (prefixErr) {
      return nestError(prefixErr, 400);
    }
    listOptions = { prefix, limit: LIST_LIMIT, cursor };
  }

  const listed = await env.VIDEOS_BUCKET.list(listOptions);

  const videoRows = await query<VideoDbRow>(env.DB, `SELECT id, url FROM videos`);
  const urlToId = new Map(videoRows.map((row) => [row.url, row.id]));
  const publicBase = (env.R2_PUBLIC_BASE_URL ?? "").trim();
  const publicBaseConfigured = Boolean(publicBase);

  const items = listed.objects.map((obj) => {
    const itemUrl = publicUrlForKey(publicBase, obj.key);
    return {
      key: obj.key,
      size: obj.size,
      uploaded: obj.uploaded.toISOString(),
      url: itemUrl ? rewriteVideoUrlForLocalHost(itemUrl, publicBase, request) : itemUrl,
      registeredVideoId: itemUrl ? (urlToId.get(itemUrl) ?? null) : null,
    };
  });

  const payload: Record<string, unknown> = {
    items,
    cursor: listed.truncated ? listed.cursor : null,
    truncated: listed.truncated,
    publicBaseConfigured,
  };
  if (delimiterRaw === "/") {
    payload.prefix = prefix;
    payload.prefixes = listed.delimitedPrefixes ?? [];
  }

  return json(payload);
}

export async function handleVideoBucketRegister(request: Request, env: CloudEnv): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return nestError("JSON 본문이 필요해요", 400);
  }
  if (!body || typeof body !== "object" || !("key" in body)) {
    return nestError("key가 필요해요", 400);
  }
  const key = String((body as { key: unknown }).key ?? "").trim();
  if (!isRegisterableMp4ObjectKey(key)) {
    return nestError(".mp4 객체 키만 등록할 수 있어요", 400);
  }

  const head = await env.VIDEOS_BUCKET.head(key);
  if (!head) {
    return nestError("버킷에 해당 객체가 없어요", 404);
  }

  const b = body as {
    name?: string;
    durationSec?: number;
    width?: number;
    height?: number;
    thumbnailUrl?: string;
  };

  const localPlaybackUrl = isLocalRequestHost(new URL(request.url).hostname) ? localVideoAssetUrlForKey(key) : null;
  const publicBase = (env.R2_PUBLIC_BASE_URL ?? "").trim();
  if (!localPlaybackUrl && !publicBase) {
    return nestError("R2_PUBLIC_BASE_URL이 설정되지 않아 재생 URL을 만들 수 없어요", 400);
  }
  const url = localPlaybackUrl ?? publicUrlForKey(publicBase, key);
  const existing = url ? await first<VideoDbRow>(env.DB, `SELECT * FROM videos WHERE url = ? LIMIT 1`, url) : null;
  if (existing) {
    return json(rewriteVideoForLocalHost(presentVideo(existing), env.R2_PUBLIC_BASE_URL, request), 200);
  }

  try {
    const row = await insertRegisteredR2Video(env, key, head.size, {
      playbackUrl: localPlaybackUrl,
      name: b.name,
      durationSec: b.durationSec,
      width: b.width,
      height: b.height,
      thumbnailUrl: b.thumbnailUrl,
    });
    return json(rewriteVideoForLocalHost(presentVideo(row), env.R2_PUBLIC_BASE_URL, request), 201);
  } catch (error) {
    return nestError(error instanceof Error ? error.message : "영상 등록에 실패했어요", 400);
  }
}

export async function handleVideoBucketDelete(request: Request, env: CloudEnv): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }

  const url = new URL(request.url);
  const key = url.searchParams.get("key")?.trim() ?? "";
  if (!key || !isVideoObjectKey(key)) {
    return nestError("videos/ 아래 키만 삭제할 수 있어요", 400);
  }

  await env.VIDEOS_BUCKET.delete(key);
  return json({ ok: true, key });
}