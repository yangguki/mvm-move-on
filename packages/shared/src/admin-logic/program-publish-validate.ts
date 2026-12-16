import type { ProgramItem, Step } from "../program";
import type { HtmlSkinVideoSlot } from "../html-skin/screens";

export type PublishScreenRef = { id: string; hasVideoSlot: boolean };

export type MissingVideoStep = {
  stepNumber: number;
  label: string;
};

function isGroup(item: ProgramItem): item is Extract<ProgramItem, { type: "group" }> {
  return (item as { type?: string }).type === "group";
}

function stepNeedsVideo(
  step: Step,
  opts: { skinKind: string; screensById: Map<string, PublishScreenRef> },
): boolean {
  if (opts.skinKind === "html") {
    if (!step.screenId) return false;
    return !!opts.screensById.get(step.screenId)?.hasVideoSlot;
  }
  return step.type === "exercise";
}

/** 발행 전: 영상 슬롯(토큰=exercise / HTML=hasVideoSlot)에 videoId가 없는 단계 */
export function collectMissingPublishVideos(
  items: ProgramItem[],
  opts: { skinKind: string; screens?: PublishScreenRef[] },
): MissingVideoStep[] {
  const screensById = new Map((opts.screens ?? []).map((screen) => [screen.id, screen]));
  const missing: MissingVideoStep[] = [];
  let stepNumber = 0;

  const visit = (step: Step) => {
    stepNumber += 1;
    if (!stepNeedsVideo(step, { skinKind: opts.skinKind, screensById })) return;
    if (step.videoId?.trim()) return;
    missing.push({
      stepNumber,
      label: step.label?.trim() || `${stepNumber}단계`,
    });
  };

  for (const item of items) {
    if (isGroup(item)) {
      item.steps.forEach(visit);
      continue;
    }
    visit(item);
  }
  return missing;
}

export function missingPublishVideosMessage(missing: MissingVideoStep[]): string | null {
  if (!missing.length) return null;
  const detail = missing.map((step) => `${step.stepNumber}단계 "${step.label}"`).join(", ");
  return `영상이 필요한 단계에 영상이 없어요: ${detail}`;
}

export type PublishSlotScreenRef = { id: string; hasVideoSlot: boolean; videoSlots?: HtmlSkinVideoSlot[] };

export type MissingSlotVideoStep = {
  stepNumber: number;
  label: string;
  /** 비어 있는 슬롯 라벨 (예: "02", "LEVEL UP") */
  slotLabels: string[];
};

/**
 * 발행 전(html 스킨): 분할 화면(슬롯 2개 이상) 단계에서 영상이 빠진 슬롯.
 * 슬롯 0 은 기존 단일 영상(videoId), 1.. 은 slotVideoIds[i]. 단일 슬롯 화면·tokens 스킨은 검사하지 않습니다.
 */
export function collectMissingPublishSlotVideos(
  items: ProgramItem[],
  opts: { skinKind: string; screens?: PublishSlotScreenRef[] },
): MissingSlotVideoStep[] {
  if (opts.skinKind !== "html") return [];
  const screensById = new Map((opts.screens ?? []).map((screen) => [screen.id, screen]));
  const missing: MissingSlotVideoStep[] = [];
  let stepNumber = 0;
  const visit = (step: Step) => {
    stepNumber += 1;
    const screen = step.screenId ? screensById.get(step.screenId) : undefined;
    const slots = screen?.hasVideoSlot ? (screen.videoSlots ?? []) : [];
    if (slots.length < 2) return;
    const empty = slots
      .filter((slot) => !(slot.index === 0 ? step.videoId?.trim() : step.slotVideoIds?.[slot.index]?.trim()))
      .map((slot) => slot.label);
    if (!empty.length) return;
    missing.push({ stepNumber, label: step.label?.trim() || `${stepNumber}단계`, slotLabels: empty });
  };
  for (const item of items) {
    if (isGroup(item)) {
      item.steps.forEach(visit);
      continue;
    }
    visit(item);
  }
  return missing;
}

export function missingPublishSlotVideosMessage(missing: MissingSlotVideoStep[]): string | null {
  if (!missing.length) return null;
  const detail = missing
    .map((step) => `${step.stepNumber}단계 "${step.label}"(${step.slotLabels.join("·")})`)
    .join(", ");
  return `분할 화면의 모든 칸에 영상을 넣어야 발행할 수 있어요. 빈 칸: ${detail}`;
}
