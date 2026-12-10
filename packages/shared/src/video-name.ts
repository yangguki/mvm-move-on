/**
 * Video file-name helpers shared by the cloud upload/register routes and the admin UI.
 * - Registered (display) name: original file name minus extension, NFC, trimmed, max 100 chars.
 * - R2 key stem: ASCII only ([A-Za-z0-9_-]); anything else becomes "-".
 */

export const VIDEO_NAME_MAX_LEN = 100;
export const R2_VIDEO_KEY_STEM_MAX_LEN = 80;

const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

export function countChars(value: string): number {
  return Array.from(value).length;
}

function truncateChars(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max).join("") : value;
}

/** File name without any directory part. */
function leafName(fileName: string): string {
  const normalized = fileName.replace(/\\/g, "/");
  return normalized.includes("/") ? normalized.slice(normalized.lastIndexOf("/") + 1) : normalized;
}

/** Original file name minus its extension (only a trailing ".mp4" for video uploads). */
export function videoDisplayNameFromFileName(fileName: string): string {
  const stem = leafName(fileName.normalize("NFC")).trim().replace(/\.mp4$/i, "").trim();
  const capped = truncateChars(stem, VIDEO_NAME_MAX_LEN).trim();
  return capped || "video";
}

/**
 * ASCII-only R2 key stem: keep only [A-Za-z0-9_-]; replace everything else (Korean, ".", whitespace,
 * URL-special characters, control characters) with "-". Collapse repeated "-", trim "-" from both ends,
 * cap length. If no ASCII letter/digit remains (e.g. Korean-only name) → "video".
 * The UTC timestamp prefix in the key keeps keys unique.
 */
export function sanitizeVideoKeyStem(fileName: string): string {
  let base = fileName.trim();
  try {
    base = decodeURIComponent(base);
  } catch {
    /* keep raw */
  }
  const stem = leafName(base.normalize("NFC")).trim().replace(/\.mp4$/i, "");
  let out = stem.replace(/[^A-Za-z0-9_-]+/g, "-");
  out = out.replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  out = out.slice(0, R2_VIDEO_KEY_STEM_MAX_LEN).replace(/-+$/g, "");
  if (!/[A-Za-z0-9]/.test(out)) return "video";
  return out;
}

export type VideoNameResult = { ok: true; name: string } | { ok: false; message: string };

/** Rename / display-name validation (client and server). */
export function validateVideoName(raw: unknown): VideoNameResult {
  if (typeof raw !== "string") return { ok: false, message: "영상 이름을 입력해 주세요" };
  const name = raw.normalize("NFC").trim();
  if (!name) return { ok: false, message: "영상 이름을 입력해 주세요" };
  if (CONTROL_CHARS.test(name)) return { ok: false, message: "영상 이름에 제어 문자를 쓸 수 없어요" };
  if (countChars(name) > VIDEO_NAME_MAX_LEN) {
    return { ok: false, message: `영상 이름은 ${VIDEO_NAME_MAX_LEN}자 이하여야 해요` };
  }
  return { ok: true, name };
}
