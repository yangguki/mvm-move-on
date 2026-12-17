import { shouldPlayCountdownForStep, splitSlotTickCues, type PlayItem } from "@mvn/shared";

type CueItem = Pick<PlayItem, "type" | "durationSec" | "slotDurationsSec">;

/** 단계 시작(영상 재생 확인 후) GO 태그. 세트 순차 진행 단계는 첫 슬롯(1set) 길이 기준. 5초 이하면 생략 */
export function stepStartGoTag(item: CueItem | null | undefined): string | null {
  if (!item || item.type !== "exercise") return null;
  const firstSec = item.slotDurationsSec?.[0] ?? item.durationSec;
  if (firstSec <= 5) return null;
  return item.slotDurationsSec ? "slot0" : "step";
}

export type TickAudioCues = {
  /** 슬롯 1.. 시작 순간 GO (tag) */
  go: string | null;
  /** 카운트다운 숫자 (key 는 PlaybackAudio.countdown 의 중복 방지 키) */
  countdown: { key: string; left: number } | null;
  /** 현재 슬롯 (세트 진행 단계가 아니면 0) */
  slot: number;
};

/**
 * 남은 시간(tickLeft) 기준 음성. 세트 진행 단계: 슬롯마다 5→1, 슬롯 1.. 시작에 GO.
 * 그 밖의 단계: 기존 규칙(단계 남은 1~5초). 카운트다운·GO 는 운동 단계에만.
 */
export function tickAudioCues(item: CueItem | null | undefined, tickLeft: number, generation: number | string): TickAudioCues {
  if (!item || !shouldPlayCountdownForStep(undefined, item.type)) return { go: null, countdown: null, slot: 0 };
  if (item.slotDurationsSec) {
    const cue = splitSlotTickCues(item.slotDurationsSec, tickLeft);
    return {
      go: cue.go ? `slot${cue.slot}` : null,
      countdown: cue.countdown != null ? { key: `${generation}:slot${cue.slot}`, left: cue.countdown } : null,
      slot: cue.slot,
    };
  }
  const countdown = tickLeft >= 1 && tickLeft <= 5 ? { key: `${generation}`, left: tickLeft } : null;
  return { go: null, countdown, slot: 0 };
}
