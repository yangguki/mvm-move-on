import { clampVideoDurationSecFromMetadata } from "@mvn/shared";

export { formatVideoDuration } from "@mvn/shared";

const DEFAULT_PROBE_TIMEOUT_MS = 8000;

/** Read MP4 duration via browser metadata; never throws. */
export function readMp4DurationSec(
  source: File | string,
  timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<number | null> {
  if (typeof document === "undefined") return Promise.resolve(null);

  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;

    let objectUrl: string | null = null;
    let settled = false;

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      resolve(value);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    video.addEventListener("loadedmetadata", () => {
      const clamped = clampVideoDurationSecFromMetadata(video.duration);
      finish(clamped);
    });
    video.addEventListener("error", () => finish(null));
    video.addEventListener("abort", () => finish(null));

    try {
      if (typeof source === "string") {
        video.src = source;
      } else {
        objectUrl = URL.createObjectURL(source);
        video.src = objectUrl;
      }
    } catch {
      finish(null);
    }
  });
}