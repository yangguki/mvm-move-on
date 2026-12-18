import type { CloudEnv } from "../env";
import { nestError } from "../http";
import { encodeR2KeyForUrl, validateR2ObjectKeyPath } from "../r2-videos";

export const VIDEO_ASSET_PREFIX = "videos/";
export const VIDEO_ASSET_URL_PREFIX = "/api/videos/assets/";
const VIDEO_ASSET_CACHE_CONTROL = "public, max-age=3600";
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/**
 * 로컬 개발 호스트인지 (localhost, 루프백, 사설 IPv4).
 * 공개 호스트(pages.dev, 커스텀 도메인)는 false → 기존 R2_PUBLIC_BASE_URL 동작 유지.
 */
export function isLocalRequestHost(hostname: string): boolean {
  const host = (hostname ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "127.0.0.1" || host === "::1") return true;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 127 || a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/** R2 키 `videos/<subpath>` → 로컬 재생용 상대 URL `/api/videos/assets/<encoded subpath>` */
export function localVideoAssetUrlForKey(key: string): string | null {
  if (!key.startsWith(VIDEO_ASSET_PREFIX)) return null;
  const sub = key.slice(VIDEO_ASSET_PREFIX.length);
  if (!sub) return null;
  return `${VIDEO_ASSET_URL_PREFIX}${encodeR2KeyForUrl(sub)}`;
}

/**
 * `/api/videos/assets/<rawPath>` 의 rawPath → R2 키 `videos/<...>`.
 * 각 세그먼트를 따로 디코드하고, 위험 문자는 거부한다. videos/ 밖 키는 만들 수 없다.
 */
export function videoAssetKeyFromPath(rawPath: string): string | null {
  if (!rawPath || rawPath.startsWith("/") || rawPath.endsWith("/")) return null;
  const segments: string[] = [];
  for (const rawSeg of rawPath.split("/")) {
    if (!rawSeg) return null;
    let seg: string;
    try {
      seg = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }
    if (!seg || seg === "." || seg === "..") return null;
    if (seg.includes("/") || seg.includes("\\") || seg.includes("..")) return null;
    if (CONTROL_CHARS.test(seg)) return null;
    segments.push(seg);
  }
  const key = `${VIDEO_ASSET_PREFIX}${segments.join("/")}`;
  if (validateR2ObjectKeyPath(key, 1024) !== null) return null;
  return key;
}

type ParsedRange = { offset: number; length: number; start: number; end: number } | "unsatisfiable" | null;

/** Range 헤더 해석. null = Range 없음/무시(전체 응답), "unsatisfiable" = 416 */
export function parseByteRange(header: string | null, size: number): ParsedRange {
  if (!header) return null;
  const m = header.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return null; // 해석 못 하는 Range 는 무시하고 전체 응답
  const [, startRaw, endRaw] = m;
  if (startRaw === "" && endRaw === "") return null;
  if (startRaw === "") {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0 || size === 0) return "unsatisfiable";
    const length = Math.min(suffix, size);
    const start = size - length;
    return { offset: start, length, start, end: size - 1 };
  }
  const start = Number(startRaw);
  if (!Number.isFinite(start) || start >= size) return "unsatisfiable";
  let end = endRaw === "" ? size - 1 : Number(endRaw);
  if (!Number.isFinite(end)) return null;
  if (end < start) return "unsatisfiable";
  if (end >= size) end = size - 1;
  return { offset: start, length: end - start + 1, start, end };
}

function baseHeaders(obj: { httpMetadata?: { contentType?: string }; httpEtag?: string }): Headers {
  const headers = new Headers();
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Type", obj.httpMetadata?.contentType || "video/mp4");
  headers.set("Cache-Control", VIDEO_ASSET_CACHE_CONTROL);
  if (obj.httpEtag) headers.set("ETag", obj.httpEtag);
  return headers;
}

/**
 * GET/HEAD /api/videos/assets/<path> (공개 — 관리자 미리보기, 빌더, TV 플레이어에서 <video> 로 바로 재생)
 * R2 `videos/` 아래 객체만 내려준다.
 */
