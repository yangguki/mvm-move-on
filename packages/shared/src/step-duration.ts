export const STEP_DURATION_SEC_MIN = 1;
export const STEP_DURATION_SEC_MAX = 3600;

export const STEP_REPEAT_COUNT_MIN = 1;
export const STEP_REPEAT_COUNT_MAX = 99;

export function clampStepDurationSec(sec: number): number {
  const n = Math.floor(sec);
  if (!Number.isFinite(n)) return STEP_DURATION_SEC_MIN;
  return Math.min(STEP_DURATION_SEC_MAX, Math.max(STEP_DURATION_SEC_MIN, n));
}

export function clampRepeatCount(count: number): number {
  const n = Math.floor(count);
  if (!Number.isFinite(n)) return STEP_REPEAT_COUNT_MIN;
  return Math.min(STEP_REPEAT_COUNT_MAX, Math.max(STEP_REPEAT_COUNT_MIN, n));
}

/** 영상 운동 단계 총 시간 = 영상 길이 × 반복 횟수 */
export function computeVideoStepDurationSec(repeatCount: number, videoDurationSec: number): number {
  const video = Math.floor(videoDurationSec);
  if (!Number.isFinite(video) || video <= 0) return clampStepDurationSec(repeatCount);
  return clampStepDurationSec(clampRepeatCount(repeatCount) * video);
}

export function resolveDefaultVideoStepRepeatCount(input: {
  screenDefaultDurationSec?: number | null;
  videoDurationSec?: number | null;
}): number {
  const video = input.videoDurationSec;
  if (video == null || !Number.isFinite(video) || video <= 0) return STEP_REPEAT_COUNT_MIN;
  const screen = input.screenDefaultDurationSec;
  if (screen != null && Number.isFinite(screen) && screen > 0) {
    return clampRepeatCount(Math.round(screen / video));
  }
  return STEP_REPEAT_COUNT_MIN;
}

export function inferVideoStepRepeatCount(input: {
  repeatCount?: number | null;
  durationSec: number;
  videoDurationSec?: number | null;
}): number {
  if (input.repeatCount != null && Number.isFinite(input.repeatCount) && input.repeatCount > 0) {
    return clampRepeatCount(input.repeatCount);
  }
  const video = input.videoDurationSec;
  if (video != null && Number.isFinite(video) && video > 0) {
    return clampRepeatCount(Math.round(input.durationSec / video));
  }
  return STEP_REPEAT_COUNT_MIN;
}

export type ResolveVideoStepDurationInput = {
  screenDefaultDurationSec?: number | null;
  videoDurationSec?: number | null;
  fallbackSec?: number;
};

/** 영상 길이를 모를 때 단계 시간(직접 입력) 폴백: 화면 기본 > fallback */
export function resolveVideoStepDurationSec(input: ResolveVideoStepDurationInput): number {
  const fallback = input.fallbackSec ?? 45;
  const screen = input.screenDefaultDurationSec;
  if (screen != null && Number.isFinite(screen) && screen > 0) {
    return clampStepDurationSec(screen);
  }
  const video = input.videoDurationSec;
  if (video != null && Number.isFinite(video) && video > 0) {
    return clampStepDurationSec(video);
  }
  return clampStepDurationSec(fallback);
}

export type StepDurationScreenChangeReason = "user_picked_screen" | "auto_assign_screen";

export type ResolveStepDurationOnScreenChangeInput = {
  reason: StepDurationScreenChangeReason;
  currentDurationSec: number;
  currentRepeatCount?: number | null;
  /** 반복 횟수(또는 시간)를 사용자가 직접 바꾼 뒤에는 auto_assign에서 덮어쓰지 않음 */
  durationUserEdited?: boolean;
  /** 영상 단계 시간(초)을 사용자가 직접 입력함: auto_assign에서 시간을 덮어쓰지 않음 */
  durationManual?: boolean;
  screenDefaultDurationSec?: number | null;
  hasVideoSlot?: boolean;
  videoDurationSec?: number | null;
  fallbackSec?: number;
};

