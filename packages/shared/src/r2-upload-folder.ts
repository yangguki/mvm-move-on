const R2_KEY_CONTROL_CHARS = /[\x00-\x1f\x7f]/;

/** Returns Korean error message when invalid, else null. */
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

export const R2_VIDEO_UPLOAD_FOLDER_MAX_LEN = 512;

export type R2VideoUploadFolderResult =
  | { ok: true; prefix: string }
  | { ok: false; message: string };

/** Normalize and validate an upload target under `videos/` (listing prefix or `folder` query value). */
export function parseR2VideoUploadFolder(raw: string): R2VideoUploadFolderResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, message: "업로드는 videos/ 폴더 아래에서만 할 수 있어요" };
  }

  let folder = trimmed;
  if (!folder.endsWith("/")) {
    folder = `${folder}/`;
  }

  const pathWithoutTrailingSlash = folder.endsWith("/") ? folder.slice(0, -1) : folder;
  const pathErr = validateR2ObjectKeyPath(pathWithoutTrailingSlash, R2_VIDEO_UPLOAD_FOLDER_MAX_LEN);
  if (pathErr) {
    return { ok: false, message: pathErr };
  }
  for (const segment of pathWithoutTrailingSlash.split("/")) {
    const segmentErr = validateR2FolderSegment(segment);
    if (segmentErr) return { ok: false, message: segmentErr };
  }

  const isUnderVideos =
    pathWithoutTrailingSlash === "videos" || pathWithoutTrailingSlash.startsWith("videos/");
  if (!isUnderVideos) {
    return { ok: false, message: "업로드는 videos/ 폴더 아래에서만 할 수 있어요" };
  }

  return { ok: true, prefix: folder };
}

/** `null` when uploads are allowed; otherwise a short Korean reason for the UI. */
export function r2VideoUploadFolderBlockedReason(listingPrefix: string): string | null {
  const parsed = parseR2VideoUploadFolder(listingPrefix);
  return parsed.ok ? null : parsed.message;
}

export const R2_FOLDER_NAME_MAX_LEN = 60;

/** One path segment of a folder: not empty/whitespace-only, no slash, no `.`/`..`, no control characters. */
export function validateR2FolderSegment(segment: string): string | null {
  if (!segment || !segment.trim()) return "폴더 이름을 입력해 주세요";
  if (segment.includes("/") || segment.includes("\\")) return "폴더 이름에 / 또는 \\ 를 쓸 수 없어요";
  if (R2_KEY_CONTROL_CHARS.test(segment)) return "폴더 이름에 제어 문자를 쓸 수 없어요";
  if (segment === "." || segment.includes("..")) return "폴더 이름에 . 또는 .. 를 쓸 수 없어요";
  return null;
}

export type R2NewFolderResult = { ok: true; name: string; prefix: string } | { ok: false; message: string };

/**
 * New folder typed by the user, created under `parentPrefix` (listing prefix; `""` = bucket root → `videos/`).
 * The result `prefix` is always under `videos/` and ends with `/`.
 */
export function parseR2NewFolderName(raw: string, parentPrefix: string): R2NewFolderResult {
  const name = raw.trim();
  const segmentErr = validateR2FolderSegment(name);
  if (segmentErr) return { ok: false, message: segmentErr };
  if (name.length > R2_FOLDER_NAME_MAX_LEN) {
    return { ok: false, message: `폴더 이름은 ${R2_FOLDER_NAME_MAX_LEN}자 이하여야 해요` };
  }
  const base = parentPrefix.trim() === "" ? "videos/" : parentPrefix.endsWith("/") ? parentPrefix : `${parentPrefix}/`;
  const parsed = parseR2VideoUploadFolder(`${base}${name}/`);
  if (!parsed.ok) return parsed;
  return { ok: true, name, prefix: parsed.prefix };
}

/** Folder shown as "저장 위치": the open listing prefix, or `videos/` when at bucket root. */
export function r2UploadSaveLocation(listingPrefix: string): string {
  return listingPrefix.trim() === "" ? "videos/" : listingPrefix;
}