export async function handleVideoAssetServe(request: Request, env: CloudEnv, rawPath: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return nestError("요청을 찾을 수 없어요", 405);
  }
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }
  const key = videoAssetKeyFromPath(rawPath);
  if (!key) return nestError("올바른 경로가 아니에요", 400);

  if (request.method === "HEAD") {
    const head = await env.VIDEOS_BUCKET.head(key);
    if (!head) return nestError("영상을 찾을 수 없어요", 404);
    const headers = baseHeaders(head);
    headers.set("Content-Length", String(head.size));
    return new Response(null, { status: 200, headers });
  }

  const meta = await env.VIDEOS_BUCKET.head(key);
  if (!meta) return nestError("영상을 찾을 수 없어요", 404);
  const size = meta.size;
  const range = parseByteRange(request.headers.get("Range"), size);

  if (range === "unsatisfiable") {
    const headers = baseHeaders(meta);
    headers.set("Content-Range", `bytes */${size}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }

  if (range) {
    const obj = await env.VIDEOS_BUCKET.get(key, { range: { offset: range.offset, length: range.length } });
    if (!obj) return nestError("영상을 찾을 수 없어요", 404);
    const headers = baseHeaders(meta);
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    headers.set("Content-Length", String(range.length));
    return new Response(obj.body, { status: 206, headers });
  }

  const obj = await env.VIDEOS_BUCKET.get(key);
  if (!obj) return nestError("영상을 찾을 수 없어요", 404);
  const headers = baseHeaders(meta);
  headers.set("Content-Length", String(size));
  return new Response(obj.body, { status: 200, headers });
}

function requestHostname(requestOrHost: Request | string): string {
  if (typeof requestOrHost === "string") {
    const raw = requestOrHost.trim();
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      try {
        return new URL(raw).hostname;
      } catch {
        return "";
      }
    }
    return raw;
  }
  try {
    return new URL(requestOrHost.url).hostname;
  } catch {
    return "";
  }
}

/**
 * 로컬 호스트 응답에서만, 공개 R2 주소(`${R2_PUBLIC_BASE_URL}/videos/<subpath>`)를
 * 로컬 서빙 경로 `/api/videos/assets/<subpath>` 로 바꾼다 (응답 시점에만, DB 는 바꾸지 않음).
 * 공개 호스트이거나 해당하지 않는 URL(외부 URL, /skins/..., 이미 상대 경로 등)은 그대로 돌려준다.
 * subpath 의 기존 퍼센트 인코딩은 그대로 유지한다.
 */
export function rewriteVideoUrlForLocalHost(
  url: string,
  publicBaseUrl: string | undefined,
  requestOrHost: Request | string,
): string {
  if (typeof url !== "string" || !url) return url;
  if (!isLocalRequestHost(requestHostname(requestOrHost))) return url;
  const base = (publicBaseUrl ?? "").trim().replace(/\/+$/, "");
  if (!base) return url;
  const prefix = `${base}/${VIDEO_ASSET_PREFIX}`;
  if (!url.startsWith(prefix)) return url;
  const sub = url.slice(prefix.length);
  if (!sub) return url;
  return `${VIDEO_ASSET_URL_PREFIX}${sub}`;
}

/** 영상 응답 객체의 url 만 로컬 호스트용으로 바꾼 복사본 (thumbnailUrl 은 화면에서 쓰지 않아 그대로 둔다). */
export function rewriteVideoForLocalHost<T extends { url: string }>(
  video: T,
  publicBaseUrl: string | undefined,
  requestOrHost: Request | string,
): T {
  const url = rewriteVideoUrlForLocalHost(video.url, publicBaseUrl, requestOrHost);
  return url === video.url ? video : { ...video, url };
}

/** 응답 안의 모든 영상 url(videos 맵, playItems 의 video/next.video/slotVideos 등)을 로컬 호스트용으로 바꾼 복사본 */
export function rewritePlayerPayloadForLocalHost<T>(value: T, publicBaseUrl: string | undefined, request: Request): T {
  if (Array.isArray(value)) return value.map((v) => rewritePlayerPayloadForLocalHost(v, publicBaseUrl, request)) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = k === "url" && typeof v === "string" ? rewriteVideoUrlForLocalHost(v, publicBaseUrl, request) : rewritePlayerPayloadForLocalHost(v, publicBaseUrl, request);
    }
    return out as T;
  }
  return value;
}