export type VideoStepTiming = { repeatCount: number; durationSec: number };

function durationFromScreenDefault(input: ResolveStepDurationOnScreenChangeInput): number | null {
  const fallback = input.fallbackSec ?? 45;
  if (input.hasVideoSlot) {
    return resolveVideoStepDurationSec({
      screenDefaultDurationSec: input.screenDefaultDurationSec,
      videoDurationSec: input.videoDurationSec,
      fallbackSec: fallback,
    });
  }
  const screen = input.screenDefaultDurationSec;
  if (screen != null && Number.isFinite(screen) && screen > 0) {
    return clampStepDurationSec(screen);
  }
  return null;
}

/** 화면 선택/자동 배정 시 비-영상·영상길이 미상 단계 시간 */
export function resolveStepDurationOnScreenChange(input: ResolveStepDurationOnScreenChangeInput): number {
  const fromScreen = durationFromScreenDefault(input);

  if (input.reason === "user_picked_screen") {
    return fromScreen ?? clampStepDurationSec(input.currentDurationSec);
  }
  if (input.durationUserEdited) {
    return clampStepDurationSec(input.currentDurationSec);
  }
  return fromScreen ?? clampStepDurationSec(input.currentDurationSec);
}

/** 영상 길이를 아는 영상 슬롯 단계: 반복 횟수와 총 시간 */
export function resolveVideoStepTimingOnScreenChange(input: ResolveStepDurationOnScreenChangeInput): VideoStepTiming {
  const video = input.videoDurationSec;
  const hasVideoLen = input.hasVideoSlot && video != null && Number.isFinite(video) && video > 0;
  if (!hasVideoLen) {
    return {
      repeatCount: STEP_REPEAT_COUNT_MIN,
      durationSec: resolveStepDurationOnScreenChange(input),
    };
  }
  if (input.reason === "user_picked_screen") {
    const repeatCount = resolveDefaultVideoStepRepeatCount({
      screenDefaultDurationSec: input.screenDefaultDurationSec,
      videoDurationSec: video,
    });
    return { repeatCount, durationSec: computeVideoStepDurationSec(repeatCount, video) };
  }
  if (input.durationManual) {
    const repeatCount = inferVideoStepRepeatCount({
      repeatCount: input.currentRepeatCount,
      durationSec: input.currentDurationSec,
      videoDurationSec: video,
    });
    return { repeatCount, durationSec: clampStepDurationSec(input.currentDurationSec) };
  }
  if (input.durationUserEdited) {
    const repeatCount = inferVideoStepRepeatCount({
      repeatCount: input.currentRepeatCount,
      durationSec: input.currentDurationSec,
      videoDurationSec: video,
    });
    return { repeatCount, durationSec: computeVideoStepDurationSec(repeatCount, video) };
  }
  const repeatCount = resolveDefaultVideoStepRepeatCount({
    screenDefaultDurationSec: input.screenDefaultDurationSec,
    videoDurationSec: video,
  });
  return { repeatCount, durationSec: computeVideoStepDurationSec(repeatCount, video) };
}

export function resolveVideoStepTiming(input: {
  repeatCount?: number | null;
  durationSec: number;
  videoDurationSec?: number | null;
  hasVideoSlot?: boolean;
  /** true면 저장된 durationSec(직접 입력)을 그대로 쓴다. 영상보다 길면 플레이어가 반복 재생, 짧으면 잘라 다음 단계로. */
  durationManual?: boolean;
}): VideoStepTiming {
  const video = input.videoDurationSec;
  if (input.hasVideoSlot && video != null && Number.isFinite(video) && video > 0) {
    const repeatCount = inferVideoStepRepeatCount({
      repeatCount: input.repeatCount,
      durationSec: input.durationSec,
      videoDurationSec: video,
    });
    if (input.durationManual) {
      return { repeatCount, durationSec: clampStepDurationSec(input.durationSec) };
    }
    return { repeatCount, durationSec: computeVideoStepDurationSec(repeatCount, video) };
  }
  return { repeatCount: STEP_REPEAT_COUNT_MIN, durationSec: clampStepDurationSec(input.durationSec) };
}

