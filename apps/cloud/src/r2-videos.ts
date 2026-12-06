/** Pages/Workers request body limit is 100MB on Free/Pro; stay slightly under. */
export const MAX_UPLOAD_BYTES = 95 * 1024 * 1024;

const VIDEO_KEY_PREFIX = "videos/";

const R2_KEY_CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/** Returns Korean error message when invalid, else null (mirrors @mvn/shared validateR2ObjectKeyPath). */
export function validateR2ObjectKeyPath(path: string, maxLen: number): string | null {
  if (path.length > maxLen) {
    return `키 길이는 ${maxLen}자 이하여야 해요`;
  }
  if (path.includes("\\")) {
    return "키에 백슬래시를 사용할 수 없어요";
  }
  if (path.startsWith("/")) {
    return "키는 /로 시작할 수 없어요";
  }
  if (path.includes("//")) {
    return "키에 연속된 /를 사용할 수 없어요";
  }
  if (R2_KEY_CONTROL_CHARS.test(path)) {
    return "키에 제어 문자를 사용할 수 없어요";
  }
  for (const segment of path.split("/")) {
    if (segment === "." || segment === "..") {
      return "키에 . 또는 .. 세그먼트를 사용할 수 없어요";
    }
  }
  if (path.includes("..")) {
    return "키에 ..를 사용할 수 없어요";
  }
  return null;
}

export function sanitizeVideoKey(
  fileName: string,
  now: Date | number = Date.now(),
  folderPrefix: string = VIDEO_KEY_PREFIX,
): string {
  const ts =
    now instanceof Date
      ? [
          now.getUTCFullYear(),
          String(now.getUTCMonth() + 1).padStart(2, "0"),
          String(now.getUTCDate()).padStart(2, "0"),
          String(now.getUTCHours()).padStart(2, "0"),
          String(now.getUTCMinutes()).padStart(2, "0"),
          String(now.getUTCSeconds()).padStart(2, "0"),
        ].join("")
      : String(now);

  let base = fileName.trim();
  try {
    base = decodeURIComponent(base);
  } catch {
    /* keep raw */
  }
  base = base.replace(/\\/g, "/");
  const leaf = base.includes("/") ? base.slice(base.lastIndexOf("/") + 1) : base;
  let stem = leaf.replace(/\.mp4$/i, "");

  const hadQaPrefix = /^qa-test-/i.test(stem);
  if (hadQaPrefix) {
    stem = `qa-test-${stem.replace(/^qa-test-/i, "")}`;
  }

  let sanitized = stem.toLowerCase();
  sanitized = sanitized.replace(/[^a-z0-9-_]+/g, "-");
  sanitized = sanitized.replace(/-+/g, "-").replace(/^-|-$/g, "");
  if (!sanitized) sanitized = "video";

  const maxStem = 80;
  if (sanitized.length > maxStem) {
    if (sanitized.startsWith("qa-test-")) {
      const rest = sanitized.slice("qa-test-".length);
      const keep = Math.max(maxStem - "qa-test-".length, 1);
      sanitized = `qa-test-${rest.slice(0, keep)}`.replace(/-+$/g, "") || "qa-test-video";
    } else {
      sanitized = sanitized.slice(0, maxStem).replace(/-+$/g, "") || "video";
    }
  }

  const prefix = folderPrefix.endsWith("/") ? folderPrefix : `${folderPrefix}/`;
  return `${prefix}${ts}-${sanitized}.mp4`;
}

export function encodeR2KeyForUrl(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function publicUrlForKey(base: string | undefined | null, key: string): string | null {
  const trimmed = (base ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  return `${trimmed}/${encodeR2KeyForUrl(key)}`;
}

export function isVideoObjectKey(key: string): boolean {
  return key.startsWith(VIDEO_KEY_PREFIX);
}

export function isRegisterableMp4ObjectKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed.toLowerCase().endsWith(".mp4")) return false;
  return validateR2ObjectKeyPath(trimmed, 1024) === null;
}

export function defaultDisplayNameFromKey(key: string): string {
  const leaf = key.includes("/") ? key.slice(key.lastIndexOf("/") + 1) : key;
  let stem = leaf.replace(/\.mp4$/i, "");
  const m = stem.match(/^\d+-(.+)$/);
  if (m) stem = m[1]!;
  return stem || "video";
}

export function resolveUploadFileName(request: Request, url: URL): string | null {
  const header = request.headers.get("X-File-Name");
  if (header) {
    try {
      return decodeURIComponent(header);
    } catch {
      return header;
    }
  }
  const q = url.searchParams.get("name");
  if (q) {
    try {
      return decodeURIComponent(q);
    } catch {
      return q;
    }
  }
  return null;
}

export function parseContentLength(request: Request): number | null {
  const raw = request.headers.get("Content-Length");
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

const UPLOAD_DURATION_SEC_MAX = 3600;

/** Query `durationSec` on upload/register: 1..3600 integer, else omitted (server default 1). */
export function parseOptionalUploadDurationSec(raw: string | null): number | undefined {
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > UPLOAD_DURATION_SEC_MAX) return undefined;
  return n;
}