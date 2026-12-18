/**
 * 스킨 추가 (베타) 2단계 — 자유 디자인 모드 (옵션 B) 순수 공유 모듈.
 * - 브라우저 Canvas RGBA 버퍼에서 흰색 영역(영상 슬롯 후보) 자동 감지
 * - 16:9 % 좌표 기반 요소 모델 → MVN 표준 HTML/CSS 스킨 화면 컴파일
 * - 실제 MVN 토큰(HTML_SKIN_TOKENS)과 슬롯 속성(data-mvn-video / data-mvn-next-video)만 사용
 */

import { sanitizeHtmlSkinContent } from "./html-skin/sanitize";

export type DetectWhiteBoxesInput = {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
  /** R, G, B 모두 이 값 이상이면 흰색으로 간주 (기본 240) */
  threshold?: number;
  /** 최소 너비 % (기본 8) */
  minWidthPct?: number;
  /** 최소 높이 % (기본 10) */
  minHeightPct?: number;
  /** 최소 면적 % (전체 화면 대비, 기본 1.5) */
  minAreaPct?: number;
  /** 바운딩 박스 대비 흰 픽셀 채움 비율 최소값 (기본 0.65) */
  minFillRatio?: number;
  /** 반환 최대 박스 수 (기본 8) */
  maxBoxes?: number;
};

