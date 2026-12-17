import {
  clampRepeatCount,
  clampStepDurationSec,
  computeVideoStepDurationSec,
  resolveDefaultVideoStepRepeatCount,
  resolveVideoStepTiming,
  STEP_DURATION_SEC_MAX,
} from "./step-duration";

/**
 * 분할(2·3분할) 화면 세트 순차 진행.
 * step.slotTimings[i] = 슬롯 i 의 반복 횟수/재생 시간(초)/직접 입력 여부. 단계 전체 시간 = 슬롯 시간 합.
 * TV 는 슬롯 0 → 1 → 2 순서로 세트를 진행(SET = 슬롯 번호 + 1, 남은 초 = 현재 슬롯 남은 시간)하고,
 * 각 슬롯 시작에 GO, 끝나기 5초 전부터 5→1 카운트다운을 냅니다.
 * slotTimings 가 없는 단계(이전 분할 프로그램·1분할·다른 스킨)는 기존과 같이 한 덩어리로 재생합니다.
 */
export type SlotTiming = {
  repeatCount?: number;
  /** 슬롯 재생 시간(초). durationManual 이 아니면 영상 길이 × repeatCount 로 다시 계산됩니다. */
  durationSec: number;
  durationManual?: boolean;
};

/** GO 는 슬롯이 5초보다 길 때만 (기존 단계 규칙과 동일: 카운트다운 숫자와 겹치지 않게) */
export const SPLIT_SLOT_GO_MIN_SEC = 5;

/** 슬롯별 재생 시간(초). 영상 길이를 알면 1분할과 같은 규칙(영상 × 반복, 직접 입력이면 그 값). */
export function resolveSlotDurationSec(timing: SlotTiming, videoDurationSec?: number | null): number {
  return resolveVideoStepTiming({
    repeatCount: timing.repeatCount,
    durationSec: timing.durationSec,
    videoDurationSec,
    hasVideoSlot: true,
    durationManual: timing.durationManual,
  }).durationSec;
}

/** 세트 순차 진행 대상인지: slotVideoIds 와 slotTimings 가 같은 길이(2 이상) */
export function stepHasSlotTimings(step: { slotVideoIds?: string[]; slotTimings?: SlotTiming[] }): boolean {
  return (
    Array.isArray(step.slotVideoIds) &&
    Array.isArray(step.slotTimings) &&
    step.slotVideoIds.length >= 2 &&
    step.slotTimings.length === step.slotVideoIds.length
  );
}

export function sumSlotDurationsSec(durations: number[]): number {
  return Math.min(STEP_DURATION_SEC_MAX, durations.reduce((sum, sec) => sum + sec, 0));
}

export type SplitSlotTick = {
  /** 현재 슬롯 (0..) */
  slot: number;
  /** 현재 슬롯 남은 초 */
  slotRemainingSec: number;
  /** 이번 틱에 이 슬롯이 막 시작됨 */
  slotStarted: boolean;
};

/** 단계 남은 시간(초) → 현재 슬롯/슬롯 남은 시간. */
export function resolveSplitSlotTick(durations: number[], remainingTotalSec: number): SplitSlotTick {
  const total = durations.reduce((sum, sec) => sum + sec, 0);
  const elapsed = Math.max(0, total - remainingTotalSec);
  let start = 0;
  for (let slot = 0; slot < durations.length; slot += 1) {
    const end = start + durations[slot];
    if (elapsed < end || slot === durations.length - 1) {
      return { slot, slotRemainingSec: Math.max(0, end - elapsed), slotStarted: elapsed === start };
    }
    start = end;
  }
  return { slot: 0, slotRemainingSec: Math.max(0, remainingTotalSec), slotStarted: false };
}

export type SplitSlotCue = { go: boolean; countdown: number | null; slot: number };

/**
 * 1초 틱마다 낼 음성. go: 슬롯 1.. 시작 순간(슬롯 0 시작 GO 는 단계 시작 신호가 담당),
 * countdown: 현재 슬롯 남은 1~5초.
 */
export function splitSlotTickCues(durations: number[], remainingTotalSec: number): SplitSlotCue {
  const tick = resolveSplitSlotTick(durations, remainingTotalSec);
  const go = tick.slotStarted && tick.slot > 0 && durations[tick.slot] > SPLIT_SLOT_GO_MIN_SEC;
  const countdown = tick.slotRemainingSec >= 1 && tick.slotRemainingSec <= 5 ? tick.slotRemainingSec : null;
  return { go, countdown, slot: tick.slot };
}

/** 테스트·검증용: 단계 전체의 음성 타임라인 (elapsed 초 기준). 플레이어 틱 규칙과 동일 */
export function splitSlotAudioTimeline(durations: number[]): Array<{ atSec: number; slot: number; cue: string }> {
  const total = durations.reduce((sum, sec) => sum + sec, 0);
  const out: Array<{ atSec: number; slot: number; cue: string }> = [];
  if (durations[0] > SPLIT_SLOT_GO_MIN_SEC) out.push({ atSec: 0, slot: 0, cue: "go" });
  for (let elapsed = 0; elapsed < total; elapsed += 1) {
    const c = splitSlotTickCues(durations, total - elapsed);
    if (c.go) out.push({ atSec: elapsed, slot: c.slot, cue: "go" });
    if (c.countdown != null) out.push({ atSec: elapsed, slot: c.slot, cue: String(c.countdown) });
  }
  return out;
}

/** 빌더 슬롯 설정(입력 중 상태) */
export type BuilderSlotTiming = { repeatCount?: number; seconds?: number; durationManual?: boolean };

/**
 * 빌더: 슬롯 하나의 반복/시간 결정 (1분할 단계와 같은 규칙).
 * - 영상 길이를 알면: 시간 = 영상 × 반복, 직접 입력(durationManual)이면 입력한 초.
 * - 모르면: 입력한 초(없으면 화면 기본 시간 또는 30초).
 */
export function resolveBuilderSlotTiming(
  timing: BuilderSlotTiming | null | undefined,
  videoDurationSec?: number | null,
  screenDefaultDurationSec?: number | null,
): { repeatCount: number; durationSec: number; durationManual: boolean } {
  const video = videoDurationSec ?? 0;
  if (Number.isFinite(video) && video > 0) {
    const repeatCount =
      timing?.repeatCount != null
        ? clampRepeatCount(timing.repeatCount)
        : timing?.seconds != null
          ? clampRepeatCount(Math.round(timing.seconds / video))
          : resolveDefaultVideoStepRepeatCount({ screenDefaultDurationSec, videoDurationSec: video });
    if (timing?.durationManual && timing.seconds != null) {
      return { repeatCount, durationSec: clampStepDurationSec(timing.seconds), durationManual: true };
    }
    return { repeatCount, durationSec: computeVideoStepDurationSec(repeatCount, video), durationManual: false };
  }
  const fallback = screenDefaultDurationSec && screenDefaultDurationSec > 0 ? screenDefaultDurationSec : 30;
  return {
    repeatCount: clampRepeatCount(timing?.repeatCount ?? 1),
    durationSec: clampStepDurationSec(timing?.seconds ?? fallback),
    durationManual: true,
  };
}
