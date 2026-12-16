import type { SkinScreenSnapshot } from "../program";
import { parseYouTubeVideoId, youtubeNocookieEmbedUrl } from "../youtube";
import { resolveStepScreen, scanHtmlSkinSlotTags } from "./screens";
import { sanitizeHtmlSkinContent } from "./sanitize";
import type { HtmlSkinTokenMap } from "./tokens";

/** {{token}} 치환 (미리보기·검증용, 스크립트 없이 정적 채움) */
export function fillSkinTokens(content: string, tokens: HtmlSkinTokenMap): string {
  return content.replace(/\{\{([^{}]+)\}\}/g, (_, key: string) => {
    const v = tokens[String(key).trim()];
    return v == null ? "" : String(v);
  });
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** HTML 스킨 슬롯용 video 마크업 — native controls 없음 (muted autoplay playsinline loop). */
export function htmlSkinSlotVideoTag(videoUrl: string): string {
  return `<video src="${escapeAttr(videoUrl)}" style="width:100%;height:100%;object-fit:cover;display:block" muted autoplay playsinline loop></video>`;
}

export function htmlSkinSlotVideoMarkup(videoUrl: string): string {
  const ytId = parseYouTubeVideoId(videoUrl);
  if (ytId) {
    const embed = youtubeNocookieEmbedUrl(ytId);
    return `<iframe src="${escapeAttr(embed)}" title="YouTube" style="width:100%;height:100%;border:0;display:block" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  }
  return htmlSkinSlotVideoTag(videoUrl);
}

function injectVideoIntoSlot(html: string, attr: string, videoUrl: string | null | undefined): string {
  if (!videoUrl) return html;
  const video = htmlSkinSlotVideoMarkup(videoUrl);
  const re = new RegExp(`(<[^>]*\\b${attr}\\b[^>]*>)([\\s\\S]*?)(<\\/[^>]+>)`, "i");
  if (!re.test(html)) return html;
  return html.replace(re, `$1${video}$3`);
}

/**
 * 분할 화면: 슬롯 번호별로 영상 주입. urls[i] 는 슬롯 i (scanHtmlSkinSlotTags 의 번호 규칙).
 * 슬롯 태그의 내용(첫 닫는 태그까지)을 영상으로 바꿉니다 — 단일 주입(injectVideoIntoSlot)과 같은 방식.
 */
function injectVideosIntoSlots(
  html: string,
  kind: "main" | "next",
  urls: ReadonlyArray<string | null | undefined>,
): string {
  const tags = scanHtmlSkinSlotTags(html, kind);
  if (tags.length < 2) return html;
  let out = "";
  let cursor = 0;
  const used = new Set<number>();
  for (const tag of tags) {
    const url = urls[tag.index];
    if (!url || used.has(tag.index)) continue;
    used.add(tag.index);
    const close = /<\/[^>]+>/.exec(html.slice(tag.end));
    if (!close) continue;
    out += html.slice(cursor, tag.end) + htmlSkinSlotVideoMarkup(url);
    cursor = tag.end + close.index;
  }
  return out + html.slice(cursor);
}

export type HtmlSkinStepPreviewScreen = Pick<
  SkinScreenSnapshot,
  "id" | "html" | "css" | "hasVideoSlot" | "hasNextVideoSlot" | "titleOnly"
> & { title?: string; version?: number };

export type BuildHtmlSkinStepPreviewInput = {
  screens: HtmlSkinStepPreviewScreen[] | Record<string, HtmlSkinStepPreviewScreen>;
  screenId: string | undefined;
  tokens: HtmlSkinTokenMap;
  /** 메인 영상 슬롯([data-mvn-video]) */
  videoUrl?: string | null;
  /** NEXT 영상 슬롯([data-mvn-next-video]) */
  nextVideoUrl?: string | null;
  /** 분할 화면 슬롯별 영상([0] = videoUrl). 슬롯 2개 이상 화면에서만 쓰입니다(선택) */
  slotVideoUrls?: ReadonlyArray<string | null | undefined>;
  /** 분할 미리보기 화면 NEXT 슬롯별 영상([0] = nextVideoUrl, 선택) */
  nextSlotVideoUrls?: ReadonlyArray<string | null | undefined>;
  /** srcdoc에서 /skins/... 상대경로 해석용 (예: https://admin/ 또는 /) */
  baseHref: string;
};

function toOrderedAndMap(
  screens: BuildHtmlSkinStepPreviewInput["screens"],
): { ordered: SkinScreenSnapshot[]; map: Record<string, SkinScreenSnapshot> } {
  const list = Array.isArray(screens) ? screens : Object.values(screens);
  const ordered: SkinScreenSnapshot[] = list.map((s) => ({
    id: s.id,
    title: s.title ?? s.id,
    html: s.html,
    css: s.css,
    hasVideoSlot: s.hasVideoSlot ?? false,
    hasNextVideoSlot: s.hasNextVideoSlot ?? false,
    titleOnly: s.titleOnly ?? false,
    version: s.version ?? 1,
  }));
  const map = Object.fromEntries(ordered.map((s) => [s.id, s]));
  return { ordered, map };
}

/**
 * 빌더 중앙 미리보기용 정적 srcdoc.
 * sanitize + 토큰 채움 + video src 주입, <script> 없음, <base>로 /skins 자산 해석.
 */
/** 빌더용: 삭제·없는 screenId — 영상 슬롯으로 대체하지 않는 중립 placeholder */
export function buildHtmlSkinMissingScreenPlaceholderDocument(baseHref: string): string {
  const base = escapeAttr(baseHref || "/");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${base}"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#111827;color:#e5e7eb;font-family:system-ui,sans-serif}
#mvn-screen{position:relative;width:1920px;height:1080px;transform-origin:top left;transform:scale(calc(100vw / 1920));display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px}
.mvn-missing{font-size:42px;font-weight:600;letter-spacing:-0.02em}
.mvn-missing-sub{font-size:22px;color:#9ca3af}
</style></head><body><div id="mvn-screen"><div class="mvn-missing">화면 없음</div><div class="mvn-missing-sub">다른 화면을 선택해 주세요</div></div></body></html>`;
}

export function buildHtmlSkinStepPreviewDocument(input: BuildHtmlSkinStepPreviewInput): string {
  const { ordered, map } = toOrderedAndMap(input.screens);
  const screenId = input.screenId?.trim();
  const screen =
    screenId && map[screenId]
      ? map[screenId]
      : screenId
        ? null
        : resolveStepScreen(input.screenId, map, ordered);
  if (!screen) {
    return buildHtmlSkinMissingScreenPlaceholderDocument(input.baseHref);
  }
  const rawHtml = screen?.html ?? "";
  const rawCss = screen?.css ?? "";
  const { html: cleanHtml, css: cleanCss } = sanitizeHtmlSkinContent(rawHtml, rawCss);
  let html = fillSkinTokens(cleanHtml, input.tokens);
  const css = fillSkinTokens(cleanCss, input.tokens);
  const multiMain = input.slotVideoUrls && scanHtmlSkinSlotTags(html, "main").length >= 2;
  const multiNext = input.nextSlotVideoUrls && scanHtmlSkinSlotTags(html, "next").length >= 2;
  html = multiMain
    ? injectVideosIntoSlots(html, "main", [input.videoUrl, ...(input.slotVideoUrls ?? []).slice(1)])
    : injectVideoIntoSlot(html, "data-mvn-video", input.videoUrl);
  html = multiNext
    ? injectVideosIntoSlots(html, "next", [input.nextVideoUrl, ...(input.nextSlotVideoUrls ?? []).slice(1)])
    : injectVideoIntoSlot(html, "data-mvn-next-video", input.nextVideoUrl);

  const base = escapeAttr(input.baseHref || "/");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><base href="${base}"><style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000}
#mvn-screen{position:relative;width:1920px;height:1080px;transform-origin:top left;transform:scale(calc(100vw / 1920))}
${css}
</style></head><body><div id="mvn-screen">${html}</div></body></html>`;
}
