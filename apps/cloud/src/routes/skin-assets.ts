import type { CloudEnv } from "../env";
import { json, nestError } from "../http";
import {
  buildSkinAssetKey,
  isSkinAssetKey,
  isValidSkinAssetFilename,
  isValidSkinAssetSlug,
  looksLikeSkinImage,
  MAX_SKIN_ASSET_BYTES,
  SKIN_ASSET_CACHE_CONTROL,
  SKIN_ASSET_PREFIX,
  skinAssetContentTypeForFilename,
  skinAssetServingUrl,
} from "../r2-skins";
import { parseContentLength } from "../r2-videos";

function safeDecodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * POST /api/admin/v1/skins/assets/upload?slug=<slug>&filename=<filename>
 * 본문: 이미지 바이트 (기본 image/webp). `mvn-videos` 버킷 `skins/<slug>/<filename>` 에 저장.
 */
export async function handleSkinAssetUpload(request: Request, env: CloudEnv): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }

  const url = new URL(request.url);
  const slug = (url.searchParams.get("slug") ?? "").trim().toLowerCase();
  const filename = (url.searchParams.get("filename") ?? "").trim().toLowerCase();
  if (!isValidSkinAssetSlug(slug)) {
    return nestError("올바른 slug가 아니에요 (영문 소문자·숫자·하이픈만 허용)", 400);
  }
  if (!isValidSkinAssetFilename(filename)) {
    return nestError("올바른 이미지 파일명이 아니에요 (.webp/.png/.jpg/.jpeg)", 400);
  }

  const expectedContentType = skinAssetContentTypeForFilename(filename);
  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!expectedContentType || contentType !== expectedContentType) {
    return nestError(`Content-Type은 ${expectedContentType ?? "image/webp"} 여야 해요`, 415);
  }

  const contentLength = parseContentLength(request);
  if (contentLength != null) {
    if (contentLength <= 0) return nestError("요청 본문이 필요해요", 400);
    if (contentLength > MAX_SKIN_ASSET_BYTES) {
      return nestError(`이미지 크기는 ${Math.round(MAX_SKIN_ASSET_BYTES / 1024 / 1024)}MB 이하여야 해요`, 413);
    }
  }
  if (!request.body) {
    return nestError("요청 본문이 필요해요", 400);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength <= 0) return nestError("요청 본문이 필요해요", 400);
  if (bytes.byteLength > MAX_SKIN_ASSET_BYTES) {
    return nestError(`이미지 크기는 ${Math.round(MAX_SKIN_ASSET_BYTES / 1024 / 1024)}MB 이하여야 해요`, 413);
  }
  if (!looksLikeSkinImage(bytes, contentType)) {
    return nestError("올바른 이미지 파일 형식이 아니에요", 415);
  }

  const key = buildSkinAssetKey(slug, filename);
  const servingUrl = skinAssetServingUrl(slug, filename);
  if (!key || !servingUrl || !isSkinAssetKey(key)) {
    return nestError("저장 경로를 만들 수 없어요", 400);
  }

  await env.VIDEOS_BUCKET.put(key, bytes, {
    httpMetadata: {
      contentType,
      cacheControl: SKIN_ASSET_CACHE_CONTROL,
    },
  });

  return json(
    {
      key,
      url: servingUrl,
      contentType,
      sizeBytes: bytes.byteLength,
    },
    201,
  );
}

/**
 * GET /api/skins/assets/:slug/:filename (공개 — 빌더 미리보기 iframe 및 TV 플레이어용)
 */
export async function handleSkinAssetServe(
  request: Request,
  env: CloudEnv,
  rawSlug: string,
  rawFilename: string,
): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }
  const slug = safeDecodeSegment(rawSlug);
  const filename = safeDecodeSegment(rawFilename);
  if (!slug || !filename) {
    return nestError("올바른 경로가 아니에요", 400);
  }
  const key = buildSkinAssetKey(slug, filename);
  if (!key || !isSkinAssetKey(key)) {
    return nestError("올바른 경로가 아니에요", 400);
  }

  const obj = await env.VIDEOS_BUCKET.get(key);
  if (!obj) {
    return nestError("스킨 이미지를 찾을 수 없어요", 404);
  }

  const headers = new Headers();
  const contentType =
    obj.httpMetadata?.contentType ?? skinAssetContentTypeForFilename(filename) ?? "application/octet-stream";
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", obj.httpMetadata?.cacheControl ?? SKIN_ASSET_CACHE_CONTROL);
  headers.set("X-Content-Type-Options", "nosniff");
  if (obj.httpEtag) {
    headers.set("ETag", obj.httpEtag);
    const inm = request.headers.get("If-None-Match");
    if (inm && inm === obj.httpEtag) {
      return new Response(null, { status: 304, headers });
    }
  }
  return new Response(obj.body, { status: 200, headers });
}

/**
 * DELETE /api/admin/v1/skins/assets/:slug — 해당 slug 의 `skins/<slug>/` 객체만 일괄 삭제 (등록 실패 롤백·정리용)
 */
export async function handleSkinAssetDeleteBySlug(
  _request: Request,
  env: CloudEnv,
  rawSlug: string,
): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }
  const slug = safeDecodeSegment(rawSlug)?.trim().toLowerCase() ?? "";
  if (!isValidSkinAssetSlug(slug)) {
    return nestError("올바른 slug가 아니에요", 400);
  }
  const prefix = `${SKIN_ASSET_PREFIX}${slug}/`;
  let cursor: string | undefined;
  let deleted = 0;
  do {
    const listed = await env.VIDEOS_BUCKET.list({ prefix, cursor });
    const keys = listed.objects.map((o) => o.key).filter((k) => isSkinAssetKey(k) && k.startsWith(prefix));
    if (keys.length > 0) {
      await env.VIDEOS_BUCKET.delete(keys);
      deleted += keys.length;
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  return json({ ok: true, slug, deleted });
}
