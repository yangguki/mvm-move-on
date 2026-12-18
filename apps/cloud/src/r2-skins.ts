/**
 * 스킨 배경 이미지 R2 저장 규칙 (`mvn-videos` 버킷, `skins/<slug>/<filename>` 접두사).
 * 기존 `videos/`, `audio/` 경로와 완전히 분리됩니다.
 */

export const SKIN_ASSET_PREFIX = "skins/";

/** 이미지 1장 최대 5MB (1920x1080 WebP 기준 보통 20~500KB) */
export const MAX_SKIN_ASSET_BYTES = 5 * 1024 * 1024;

export const SKIN_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const FILENAME_RE = /^[a-z0-9][a-z0-9._-]{0,90}\.(webp|png|jpe?g)$/i;

export const SKIN_ASSET_MIME_BY_EXT: Record<string, string> = {
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

export function isValidSkinAssetSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export function isValidSkinAssetFilename(filename: string): boolean {
  if (!filename || filename.includes("..") || filename.includes("/") || filename.includes("\\")) {
    return false;
  }
  return FILENAME_RE.test(filename);
}

export function skinAssetContentTypeForFilename(filename: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return SKIN_ASSET_MIME_BY_EXT[ext] ?? null;
}

/** R2 키 생성: `skins/<slug>/<filename>` (경로 이탈 불가) */
export function buildSkinAssetKey(slug: string, filename: string): string | null {
  const s = slug.trim().toLowerCase();
  const f = filename.trim().toLowerCase();
  if (!isValidSkinAssetSlug(s) || !isValidSkinAssetFilename(f)) return null;
  return `${SKIN_ASSET_PREFIX}${s}/${f}`;
}

/** 동일 오리진 서빙 URL (관리자 iframe 미리보기 + TV 플레이어 CSP `img-src self` 호환) */
export function skinAssetServingUrl(slug: string, filename: string): string | null {
  const s = slug.trim().toLowerCase();
  const f = filename.trim().toLowerCase();
  if (!isValidSkinAssetSlug(s) || !isValidSkinAssetFilename(f)) return null;
  return `/api/skins/assets/${s}/${f}`;
}

/** 삭제/조회 안전 가드: 반드시 `skins/<validSlug>/<validFilename>` 3세그먼트여야 함 */
export function isSkinAssetKey(key: string): boolean {
  if (!key.startsWith(SKIN_ASSET_PREFIX)) return false;
  const parts = key.split("/");
  if (parts.length !== 3 || parts[0] !== "skins") return false;
  return isValidSkinAssetSlug(parts[1]!) && isValidSkinAssetFilename(parts[2]!);
}

/** 매직 바이트 검사 (webp / png / jpeg) */
export function looksLikeSkinImage(bytes: Uint8Array, contentType: string): boolean {
  if (bytes.byteLength < 12) return false;
  if (contentType === "image/webp") {
    return (
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50 // P
    );
  }
  if (contentType === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (contentType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return false;
}
