"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { isRealImageThumbnail, parseYouTubeVideoId, youtubeThumbnailUrl } from "@mvn/shared";

export type VideoThumbSource = {
  url: string;
  thumbnailUrl?: string | null;
};

/**
 * 영상 미리보기: 진짜 이미지 썸네일만 <img> 로 쓴다. 없으면 YouTube 썸네일, 그다음 <video> 첫 프레임,
 * 그것도 실패하면 영상 아이콘 자리표시자.
 */
export function VideoCardThumb({ video }: { video: VideoThumbSource }) {
  const [imgFailed, setImgFailed] = useState(false);
  const [frameFailed, setFrameFailed] = useState(false);
  const ytId = parseYouTubeVideoId(video.url);
  const imageSrc = isRealImageThumbnail(video.thumbnailUrl, video.url)
    ? (video.thumbnailUrl as string)
    : ytId
      ? youtubeThumbnailUrl(ytId)
      : "";
  const useImage = !!imageSrc && !imgFailed;
  if (useImage) {
    return (
      <img
        src={imageSrc}
        alt=""
        data-testid="video-thumb-image"
        onError={() => setImgFailed(true)}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    );
  }
  if (video.url && !ytId && !frameFailed) {
    return (
      <video
        // #t=0.1: 일부 브라우저가 첫 프레임 대신 검은 화면을 그리는 것을 피한다.
        src={`${video.url}#t=0.1`}
        preload="metadata"
        muted
        playsInline
        aria-hidden
        data-testid="video-thumb-frame"
        onError={() => setFrameFailed(true)}
        style={{ width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none" }}
      />
    );
  }
  return (
    <div
      data-testid="video-thumb-placeholder"
      style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", background: "#27272a" }}
    >
      <Play className="i" aria-hidden style={{ color: "#a1a1aa", width: 28, height: 28 }} />
    </div>
  );
}
