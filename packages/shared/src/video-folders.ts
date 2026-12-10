/** 운동 영상 폴더 (DB `folders` 테이블) 규칙. R2 키/URL은 폴더 이동·이름 변경과 무관하게 유지된다. */
import { R2_FOLDER_NAME_MAX_LEN, validateR2FolderSegment } from "./r2-upload-folder";

export const VIDEO_FOLDER_MAX_DEPTH = 3;
export const VIDEO_FOLDER_ROOT_LABEL = "운동 영상";
export const VIDEO_FOLDER_DEPTH_LIMIT_MESSAGE = `폴더는 ${VIDEO_FOLDER_MAX_DEPTH}단계까지 만들 수 있어요`;
export const VIDEO_FOLDER_DUPLICATE_MESSAGE = "이미 있는 폴더예요";
export const VIDEO_FOLDER_KEY_SEGMENT_MAX_LEN = 40;

export type VideoFolderNameResult = { ok: true; name: string; nameKey: string } | { ok: false; message: string };

function countChars(value: string): number {
  return Array.from(value).length;
}

/** 대소문자 무시 중복 검사용 키 (같은 상위 폴더 안에서 유일). */
export function videoFolderNameKey(name: string): string {
  return name.normalize("NFC").trim().toLowerCase();
}

/** 새 폴더 이름 검증 (기존 R2 폴더 이름 규칙 재사용, 60자 제한). */
export function validateVideoFolderName(raw: unknown): VideoFolderNameResult {
  if (typeof raw !== "string") return { ok: false, message: "폴더 이름을 입력해 주세요" };
  const name = raw.normalize("NFC").trim();
  const err = validateR2FolderSegment(name);
  if (err) return { ok: false, message: err };
  if (countChars(name) > R2_FOLDER_NAME_MAX_LEN) {
    return { ok: false, message: `폴더 이름은 ${R2_FOLDER_NAME_MAX_LEN}자 이하로 입력해 주세요` };
  }
  return { ok: true, name, nameKey: videoFolderNameKey(name) };
}

/** 부모 깊이(최상위=0)에서 새 폴더를 만들 수 있는지. */
export function canCreateVideoFolderAt(parentDepth: number): boolean {
  return parentDepth + 1 <= VIDEO_FOLDER_MAX_DEPTH;
}

/** R2 키에 쓰는 폴더 조각: 파일 이름과 같은 ASCII 규칙 `[A-Za-z0-9_-]`, 남는 글자가 없으면 `folder`. */
export function videoFolderKeySegment(name: string): string {
  let out = name.normalize("NFC").trim().replace(/[^A-Za-z0-9_-]+/g, "-");
  out = out.replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  out = out.slice(0, VIDEO_FOLDER_KEY_SEGMENT_MAX_LEN).replace(/-+$/g, "");
  if (!/[A-Za-z0-9]/.test(out)) return "folder";
  return out;
}

/** 폴더 경로(이름 배열) → 업로드 R2 접두사. 최상위는 `videos/`. */
export function videoFolderKeyPrefix(pathNames: readonly string[]): string {
  if (!pathNames.length) return "videos/";
  return `videos/${pathNames.map(videoFolderKeySegment).join("/")}/`;
}

export function videoFolderDeleteBlockedMessage(videoCount: number, folderCount: number): string | null {
  if (videoCount <= 0 && folderCount <= 0) return null;
  const parts: string[] = [];
  if (videoCount > 0) parts.push(`영상 ${videoCount}개`);
  if (folderCount > 0) parts.push(`폴더 ${folderCount}개`);
  return `이 폴더에 ${parts.join(", ")}가 있어 삭제할 수 없어요. 먼저 옮기거나 지워 주세요.`;
}

/** 업로드 전 같은 이름 경고 여부 (같은 폴더, 대소문자·앞뒤 공백 무시). */
export function hasSameVideoName(existingNames: readonly string[], name: string): boolean {
  const key = name.normalize("NFC").trim().toLowerCase();
  return existingNames.some((n) => n.normalize("NFC").trim().toLowerCase() === key);
}

export const VIDEO_SAME_NAME_CONFIRM = "같은 이름의 영상이 이 폴더에 있어요. 그래도 올릴까요?";

/**
 * 백필용: 등록된 R2 영상 URL의 `videos/` 다음 폴더 경로. R2가 아니거나 읽을 수 없으면 null(최상위).
 * 3단계보다 깊으면 앞 3단계만 쓴다. 폴더 이름 규칙에 맞지 않는 조각이 있으면 null.
 */
function parseHttpUrl(value: string): { origin: string; pathname: string } | null {
  // lib에 DOM URL 타입이 없어 직접 파싱: scheme://host/path?query#hash
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)(\/[^?#]*)?/i.exec(value.trim());
  if (!m) return null;
  return { origin: m[1]!.toLowerCase(), pathname: m[2] ?? "" };
}

function decodeSegments(pathname: string): string[] | null {
  try {
    return pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s).normalize("NFC"));
  } catch {
    return null;
  }
}

/**
 * publicBase 를 주면 그 주소로 시작하는 URL만 보고, 공개 주소 뒤의 경로에서만 `videos` 를 찾는다
 * (공개 주소 경로에 `videos` 가 들어 있어도 헷갈리지 않게).
 */
export function videoFolderPathFromUrl(
  url: string,
  sourceType: string | null | undefined,
  publicBase?: string | null,
): string[] | null {
  if (sourceType !== "r2" || !url) return null;
  const parsed = parseHttpUrl(url);
  if (!parsed) return null;
  let keyPath = parsed.pathname;
  const base = (publicBase ?? "").trim();
  if (base) {
    const b = parseHttpUrl(base);
    if (!b || b.origin !== parsed.origin) return null;
    const basePath = b.pathname.replace(/\/+$/, "");
    const withSlash = basePath + "/";
    if (!keyPath.startsWith(withSlash)) return null;
    keyPath = keyPath.slice(basePath.length);
  }
  const segs = decodeSegments(keyPath);
  if (!segs) return null;
  const at = segs.indexOf("videos");
  if (at < 0) return null;
  const folders = segs.slice(at + 1, -1);
  if (!folders.length) return null;
  for (const f of folders) {
    if (!validateVideoFolderName(f).ok) return null;
  }
  return folders.slice(0, VIDEO_FOLDER_MAX_DEPTH);
}

const VIDEO_FILE_EXT = /\.(mp4|mov|webm|mkv|m4v|gif)(\?|#|$)/i;

/** 썸네일 URL이 진짜 이미지로 쓸 수 있는지 (있고, 영상 URL과 다르고, 영상 확장자가 아님). */
export function isRealImageThumbnail(thumbnailUrl: string | null | undefined, videoUrl: string): boolean {
  const thumb = (thumbnailUrl ?? "").trim();
  if (!thumb) return false;
  if (thumb === (videoUrl ?? "").trim()) return false;
  const withoutQuery = thumb.split("#")[0] ?? thumb;
  if (VIDEO_FILE_EXT.test(withoutQuery)) return false;
  return true;
}
