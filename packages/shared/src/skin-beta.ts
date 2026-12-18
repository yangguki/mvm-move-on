/**
 * 스킨 추가 (베타) 1단계 — 표준 가이드 모드(A) 템플릿, 파일명 자동 매핑, slug 생성, 브라우저 ZIP 추출.
 * 기존 스킨 관리·프로그램 빌더·TV 플레이어와 완전히 분리된 순수 모듈입니다.
 */

export type SkinBetaTemplateScreen = {
  /** 역할 식별자 */
  roleKey: string;
  /** skin_screens.title */
  title: string;
  /** UI 안내용 파일명 힌트 */
  roleHint: string;
  /** 기본 R2 저장 파일명 (.webp) */
  defaultAssetName: string;
  /** 배경 URL 자리표시자(__BG_URL__)를 포함한 HTML */
  htmlTemplate: string;
  hasVideoSlot: boolean;
  hasNextVideoSlot: boolean;
  titleOnly: boolean;
  sortOrder: number;
};

export type SkinBetaTemplate = {
  id: "space-standard-19";
  name: string;
  description: string;
  tone: string;
  css: string;
  screens: SkinBetaTemplateScreen[];
};

export const SKIN_BETA_BG_PLACEHOLDER = "__BG_URL__";

/** 스페이스 표준 19화면 공용 CSS (로컬/운영 최신 스페이스 스킨과 동일) */
export const SPACE_STANDARD_19_CSS = [
  '.sp-stage{position:relative;width:1920px;height:1080px;overflow:hidden;background-color:#000;background-size:1920px 1080px;background-repeat:no-repeat;font-family:"Pretendard","Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#fff}',
  ".sp-slot{position:absolute;overflow:hidden;background:#fff}",
  ".sp-slot video,.sp-slot iframe{width:100%;height:100%;object-fit:cover}",
  ".sp-text{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center;font-weight:800;line-height:1;white-space:nowrap;overflow:hidden}",
  ".sp-label{font-size:72px;color:#fff;letter-spacing:.02em;text-shadow:0 0 18px rgba(180,255,60,.45)}",
  ".sp-sec{font-size:150px;color:#c8f31d;font-variant-numeric:tabular-nums;text-shadow:0 0 22px rgba(180,255,60,.5)}",
  ".sp-set{font-size:64px;color:#c8f31d;font-variant-numeric:tabular-nums}",
].join("\n");

const stage = (inner: string) =>
  `<div class="sp-stage" style="background-image:url('${SKIN_BETA_BG_PLACEHOLDER}')">\n${inner}\n</div>`;

const EXERCISE_1SPLIT_CLIP =
  "polygon(12px 0px,792px 0px,797px 18px,823px 86px,830px 93px,838px 95px,1266px 95px,1276px 101px,1278px 109px,1278px 868px,1273px 876px,1266px 880px,12px 880px,5px 876px,0px 868px,0px 12px,5px 4px)";

