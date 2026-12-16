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

/** 분할 화면 슬롯 하나: index 0 은 기존 단일 영상(videoId) 자리, 1.. 은 추가 슬롯(slotVideoIds[i]). */
export type HtmlSkinVideoSlot = { index: number; label: string };

const OPEN_TAG_RE = /<[a-z][a-z0-9-]*\b[^>]*>/gi;
const SLOT_LABEL_ATTR_RE = /\sdata-mvn-slot-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function slotAttrRe(kind: "main" | "next"): RegExp {
  const name = kind === "next" ? "data-mvn-next-video" : "data-mvn-video";
  return new RegExp(`\\s${name}(?=[\\s=>/])(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?`, "i");
}

/**
 * 화면 HTML 의 영상 슬롯 태그를 문서 순서대로 찾고 슬롯 번호를 정합니다.
 * - 슬롯이 1개면 항상 0 (기존 스킨과 동일).
 * - 2개 이상이면 속성값 숫자(data-mvn-video="1"), 없으면 문서 순서.
 * srcdoc 런타임(reportVideoSlots)과 빌더 미리보기도 같은 규칙을 씁니다.
 */
export function scanHtmlSkinSlotTags(
  html: string,
  kind: "main" | "next" = "main",
): Array<{ start: number; end: number; tag: string; index: number; label: string }> {
  const attrRe = slotAttrRe(kind);
  const found: Array<{ start: number; end: number; tag: string; raw: string }> = [];
  const src = html ?? "";
  OPEN_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = OPEN_TAG_RE.exec(src))) {
    const a = attrRe.exec(m[0]);
    if (!a) continue;
    found.push({ start: m.index, end: m.index + m[0].length, tag: m[0], raw: (a[1] ?? a[2] ?? a[3] ?? "").trim() });
  }
  return found.map((f, position) => {
    const index = found.length === 1 ? 0 : /^\d+$/.test(f.raw) ? Number(f.raw) : position;
    const l = SLOT_LABEL_ATTR_RE.exec(f.tag);
    const label = (l?.[1] ?? l?.[2] ?? "").trim() || String(index + 1).padStart(2, "0");
    return { start: f.start, end: f.end, tag: f.tag, index, label };
  });
}

/** 화면의 영상 슬롯 목록(번호순, 중복 번호는 처음 것). 슬롯이 2개 이상일 때만 분할 화면으로 취급합니다. */
export function parseHtmlSkinVideoSlots(html: string, kind: "main" | "next" = "main"): HtmlSkinVideoSlot[] {
  const seen = new Set<number>();
  const out: HtmlSkinVideoSlot[] = [];
  for (const t of scanHtmlSkinSlotTags(html, kind)) {
    if (seen.has(t.index)) continue;
    seen.add(t.index);
    out.push({ index: t.index, label: t.label });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** 분할(다중 슬롯) 영상 화면인지: [data-mvn-video] 슬롯이 2개 이상 */
export function htmlSkinScreenVideoSlots(
  screen: Pick<SkinScreenSnapshot, "hasVideoSlot" | "html"> | null | undefined,
): HtmlSkinVideoSlot[] {
  if (!screen?.hasVideoSlot) return [];
  const slots = parseHtmlSkinVideoSlots(screen.html ?? "", "main");
  return slots.length >= 2 ? slots : [];
}
