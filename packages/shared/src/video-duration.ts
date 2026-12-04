import { STEP_DURATION_SEC_MAX, STEP_DURATION_SEC_MIN } from "./step-duration";

/** Display length as m:ss, or "-" when unknown/invalid. */
export function formatVideoDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < STEP_DURATION_SEC_MIN) return "-";
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

/** Round metadata duration to stored video seconds (1..3600). */
export function clampVideoDurationSecFromMetadata(duration: number): number | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const rounded = Math.round(duration);
  return Math.min(STEP_DURATION_SEC_MAX, Math.max(STEP_DURATION_SEC_MIN, rounded));
}