import { resolveVideoStepTiming } from "./step-duration";
import { resolveSlotDurationSec, stepHasSlotTimings, sumSlotDurationsSec, type SlotTiming } from "./split-sets";

export type ProgramStatus = "draft" | "published";

export type SkinOptions = {
  pointColor: string;
  logoUrl?: string;
  restImageUrl?: string;
  /** 배경음악 AudioAsset id. 없으면 기본 음악 */
  musicId?: string;
  /** VoicePack id. 없으면 기본 음성 팩 */
  voicePackId?: string;
  nextLeadSec: number;
};

export type ResolvedAudioRef = {
  id: string;
  name: string;
  url: string;
  durationSec: number;
  mimeType?: string;
};

export type VoiceCueKey = "countdown5" | "countdown4" | "countdown3" | "countdown2" | "countdown1" | "restStart" | "rest10" | "rest30" | "rest60" | "go";

export type ResolvedVoicePack = {
  id: string;
  name: string;
  /** 없는 cue 는 생략될 수 있습니다(클라우드 음성 팩은 일부 cue 만 가질 수 있음). */
  cues: Partial<Record<VoiceCueKey, ResolvedAudioRef>>;
};

export type SkinKind = "tokens" | "html";

export type SkinScreenSnapshot = {
  id: string;
  title: string;
  html: string;
  css: string;
  hasVideoSlot: boolean;
  hasNextVideoSlot: boolean;
  titleOnly: boolean;
  version: number;
};

export type HtmlSkinScreensMap = Record<string, SkinScreenSnapshot>;

export type ProgramSkin = {
  id: string;
  options: SkinOptions;
  /** 게시 스냅샷: 스킨 종류 */
  kind?: SkinKind;
  /** 게시 스냅샷: html 스킨 화면 동결본 */
  screens?: HtmlSkinScreensMap;
  /** 게시 스냅샷에만 url까지 풀려 들어갑니다 */
  music?: ResolvedAudioRef;
  voicePack?: ResolvedVoicePack;
  /** 게시 스냅샷에 스킨 토큰이 동결됩니다 */
  tokens?: Record<string, unknown>;
};

export type StepType = "exercise" | "rest" | "guide";

export type Step = {
  id: string;
  type: StepType;
  durationSec: number;
  /** 영상 운동 단계: 영상 1회 길이에 대한 반복 횟수 (draft JSON) */
  repeatCount?: number;
  /** 영상 단계 시간(durationSec)을 관리자가 직접 입력함 (draft/snapshot JSON). true면 영상 길이 × 반복으로 다시 계산하지 않음 */
  durationManual?: boolean;
  videoId?: string;
  /**
   * 분할(2·3분할) html 화면의 슬롯별 영상 id (선택). [0] 은 항상 videoId 와 같고(호환용 단일 필드 유지),
   * [1].. 은 추가 슬롯. 빈 슬롯은 "" (draft 저장은 허용, 게시는 막힘). 없으면 기존 단일 영상 단계.
   */
  slotVideoIds?: string[];
  /**
   * 분할 화면 세트 순차 진행(선택): 슬롯별 반복/재생 시간. slotVideoIds 와 같은 길이.
   * 있으면 단계 시간 = 슬롯 시간 합(durationSec 에도 합을 저장, durationManual=true → 구 플레이어도 같은 총 시간).
   * 없으면 기존처럼 모든 슬롯이 한 덩어리로 재생.
   */
  slotTimings?: SlotTiming[];
  screenId?: string;
  label?: string;
  text?: string;
};

export type Group = {
  id: string;
  type: "group";
  repeat: number;
  steps: Step[];
};

export type ProgramItem = Step | Group;

export type Video = {
  id: string;
  name: string;
  url: string;
  durationSec: number;
  thumbnailUrl: string;
  width: number;
  height: number;
};

export type Program = {
  id: string;
  name: string;
  status: ProgramStatus;
  draftUpdatedAt: string;
  publishedVersion: number | null;
  skin: ProgramSkin;
  items: ProgramItem[];
};