/** When user picked another video: keep manual step time if they edited it. */
export function timingPatchWhenVideoPicked(
  durationUserEdited: boolean | undefined,
  timing: VideoStepTiming,
): { seconds?: number; repeatCount?: number; durationUserEdited?: false } {
  if (durationUserEdited) return {};
  return { seconds: timing.durationSec, repeatCount: timing.repeatCount, durationUserEdited: false };
}

export type VideoStepTimingPatch = {
  seconds?: number;
  repeatCount?: number;
  durationUserEdited?: boolean;
  durationManual?: boolean;
};

/** 사용자가 입력한 초 값을 파싱: 빈 값/숫자 아님 → null, 그 외 1..3600 정수로 보정. */
export function parseStepSecondsInput(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  return clampStepDurationSec(n);
}

/** 단계 시간(초)을 직접 입력: 값은 유지되고 영상/반복 변경에도 덮어쓰지 않는다. */
export function timingPatchWhenSecondsTyped(seconds: number): VideoStepTimingPatch {
  return { seconds: clampStepDurationSec(seconds), durationManual: true, durationUserEdited: true };
}

/** 반복 횟수 변경: 직접 입력한 시간이 있으면 시간은 그대로, 없으면 영상 길이 × 반복 횟수. */
export function timingPatchWhenRepeatChanged(input: {
  repeatCount: number;
  durationManual?: boolean;
  videoDurationSec?: number | null;
}): VideoStepTimingPatch {
  const repeatCount = clampRepeatCount(input.repeatCount);
  const patch: VideoStepTimingPatch = { repeatCount, durationUserEdited: true };
  const video = input.videoDurationSec;
  if (!input.durationManual && video != null && Number.isFinite(video) && video > 0) {
    patch.seconds = computeVideoStepDurationSec(repeatCount, video);
  }
  return patch;
}

/** "영상 길이로 되돌리기": 현재 반복 횟수 × 영상 길이로 되돌리고 직접 입력 표시를 해제. */
export function timingPatchResetToVideoLength(input: {
  repeatCount?: number | null;
  durationSec: number;
  videoDurationSec: number;
}): VideoStepTimingPatch {
  const repeatCount = inferVideoStepRepeatCount({
    repeatCount: input.repeatCount,
    durationSec: input.durationSec,
    videoDurationSec: input.videoDurationSec,
  });
  return {
    seconds: computeVideoStepDurationSec(repeatCount, input.videoDurationSec),
    repeatCount,
    durationManual: false,
  };
}

/**
 * 영상을 바꿀 때:
 * - 직접 입력한 시간 → 그대로 유지
 * - 반복 횟수만 바꿨던 경우 → 반복 횟수 유지, 시간 = 새 영상 길이 × 반복 횟수
 * - 그 외 → 기본값(화면 기본/영상 길이)으로 채움
 */
export function timingPatchWhenVideoChanged(input: {
  durationManual?: boolean;
  durationUserEdited?: boolean;
  currentRepeatCount?: number | null;
  videoDurationSec?: number | null;
  defaultTiming: VideoStepTiming;
}): VideoStepTimingPatch {
  if (input.durationManual) return {};
  const video = input.videoDurationSec;
  const hasVideoLen = video != null && Number.isFinite(video) && video > 0;
  if (input.durationUserEdited && hasVideoLen && input.currentRepeatCount != null && input.currentRepeatCount > 0) {
    const repeatCount = clampRepeatCount(input.currentRepeatCount);
    return { repeatCount, seconds: computeVideoStepDurationSec(repeatCount, video) };
  }
  if (input.durationUserEdited) return {};
  return {
    seconds: input.defaultTiming.durationSec,
    repeatCount: input.defaultTiming.repeatCount,
    durationUserEdited: false,
    durationManual: false,
  };
}
