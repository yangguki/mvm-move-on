export type HtmlSkinSlotOverlayBox = {
  leftPx: number;
  topPx: number;
  widthPx: number;
  heightPx: number;
};

/** Stage-scaled pixel box for an HTML skin slot overlay on the player wrap. */
export function computeHtmlSkinSlotOverlayBox(
  stageOffsetX: number,
  stageOffsetY: number,
  slotLeft: number,
  slotTop: number,
  slotWidth: number,
  slotHeight: number,
  scale: number,
): HtmlSkinSlotOverlayBox {
  return {
    leftPx: stageOffsetX + slotLeft * scale,
    topPx: stageOffsetY + slotTop * scale,
    widthPx: slotWidth * scale,
    heightPx: slotHeight * scale,
  };
}

/** Overlay element is the <img> or <video> — use pixel size; never 100% of the full wrap. */
export function directMediaSlotOverlayCss(box: HtmlSkinSlotOverlayBox): Record<string, string> {
  return {
    display: "block",
    left: `${box.leftPx}px`,
    top: `${box.topPx}px`,
    width: `${box.widthPx}px`,
    height: `${box.heightPx}px`,
    overflow: "hidden",
    objectFit: "cover",
  };
}

/** YouTube main slot uses a wrapper; inner placeholder may use 100% of this box. */
export function youtubeWrapperSlotOverlayCss(box: HtmlSkinSlotOverlayBox): Record<string, string> {
  return {
    display: "block",
    left: `${box.leftPx}px`,
    top: `${box.topPx}px`,
    width: `${box.widthPx}px`,
    height: `${box.heightPx}px`,
    overflow: "hidden",
  };
}
/**
 * 슬롯 모양대로 영상 오버레이를 자르기(선택 기능).
 * 스킨이 [data-mvn-video]/[data-mvn-next-video] 에 CSS clip-path 를 지정하면 srcdoc 이 그 값을 함께 보내고,
 * 플레이어는 같은 clip-path 를 슬롯 위에 그리는 영상(또는 YouTube 래퍼)에 적용합니다.
 * 지정하지 않은 스킨은 clipPath 가 비어 있어 기존처럼 사각형으로 그립니다.
 */
export function normalizeHtmlSkinSlotClipPath(value: unknown): string {
  if (typeof value !== "string") return "";
  const v = value.trim();
  if (!v || v === "none") return "";
  // 허용: polygon()/inset()/circle()/ellipse()/path() 와 좌표·키워드에 쓰는 문자만.
  if (!/^(polygon|inset|circle|ellipse|path)\(/i.test(v)) return "";
  if (!/^[a-z0-9\s.,%()\-+/'"]+$/i.test(v)) return "";
  if (/url\s*\(/i.test(v)) return "";
  return v;
}

/**
 * 슬롯 위치 맵 키. 슬롯 0 은 기존과 같은 "main"/"next", 분할 화면 추가 슬롯은 "main:1", "next:2" …
 * (srcdoc 의 mvn:html-skin-slot 메시지 index 가 없거나 0 이면 기존 키)
 */
export function htmlSkinSlotKey(slot: "main" | "next", index: unknown): string {
  const n = typeof index === "number" && Number.isInteger(index) && index > 0 ? index : 0;
  return n ? `${slot}:${n}` : slot;
}

/** 슬롯 모서리(px 값만). 세트 순차 진행 하이라이트에서만 씁니다(다른 화면 렌더링은 그대로). */
export function normalizeHtmlSkinSlotBorderRadius(value: unknown): string {
  if (typeof value !== "string") return "";
  const v = value.trim();
  if (!v || v === "0px") return "";
  return /^[0-9.\s]+px(\s+[0-9.]+px){0,3}$/.test(v) ? v : "";
}

/**
 * 분할 화면 세트 순차 진행: 현재 슬롯만 강조(테두리+글로우), 나머지는 살짝 어둡게. 모든 슬롯 영상은 계속 반복 재생.
 * 세트 진행 단계(slotDurationsSec 있음)의 메인 슬롯 오버레이에만 적용합니다.
 */
export function splitSlotHighlightStyle(active: boolean, pointColor: string): Record<"filter" | "boxShadow" | "zIndex", string> {
  const color = /^#[0-9a-f]{3,8}$/i.test(pointColor) ? pointColor : "#C8F31D";
  return active
    ? { filter: "none", boxShadow: `0 0 0 6px ${color}, 0 0 36px 6px ${color}`, zIndex: "3" }
    : { filter: "brightness(0.42) saturate(0.6)", boxShadow: "none", zIndex: "2" };
}