/** 게시 스냅샷에 동결된 영상 맵 (id → Video). 이후 Video 수정·삭제는 재게시 전까지 영향 없음 */
export type VideoMap = Record<string, Video>;

/** 게시된 ProgramVersion.snapshot 형태 */
export type PublishedSnapshot = Program & {
  videos: VideoMap;
};

export type ProgramVersion = {
  programId: string;
  version: number;
  publishedAt: string;
  snapshot: PublishedSnapshot;
};

export function asVideoList(videos?: Video[] | VideoMap | null): Video[] {
  if (!videos) return [];
  return Array.isArray(videos) ? videos : Object.values(videos);
}

export function asVideoMap(videos?: Video[] | VideoMap | null): VideoMap {
  if (!videos) return {};
  if (!Array.isArray(videos)) return { ...videos };
  const map: VideoMap = {};
  for (const video of videos) map[video.id] = video;
  return map;
}

/** draft items에서 videoId와 스텝 경로를 모읍니다 */
export function collectVideoRefs(items: ProgramItem[]): Array<{ videoId: string; path: string }> {
  const refs: Array<{ videoId: string; path: string }> = [];
  items.forEach((item, index) => {
    const add = (step: Step, path: string) => {
      if (step.videoId) refs.push({ videoId: step.videoId, path });
      // 분할 화면 추가 슬롯([1]..). [0] 은 videoId 와 같아 중복으로 넣지 않습니다.
      step.slotVideoIds?.forEach((id, slot) => {
        if (slot > 0 && id?.trim()) refs.push({ videoId: id.trim(), path: `${path}.slotVideoIds[${slot}]` });
      });
    };
    if (isGroup(item)) {
      item.steps.forEach((step, stepIndex) => add(step, `items[${index}].steps[${stepIndex}]`));
      return;
    }
    add(item, `items[${index}]`);
  });
  return refs;
}

export type PlayNext = {
  label: string;
  video?: Video;
  /** 다음 운동이 분할 화면이면 슬롯별 영상([0] = video). 미리보기 분할 화면의 NEXT 슬롯용 */
  slotVideos?: Array<Video | undefined>;
  afterRest: boolean;
};

export type PlayItem = {
  index: number;
  stepId: string;
  type: StepType;
  durationSec: number;
  video?: Video;
  /** 분할 화면 단계의 슬롯별 영상([0] = video). 단일 영상 단계는 없음 */
  slotVideos?: Array<Video | undefined>;
  /** 세트 순차 진행: 슬롯별 재생 시간(초). 합 = durationSec. 없으면 기존 동시 재생 */
  slotDurationsSec?: number[];
  screenId?: string;
  label: string;
  text?: string;
  next?: PlayNext;
};

type FlatStep = Step & { video?: Video; slotVideos?: Array<Video | undefined> };

function resolveSlotVideos(step: Step, video: Video | undefined, videos: Map<string, Video>): Array<Video | undefined> | undefined {
  const ids = step.slotVideoIds;
  if (!Array.isArray(ids) || ids.length < 2) return undefined;
  return ids.map((id, slot) => (slot === 0 ? video : id?.trim() ? videos.get(id.trim()) : undefined));
}

function flatStep(step: Step, videos: Map<string, Video>): FlatStep {
  const video = step.videoId ? videos.get(step.videoId) : undefined;
  const out: FlatStep = { ...step, video };
  const slotVideos = resolveSlotVideos(step, video, videos);
  if (slotVideos) out.slotVideos = slotVideos;
  return out;
}

/** html 스킨은 화면 슬롯, tokens 스킨은 exercise 타입이 영상 단계입니다. */
export function stepUsesVideoSlot(program: Program, step: Step): boolean {
  if (program.skin?.kind === "html" && step.screenId?.trim()) {
    const screen = program.skin.screens?.[step.screenId.trim()];
    if (screen) return screen.hasVideoSlot;
  }
  return step.type === "exercise";
}

