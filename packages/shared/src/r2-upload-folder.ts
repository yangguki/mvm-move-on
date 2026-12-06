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