export type DetectedWhiteBox = {
  /** 0..100 (%) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 0..1 */
  fillRatio: number;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/**
 * RGBA 픽셀 배열에서 밝은 흰색 사각형 영역을 connected-component BFS 로 감지합니다.
 * 큰 이미지(1920x1080 등)는 내부적으로 격자 샘플링해 브라우저에서 30ms 미만으로 동작합니다.
 */
export function detectWhiteBoxesFromRgba(input: DetectWhiteBoxesInput): DetectedWhiteBox[] {
  const { data, width, height } = input;
  if (!data || width <= 0 || height <= 0 || data.length < width * height * 4) return [];

  const threshold = clamp(Math.round(input.threshold ?? 240), 1, 255);
  const minWidthPct = clamp(input.minWidthPct ?? 8, 0.5, 100);
  const minHeightPct = clamp(input.minHeightPct ?? 10, 0.5, 100);
  const minAreaPct = clamp(input.minAreaPct ?? 1.5, 0.1, 100);
  const minFillRatio = clamp(input.minFillRatio ?? 0.65, 0.1, 1);
  const maxBoxes = clamp(Math.round(input.maxBoxes ?? 8), 1, 32);

  // 큰 이미지는 약 320px 너비 격자로 다운샘플링
  const step = width > 480 ? Math.max(1, Math.floor(width / 320)) : 1;
  const gw = Math.ceil(width / step);
  const gh = Math.ceil(height / step);
  const totalCells = gw * gh;

  const mask = new Uint8Array(totalCells);
  for (let gy = 0; gy < gh; gy += 1) {
    const py = Math.min(height - 1, gy * step);
    const rowOff = py * width;
    for (let gx = 0; gx < gw; gx += 1) {
      const px = Math.min(width - 1, gx * step);
      const idx = (rowOff + px) * 4;
      if (
        data[idx]! >= threshold &&
        data[idx + 1]! >= threshold &&
        data[idx + 2]! >= threshold &&
        data[idx + 3]! >= 200
      ) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  const visited = new Uint8Array(totalCells);
  const queue = new Int32Array(totalCells);
  const candidates: Array<DetectedWhiteBox & { areaPct: number }> = [];

  for (let start = 0; start < totalCells; start += 1) {
    if (!mask[start] || visited[start]) continue;

    visited[start] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;

    let minGx = start % gw;
    let maxGx = minGx;
    let minGy = Math.floor(start / gw);
    let maxGy = minGy;
    let count = 0;

    while (head < tail) {
      const curr = queue[head++]!;
      count += 1;
      const cx = curr % gw;
      const cy = Math.floor(curr / gw);
      if (cx < minGx) minGx = cx;
      if (cx > maxGx) maxGx = cx;
      if (cy < minGy) minGy = cy;
      if (cy > maxGy) maxGy = cy;

      if (cx > 0) {
        const n = curr - 1;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cx + 1 < gw) {
        const n = curr + 1;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cy > 0) {
        const n = curr - gw;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (cy + 1 < gh) {
        const n = curr + gw;
        if (mask[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    const bboxCellsW = maxGx - minGx + 1;
    const bboxCellsH = maxGy - minGy + 1;
    const fillRatio = count / (bboxCellsW * bboxCellsH);
    if (fillRatio < minFillRatio) continue;

    const px0 = minGx * step;
    const py0 = minGy * step;
    const px1 = Math.min(width, (maxGx + 1) * step);
    const py1 = Math.min(height, (maxGy + 1) * step);

    const x = round2((px0 / width) * 100);
    const y = round2((py0 / height) * 100);
    const w = round2(((px1 - px0) / width) * 100);
    const h = round2(((py1 - py0) / height) * 100);
    const areaPct = (w * h) / 100;

    if (w < minWidthPct || h < minHeightPct || areaPct < minAreaPct) continue;
    // 화면 전체가 흰 배경인 경우(95% 이상)는 영상 슬롯이 아니라 배경으로 간주해 제외
    if (w >= 96 && h >= 96) continue;

    candidates.push({ x, y, w, h, fillRatio: round2(fillRatio), areaPct });
  }

  // maxBoxes 초과 시 큰 박스 우선 유지
  const trimmed =
    candidates.length > maxBoxes
      ? [...candidates].sort((a, b) => b.areaPct - a.areaPct).slice(0, maxBoxes)
      : candidates;

  // 행(row) 인식 정렬: 위→아래 행 묶음 후 같은 행 안에서는 왼쪽→오른쪽 (1·2·3분할 슬롯 0, 1, 2)
  const byY = [...trimmed].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Array<Array<DetectedWhiteBox & { areaPct: number }>> = [];
  for (const box of byY) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push([box]);
      continue;
    }
    const anchor = lastRow[0]!;
    const tolerance = Math.max(8, Math.min(anchor.h, box.h) * 0.4);
    if (Math.abs(box.y - anchor.y) <= tolerance) {
      lastRow.push(box);
    } else {
      rows.push([box]);
    }
  }

  const sorted: DetectedWhiteBox[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x || a.y - b.y);
    for (const { x, y, w, h, fillRatio } of row) {
      sorted.push({ x, y, w, h, fillRatio });
    }
  }
  return sorted;
}

// ============================================================================
// 자유 디자인 요소 & MVN HTML/CSS 컴파일러
// ============================================================================

export type FreeDesignElementType = "video" | "next-video" | "timer" | "set" | "title" | "text";
export type FreeDesignTextAlign = "left" | "center" | "right";
export type FreeDesignScreenRole = "exercise" | "rest" | "countdown";

export type FreeDesignTokenPreset = {
  value: string;
  label: string;
};

/** 실제 MVN HTML_SKIN_TOKENS 에서 검증된 토큰만 사용 */
export const FREE_DESIGN_TIMER_PRESETS: FreeDesignTokenPreset[] = [
  { value: "{{remainingSec}}", label: "남은 초 (예: 38)" },
  { value: "{{remainingSec}}s", label: "남은 초 + s (예: 38s)" },
  { value: "{{remainingSec}} / {{totalSec}}", label: "남은 초 / 전체 초 (예: 38 / 45)" },
];

export const FREE_DESIGN_SET_PRESETS: FreeDesignTokenPreset[] = [
  { value: "{{set}}", label: "세트 번호 (예: 2)" },
  { value: "SET {{set}}", label: "SET 번호 (예: SET 2)" },
  { value: "{{set}} / {{setTotal}}", label: "현재 / 전체 세트 (예: 2 / 3)" },
  { value: "SET {{set}} / {{setTotal}}", label: "SET 현재 / 전체 (예: SET 2 / 3)" },
  { value: "ROUND {{round}} / {{roundTotal}}", label: "라운드 (예: ROUND 1 / 4)" },
];

export const FREE_DESIGN_TITLE_PRESETS: FreeDesignTokenPreset[] = [
  { value: "{{label}}", label: "현재 운동명 (예: 케틀벨 스윙)" },
  { value: "{{program.name}}", label: "프로그램명 (예: POWER BELL)" },
  { value: "{{next.label}}", label: "다음 운동명 (예: 고블릿 스쿼트)" },
  { value: "NEXT · {{next.label}}", label: "NEXT · 다음 운동명" },
];

export type FreeDesignElement = {
  id: string;
  type: FreeDesignElementType;
  /** 0..100 (%) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1920x1080 기준 px */
  borderRadius: number;
  /** 1920x1080 기준 px */
  fontSize: number;
  color: string;
  fontWeight: number;
  textAlign: FreeDesignTextAlign;
  bgColor: string;
  /** 0..1 */
  bgOpacity: number;
  /** timer / set / title 용 토큰 표현식 */
  token?: string;
  /** text 용 고정 문자열 */
  text?: string;
  /** 다중 영상 슬롯 라벨 (비어 있으면 01, 02, 03 자동) */
  slotLabel?: string;
};

export type FreeDesignScreen = {
  id: string;
  title: string;
  role: FreeDesignScreenRole;
  defaultDurationSec: number | null;
  bgFileName: string;
  elements: FreeDesignElement[];
};

export type CompiledFreeDesignScreen = {
  html: string;
  css: string;
  hasVideoSlot: boolean;
  hasNextVideoSlot: boolean;
  titleOnly: boolean;
};

export const FREE_DESIGN_STAGE_WIDTH = 1920;
export const FREE_DESIGN_STAGE_HEIGHT = 1080;

export const FREE_DESIGN_BASE_CSS = [
  '.fb-stage{position:relative;width:1920px;height:1080px;overflow:hidden;background-color:#0b0e14;background-size:1920px 1080px;background-repeat:no-repeat;font-family:"Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#fff}',
  ".fb-slot{position:absolute;overflow:hidden;background:#000}",
  ".fb-slot video,.fb-slot iframe{width:100%;height:100%;object-fit:cover}",
  ".fb-text{position:absolute;display:flex;align-items:center;line-height:1.1;white-space:nowrap;overflow:hidden;box-sizing:border-box;padding:0 16px;font-variant-numeric:tabular-nums}",
].join("\n");

export function defaultTokenForFreeElement(type: FreeDesignElementType): string {
  if (type === "timer") return "{{remainingSec}}";
  if (type === "set") return "SET {{set}}";
  if (type === "title") return "{{label}}";
  return "";
}

export function createFreeDesignElement(
  type: FreeDesignElementType,
  overrides: Partial<FreeDesignElement> = {},
): FreeDesignElement {
  const id = overrides.id ?? `el-${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const defaultsByType: Record<FreeDesignElementType, Omit<FreeDesignElement, "id">> = {
    video: {
      type: "video",
      x: 10,
      y: 22,
      w: 56,
      h: 64,
      borderRadius: 18,
      fontSize: 48,
      color: "#FFFFFF",
      fontWeight: 800,
      textAlign: "center",
      bgColor: "#000000",
      bgOpacity: 0,
    },
    "next-video": {
      type: "next-video",
      x: 70,
      y: 48,
      w: 24,
      h: 34,
      borderRadius: 14,
      fontSize: 36,
      color: "#FFFFFF",
      fontWeight: 700,
      textAlign: "center",
      bgColor: "#000000",
      bgOpacity: 0,
    },
    timer: {
      type: "timer",
      x: 36,
      y: 5,
      w: 28,
      h: 16,
      borderRadius: 12,
      fontSize: 132,
      color: "#C8F31D",
      fontWeight: 800,
      textAlign: "center",
      bgColor: "#000000",
      bgOpacity: 0,
      token: "{{remainingSec}}",
    },
    set: {
      type: "set",
      x: 5,
      y: 6,
      w: 18,
      h: 9,
      borderRadius: 10,
      fontSize: 56,
      color: "#C8F31D",
      fontWeight: 800,
      textAlign: "center",
      bgColor: "#000000",
      bgOpacity: 0,
      token: "SET {{set}}",
    },
    title: {
      type: "title",
      x: 12,
      y: 88,
      w: 76,
      h: 9,
      borderRadius: 10,
      fontSize: 64,
      color: "#FFFFFF",
      fontWeight: 800,
      textAlign: "center",
      bgColor: "#000000",
      bgOpacity: 0,
      token: "{{label}}",
    },
    text: {
      type: "text",
      x: 30,
      y: 44,
      w: 40,
      h: 10,
      borderRadius: 10,
      fontSize: 56,
      color: "#FFFFFF",
      fontWeight: 700,
      textAlign: "center",
      bgColor: "#000000",
      bgOpacity: 0.45,
      text: "텍스트 입력",
    },
  };
  return {
    id,
    ...defaultsByType[type],
    ...overrides,
    type,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeCssColor(color: string | undefined, fallback: string): string {
  const c = (color ?? "").trim();
  if (/^#[0-9a-f]{3,8}$/i.test(c)) return c;
  return fallback;
}

function hexToRgba(hex: string, opacity: number): string {
  const alpha = round2(clamp(opacity, 0, 1));
  if (alpha <= 0) return "transparent";
  const clean = safeCssColor(hex, "#000000").slice(1);
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 3) {
    r = parseInt(clean[0]! + clean[0]!, 16);
    g = parseInt(clean[1]! + clean[1]!, 16);
    b = parseInt(clean[2]! + clean[2]!, 16);
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  return `rgba(${r},${g},${b},${alpha})`;
}

function justifyForAlign(align: FreeDesignTextAlign): string {
  if (align === "left") return "flex-start";
  if (align === "right") return "flex-end";
  return "center";
}

function safeBgUrl(url: string): string {
  return url.replace(/['"\\()]/g, (ch) => encodeURIComponent(ch));
}

/**
 * 자유 디자인 화면 정의를 MVN 표준 HTML/CSS(1920x1080)로 컴파일합니다.
 * - 영상 슬롯 1개: `data-mvn-video`
 * - 영상 슬롯 2개 이상: `data-mvn-video="0"`, `data-mvn-video="1"`, ... + `data-mvn-slot-label`
 * - 다음 영상 슬롯: `data-mvn-next-video`
 * - 모든 출력은 `sanitizeHtmlSkinContent`를 거쳐 안전하게 반환됩니다.
 */
export function buildFreeDesignScreenHtmlCss(
  screen: Pick<FreeDesignScreen, "elements">,
  bgAssetUrl: string,
): CompiledFreeDesignScreen {
  const elements = screen.elements ?? [];
  const videoElements = elements.filter((el) => el.type === "video");
  const isMultiVideo = videoElements.length >= 2;

  let videoSlotIndex = 0;
  let hasNextVideoSlot = false;
  const lines: string[] = [];

  for (const el of elements) {
    const left = Math.round((clamp(el.x, 0, 100) / 100) * FREE_DESIGN_STAGE_WIDTH);
    const top = Math.round((clamp(el.y, 0, 100) / 100) * FREE_DESIGN_STAGE_HEIGHT);
    const width = Math.max(16, Math.round((clamp(el.w, 0.5, 100) / 100) * FREE_DESIGN_STAGE_WIDTH));
    const height = Math.max(16, Math.round((clamp(el.h, 0.5, 100) / 100) * FREE_DESIGN_STAGE_HEIGHT));
    const radius = Math.round(clamp(el.borderRadius, 0, 200));

    if (el.type === "video") {
      const idx = videoSlotIndex++;
      const slotAttr = isMultiVideo
        ? `data-mvn-video="${idx}" data-mvn-slot-label="${escapeHtml((el.slotLabel ?? "").trim() || String(idx + 1).padStart(2, "0"))}"`
        : "data-mvn-video";
      lines.push(
        `<div ${slotAttr} class="fb-slot" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px;border-radius:${radius}px"></div>`,
      );
      continue;
    }

    if (el.type === "next-video") {
      hasNextVideoSlot = true;
      lines.push(
        `<div data-mvn-next-video class="fb-slot" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px;border-radius:${radius}px"></div>`,
      );
      continue;
    }

    const fontSize = Math.round(clamp(el.fontSize, 12, 320));
    const fontWeight = Math.round(clamp(el.fontWeight, 100, 900));
    const color = safeCssColor(el.color, "#FFFFFF");
    const align: FreeDesignTextAlign =
      el.textAlign === "left" || el.textAlign === "right" ? el.textAlign : "center";
    const bg = hexToRgba(el.bgColor, el.bgOpacity);
    const rawContent =
      el.type === "text" ? (el.text ?? "") : (el.token ?? defaultTokenForFreeElement(el.type));
    const content = escapeHtml(rawContent);

    lines.push(
      `<div class="fb-text" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px;border-radius:${radius}px;font-size:${fontSize}px;font-weight:${fontWeight};color:${color};justify-content:${justifyForAlign(align)};text-align:${align};background:${bg}">${content}</div>`,
    );
  }

  const stageStyle = bgAssetUrl.trim()
    ? ` style="background-image:url('${safeBgUrl(bgAssetUrl.trim())}')"`
    : "";
  const rawHtml = `<div class="fb-stage"${stageStyle}>\n${lines.join("\n")}\n</div>`;
  const cleaned = sanitizeHtmlSkinContent(rawHtml, FREE_DESIGN_BASE_CSS);

  const hasVideoSlot = videoElements.length > 0;
  const titleOnly = !hasVideoSlot && !hasNextVideoSlot;

  return {
    html: cleaned.html,
    css: cleaned.css,
    hasVideoSlot,
    hasNextVideoSlot,
    titleOnly,
  };
}

export type FreeDesignSkinPayloadInput = {
  name: string;
  slug: string;
  tone?: string;
  description?: string;
  screens: FreeDesignScreen[];
  bgUrlsByScreenId: Record<string, string>;
};

export type FreeDesignSkinScreenCreateBody = {
  title: string;
  html: string;
  css: string;
  hasVideoSlot: boolean;
  hasNextVideoSlot: boolean;
  titleOnly: boolean;
  defaultDurationSec: number | null;
};

export function buildFreeDesignSkinPayload(input: FreeDesignSkinPayloadInput): {
  skin: {
    kind: "html";
    name: string;
    slug: string;
    tone: string;
    description: string;
  };
  screens: FreeDesignSkinScreenCreateBody[];
} {
  return {
    skin: {
      kind: "html",
      name: input.name.trim(),
      slug: input.slug.trim().toLowerCase(),
      tone: input.tone?.trim() || "자유 디자인",
      description: input.description?.trim() || "자유 디자인 모드로 등록됨 (베타)",
    },
    screens: input.screens.map((screen) => {
      const compiled = buildFreeDesignScreenHtmlCss(screen, input.bgUrlsByScreenId[screen.id] ?? "");
      return {
        title: screen.title.trim() || "화면",
        html: compiled.html,
        css: compiled.css,
        hasVideoSlot: compiled.hasVideoSlot,
        hasNextVideoSlot: compiled.hasNextVideoSlot,
        titleOnly: compiled.titleOnly,
        defaultDurationSec:
          typeof screen.defaultDurationSec === "number" && screen.defaultDurationSec > 0
            ? Math.round(screen.defaultDurationSec)
            : null,
      };
    }),
  };
}
