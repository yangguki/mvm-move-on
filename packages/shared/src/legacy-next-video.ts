import { isYouTubeUrl } from "./youtube";
import type { PlayItem } from "./program";

/**
 * tokens(레거시) 스킨의 NEXT 칸은 `next.video.thumbnailUrl` 이미지만 그립니다.
 * R2 업로드 영상은 thumbnailUrl 이 빈 문자열이라 NEXT 에 영상이 안 보이므로,
 * 썸네일이 비어 있는 직접 재생 영상(mp4)의 URL 을 NEXT 라벨로 찾아 돌려줍니다.
 * 썸네일이 있거나 YouTube 이면 null(기존 이미지 동작 유지).
 */
export function resolveLegacyNextVideoUrl(
  playItems: readonly PlayItem[] | undefined,
  label: string,
  afterRest?: boolean,
): string | null {
  const want = label.trim();
  if (!want || !playItems) return null;
  for (const item of playItems) {
    const next = item.next;
    if (!next || next.label.trim() !== want) continue;
    if (afterRest !== undefined && next.afterRest !== afterRest) continue;
    const url = next.video?.url?.trim();
    if (!url || isYouTubeUrl(url)) continue;
    if (next.video?.thumbnailUrl?.trim()) continue;
    return url;
  }
  return null;
}
