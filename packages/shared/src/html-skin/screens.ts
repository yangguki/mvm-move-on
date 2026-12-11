import type { ProgramItem, SkinScreenSnapshot, Step } from "../program";

function isGroup(item: ProgramItem): item is Extract<ProgramItem, { type: "group" }> {
  return (item as { type?: string }).type === "group";
}

function walkSteps(items: ProgramItem[], visit: (step: Step) => void): void {
  for (const item of items) {
    if (isGroup(item)) {
      for (const step of item.steps) visit(step);
    } else {
      visit(item);
    }
  }
}

/** draft items에서 참조된 screenId 목록 (중복 제거) */
export function collectScreenIds(items: ProgramItem[]): string[] {
  const ids = new Set<string>();
  walkSteps(items, (step) => {
    if (step.screenId) ids.add(step.screenId);
  });
  return [...ids];
}

export function pickFallbackVideoScreen(screens: SkinScreenSnapshot[]): SkinScreenSnapshot | null {
  return screens.find((s) => s.hasVideoSlot && !s.titleOnly) ?? screens.find((s) => s.hasVideoSlot) ?? screens[0] ?? null;
}

export function resolveStepScreen(
  screenId: string | undefined,
  screens: Record<string, SkinScreenSnapshot>,
  ordered: SkinScreenSnapshot[],
): SkinScreenSnapshot | null {
  if (screenId && screens[screenId]) return screens[screenId];
  return pickFallbackVideoScreen(ordered);
}
const NEXT_VIDEO_SLOT_ATTR = /\bdata-mvn-next-video\b/i;

/**
 * 화면에 NEXT 영상 슬롯이 있는지. 화면 편집기의 슬롯 유형은 하나만 고를 수 있어서
 * ("영상"으로 저장하면 hasNextVideoSlot=false) HTML 에 [data-mvn-next-video] 가 있으면 슬롯으로 봅니다.
 * 빌더 미리보기도 HTML 의 슬롯에 그대로 다음 영상을 넣으므로 플레이어와 같아집니다.
 */
export function screenHasNextVideoSlot(
  screen: Pick<SkinScreenSnapshot, "hasNextVideoSlot" | "html"> | null | undefined,
): boolean {
  if (!screen) return false;
  if (screen.hasNextVideoSlot) return true;
  return NEXT_VIDEO_SLOT_ATTR.test(screen.html ?? "");
}
