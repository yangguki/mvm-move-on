export const R2_BUCKET_ROOT_LABEL = "mvn-videos (루트)";

/** Matches `displayNameFromR2ObjectKey` in r2-bucket-picker (kept inline for node --test on src). */
function displayNameFromR2ObjectKey(key: string): string {
  const leaf = key.includes("/") ? key.slice(key.lastIndexOf("/") + 1) : key;
  let stem = leaf.replace(/\.mp4$/i, "");
  const m = stem.match(/^\d+-(.+)$/);
  if (m) stem = m[1]!;
  return stem || "video";
}

export type R2FolderBreadcrumbSegment = {
  label: string;
  /** Listing prefix; `""` is bucket root. */
  prefix: string;
};

/** Breadcrumb segments from a listing prefix (trailing `/` optional). */
export function r2FolderBreadcrumbFromPrefix(prefix: string): R2FolderBreadcrumbSegment[] {
  const segments: R2FolderBreadcrumbSegment[] = [{ label: R2_BUCKET_ROOT_LABEL, prefix: "" }];
  const normalized = prefix && !prefix.endsWith("/") ? `${prefix}/` : prefix;
  const trimmed = normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
  if (!trimmed) return segments;

  const parts = trimmed.split("/").filter(Boolean);
  let acc = "";
  for (const part of parts) {
    acc += `${part}/`;
    segments.push({ label: part, prefix: acc });
  }
  return segments;
}

/** Parent listing prefix, or `null` when already at root. */
export function r2FolderParentPrefix(prefix: string): string | null {
  const normalized = prefix && !prefix.endsWith("/") ? `${prefix}/` : prefix;
  const inner = normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
  if (!inner) return null;
  const slash = inner.lastIndexOf("/");
  if (slash < 0) return "";
  return inner.slice(0, slash + 1);
}

export function r2FolderDisplayNameFromPrefix(folderPrefix: string): string {
  const normalized = folderPrefix.endsWith("/") ? folderPrefix.slice(0, -1) : folderPrefix;
  if (!normalized) return R2_BUCKET_ROOT_LABEL;
  const leaf = normalized.includes("/") ? normalized.slice(normalized.lastIndexOf("/") + 1) : normalized;
  return leaf || R2_BUCKET_ROOT_LABEL;
}

export type R2FolderListRow =
  | { kind: "folder"; prefix: string; name: string }
  | { kind: "file"; key: string; name: string; isMp4: boolean };

export function buildR2FolderListRows(
  folderPrefixes: string[],
  fileItems: { key: string }[],
): R2FolderListRow[] {
  const folders: R2FolderListRow[] = folderPrefixes
    .map((prefix) => ({
      kind: "folder" as const,
      prefix,
      name: r2FolderDisplayNameFromPrefix(prefix),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));

  const files: R2FolderListRow[] = fileItems
    .map((item) => ({
      kind: "file" as const,
      key: item.key,
      name: displayNameFromR2ObjectKey(item.key),
      isMp4: item.key.toLowerCase().endsWith(".mp4"),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));

  return [...folders, ...files];
}