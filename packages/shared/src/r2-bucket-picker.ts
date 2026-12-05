export type R2BucketListItemLike = {
  key: string;
  url: string | null;
  registeredVideoId: string | null;
};

export type VideoUrlRefLike = { id: string; url: string };

export function displayNameFromR2ObjectKey(key: string): string {
  const leaf = key.includes("/") ? key.slice(key.lastIndexOf("/") + 1) : key;
  let stem = leaf.replace(/\.mp4$/i, "");
  const m = stem.match(/^\d+-(.+)$/);
  if (m) stem = m[1]!;
  return stem || "video";
}

export function registeredVideoForR2BucketItem(
  item: R2BucketListItemLike,
  videos: VideoUrlRefLike[],
): VideoUrlRefLike | undefined {
  if (item.registeredVideoId) {
    const byId = videos.find((v) => v.id === item.registeredVideoId);
    if (byId) return byId;
  }
  if (item.url) {
    return videos.find((v) => v.url === item.url);
  }
  return undefined;
}

export function filterUnregisteredR2BucketItems<T extends R2BucketListItemLike>(
  items: T[],
  videos: VideoUrlRefLike[],
): T[] {
  return items.filter((item) => !registeredVideoForR2BucketItem(item, videos));
}