/** 최신 스페이스 19화면 표준 템플릿 (1분할 clip-path, 2·3분할 슬롯·SET·{{remainingSec}} 포함) */
export const SPACE_STANDARD_19_SCREENS: SkinBetaTemplateScreen[] = [
  {
    roleKey: "logo",
    title: "수업 대기",
    roleHint: "1_로고 소개",
    defaultAssetName: "bg-logo.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 0,
  },
  {
    roleKey: "start",
    title: "시작",
    roleHint: "6_시작화면",
    defaultAssetName: "bg-start.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 1,
  },
  {
    roleKey: "wu-title",
    title: "웜업 타이틀",
    roleHint: "9_WU",
    defaultAssetName: "bg-wu-title.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 2,
  },
  {
    roleKey: "warmup",
    title: "웜업",
    roleHint: "2-A 워밍업",
    defaultAssetName: "bg-warmup.webp",
    htmlTemplate: stage(
      [
        '<div class="sp-text sp-label" style="left:80px;top:50px;width:1460px;height:230px;">{{label}}</div>',
        '<div data-mvn-video class="sp-slot" style="left:92px;top:336px;width:1106px;height:670px;border-radius:18px"></div>',
        '<div data-mvn-next-video class="sp-slot" style="left:1280px;top:528px;width:552px;height:338px;border-radius:14px"></div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 3,
  },
  {
    roleKey: "finish-wu",
    title: "웜업 마무리",
    roleHint: "2-C Finish WU",
    defaultAssetName: "bg-finish-wu.webp",
    htmlTemplate: stage(
      [
        '<div class="sp-text sp-label" style="left:80px;top:50px;width:1460px;height:230px;">{{label}}</div>',
        '<div data-mvn-video class="sp-slot" style="left:92px;top:336px;width:1106px;height:670px;border-radius:18px"></div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: false,
    titleOnly: false,
    sortOrder: 4,
  },
  {
    roleKey: "preview-a",
    title: "운동 대기",
    roleHint: "3-A_동작 미리보기용",
    defaultAssetName: "bg-preview-a.webp",
    htmlTemplate: stage(
      '<div data-mvn-next-video class="sp-slot" style="left:92px;top:336px;width:828px;height:670px;border-radius:18px"></div>',
    ),
    hasVideoSlot: false,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 5,
  },
  {
    roleKey: "preview-b",
    title: "미리보기",
    roleHint: "3-B_동작 미리보기용",
    defaultAssetName: "bg-preview-b.webp",
    htmlTemplate: stage(
      '<div data-mvn-next-video class="sp-slot" style="left:1002px;top:76px;width:828px;height:930px;border-radius:18px"></div>',
    ),
    hasVideoSlot: false,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 6,
  },
  {
    roleKey: "preview-3split",
    title: "미리보기 3분할",
    roleHint: "3-C_동작 미리보기용 (3분할)",
    defaultAssetName: "bg-preview-3split.webp",
    htmlTemplate: stage(
      [
        '<div data-mvn-next-video="0" data-mvn-slot-label="01" class="sp-slot" style="left:98px;top:304px;width:558px;height:602px;border-radius:18px"></div>',
        '<div data-mvn-next-video="1" data-mvn-slot-label="02" class="sp-slot" style="left:682px;top:304px;width:558px;height:602px;border-radius:18px"></div>',
        '<div data-mvn-next-video="2" data-mvn-slot-label="03" class="sp-slot" style="left:1266px;top:304px;width:560px;height:602px;border-radius:18px"></div>',
      ].join("\n"),
    ),
    hasVideoSlot: false,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 7,
  },
  {
    roleKey: "preview-2split",
    title: "미리보기 2분할",
    roleHint: "3-D_동작 미리보기용 (2분할)",
    defaultAssetName: "bg-preview-2split.webp",
    htmlTemplate: stage(
      [
        '<div data-mvn-next-video="0" data-mvn-slot-label="BASIC" class="sp-slot" style="left:100px;top:304px;width:846px;height:602px;border-radius:18px"></div>',
        '<div data-mvn-next-video="1" data-mvn-slot-label="LEVEL UP" class="sp-slot" style="left:976px;top:304px;width:848px;height:602px;border-radius:18px"></div>',
      ].join("\n"),
    ),
    hasVideoSlot: false,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 8,
  },
  {
    roleKey: "exercise",
    title: "운동",
    roleHint: "4_운동화면_1분할",
    defaultAssetName: "bg-exercise.webp",
    htmlTemplate: stage(
      [
        `<div data-mvn-video class="sp-slot" style="left:506px;top:104px;width:1280px;height:882px;border-radius:20px;clip-path:${EXERCISE_1SPLIT_CLIP}"></div>`,
        '<div class="sp-text sp-sec" style="left:70px;top:110px;width:420px;height:170px;">{{remainingSec}}</div>',
        '<div class="sp-text sp-set" style="left:1550px;top:94px;width:224px;height:80px;">{{set}}</div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: false,
    titleOnly: false,
    sortOrder: 9,
  },
  {
    roleKey: "exercise-3split",
    title: "운동 3분할",
    roleHint: "4_B 운동화면_3분할",
    defaultAssetName: "bg-exercise-3split.webp",
    htmlTemplate: stage(
      [
        '<div data-mvn-video="0" data-mvn-slot-label="01" class="sp-slot" style="left:60px;top:304px;width:584px;height:602px;border-radius:18px"></div>',
        '<div data-mvn-video="1" data-mvn-slot-label="02" class="sp-slot" style="left:670px;top:304px;width:582px;height:602px;border-radius:18px"></div>',
        '<div data-mvn-video="2" data-mvn-slot-label="03" class="sp-slot" style="left:1278px;top:304px;width:582px;height:602px;border-radius:18px"></div>',
        '<div class="sp-text sp-set" style="left:124px;top:80px;width:166px;height:76px;font-size:52px;">{{set}}</div>',
        '<div class="sp-text sp-sec" style="left:560px;top:66px;width:760px;height:200px;">{{remainingSec}}</div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: false,
    titleOnly: false,
    sortOrder: 10,
  },
  {
    roleKey: "exercise-2split",
    title: "운동 2분할",
    roleHint: "4_C 운동화면_2분할",
    defaultAssetName: "bg-exercise-2split.webp",
    htmlTemplate: stage(
      [
        '<div data-mvn-video="0" data-mvn-slot-label="BASIC" class="sp-slot" style="left:60px;top:306px;width:886px;height:600px;border-radius:18px"></div>',
        '<div data-mvn-video="1" data-mvn-slot-label="LEVEL UP" class="sp-slot" style="left:976px;top:306px;width:884px;height:600px;border-radius:18px"></div>',
        '<div class="sp-text sp-set" style="left:124px;top:80px;width:166px;height:76px;font-size:52px;">{{set}}</div>',
        '<div class="sp-text sp-sec" style="left:560px;top:66px;width:760px;height:200px;">{{remainingSec}}</div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: false,
    titleOnly: false,
    sortOrder: 11,
  },
  {
    roleKey: "rest",
    title: "휴식",
    roleHint: "5_Rest",
    defaultAssetName: "bg-rest.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 12,
  },
  {
    roleKey: "change",
    title: "체인지",
    roleHint: "7_체인지",
    defaultAssetName: "bg-change.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 13,
  },
  {
    roleKey: "change-preview",
    title: "체인지 후 미리보기",
    roleHint: "3-A_동작 미리보기용 (공용)",
    defaultAssetName: "bg-preview-a.webp",
    htmlTemplate: stage(
      '<div data-mvn-next-video class="sp-slot" style="left:92px;top:336px;width:828px;height:670px;border-radius:18px"></div>',
    ),
    hasVideoSlot: false,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 14,
  },
  {
    roleKey: "cd-title",
    title: "쿨다운 타이틀",
    roleHint: "10_CD",
    defaultAssetName: "bg-cd-title.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 15,
  },
  {
    roleKey: "cooldown",
    title: "쿨다운",
    roleHint: "2-B 쿨다운",
    defaultAssetName: "bg-cooldown.webp",
    htmlTemplate: stage(
      [
        '<div class="sp-text sp-label" style="left:80px;top:50px;width:1460px;height:230px;">{{label}}</div>',
        '<div data-mvn-video class="sp-slot" style="left:92px;top:336px;width:1106px;height:670px;border-radius:18px"></div>',
        '<div data-mvn-next-video class="sp-slot" style="left:1280px;top:528px;width:552px;height:338px;border-radius:14px"></div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: true,
    titleOnly: false,
    sortOrder: 16,
  },
  {
    roleKey: "finish-cd",
    title: "쿨다운 마무리",
    roleHint: "2-C Finish CD",
    defaultAssetName: "bg-finish-cd.webp",
    htmlTemplate: stage(
      [
        '<div class="sp-text sp-label" style="left:80px;top:50px;width:1460px;height:230px;">{{label}}</div>',
        '<div data-mvn-video class="sp-slot" style="left:92px;top:336px;width:1106px;height:670px;border-radius:18px"></div>',
      ].join("\n"),
    ),
    hasVideoSlot: true,
    hasNextVideoSlot: false,
    titleOnly: false,
    sortOrder: 17,
  },
  {
    roleKey: "completed",
    title: "완료",
    roleHint: "8_마무리화면",
    defaultAssetName: "bg-completed.webp",
    htmlTemplate: stage(""),
    hasVideoSlot: false,
    hasNextVideoSlot: false,
    titleOnly: true,
    sortOrder: 18,
  },
];

export const SKIN_BETA_TEMPLATES: SkinBetaTemplate[] = [
  {
    id: "space-standard-19",
    name: "스페이스 표준 19화면",
    description:
      "스페이스 스킨과 동일한 19개 화면 구조(1분할 clip-path · 2·3분할 슬롯 · SET · 남은 초)에 배경 이미지만 교체합니다.",
    tone: "linear-gradient(135deg,#0d1408,#22350e)",
    css: SPACE_STANDARD_19_CSS,
    screens: SPACE_STANDARD_19_SCREENS,
  },
];

/** 템플릿 HTML 의 배경 이미지 URL 치환 */
export function buildSkinBetaScreenHtml(screen: Pick<SkinBetaTemplateScreen, "htmlTemplate">, bgUrl: string): string {
  const safeUrl = bgUrl.replace(/'/g, "%27");
  return screen.htmlTemplate.replace(SKIN_BETA_BG_PLACEHOLDER, safeUrl);
}

/**
 * 스킨 이름 → 영문/숫자/하이픈 slug 제안.
 * R2 키 경로(skins/<slug>/...)와 skins.slug 규칙 모두 만족하도록 소문자 ASCII + 하이픈만 유지합니다.
 */
export function suggestSkinBetaSlug(name: string, fallbackSuffix?: string): string {
  const base = name
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  if (base) return base;
  return `skin-${fallbackSuffix ?? "beta"}`;
}

export const SKIN_BETA_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isValidSkinBetaSlug(slug: string): boolean {
  return SKIN_BETA_SLUG_RE.test(slug);
}

/**
 * 업로드 파일명 → 스페이스 표준 19화면 역할 키(들) 자동 매핑.
 * 3-A 는 '운동 대기'(preview-a)와 '체인지 후 미리보기'(change-preview) 두 화면에 공용 매핑됩니다.
 */
export function matchSpaceScreenRoles(fileName: string): string[] {
  const leaf = fileName.replace(/\\/g, "/").split("/").pop() ?? fileName;
  const stem = leaf.normalize("NFC").replace(/\.[^.]+$/, "").trim();
  const lower = stem.toLowerCase();

  // 1) 이미 표준 에셋 이름(bg-*.webp)인 경우
  const byAsset: Record<string, string[]> = {
    "bg-logo": ["logo"],
    "bg-start": ["start"],
    "bg-wu-title": ["wu-title"],
    "bg-warmup": ["warmup"],
    "bg-finish-wu": ["finish-wu"],
    "bg-preview-a": ["preview-a", "change-preview"],
    "bg-preview-b": ["preview-b"],
    "bg-preview-3split": ["preview-3split"],
    "bg-preview-2split": ["preview-2split"],
    "bg-exercise": ["exercise"],
    "bg-exercise-3split": ["exercise-3split"],
    "bg-exercise-2split": ["exercise-2split"],
    "bg-rest": ["rest"],
    "bg-change": ["change"],
    "bg-cd-title": ["cd-title"],
    "bg-cooldown": ["cooldown"],
    "bg-finish-cd": ["finish-cd"],
    "bg-completed": ["completed"],
  };
  if (byAsset[lower]) return byAsset[lower]!;

  // 2) 스페이스 원본 파일명 번호·접두어 규칙 (10_ 를 1_ 보다 먼저 검사!)
  if (/^10[\s_-]/.test(lower) || lower === "10" || /^10.*cd/.test(lower)) return ["cd-title"];
  if (/^1[\s_-]/.test(lower) || lower.includes("로고")) return ["logo"];
  if (/^2[\s_-]?a(?:[\s_-]|$)/.test(lower)) return ["warmup"];
  if (/^2[\s_-]?b(?:[\s_-]|$)/.test(lower)) return ["cooldown"];
  if (/^2[\s_-]?c(?:[\s_-]|$)/.test(lower) || lower.includes("finish")) {
    if (lower.includes("cd") || lower.includes("쿨다운")) return ["finish-cd"];
    if (lower.includes("wu") || lower.includes("웜업") || lower.includes("워밍업")) return ["finish-wu"];
  }
  if (/^3[\s_-]?a(?:[\s_-]|$)/.test(lower)) return ["preview-a", "change-preview"];
  if (/^3[\s_-]?b(?:[\s_-]|$)/.test(lower)) return ["preview-b"];
  if (/^3[\s_-]?c(?:[\s_-]|$)/.test(lower)) return ["preview-3split"];
  if (/^3[\s_-]?d(?:[\s_-]|$)/.test(lower)) return ["preview-2split"];
  if (/^4[\s_-]+b(?:[\s_-]|$)/.test(lower) || /^4b(?:[\s_-]|$)/.test(lower)) return ["exercise-3split"];
  if (/^4[\s_-]+c(?:[\s_-]|$)/.test(lower) || /^4c(?:[\s_-]|$)/.test(lower)) return ["exercise-2split"];
  if (/^4[\s_-]/.test(lower)) {
    if (lower.includes("3분할") || lower.includes("3split")) return ["exercise-3split"];
    if (lower.includes("2분할") || lower.includes("2split")) return ["exercise-2split"];
    return ["exercise"];
  }
  if (/^5[\s_-]/.test(lower) || lower === "rest" || lower.includes("휴식")) return ["rest"];
  if (/^6[\s_-]/.test(lower) || lower.includes("시작")) return ["start"];
  if (/^7[\s_-]/.test(lower) || lower.includes("체인지") || lower.includes("change")) return ["change"];
  if (/^8[\s_-]/.test(lower) || lower.includes("마무리") || lower.includes("완료")) return ["completed"];
  if (/^9[\s_-]/.test(lower) || lower === "wu") return ["wu-title"];

  // 3) 키워드 폴백
  if (lower.includes("미리보기")) {
    if (lower.includes("3분할")) return ["preview-3split"];
    if (lower.includes("2분할")) return ["preview-2split"];
    return ["preview-b"];
  }
  if (lower.includes("운동")) {
    if (lower.includes("3분할")) return ["exercise-3split"];
    if (lower.includes("2분할")) return ["exercise-2split"];
    return ["exercise"];
  }
  if (lower.includes("워밍업") || lower.includes("웜업")) return ["warmup"];
  if (lower.includes("쿨다운")) return ["cooldown"];

  return [];
}

/** 업로드된 파일 목록에 대해 19개 화면의 초기 자동 매핑(roleKey -> fileId)을 만듭니다. */
export function autoMapFilesToTemplate(
  files: Array<{ id: string; name: string }>,
  template: SkinBetaTemplate = SKIN_BETA_TEMPLATES[0]!,
): Record<string, string> {
  const validKeys = new Set(template.screens.map((s) => s.roleKey));
  const mapping: Record<string, string> = {};
  for (const file of files) {
    const roles = matchSpaceScreenRoles(file.name);
    for (const role of roles) {
      if (validKeys.has(role) && !mapping[role]) {
        mapping[role] = file.id;
      }
    }
  }
  return mapping;
}

export type ExtractedZipImage = {
  name: string;
  bytes: Uint8Array;
  mimeType: string;
};

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

type ZipRuntimeGlobals = {
  TextDecoder: new (label?: string, options?: { fatal?: boolean }) => { decode(input?: Uint8Array): string };
  Blob: new (parts: Uint8Array[]) => { stream(): { pipeThrough(t: unknown): unknown } };
  DecompressionStream?: new (format: string) => unknown;
  Response: new (body: unknown) => { arrayBuffer(): Promise<ArrayBuffer> };
};

function zipGlobals(): ZipRuntimeGlobals {
  return globalThis as unknown as ZipRuntimeGlobals;
}

function decodeZipFileName(raw: Uint8Array, isUtf8: boolean): string {
  const TD = zipGlobals().TextDecoder;
  if (isUtf8) return new TD("utf-8").decode(raw).normalize("NFC");
  try {
    return new TD("utf-8", { fatal: true }).decode(raw).normalize("NFC");
  } catch {
    try {
      return new TD("euc-kr").decode(raw).normalize("NFC");
    } catch {
      return new TD("utf-8").decode(raw).normalize("NFC");
    }
  }
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  const g = zipGlobals();
  if (typeof g.DecompressionStream === "undefined") {
    throw new Error("이 브라우저는 ZIP 압축 해제를 지원하지 않아요 (DecompressionStream 필요)");
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new g.Blob([copy]).stream().pipeThrough(new g.DecompressionStream("deflate-raw"));
  const buf = await new g.Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * 최소 무의존 ZIP 이미지 추출기 (Stored=0, Deflate=8 지원).
 * Windows CP949(EUC-KR) 및 UTF-8 파일명을 모두 처리하며, __MACOSX 및 숨김 파일은 건너뜁니다.
 */
export async function extractImagesFromZip(input: ArrayBuffer | Uint8Array): Promise<ExtractedZipImage[]> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 22) throw new Error("올바른 ZIP 파일이 아니에요");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // End of Central Directory (0x06054b50) 탐색
  let eocd = -1;
  const minPos = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minPos; i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("ZIP 헤더를 찾을 수 없어요");

  const entryCount = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  const results: ExtractedZipImage[] = [];
  let pos = cdOffset;

  for (let i = 0; i < entryCount; i += 1) {
    if (pos + 46 > bytes.byteLength || dv.getUint32(pos, true) !== 0x02014b50) break;
    const flags = dv.getUint16(pos + 8, true);
    const method = dv.getUint16(pos + 10, true);
    const compressedSize = dv.getUint32(pos + 20, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localHeaderOffset = dv.getUint32(pos + 42, true);

    const rawName = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const fullPath = decodeZipFileName(rawName, (flags & 0x0800) !== 0);
    pos += 46 + nameLen + extraLen + commentLen;

    if (fullPath.endsWith("/") || fullPath.includes("__MACOSX/")) continue;
    const leaf = fullPath.replace(/\\/g, "/").split("/").pop() ?? "";
    if (!leaf || leaf.startsWith(".") || leaf.startsWith("._")) continue;

    const ext = leaf.split(".").pop()?.toLowerCase() ?? "";
    const mimeType = IMAGE_MIME_BY_EXT[ext];
    if (!mimeType) continue;

    if (localHeaderOffset + 30 > bytes.byteLength || dv.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`ZIP 항목이 손상되었어요: ${leaf}`);
    }
    const localNameLen = dv.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = dv.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`ZIP 항목 크기가 올바르지 않아요: ${leaf}`);
    }
    const slice = bytes.subarray(dataStart, dataEnd);
    let outBytes: Uint8Array;
    if (method === 0) {
      outBytes = new Uint8Array(slice);
    } else if (method === 8) {
      outBytes = await inflateRawBytes(slice);
    } else {
      throw new Error(`지원하지 않는 ZIP 압축 방식(${method})이에요: ${leaf}`);
    }
    results.push({ name: leaf, bytes: outBytes, mimeType });
  }

  return results;
}