export function resolvePlayItemDurationSec(program: Program, step: Step, video?: Video): number {
  return resolveVideoStepTiming({
    repeatCount: step.repeatCount,
    durationSec: step.durationSec,
    videoDurationSec: video?.durationSec,
    hasVideoSlot: stepUsesVideoSlot(program, step),
    durationManual: step.durationManual,
  }).durationSec;
}

function isGroup(item: ProgramItem): item is Group {
  return item.type === "group";
}

function stepLabel(step: Step, videos: Map<string, Video>): string {
  if (step.label?.trim()) return step.label.trim();
  if (step.videoId) {
    const video = videos.get(step.videoId);
    if (video) return video.name;
  }
  if (step.type === "rest") return "휴식";
  if (step.type === "guide") return "안내";
  return "운동";
}

function flatten(program: Program, videos: Map<string, Video>): FlatStep[] {
  const flat: FlatStep[] = [];
  for (const item of program.items) {
    if (isGroup(item)) {
      const repeat = Math.max(2, Math.floor(item.repeat));
      for (let round = 0; round < repeat; round += 1) {
        for (const step of item.steps) {
          flat.push(flatStep(step, videos));
        }
      }
      continue;
    }
    flat.push(flatStep(item, videos));
  }
  return flat;
}

function findNextExercise(flat: FlatStep[], fromIndex: number): { step: FlatStep; afterRest: boolean } | null {
  let afterRest = false;
  for (let index = fromIndex + 1; index < flat.length; index += 1) {
    const step = flat[index];
    if (step.type === "rest") {
      afterRest = true;
      continue;
    }
    if (step.type === "exercise") {
      return { step, afterRest };
    }
  }
  return null;
}

function nextPayload(current: FlatStep, found: { step: FlatStep; afterRest: boolean } | null): PlayNext | undefined {
  if (!found) return undefined;
  const exerciseLabel = stepLabel(found.step, new Map());
  const label =
    current.type !== "rest" && found.afterRest ? `휴식 후 · ${exerciseLabel}` : exerciseLabel;
  const out: PlayNext = {
    label,
    video: found.step.video,
    afterRest: current.type === "rest" ? false : found.afterRest,
  };
  if (found.step.slotVideos) out.slotVideos = found.step.slotVideos;
  return out;
}

/** 그룹을 repeat만큼 펼쳐 플레이 순서를 만듭니다. NEXT는 다음 운동에서 자동 생성합니다. */
export function expand(program: Program, videos: Video[] | VideoMap = []): PlayItem[] {
  const videoMap = new Map(Object.entries(asVideoMap(videos)));
  const flat = flatten(program, videoMap);
  return flat.map((step, index) => {
    const found = findNextExercise(flat, index);
    const item: PlayItem = {
      index,
      stepId: step.id,
      type: step.type,
      durationSec: resolvePlayItemDurationSec(program, step, step.video),
      video: step.video,
      screenId: step.screenId,
      label: stepLabel(step, videoMap),
      text: step.text,
      next: nextPayload(step, found),
    };
    if (step.slotVideos) {
      item.slotVideos = step.slotVideos;
      if (stepHasSlotTimings(step) && stepUsesVideoSlot(program, step)) {
        const durations = step.slotTimings!.map((timing, slot) =>
          resolveSlotDurationSec(timing, step.slotVideos?.[slot]?.durationSec),
        );
        item.slotDurationsSec = durations;
        item.durationSec = sumSlotDurationsSec(durations);
      }
    }
    return item;
  });
}

export function playTotalSec(playItems: PlayItem[]): number {
  return playItems.reduce((sum, item) => sum + item.durationSec, 0);
}

/** 플레이어 API: 스냅샷에서 playItems·videos를 일관되게 풉니다. */
export function presentPlayerProgramSnapshot(
  snapshot: PublishedSnapshot,
  meta: { publishedVersion: number; publishedAt: string },
) {
  const videos = asVideoMap(snapshot.videos);
  return {
    ...snapshot,
    videos,
    playItems: expand(snapshot, videos),
    ...meta,
  };
}
