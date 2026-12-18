"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  remapStepsForSkinSwitch,
  resolveBuilderDefaultSkinSlug,
  shouldRemapAfterSkinSwitch,
  type SkinSwitchScreen,
} from "./builder-skin-switch";
import {
  ArrowLeft,
  Cast,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Coffee,
  Copy,
  Eye,
  GripVertical,
  History,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat2,
  Save,
  Send,
  SkipBack,
  SkipForward,
  Timer,
  Trash2,
  Tv,
  Video,
} from "lucide-react";
import {
  buildHtmlSkinStepPreviewDocument,
  builderDraftSnapshotKey,
  collectMissingPublishSlotVideos,
  htmlSkinScreenVideoSlots,
  resolveBuilderSlotTiming,
  sumSlotDurationsSec,
  type BuilderSlotTiming,
  missingPublishSlotVideosMessage,
  type HtmlSkinVideoSlot,
  clampRepeatCount,
  clampStepDurationSec,
  computeVideoStepDurationSec,
  expand,
  inferVideoStepRepeatCount,
  normalizeBuilderDirtySteps,
  stripStaleBuilderStepVideoIds,
  playTotalSec,
  resolveDefaultVideoStepRepeatCount,
  resolveVideoStepDurationSec,
  resolveVideoStepTimingOnScreenChange,
  parseStepSecondsInput,
  timingPatchResetToVideoLength,
  timingPatchWhenRepeatChanged,
  timingPatchWhenSecondsTyped,
  timingPatchWhenVideoChanged,
  type HtmlSkinTokenMap,
  type Program as SharedProgram,
  type ProgramItem,
  type Step as SharedStep,
  isYouTubeUrl,
  parseYouTubeVideoId,
  resolveExternalVideoThumbnail,
  AUDIO_CUSTOM_ENABLED,
} from "@mvn/shared";
import { ApiError, api } from "@/lib/api";
import { isCloudDataMode } from "@/lib/data-mode";
import { readMp4DurationSec } from "@/lib/mp4-duration";
import { BuilderAudioCloud } from "./builder-audio-cloud";
import {
  registerR2BucketVideo,
  registeredVideoForR2BucketItem,
  type AdminVideo,
  type R2BucketItem,
} from "@/lib/r2-videos";
import { fetchYouTubeDurationSec } from "@/lib/youtube-duration";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes-guard";
import { R2FolderPickerModal } from "./r2-folder-picker-modal";
import { VideoCardThumb } from "@/components/video-card-thumb";

type Kind = "countdown" | "exercise" | "rest";
type Frame = "exercise" | "next" | "rest";
type Step = {
  kind: Kind;
  label: string;
  subtitle: string | null;
  seconds: number;
  repeatCount?: number;
  videoId: string | null;
  /** 분할(2·3분할) 화면 슬롯별 영상. [0] 은 videoId 를 쓰고 [1].. 만 사용 (program step.slotVideoIds) */
  slotVideoIds?: Array<string | null>;
  /** 분할 화면 슬롯별 반복/재생 시간(초) (program step.slotTimings). 단계 시간 = 슬롯 시간 합 */
  slotTimings?: Array<BuilderSlotTiming | null>;
  screenId: string | null;
  durationUserEdited?: boolean;
  /** 영상 단계 시간(초)을 직접 입력함 — 저장됨(program step.durationManual). 영상/반복 변경에도 유지 */
  durationManual?: boolean;
  groupKey: string | null;
  groupLabel: string | null;
  groupRepeat: number | null;
};
type Program = SharedProgram & {
  totals?: { seconds: number; stepCount: number };
  needsRepublish?: boolean;
  rev?: number;
};
type VideoItem = { id: string; name: string; url: string; durationSec: number; thumbnailUrl: string; width: number; height: number; status?: string };
type AudioItem = { id: string; name: string; kind: string; url: string; durationSec: number; mimeType: string };
type VoicePackItem = { id: string; name: string; isDefault: boolean };
type VersionItem = { id: string; version: number; name: string; publishedAt: string; stepCount: number };
type SkinItem = { id: string; slug: string; name: string; kind?: string; tokens: Record<string, unknown>; isActive: boolean };
type SkinScreenListItem = {
  id: string;
  title: string;
  html: string;
  css: string;
  hasVideoSlot: boolean;
  hasNextVideoSlot: boolean;
  titleOnly: boolean;
  defaultDurationSec?: number | null;
};

type Block =
  | { type: "single"; index: number; step: Step }
  | { type: "group"; key: string; label: string; repeat: number; indices: number[]; seconds: number };

const FRAME_SRC: Record<Frame, { src: string; alt: string; tag: string }> = {
  exercise: { src: "/media/skin-neon-exercise.jpg", alt: "운동 화면 미리보기", tag: "운동 재생" },
  next: { src: "/media/skin-neon-next.jpg", alt: "NEXT 예고 화면 미리보기", tag: "마지막 10초 · 다음 동작 예고" },
  rest: { src: "/media/skin-neon-rest.jpg", alt: "휴식 화면 미리보기", tag: "휴식" },
};

const THUMB: Record<string, string> = {
  "덤벨 숄더 프레스": "/media/thumb-shoulder-press.jpg",
  "얼터네이트 숄더 프레스": "/media/thumb-alt-press.jpg",
};

function stepVideoPickFingerprint(step: Step | undefined): string {
  if (!step) return "";
  return [step.kind, step.label, step.videoId ?? "", step.seconds, step.screenId ?? "", step.subtitle ?? "", (step.slotVideoIds ?? []).join(",")].join("\0");
}

function adminVideoToVideoItem(video: AdminVideo): VideoItem {
  return {
    id: video.id,
    name: video.name,
    url: video.url,
    durationSec: video.durationSec,
    thumbnailUrl: video.thumbnailUrl,
    width: video.width,
    height: video.height,
    status: video.status,
  };
}

function clock(total: number) {
  const safe = Math.max(0, Math.floor(total));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function sharedSlotTimingToBuilder(timing: NonNullable<SharedStep["slotTimings"]>[number]): BuilderSlotTiming {
  return { repeatCount: timing.repeatCount, seconds: timing.durationSec, durationManual: timing.durationManual ? true : undefined };
}

/** 분할 화면 슬롯 i 의 영상 id (슬롯 0 = videoId) */
function slotVideoIdOf(step: Step, slotIndex: number): string | null {
  return (slotIndex === 0 ? step.videoId : step.slotVideoIds?.[slotIndex]) ?? null;
}

/** 분할 화면 단계의 슬롯별 반복/시간 (1분할과 같은 규칙). 분할 화면이 아니면 null */
function resolveStepSlotTimings(
  step: Step,
  screen: SkinScreenListItem | undefined,
  videos: VideoItem[],
): Array<{ repeatCount: number; durationSec: number; durationManual: boolean }> | null {
  const slots = htmlSkinScreenVideoSlots(screen);
  if (slots.length < 2) return null;
  const count = Math.max(...slots.map((slot) => slot.index)) + 1;
  return Array.from({ length: count }, (_, slot) => {
    const id = slotVideoIdOf(step, slot);
    const video = id ? videos.find((v) => v.id === id) : undefined;
    return resolveBuilderSlotTiming(step.slotTimings?.[slot], video?.durationSec, screen?.defaultDurationSec);
  });
}

function fromShared(program: SharedProgram): Step[] {
  const out: Step[] = [];
  for (const item of program.items) {
    if (item.type === "group") {
      for (const step of item.steps) {
        out.push({
          kind: step.type === "guide" ? "countdown" : step.type,
          label: step.label ?? "",
          subtitle: step.text ?? null,
          seconds: step.durationSec,
          repeatCount: step.repeatCount,
          durationManual: step.durationManual ? true : undefined,
          videoId: step.videoId ?? null,
          slotVideoIds: step.slotVideoIds ? step.slotVideoIds.map((id) => id || null) : undefined,
          slotTimings: step.slotTimings ? step.slotTimings.map(sharedSlotTimingToBuilder) : undefined,
          screenId: step.screenId ?? null,
          groupKey: item.id,
          groupLabel: item.id,
          groupRepeat: item.repeat,
        });
      }
    } else {
      out.push({
        kind: item.type === "guide" ? "countdown" : item.type,
        label: item.label ?? "",
        subtitle: item.text ?? null,
        seconds: item.durationSec,
        repeatCount: item.repeatCount,
        durationManual: item.durationManual ? true : undefined,
        videoId: item.videoId ?? null,
        slotVideoIds: item.slotVideoIds ? item.slotVideoIds.map((id) => id || null) : undefined,
        slotTimings: item.slotTimings ? item.slotTimings.map(sharedSlotTimingToBuilder) : undefined,
        screenId: item.screenId ?? null,
        groupKey: null,
        groupLabel: null,
        groupRepeat: null,
      });
    }
  }
  return out;
}

function draftSnapshotKey(
  name: string,
  skinSlug: string,
  skinOpts: SharedProgram["skin"]["options"],
  stepList: Step[],
) {
  return builderDraftSnapshotKey(name, skinSlug, skinOpts, normalizeBuilderDirtySteps(stepList));
}

function blocksOf(steps: Step[]): Block[] {
  const blocks: Block[] = [];
  let index = 0;
  while (index < steps.length) {
    const step = steps[index];
    if (!step.groupKey) {
      blocks.push({ type: "single", index, step });
      index += 1;
      continue;
    }
    const key = step.groupKey;
    const indices: number[] = [];
    while (index < steps.length && steps[index].groupKey === key) {
      indices.push(index);
      index += 1;
    }
    const members = indices.map((i) => steps[i]);
    blocks.push({
      type: "group",
      key,
      label: members[0].groupLabel ?? "그룹",
      repeat: members[0].groupRepeat ?? 1,
      indices,
      seconds: members.reduce((sum, item) => sum + item.seconds, 0),
    });
  }
  return blocks;
}

function ticksFor(total: number) {
  if (total <= 0) return ["0:00"];
  const step = total <= 300 ? 60 : total <= 900 ? 120 : 300;
  const marks: number[] = [];
  for (let value = 0; value < total; value += step) marks.push(value);
  if (marks[marks.length - 1] !== total) marks.push(total);
  return marks.map(clock);
}

function newGroupKey() {
  return `g${Date.now().toString(36)}`;
}

function thumbFor(step: Step) {
  if (step.kind !== "exercise") return null;
  return THUMB[step.label] ?? "/media/thumb-shoulder-press-wide.jpg";
}

function toSharedType(kind: Kind): SharedStep["type"] {
  if (kind === "countdown") return "guide";
  return kind;
}

function stepKindFromScreen(screen: SkinScreenListItem | undefined): Kind {
  if (!screen) return "exercise";
  // hasVideoSlot wins when a screen declares both (e.g. ipt warmup)
  if (screen.hasVideoSlot) return "exercise";
  if (screen.hasNextVideoSlot) return "rest";
  return "countdown";
}

function findMissingVideoStepIndexes(
  steps: Step[],
  opts: { isHtmlSkin: boolean; screens: SkinScreenListItem[] },
): number[] {
  const screensById = new Map(opts.screens.map((screen) => [screen.id, screen]));
  const indexes: number[] = [];
  steps.forEach((step, index) => {
    const needsVideo = opts.isHtmlSkin
      ? !!(step.screenId && screensById.get(step.screenId)?.hasVideoSlot)
      : step.kind === "exercise";
    if (needsVideo && !step.videoId?.trim()) indexes.push(index);
  });
  return indexes;
}

function missingVideoStepsMessage(steps: Step[], indexes: number[]): string {
  const detail = indexes
    .map((index) => `${index + 1}단계 "${steps[index]?.label?.trim() || `${index + 1}단계`}"`)
    .join(", ");
  return `영상이 필요한 단계에 영상이 없어요: ${detail}`;
}

function stepScreenMissing(step: Step, screens: SkinScreenListItem[]): boolean {
  const screenId = step.screenId?.trim();
  if (!screenId) return false;
  return !screens.some((screen) => screen.id === screenId);
}

function stepVideoMissing(step: Step, screens: SkinScreenListItem[]): boolean {
  if (stepScreenMissing(step, screens)) return false;
  const screenId = step.screenId?.trim();
  if (!screenId) return false;
  const screen = screens.find((item) => item.id === screenId);
  return !!screen?.hasVideoSlot && !step.videoId?.trim();
}

/** 분할 화면 슬롯 목록 (슬롯 2개 이상일 때만, 아니면 []) */
function screenVideoSlots(screen: SkinScreenListItem | undefined): HtmlSkinVideoSlot[] {
  return htmlSkinScreenVideoSlots(screen);
}

function builderSlotScreenRefs(screens: SkinScreenListItem[]) {
  return screens.map((screen) => ({ id: screen.id, hasVideoSlot: screen.hasVideoSlot, videoSlots: screenVideoSlots(screen) }));
}

/** 분할 화면에서 영상이 빠진 슬롯 라벨 (슬롯 0 은 videoId) */
function stepMissingSlotLabels(step: Step, screens: SkinScreenListItem[]): string[] {
  const screen = step.screenId ? screens.find((item) => item.id === step.screenId) : undefined;
  return screenVideoSlots(screen)
    .filter((slot) => !(slot.index === 0 ? step.videoId?.trim() : step.slotVideoIds?.[slot.index]?.trim()))
    .map((slot) => slot.label);
}

function withSlotVideoId(current: Array<string | null> | undefined, slotIndex: number, videoId: string | null) {
  const next = [...(current ?? [])];
  while (next.length <= slotIndex) next.push(null);
  next[0] = null;
  next[slotIndex] = videoId;
  return next;
}

function findMissingScreenStepIndexes(steps: Step[], screens: SkinScreenListItem[]): number[] {
  const indexes: number[] = [];
  steps.forEach((step, index) => {
    if (stepScreenMissing(step, screens)) indexes.push(index);
  });
  return indexes;
}

function missingScreenStepsMessage(indexes: number[]): string {
  const numbers = indexes.map((index) => index + 1).join(", ");
  return `삭제된 화면을 쓰는 단계가 있어요: ${numbers}단계. 다른 화면을 골라 주세요.`;
}

function stepUsesVideoRepeat(
  step: Step,
  opts: { isHtmlSkin: boolean; screen?: SkinScreenListItem; video?: VideoItem },
): boolean {
  const isVideoStep = opts.isHtmlSkin ? !!opts.screen?.hasVideoSlot : step.kind === "exercise";
  return isVideoStep && !!opts.video && opts.video.durationSec > 0;
}

export function builderStepToShared(
  step: Step,
  index: number,
  opts: { isHtmlSkin: boolean; screens: SkinScreenListItem[]; videos: VideoItem[] },
): SharedStep {
  const screen = step.screenId ? opts.screens.find((s) => s.id === step.screenId) : undefined;
  const video = step.videoId ? opts.videos.find((v) => v.id === step.videoId) : undefined;
  const sharedType = toSharedType(step.kind);
  const hasVideoSlot = opts.isHtmlSkin ? !!screen?.hasVideoSlot : step.kind === "exercise";
  let durationSec = clampStepDurationSec(step.seconds);
  let repeatCount: number | undefined;
  if (hasVideoSlot && video && video.durationSec > 0) {
    repeatCount = inferVideoStepRepeatCount({
      repeatCount: step.repeatCount,
      durationSec: step.seconds,
      videoDurationSec: video.durationSec,
    });
    durationSec = step.durationManual
      ? clampStepDurationSec(step.seconds)
      : computeVideoStepDurationSec(repeatCount, video.durationSec);
  } else if (sharedType === "exercise" && step.repeatCount != null) {
    repeatCount = clampRepeatCount(step.repeatCount);
  }
  const out: SharedStep = {
    id: `step-${index}`,
    type: sharedType,
    durationSec,
    label: step.label,
    text: step.subtitle ?? undefined,
    videoId:
      opts.isHtmlSkin && screen && !screen.hasVideoSlot ? undefined : (step.videoId ?? undefined),
    screenId: step.screenId ?? undefined,
  };
  // 분할 화면: 슬롯별 영상 배열 ([0] = videoId 와 동일, 빈 칸은 ""). 단일 슬롯 화면·tokens 스킨은 넣지 않음(기존 JSON 그대로)
  const slots = opts.isHtmlSkin ? screenVideoSlots(screen) : [];
  if (slots.length >= 2) {
    const count = Math.max(...slots.map((slot) => slot.index)) + 1;
    out.slotVideoIds = Array.from({ length: count }, (_, slot) =>
      slot === 0 ? (step.videoId ?? "") : (step.slotVideoIds?.[slot] ?? ""),
    );
    // 세트 순차 진행: 슬롯별 반복/시간, 단계 시간 = 합 (구 플레이어도 같은 총 시간이 되도록 durationManual)
    const timings = resolveStepSlotTimings(step, screen, opts.videos) ?? [];
    out.slotTimings = timings.map((t) => ({
      repeatCount: t.repeatCount,
      durationSec: t.durationSec,
      ...(t.durationManual ? { durationManual: true } : {}),
    }));
    out.durationSec = sumSlotDurationsSec(timings.map((t) => t.durationSec));
    out.durationManual = true;
  }
  // 세트 순차 진행 단계는 단계 repeatCount 를 두지 않음 (슬롯별 repeatCount 사용)
  if (sharedType === "exercise" && repeatCount != null && !out.slotTimings) out.repeatCount = repeatCount;
  if (hasVideoSlot && video && video.durationSec > 0 && step.durationManual) out.durationManual = true;
  return out;
}

function toSharedProgram(input: {
  id: string;
  name: string;
  status: string;
  updatedAt: string;
  publishedVersion: number | null;
  steps: Step[];
  skinSlug?: string;
  skinKind?: string;
  isHtmlSkin?: boolean;
  screens?: SkinScreenListItem[];
  videos?: VideoItem[];
}): SharedProgram {
  const publishOpts = {
    isHtmlSkin: !!input.isHtmlSkin,
    screens: input.screens ?? [],
    videos: input.videos ?? [],
  };
  const items: ProgramItem[] = [];
  let index = 0;
  while (index < input.steps.length) {
    const step = input.steps[index];
    if (!step.groupKey) {
      items.push(builderStepToShared(step, index, publishOpts));
      index += 1;
      continue;
    }
    const key = step.groupKey;
    const groupSteps: SharedStep[] = [];
    const start = index;
    while (index < input.steps.length && input.steps[index].groupKey === key) {
      const member = input.steps[index];
      groupSteps.push(builderStepToShared(member, index, publishOpts));
      index += 1;
    }
    items.push({
      id: `group-${key}-${start}`,
      type: "group",
      repeat: Math.max(2, step.groupRepeat ?? 2),
      steps: groupSteps,
    });
  }
  const skin: SharedProgram["skin"] = {
    id: input.skinSlug || "neon-arcade",
    options: { pointColor: "#C8F31D", nextLeadSec: 10 },
  };
  if (input.skinKind === "html" || input.skinKind === "tokens") skin.kind = input.skinKind as "html" | "tokens";
  return {
    id: input.id || "draft",
    name: input.name || "프로그램",
    status: input.status === "published" ? "published" : "draft",
    draftUpdatedAt: input.updatedAt || new Date().toISOString(),
    publishedVersion: input.publishedVersion,
    skin,
    items,
  };
}

export function BuilderScreen({
  initialId,
  onDeleted,
  onDirtyChange,
}: {
  initialId?: string;
  onDeleted?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { setDirty: setUnsavedDirty, confirmIfDirty } = useUnsavedChangesGuard();
  const [programId, setProgramId] = useState(initialId ?? "");
  const [name, setName] = useState("");
  const [skinOptions, setSkinOptions] = useState<SharedProgram["skin"]["options"]>({
    pointColor: "#C8F31D",
    nextLeadSec: 10,
    restImageUrl: "/skins/neon-arcade/rest_image.jpg",
  });
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [r2PublicBaseConfigured, setR2PublicBaseConfigured] = useState(true);
  const [r2PickBusy, setR2PickBusy] = useState(false);
  const [r2FolderModalOpen, setR2FolderModalOpen] = useState(false);
  const [r2FolderPrefix, setR2FolderPrefix] = useState("");
  const [r2FolderPickError, setR2FolderPickError] = useState("");
  /** R2 모달이 채울 슬롯 (0 = 기존 단일/첫 칸, 1.. = 분할 화면 추가 칸) */
  const [r2PickSlot, setR2PickSlot] = useState(0);
  const [audioItems, setAudioItems] = useState<AudioItem[]>([]);
  const [voicePacks, setVoicePacks] = useState<VoicePackItem[]>([]);
  const [skins, setSkins] = useState<SkinItem[]>([]);
  const [skinScreens, setSkinScreens] = useState<SkinScreenListItem[]>([]);
  /** skinScreens 를 어느 스킨에서 불러왔는지 (로딩 중에는 이전 스킨 id 가 남아 있음) */
  const [loadedSkinId, setLoadedSkinId] = useState<string | null>(null);
  const [selectedSkinSlug, setSelectedSkinSlug] = useState("neon-arcade");
  const [steps, setSteps] = useState<Step[]>([]);
  const [selected, setSelected] = useState(0);
  // 단계 시간(초) 직접 입력 중인 원문 (빈 값/타이핑 중간 상태를 허용)
  const [secondsDraft, setSecondsDraft] = useState<{ index: number; text: string } | null>(null);
  const [published, setPublished] = useState<number | null>(null);
  const [status, setStatus] = useState("draft");
  const [needsRepublish, setNeedsRepublish] = useState(false);
  const [updatedAt, setUpdatedAt] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [programRev, setProgramRev] = useState<number | undefined>(undefined);
  const [error, setError] = useState("");
  const [saveConflict, setSaveConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [frame, setFrame] = useState<Frame>("next");
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [empty, setEmpty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [skinFrameOk, setSkinFrameOk] = useState<boolean | null>(null);
  const [videoForm, setVideoForm] = useState({ name: "", url: "", durationSec: 10, thumbnailUrl: "" });
  const [videoUrlDurationBusy, setVideoUrlDurationBusy] = useState(false);
  const videoUrlDurationGen = useRef(0);
  const dragFrom = useRef<number | null>(null);
  const snapshot = useRef("");
  const previewRef = useRef<HTMLIFrameElement | null>(null);
  const htmlPreviewWrapRef = useRef<HTMLDivElement | null>(null);
  const htmlPreviewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [stepRemainMs, setStepRemainMs] = useState<number | null>(null);
  const previewPlayingRef = useRef(false);
  const stepRemainRef = useRef<number | null>(null);
  const selectedRef = useRef(0);
  const stepsRef = useRef<Step[]>([]);
  const videosRef = useRef(videos);
  const nameDefaultUntouched = useRef(false);
  /** 마지막으로 화면에 올라온 스킨 id (스킨 전환 감지용) */
  const shownSkinIdRef = useRef<string | null>(null);
  /** 마지막으로 로드가 끝난 HTML 스킨 화면 목록 (스킨 전환 시 이전 화면 정보로 사용) */
  const lastLoadedScreensRef = useRef<{ skinId: string; screens: SkinSwitchScreen[] } | null>(null);
  /** 사용자가 다른 스킨으로 바꾼 뒤, 새 스킨 화면 로드를 기다리는 전환 정보 */
  const pendingSkinSwitchRef = useRef<{ fromSkinId: string; prevScreens: SkinSwitchScreen[] } | null>(null);
  /** 불러온 프로그램에 저장돼 있던 스킨 slug (기본 스킨 결정용) */
  const savedSkinSlugRef = useRef<string | null>(null);
  /** 프로그램마다 한 번만 기본 스킨을 정한다 (이후 사용자가 고른 스킨은 건드리지 않음) */
  const defaultSkinResolvedForRef = useRef<string | null>(null);

  function remember(program: Program) {
    setProgramId(program.id);
    setName(program.name);
    nameDefaultUntouched.current = program.name === "새 프로그램";
    setSkinOptions(program.skin.options);
    savedSkinSlugRef.current = program.skin.id ?? "";
    setSelectedSkinSlug(program.skin.id || "neon-arcade");
    setPublished(program.publishedVersion);
    setStatus(program.status);
    setNeedsRepublish(program.needsRepublish ?? false);
    setUpdatedAt(program.draftUpdatedAt);
    setSavedAt(new Date(program.draftUpdatedAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" }));
    setProgramRev(program.rev);
    const next = fromShared(program);
    snapshot.current = draftSnapshotKey(program.name, program.skin.id, program.skin.options, next);
    setSteps(next);
    setSelected((current) => Math.min(current, Math.max(0, next.length - 1)));
    setEmpty(false);
    setLoading(false);
  }

  useEffect(() => {
    void (async () => {
      setLoading(true);
      const cloud = isCloudDataMode();
      const [videoList, skinList, audioList, packList] = await Promise.all([
        api<{ items: VideoItem[] }>("/admin/v1/videos"),
        api<{ items: SkinItem[] }>("/admin/v1/skins"),
        cloud ? Promise.resolve({ items: [] as AudioItem[] }) : api<{ items: AudioItem[] }>("/admin/v1/audio"),
        cloud ? Promise.resolve({ items: [] as VoicePackItem[] }) : api<{ items: VoicePackItem[] }>("/admin/v1/voice-packs"),
      ]);
      setVideos(videoList.items);
      setSkins(skinList.items);
      setAudioItems(audioList.items);
      setVoicePacks(packList.items);
      // Never silently open another program when there is no initialId.
      if (!initialId) {
        setEmpty(true);
        setLoading(false);
        return;
      }
      remember(await api<Program>(`/admin/v1/programs/${initialId}`));
    })().catch((caught) => {
      setLoading(false);
      setError(caught instanceof ApiError ? caught.message : "프로그램을 불러오지 못했어요");
    });
    // initial load only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId]);

  const selectedSkin = useMemo(() => skins.find((s) => s.slug === selectedSkinSlug), [skins, selectedSkinSlug]);
  const isHtmlSkin = selectedSkin?.kind === "html";

  // 저장된 스킨이 비었거나 스킨 목록에 없으면 드롭다운의 첫 번째(활성) 스킨을 기본으로 쓴다.
  // 저장된 스킨을 대신하는 표시일 뿐이라 저장 안 된 변경(dirty)으로 보지 않는다.
  useEffect(() => {
    if (loading || !programId || !skins.length) return;
    if (defaultSkinResolvedForRef.current === programId) return;
    defaultSkinResolvedForRef.current = programId;
    const saved = savedSkinSlugRef.current ?? "";
    const resolved = resolveBuilderDefaultSkinSlug(saved, skins);
    if (!resolved || resolved === saved) return;
    setSelectedSkinSlug(resolved);
    // 기준 스냅샷의 스킨만 저장된 값 → 기본 스킨으로 바꿔, 단계 자동 배정 등은 그대로 변경으로 잡히게 한다.
    try {
      const base = JSON.parse(snapshot.current) as { skin?: { id?: string } };
      if (base?.skin && (base.skin.id ?? "") === saved) {
        base.skin.id = resolved;
        snapshot.current = JSON.stringify(base);
      }
    } catch {
      /* 기준 스냅샷이 없으면 그대로 둔다 */
    }
  }, [loading, programId, skins]);

  useEffect(() => {
    if (!selectedSkin || selectedSkin.kind !== "html") {
      setSkinScreens([]);
      return;
    }
    let cancelled = false;
    const skinId = selectedSkin.id;
    void api<{ items: SkinScreenListItem[] }>(`/admin/v1/skins/${skinId}/screens`)
      .then((data) => {
        if (cancelled) return;
        setSkinScreens(data.items);
        setLoadedSkinId(skinId);
      })
      .catch(() => {
        if (cancelled) return;
        setSkinScreens([]);
        setLoadedSkinId(skinId);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSkin]);

  // 로드가 끝난 HTML 스킨 화면 목록을 기억 (스킨을 바꾸면 이전 스킨의 화면 정보로 씀)
  useEffect(() => {
    if (loadedSkinId && skinScreens.length) lastLoadedScreensRef.current = { skinId: loadedSkinId, screens: skinScreens };
  }, [loadedSkinId, skinScreens]);

  // 스킨 전환 감지: 처음 프로그램을 열 때(첫 스킨)는 전환이 아니므로 기록하지 않는다.
  useEffect(() => {
    const currentId = selectedSkin?.id ?? null;
    if (!currentId) return;
    const shown = shownSkinIdRef.current;
    if (shown === currentId) return;
    shownSkinIdRef.current = currentId;
    if (shown == null) return;
    const last = lastLoadedScreensRef.current;
    pendingSkinSwitchRef.current = {
      fromSkinId: shown,
      prevScreens: last && last.skinId === shown ? last.screens : (pendingSkinSwitchRef.current?.prevScreens ?? []),
    };
  }, [selectedSkin]);

  // HTML 스킨 → 다른 HTML 스킨 전환: 새 스킨 화면이 로드된 뒤, 이전 스킨 화면을 가리키는 단계의 screenId 만 다시 연결
  useEffect(() => {
    const pending = pendingSkinSwitchRef.current;
    if (
      !shouldRemapAfterSkinSwitch({
        pendingFromSkinId: pending?.fromSkinId ?? null,
        selectedSkinId: selectedSkin?.id,
        selectedIsHtml: !!isHtmlSkin,
        loadedSkinId,
        loadedScreenCount: skinScreens.length,
      })
    ) {
      return;
    }
    pendingSkinSwitchRef.current = null;
    const prevScreens = pending?.prevScreens ?? [];
    setSteps((current) =>
      remapStepsForSkinSwitch(current, {
        prevScreens,
        newScreens: skinScreens,
        slotCountOf: (screen) => screenVideoSlots(screen as SkinScreenListItem).length,
      }),
    );
  }, [selectedSkin, isHtmlSkin, loadedSkinId, skinScreens]);

  // HTML 스킨: screenId가 비었을 때만 기본 화면으로 채움 (삭제된 화면 id는 유지)
  useEffect(() => {
    if (!isHtmlSkin || !skinScreens.length) return;
    const fallback =
      skinScreens.find((screen) => screen.hasVideoSlot) ??
      skinScreens.find((screen) => screen.hasNextVideoSlot) ??
      skinScreens[0];
    if (!fallback) return;
    setSteps((current) => {
      let changed = false;
      const next = current.map((step) => {
        if (step.screenId != null && step.screenId.trim() !== "") return step;
        changed = true;
        const preferred =
          step.kind === "rest"
            ? (skinScreens.find((screen) => screen.hasNextVideoSlot && !screen.hasVideoSlot) ??
              skinScreens.find((screen) => screen.hasNextVideoSlot) ??
              fallback)
            : step.kind === "countdown"
              ? (skinScreens.find((screen) => screen.titleOnly) ?? fallback)
              : (skinScreens.find((screen) => screen.hasVideoSlot) ?? fallback);
        const video = step.videoId ? videos.find((item) => item.id === step.videoId) : undefined;
        const timing = timingForScreenChange(step, preferred, "auto_assign_screen", video);
        return {
          ...step,
          screenId: preferred.id,
          kind: stepKindFromScreen(preferred),
          label: step.label || preferred.title,
          seconds: timing.durationSec,
          repeatCount: timing.repeatCount,
        };
      });
      if (!changed) return current;
      // 불러온 직후 빈 screenId 를 채우는 것은 사용자 변경이 아니므로, 저장 안 된 변경이 아니었으면 기준으로 삼는다.
      const wasDirty =
        snapshot.current !== "" &&
        draftSnapshotKey(name, selectedSkinSlug, skinOptions, current) !== snapshot.current;
      if (!wasDirty) snapshot.current = draftSnapshotKey(name, selectedSkinSlug, skinOptions, next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHtmlSkin, skinScreens, videos]);

  // HTML 스킨: 영상 슬롯 없는 화면에 남은 videoId 제거 (로드·화면 메타 동기화)
  useEffect(() => {
    if (!isHtmlSkin || !skinScreens.length) return;
    setSteps((current) => {
      const next = stripStaleBuilderStepVideoIds(current, skinScreens);
      const changed = next.some((step, index) => step.videoId !== current[index]?.videoId);
      if (!changed) return current;
      const wasDirty = draftSnapshotKey(name, selectedSkinSlug, skinOptions, current) !== snapshot.current;
      if (!wasDirty) {
        snapshot.current = draftSnapshotKey(name, selectedSkinSlug, skinOptions, next);
      }
      return next;
    });
  }, [isHtmlSkin, skinScreens, name, selectedSkinSlug, skinOptions]);

  // 분할 화면 단계: 로드 후 단계 시간(seconds)을 슬롯 시간 합으로 맞춤 (저장 안 된 변경으로 보지 않음)
  useEffect(() => {
    if (!isHtmlSkin || !skinScreens.length) return;
    setSteps((current) => {
      const next = current.map(withSplitSeconds);
      if (!next.some((step, index) => step !== current[index])) return current;
      const wasDirty = draftSnapshotKey(name, selectedSkinSlug, skinOptions, current) !== snapshot.current;
      if (!wasDirty) snapshot.current = draftSnapshotKey(name, selectedSkinSlug, skinOptions, next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHtmlSkin, skinScreens, videos, name, selectedSkinSlug, skinOptions]);

  const draftKey = useMemo(
    () => draftSnapshotKey(name, selectedSkinSlug, skinOptions, steps),
    [steps, name, skinOptions, selectedSkinSlug],
  );
  const isDirty = !!programId && !loading && draftKey !== snapshot.current;

  useEffect(() => {
    setUnsavedDirty(isDirty);
    onDirtyChange?.(isDirty);
    return () => setUnsavedDirty(false);
  }, [isDirty, onDirtyChange, setUnsavedDirty]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  function syncSavedDraftBaseline(saved: Program) {
    const syncedSteps = fromShared(saved);
    setName(saved.name);
    setSkinOptions(saved.skin.options);
    setSelectedSkinSlug(saved.skin.id || selectedSkinSlug);
    setSteps(syncedSteps);
    snapshot.current = draftSnapshotKey(saved.name, saved.skin.id, saved.skin.options, syncedSteps);
  }

  async function persist(
    nextSteps: Step[],
    nextName = name,
    nextSkin = skinOptions,
    nextSkinSlug = selectedSkinSlug,
  ): Promise<Program | undefined> {
    if (!programId) return undefined;
    const skinRow = skins.find((s) => s.slug === nextSkinSlug);
    const draftProgram = toSharedProgram({
      id: programId,
      name: nextName,
      status: "draft",
      updatedAt: new Date().toISOString(),
      publishedVersion: published,
      steps: nextSteps,
      skinSlug: nextSkinSlug,
      skinKind: skinRow?.kind === "html" || skinRow?.kind === "tokens" ? skinRow.kind : undefined,
      isHtmlSkin,
      screens: skinScreens,
      videos,
    });
    draftProgram.skin.options = nextSkin;
    if (programRev == null) {
      const msg = "rev가 필요해요. 새로고침 후 다시 시도해 주세요";
      setError(msg);
      throw new ApiError(msg, 400);
    }
    try {
      const saved = await api<Program>(`/admin/v1/programs/${programId}`, {
        method: "PUT",
        body: JSON.stringify({
          name: nextName,
          draft: { items: draftProgram.items, skin: draftProgram.skin },
          rev: programRev,
        }),
      });
      setProgramRev(saved.rev);
      setPublished(saved.publishedVersion);
      setStatus(saved.status);
      setNeedsRepublish(saved.needsRepublish ?? false);
      setUpdatedAt(saved.draftUpdatedAt);
      setSavedAt(new Date(saved.draftUpdatedAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" }));
      syncSavedDraftBaseline(saved);
      setError("");
      setSaveConflict(false);
      return saved;
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setSaveConflict(true);
        setError(
          "다른 곳에서 이 프로그램이 변경됐어요. 새로고침하면 최신 내용을 불러와요. (지금 편집 내용은 저장되지 않았어요)",
        );
      } else {
        setSaveConflict(false);
        setError(caught instanceof ApiError ? caught.message : "저장하지 못했어요");
      }
      throw caught;
    }
  }

  async function saveDraft(): Promise<boolean> {
    if (!programId || saving || !isDirty) return !isDirty;
    setSaving(true);
    setNotice("");
    try {
      await persist(steps, name, skinOptions, selectedSkinSlug);
      return true;
    } catch {
      return false;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const step = steps[selected];
    if (!step) return;
    setFrame(step.kind === "rest" ? "rest" : step.kind === "countdown" ? "next" : "exercise");
  }, [selected, steps]);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    stepsRef.current = steps;
  }, [steps]);

  useEffect(() => {
    videosRef.current = videos;
  }, [videos]);

  useEffect(() => {
    previewPlayingRef.current = previewPlaying;
  }, [previewPlaying]);

  function stopPreviewPlayback() {
    previewPlayingRef.current = false;
    setPreviewPlaying(false);
    stepRemainRef.current = null;
    setStepRemainMs(null);
    previewRef.current?.contentWindow?.postMessage({ type: "mvn:pause" }, "*");
  }

  function selectPreviewStep(index: number) {
    const clamped = Math.max(0, Math.min(index, Math.max(0, stepsRef.current.length - 1)));
    setSelected(clamped);
    if (previewPlayingRef.current || stepRemainRef.current != null) {
      const dur = Math.max(0, (stepsRef.current[clamped]?.seconds ?? 0) * 1000);
      stepRemainRef.current = dur;
      setStepRemainMs(dur);
    }
  }

  function togglePreviewPlayback() {
    if (previewPlayingRef.current) {
      previewPlayingRef.current = false;
      setPreviewPlaying(false);
      return;
    }
    const list = stepsRef.current;
    if (!list.length) return;
    if (stepRemainRef.current == null || stepRemainRef.current <= 0) {
      const dur = Math.max(0, (list[selectedRef.current]?.seconds ?? 0) * 1000);
      stepRemainRef.current = dur;
      setStepRemainMs(dur);
    }
    previewPlayingRef.current = true;
    setPreviewPlaying(true);
  }

  // Builder preview playhead: advance through steps by each step's duration.
  useEffect(() => {
    if (!previewPlaying) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      const list = stepsRef.current;
      const cur = selectedRef.current;
      if (!list.length || cur < 0 || cur >= list.length) {
        stopPreviewPlayback();
        return;
      }
      let left = (stepRemainRef.current ?? list[cur].seconds * 1000) - dt;
      if (left > 0) {
        stepRemainRef.current = left;
        setStepRemainMs(left);
        return;
      }
      if (cur >= list.length - 1) {
        stepRemainRef.current = 0;
        setStepRemainMs(0);
        previewPlayingRef.current = false;
        setPreviewPlaying(false);
        return;
      }
      const next = cur + 1;
      const nextDur = Math.max(0, (list[next]?.seconds ?? 0) * 1000);
      selectedRef.current = next;
      setSelected(next);
      stepRemainRef.current = nextDur;
      setStepRemainMs(nextDur);
    }, 100);
    return () => window.clearInterval(timer);
  }, [previewPlaying]);

  // Stop playback when program/skin changes or builder unmounts.
  useEffect(() => {
    stopPreviewPlayback();
  }, [selectedSkinSlug, programId]);

  useEffect(() => () => stopPreviewPlayback(), []);

  // Tokens skin iframe: pause/resume to roughly follow builder play state.
  useEffect(() => {
    if (isHtmlSkin || stepRemainMs == null) return;
    previewRef.current?.contentWindow?.postMessage(
      { type: previewPlaying ? "mvn:resume" : "mvn:pause" },
      "*",
    );
  }, [previewPlaying, stepRemainMs, isHtmlSkin]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/skins/neon-arcade/index.html", { method: "HEAD" })
      .then((response) => {
        if (!cancelled) setSkinFrameOk(response.ok);
      })
      .catch(() => {
        if (!cancelled) setSkinFrameOk(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function update(index: number, patch: Partial<Step>) {
    const normalized = { ...patch };
    if (normalized.repeatCount != null) {
      normalized.repeatCount = clampRepeatCount(normalized.repeatCount);
      if (normalized.durationUserEdited !== false) normalized.durationUserEdited = true;
    }
    if (normalized.seconds != null) {
      normalized.seconds = clampStepDurationSec(normalized.seconds);
      if (normalized.durationUserEdited !== false) normalized.durationUserEdited = true;
    }
    setSteps((current) =>
      current.map((step, stepIndex) => (stepIndex === index ? withSplitSeconds({ ...step, ...normalized }) : step)),
    );
  }

  /** 분할 화면 단계: 단계 시간(seconds) = 슬롯 시간 합으로 맞춤 (타임라인·총 시간 표시용) */
  function withSplitSeconds(step: Step): Step {
    if (!isHtmlSkin) return step;
    const screen = step.screenId ? skinScreens.find((s) => s.id === step.screenId) : undefined;
    const timings = resolveStepSlotTimings(step, screen, videos);
    if (!timings) return step;
    const seconds = sumSlotDurationsSec(timings.map((t) => t.durationSec));
    return seconds === step.seconds ? step : { ...step, seconds };
  }

  /** 분할 화면 슬롯 반복/시간 변경 (1분할 반복·시간 입력과 같은 규칙) */
  function patchSlotTiming(slotIndex: number, change: "repeat" | "seconds" | "reset", value?: number) {
    if (!current) return;
    const timings = resolveStepSlotTimings(current, currentScreen, videos);
    const cur = timings?.[slotIndex];
    if (!cur) return;
    const id = slotVideoIdOf(current, slotIndex);
    const videoSec = (id ? videos.find((v) => v.id === id)?.durationSec : undefined) ?? 0;
    let next: BuilderSlotTiming;
    if (change === "repeat") {
      const repeatCount = clampRepeatCount(value ?? cur.repeatCount);
      next = cur.durationManual
        ? { repeatCount, seconds: cur.durationSec, durationManual: true }
        : { repeatCount, seconds: computeVideoStepDurationSec(repeatCount, videoSec), durationManual: undefined };
    } else if (change === "seconds") {
      next = { repeatCount: cur.repeatCount, seconds: clampStepDurationSec(value ?? cur.durationSec), durationManual: true };
    } else {
      next = { repeatCount: cur.repeatCount, seconds: computeVideoStepDurationSec(cur.repeatCount, videoSec), durationManual: undefined };
    }
    const list = [...(current.slotTimings ?? [])];
    while (list.length < (timings?.length ?? 0)) list.push(null);
    list[slotIndex] = next;
    update(selected, { slotTimings: list });
  }

  function timingForScreenChange(
    step: Step,
    screen: SkinScreenListItem | undefined,
    reason: "user_picked_screen" | "auto_assign_screen",
    video?: VideoItem,
  ) {
    const hasVideoSlot = isHtmlSkin ? !!screen?.hasVideoSlot : step.kind === "exercise";
    return resolveVideoStepTimingOnScreenChange({
      reason,
      currentDurationSec: step.seconds,
      currentRepeatCount: step.repeatCount,
      durationUserEdited: step.durationUserEdited,
      durationManual: step.durationManual,
      screenDefaultDurationSec: screen?.defaultDurationSec,
      hasVideoSlot,
      videoDurationSec: video?.durationSec,
    });
  }

  function applyVideoPickAtStep(
    stepIndex: number,
    video: VideoItem,
    guardFingerprint?: string,
    slotIndex = 0,
  ) {
    const step = stepsRef.current[stepIndex];
    if (!step) return;
    if (guardFingerprint && stepVideoPickFingerprint(step) !== guardFingerprint) return;
    if (slotIndex > 0) {
      // 분할 화면 추가 슬롯: 단계 시간은 그대로(슬롯 0 영상 기준), 이 칸의 영상만 바꿉니다.
      update(stepIndex, { slotVideoIds: withSlotVideoId(step.slotVideoIds, slotIndex, video.id) });
      return;
    }
    const screen = step.screenId ? skinScreens.find((s) => s.id === step.screenId) : undefined;
    const patch: Partial<Step> = {
      videoId: video.id,
      label: isHtmlSkin ? step.label : step.label || video.name || "새 운동",
      ...timingPatchWhenVideoChanged({
        durationManual: step.durationManual,
        durationUserEdited: step.durationUserEdited,
        currentRepeatCount: step.repeatCount,
        videoDurationSec: video.durationSec,
        defaultTiming: defaultVideoStepTiming(screen, video),
      }),
    };
    update(stepIndex, patch);
  }

  async function applyR2BucketItemPick(
    stepIndex: number,
    item: R2BucketItem,
    opts?: { onError?: (message: string) => void; onSuccess?: () => void; slotIndex?: number },
  ) {
    if (r2PickBusy) return;
    const guardFingerprint = stepVideoPickFingerprint(stepsRef.current[stepIndex]);
    if (!guardFingerprint) return;

    const existing = registeredVideoForR2BucketItem(item, videosRef.current);
    if (existing) {
      const video = videosRef.current.find((v) => v.id === existing.id);
      if (video) {
        applyVideoPickAtStep(stepIndex, video, guardFingerprint, opts?.slotIndex ?? 0);
        opts?.onSuccess?.();
      }
      return;
    }

    if (!r2PublicBaseConfigured || !item.url) return;

    setR2PickBusy(true);
    setError("");
    setR2FolderPickError("");
    try {
      const durationSec = await readMp4DurationSec(item.url);
      const created = await registerR2BucketVideo(item.key, durationSec != null ? { durationSec } : {});
      const videoItem = adminVideoToVideoItem(created);
      setVideos((cur) => (cur.some((v) => v.id === created.id) ? cur : [videoItem, ...cur]));

      const step = stepsRef.current[stepIndex];
      if (!step || stepVideoPickFingerprint(step) !== guardFingerprint) return;
      applyVideoPickAtStep(stepIndex, videoItem, guardFingerprint, opts?.slotIndex ?? 0);
      opts?.onSuccess?.();
    } catch {
      const message = "R2 영상 등록에 실패했어요";
      if (opts?.onError) opts.onError(message);
      else setError(message);
    } finally {
      setR2PickBusy(false);
    }
  }

  function handleR2FolderModalPick(item: R2BucketItem) {
    void applyR2BucketItemPick(selected, item, {
      slotIndex: r2PickSlot,
      onError: (message) => setR2FolderPickError(message),
      onSuccess: () => {
        setR2FolderModalOpen(false);
        setR2FolderPickError("");
      },
    });
  }

  function defaultVideoStepTiming(screen: SkinScreenListItem | undefined, video?: VideoItem) {
    if (video?.durationSec && video.durationSec > 0) {
      const repeatCount = resolveDefaultVideoStepRepeatCount({
        screenDefaultDurationSec: screen?.defaultDurationSec,
        videoDurationSec: video.durationSec,
      });
      return { repeatCount, durationSec: computeVideoStepDurationSec(repeatCount, video.durationSec) };
    }
    return {
      repeatCount: 1,
      durationSec: resolveVideoStepDurationSec({
        screenDefaultDurationSec: screen?.defaultDurationSec,
        videoDurationSec: video?.durationSec,
        fallbackSec: 45,
      }),
    };
  }

  function patchRepeatCount(repeatCount: number, video?: VideoItem, durationManual?: boolean): Partial<Step> {
    return timingPatchWhenRepeatChanged({
      repeatCount,
      durationManual,
      videoDurationSec: video?.durationSec,
    });
  }

  function updateGroup(key: string, patch: { groupLabel?: string; groupRepeat?: number }) {
    setSteps((current) =>
      current.map((step) =>
        step.groupKey === key
          ? {
              ...step,
              groupLabel: patch.groupLabel !== undefined ? patch.groupLabel : step.groupLabel,
              groupRepeat: patch.groupRepeat !== undefined ? patch.groupRepeat : step.groupRepeat,
            }
          : step,
      ),
    );
  }

  function move(from: number, to: number) {
    if (from === to) return;
    setSteps((current) => {
      const next = [...current];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
    setSelected(to);
  }

  /** Swap with adjacent step only when both share the same groupKey (incl. both ungrouped). */
  function moveBy(index: number, delta: -1 | 1) {
    const to = index + delta;
    if (to < 0 || to >= steps.length) return;
    if ((steps[index].groupKey ?? null) !== (steps[to].groupKey ?? null)) return;
    move(index, to);
  }

  function defaultScreenForStep(): SkinScreenListItem | undefined {
    return skinScreens.find((s) => s.hasVideoSlot) ?? skinScreens[0];
  }

  function addStep() {
    setSteps((current) => {
      const screen = isHtmlSkin ? defaultScreenForStep() : undefined;
      const firstVideo = videos[0];
      const timing =
        screen?.hasVideoSlot || !isHtmlSkin
          ? defaultVideoStepTiming(screen, firstVideo)
          : {
              repeatCount: 1,
              durationSec: resolveVideoStepDurationSec({ screenDefaultDurationSec: screen?.defaultDurationSec, fallbackSec: 45 }),
            };
      const next = [
        ...current,
        {
          kind: isHtmlSkin ? stepKindFromScreen(screen) : ("exercise" as const),
          label: screen?.title ?? "새 운동",
          subtitle: isHtmlSkin ? null : "운동",
          seconds: timing.durationSec,
          repeatCount: timing.repeatCount,
          videoId: isHtmlSkin ? (screen?.hasVideoSlot ? firstVideo?.id ?? null : null) : firstVideo?.id ?? null,
          screenId: screen?.id ?? null,
          groupKey: null,
          groupLabel: null,
          groupRepeat: null,
        },
      ];
      setSelected(next.length - 1);
      return next;
    });
  }

  function addGroup() {
    const key = newGroupKey();
    setSteps((current) => {
      const next = [
        ...current,
        {
          kind: isHtmlSkin ? stepKindFromScreen(skinScreens.find((s) => s.hasVideoSlot)) : ("exercise" as const),
          label: isHtmlSkin ? (skinScreens.find((s) => s.hasVideoSlot)?.title ?? "새 운동") : "새 운동",
          subtitle: isHtmlSkin ? null : "운동",
          seconds: 45,
          videoId: isHtmlSkin ? (skinScreens.find((s) => s.hasVideoSlot) ? videos[0]?.id ?? null : null) : videos[0]?.id ?? null,
          screenId: isHtmlSkin ? (skinScreens.find((s) => s.hasVideoSlot)?.id ?? skinScreens[0]?.id ?? null) : null,
          groupKey: key,
          groupLabel: "새 그룹",
          groupRepeat: 3,
        },
        {
          kind: isHtmlSkin
            ? stepKindFromScreen(
                skinScreens.find((s) => s.hasNextVideoSlot && !s.hasVideoSlot) ??
                  skinScreens.find((s) => s.hasNextVideoSlot) ??
                  skinScreens.find((s) => s.titleOnly),
              )
            : ("rest" as const),
          label: isHtmlSkin
            ? (skinScreens.find((s) => s.hasNextVideoSlot && !s.hasVideoSlot)?.title ??
              skinScreens.find((s) => s.hasNextVideoSlot)?.title ??
              skinScreens.find((s) => s.titleOnly)?.title ??
              "휴식")
            : "휴식",
          subtitle: null,
          seconds: 15,
          videoId: null,
          screenId: isHtmlSkin
            ? (skinScreens.find((s) => s.hasNextVideoSlot && !s.hasVideoSlot)?.id ??
              skinScreens.find((s) => s.hasNextVideoSlot)?.id ??
              skinScreens.find((s) => s.titleOnly)?.id ??
              null)
            : null,
          groupKey: key,
          groupLabel: "새 그룹",
          groupRepeat: 3,
        },
      ];
      setSelected(next.length - 2);
      return next;
    });
  }

  function duplicateStep(index: number) {
    setSteps((current) => {
      const next = [...current];
      next.splice(index + 1, 0, { ...current[index] });
      setSelected(index + 1);
      return next;
    });
  }

  function removeStep(index: number) {
    setSteps((current) => {
      if (current.length <= 1) return current;
      const next = current.filter((_, stepIndex) => stepIndex !== index);
      setSelected(Math.min(index, next.length - 1));
      return next;
    });
  }

  async function publish() {
    if (!programId || publishing) return;
    setError("");
    setNotice("");

    const publishErrors: string[] = [];
    let firstBadIndex: number | undefined;
    if (isHtmlSkin) {
      const missingScreenIndexes = findMissingScreenStepIndexes(steps, skinScreens);
      if (missingScreenIndexes.length) {
        publishErrors.push(missingScreenStepsMessage(missingScreenIndexes));
        firstBadIndex = missingScreenIndexes[0];
      }
    }
    const missingVideoIndexes = findMissingVideoStepIndexes(steps, { isHtmlSkin, screens: skinScreens });
    if (missingVideoIndexes.length) {
      publishErrors.push(missingVideoStepsMessage(steps, missingVideoIndexes));
      if (firstBadIndex === undefined) firstBadIndex = missingVideoIndexes[0];
    }
    if (isHtmlSkin) {
      // 분할 화면: 모든 칸에 영상이 있어야 발행 (저장은 가능). 서버 발행 검사와 같은 규칙.
      const missingSlots = collectMissingPublishSlotVideos(sharedProgram.items, {
        skinKind: "html",
        screens: builderSlotScreenRefs(skinScreens),
      });
      const slotMessage = missingPublishSlotVideosMessage(missingSlots);
      if (slotMessage) {
        publishErrors.push(slotMessage);
        if (firstBadIndex === undefined) firstBadIndex = missingSlots[0].stepNumber - 1;
      }
    }
    if (publishErrors.length) {
      if (firstBadIndex !== undefined) setSelected(firstBadIndex);
      setError(publishErrors.join(" "));
      return;
    }

    setPublishing(true);
    try {
      if (isDirty) {
        try {
          await persist(steps, name, skinOptions, selectedSkinSlug);
        } catch {
          return;
        }
      }
      const result = await api<Program>(`/admin/v1/programs/${programId}/publish`, { method: "POST" });
      setPublished(result.publishedVersion);
      setStatus(result.status);
      setNeedsRepublish(result.needsRepublish ?? false);
      setUpdatedAt(result.draftUpdatedAt);
      setSavedAt(new Date(result.draftUpdatedAt).toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" }));
      syncSavedDraftBaseline(result);
      setNotice(`v${result.publishedVersion}을 발행했어요`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "발행하지 못했어요");
    } finally {
      setPublishing(false);
    }
  }

  async function deleteProgram() {
    if (!programId) return;
    const label = name.trim() || "이 프로그램";
    if (!window.confirm(`"${label}" 프로그램을 삭제할까요?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/admin/v1/programs/${programId}`, { method: "DELETE" });
      onDeleted?.();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "프로그램을 삭제하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  async function createProgram() {
    setBusy(true);
    setError("");
    try {
      const created = await api<Program>("/admin/v1/programs", {
        method: "POST",
        body: JSON.stringify({
          name: "새 프로그램",
          draft: {
            items: [
              { id: "guide-1", type: "guide", durationSec: 10, label: "시작 카운트다운", text: "카운트다운" },
              { id: "ex-1", type: "exercise", durationSec: 45, label: "새 운동", videoId: videos[0]?.id },
            ],
            skin: { id: selectedSkinSlug || "neon-arcade", options: skinOptions },
          },
        }),
      });
      window.history.replaceState(null, "", `/programs?id=${created.id}`);
      remember(created);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "프로그램을 만들지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  async function probeBuilderYouTubeDuration(url: string) {
    if (!isYouTubeUrl(url)) return;
    const gen = ++videoUrlDurationGen.current;
    setVideoUrlDurationBusy(true);
    try {
      const sec = await fetchYouTubeDurationSec(url);
      if (gen !== videoUrlDurationGen.current) return;
      if (sec && sec > 0) {
        setVideoForm((prev) => (prev.url.trim() === url.trim() ? { ...prev, durationSec: sec } : prev));
      }
    } catch {
      /* manual */
    } finally {
      if (gen === videoUrlDurationGen.current) setVideoUrlDurationBusy(false);
    }
  }

  async function registerVideo() {
    try {
      const url = videoForm.url.trim();
      if (!url) throw new Error("URL이 필요해요");
      if (isYouTubeUrl(url) && (!videoForm.durationSec || videoForm.durationSec < 1)) {
        throw new Error("YouTube 영상 길이(초)를 확인하거나 입력해 주세요");
      }
      const thumbnailUrl = resolveExternalVideoThumbnail(url, videoForm.thumbnailUrl || url);
      const created = await api<VideoItem>("/admin/v1/videos", {
        method: "POST",
        body: JSON.stringify({
          name: videoForm.name || "새 영상",
          url,
          durationSec: Number(videoForm.durationSec) || 10,
          thumbnailUrl,
          width: 1920,
          height: 1080,
        }),
      });
      setVideos((current) => [created, ...current]);
      setVideoForm({ name: "", url: "", durationSec: 10, thumbnailUrl: "" });
      setNotice(`영상 ${created.name}을 등록했어요`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "영상을 등록하지 못했어요");
    }
  }

  async function openVersions() {
    if (!programId) return;
    setVersionsOpen((open) => !open);
    if (versionsOpen) return;
    try {
      const data = await api<{ items: VersionItem[] }>(`/admin/v1/programs/${programId}/versions`);
      setVersions(data.items);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "버전을 불러오지 못했어요");
    }
  }

  const current = steps[selected];
  const currentScreen = useMemo(
    () => (current?.screenId ? skinScreens.find((s) => s.id === current.screenId) : undefined),
    [current?.screenId, skinScreens],
  );
  const currentScreenMissing = isHtmlSkin && !!current && stepScreenMissing(current, skinScreens);
  const currentVideoMissing = isHtmlSkin && !!current && stepVideoMissing(current, skinScreens);
  const currentSlots = isHtmlSkin ? screenVideoSlots(currentScreen) : [];
  const currentSlotTimings = current && currentSlots.length >= 2 ? resolveStepSlotTimings(current, currentScreen, videos) : null;
  const showExerciseVideo = isHtmlSkin ? !!currentScreen?.hasVideoSlot : current?.kind === "exercise";
  const pickedVideo = current?.videoId ? videos.find((video) => video.id === current.videoId) : undefined;
  const useRepeatCountInput =
    !!current && stepUsesVideoRepeat(current, { isHtmlSkin, screen: currentScreen, video: pickedVideo });
  const displayRepeatCount =
    useRepeatCountInput && pickedVideo
      ? inferVideoStepRepeatCount({
          repeatCount: current.repeatCount,
          durationSec: current.seconds,
          videoDurationSec: pickedVideo.durationSec,
        })
      : null;
  function onSecondsTyped(index: number, text: string, hasVideoLen: boolean) {
    setSecondsDraft({ index, text });
    const parsed = parseStepSecondsInput(text);
    if (parsed == null) return;
    update(index, hasVideoLen ? timingPatchWhenSecondsTyped(parsed) : { seconds: parsed });
  }

  function resetSecondsToVideoLength(index: number, video: VideoItem) {
    const step = stepsRef.current[index];
    if (!step || !(video.durationSec > 0)) return;
    setSecondsDraft(null);
    update(
      index,
      timingPatchResetToVideoLength({
        repeatCount: step.repeatCount,
        durationSec: step.seconds,
        videoDurationSec: video.durationSec,
      }),
    );
  }

  /** 분할 화면 슬롯 하나의 반복 횟수 + 재생 시간(초) (1분할 영상 단계와 같은 규칙) */
  function renderSlotTiming(slot: HtmlSkinVideoSlot) {
    if (!current) return null;
    const timing = currentSlotTimings?.[slot.index];
    if (!timing) return null;
    const id = slotVideoIdOf(current, slot.index);
    const video = id ? videos.find((v) => v.id === id) : undefined;
    const hasVideoLen = !!video && video.durationSec > 0;
    return (
      <div data-testid={`builder-slot-timing-${slot.index}`} style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6, width: "100%" }}>
        {hasVideoLen ? (
          <>
            <span className="label">{slot.label} 반복 횟수</span>
            <div className="stepper">
              <button type="button" aria-label={`${slot.label} 반복 줄이기`} onClick={() => patchSlotTiming(slot.index, "repeat", timing.repeatCount - 1)}>
                <Minus className="i" aria-hidden />
              </button>
              <input
                className="input"
                type="number"
                min={1}
                max={99}
                step={1}
                aria-label={`${slot.label} 반복 횟수`}
                data-testid={`builder-slot-repeat-${slot.index}`}
                style={{ width: 56, textAlign: "center" }}
                value={timing.repeatCount}
                onChange={(event) => {
                  const raw = Number(event.target.value);
                  if (Number.isFinite(raw) && raw >= 1) patchSlotTiming(slot.index, "repeat", raw);
                }}
              />
              <button type="button" aria-label={`${slot.label} 반복 늘리기`} onClick={() => patchSlotTiming(slot.index, "repeat", timing.repeatCount + 1)}>
                <Plus className="i" aria-hidden />
              </button>
            </div>
            <small>
              {timing.durationManual
                ? `직접 입력 ${timing.durationSec}초 (영상 ${video!.durationSec}초 × ${timing.repeatCount}회 = ${computeVideoStepDurationSec(timing.repeatCount, video!.durationSec)}초)`
                : `영상 ${video!.durationSec}초 × ${timing.repeatCount}회 = ${timing.durationSec}초`}
            </small>
          </>
        ) : (
          <small>영상 길이를 알 수 없어요 · 재생 시간을 직접 입력해 주세요</small>
        )}
        <span className="label">{slot.label} 재생 시간(초)</span>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={3600}
            step={1}
            aria-label={`${slot.label} 재생 시간(초)`}
            data-testid={`builder-slot-seconds-${slot.index}`}
            style={{ width: 88, textAlign: "center" }}
            value={timing.durationSec}
            onChange={(event) => {
              const raw = Number(event.target.value);
              if (Number.isFinite(raw) && raw >= 1) patchSlotTiming(slot.index, "seconds", Math.floor(raw));
            }}
          />
          <span>초</span>
          {hasVideoLen ? (
            <button type="button" className="btn btn-secondary btn-sm" disabled={!timing.durationManual} onClick={() => patchSlotTiming(slot.index, "reset")}>
              영상 길이로 되돌리기
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  function renderSecondsInput(video?: VideoItem) {
    if (!current) return null;
    const hasVideoLen = !!video && video.durationSec > 0;
    const value = secondsDraft?.index === selected ? secondsDraft.text : String(current.seconds);
    return (
      <div className="field" style={{ marginTop: 8 }}>
        <span className="label">재생 시간(초)</span>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            className="input"
            type="number"
            inputMode="numeric"
            min={1}
            max={3600}
            step={1}
            aria-label="재생 시간(초)"
            style={{ width: 88, textAlign: "center" }}
            value={value}
            onChange={(event) => onSecondsTyped(selected, event.target.value, hasVideoLen)}
            onBlur={() => setSecondsDraft(null)}
          />
          <span>초</span>
          {hasVideoLen ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!current.durationManual}
              onClick={() => resetSecondsToVideoLength(selected, video!)}
            >
              영상 길이로 되돌리기
            </button>
          ) : null}
        </div>
        {hasVideoLen && current.durationManual ? (
          <small>
            직접 입력한 시간이에요. 영상({video!.durationSec}초)보다 길면 영상을 반복 재생하고, 짧으면 중간에 다음 단계로 넘어가요
          </small>
        ) : null}
      </div>
    );
  }

  const sharedProgram = useMemo(() => {
    const program = toSharedProgram({
      id: programId,
      name,
      status,
      updatedAt: updatedAt || new Date().toISOString(),
      publishedVersion: published,
      steps,
      skinSlug: selectedSkinSlug,
      skinKind: selectedSkin?.kind === "html" || selectedSkin?.kind === "tokens" ? selectedSkin.kind : undefined,
      isHtmlSkin,
      screens: skinScreens,
      videos,
    });
    program.skin.options = skinOptions;
    const currentSkin = skins.find((s) => s.slug === selectedSkinSlug);
    if (currentSkin?.tokens) {
      (program.skin as { tokens?: Record<string, unknown> }).tokens = currentSkin.tokens;
    }
    return program;
  }, [programId, name, status, updatedAt, published, steps, skinOptions, selectedSkinSlug, skins, selectedSkin, isHtmlSkin, skinScreens, videos]);
  const videoMap = useMemo(() => Object.fromEntries(videos.map((video) => [video.id, video])), [videos]);
  const playItems = useMemo(() => expand(sharedProgram, videoMap), [sharedProgram, videoMap]);
  const total = playTotalSec(playItems);
  const exercise = playItems.filter((item) => item.type === "exercise").reduce((sum, item) => sum + item.durationSec, 0);
  const rest = playItems.filter((item) => item.type === "rest").reduce((sum, item) => sum + item.durationSec, 0);
  const selectedPlayIndex = playItems.findIndex((item) => item.stepId === `step-${selected}`);
  const selectedStepDuration = playItems[selectedPlayIndex]?.durationSec ?? current?.seconds ?? 0;
  const stepProgressSec =
    stepRemainMs != null
      ? Math.max(0, selectedStepDuration - stepRemainMs / 1000)
      : selectedStepDuration / 2;
  const playElapsed =
    selectedPlayIndex < 0
      ? 0
      : playItems.slice(0, selectedPlayIndex).reduce((sum, item) => sum + item.durationSec, 0) + stepProgressSec;
  const blocks = useMemo(() => blocksOf(steps), [steps]);
  const groups = useMemo(() => {
    if (!total) return [] as Array<{ left: number; width: number; label: string }>;
    const result: Array<{ left: number; width: number; label: string }> = [];
    let cursor = 0;
    let index = 0;
    while (index < steps.length) {
      const step = steps[index];
      if (!step.groupKey) {
        cursor += step.seconds;
        index += 1;
        continue;
      }
      const key = step.groupKey;
      const start = cursor;
      let oneLoop = 0;
      const label = step.groupLabel ?? "그룹";
      const repeat = Math.max(2, step.groupRepeat ?? 2);
      while (index < steps.length && steps[index].groupKey === key) {
        oneLoop += steps[index].seconds;
        index += 1;
      }
      const span = oneLoop * repeat;
      cursor += span;
      result.push({
        left: (start / total) * 100,
        width: (span / total) * 100,
        label: `${label.replace(/\s*·.*$/, "")} ×${repeat}`,
      });
    }
    return result;
  }, [steps, total]);
  const ticks = useMemo(() => ticksFor(total), [total]);
  const playhead = total ? (playElapsed / total) * 100 : 0;
  const preview = FRAME_SRC[frame];
  const showRepublishBadge = needsRepublish || (published != null && status === "draft");

  useEffect(() => {
    if (isHtmlSkin || !skinFrameOk || !previewRef.current?.contentWindow) return;
    previewRef.current.contentWindow.postMessage(
      {
        type: "mvn:program",
        program: { ...sharedProgram, playItems, videos: videoMap },
      },
      "*",
    );
  }, [sharedProgram, playItems, skinFrameOk, videoMap, isHtmlSkin]);

  const htmlPreview = useMemo(() => {
    if (!isHtmlSkin || !current) return null;
    let nextLabel = "";
    let nextVideoUrl: string | null = null;
    let nextSlotVideoUrls: Array<string | null> | undefined;
    let afterRest = false;
    // 분할 화면 단계의 슬롯별 영상 url ([0] = videoId). 단일 슬롯 화면이면 undefined
    const slotUrlsOf = (s: Step): Array<string | null> | undefined => {
      const screen = s.screenId ? skinScreens.find((item) => item.id === s.screenId) : undefined;
      const slots = screenVideoSlots(screen);
      if (slots.length < 2) return undefined;
      const count = Math.max(...slots.map((slot) => slot.index)) + 1;
      return Array.from({ length: count }, (_, slot) => {
        const id = slot === 0 ? s.videoId : s.slotVideoIds?.[slot];
        return id ? videoMap[id]?.url ?? null : null;
      });
    };
    for (let i = selected + 1; i < steps.length; i += 1) {
      const s = steps[i];
      if (s.kind === "rest") {
        afterRest = true;
        continue;
      }
      if (s.kind === "exercise") {
        nextLabel = s.label;
        nextVideoUrl = s.videoId ? videoMap[s.videoId]?.url ?? null : null;
        nextSlotVideoUrls = slotUrlsOf(s);
        break;
      }
    }
    const slotVideoUrls = slotUrlsOf(current);
    // 분할 화면 세트 진행: 미리보기는 1세트(첫 칸) 기준
    const previewScreen = current.screenId ? skinScreens.find((item) => item.id === current.screenId) : undefined;
    const previewSlotTimings = resolveStepSlotTimings(current, previewScreen, videos);
    const firstSlotSec = previewSlotTimings?.[0]?.durationSec;
    const tokens: HtmlSkinTokenMap = {
      label: current.label,
      remainingSec: firstSlotSec ?? current.seconds,
      totalSec: firstSlotSec ?? current.seconds,
      "next.label": nextLabel,
      "next.afterRest": afterRest,
      round: 1,
      roundTotal: 1,
      stepIndex: selected + 1,
      stepTotal: steps.length,
      set: 1,
      setTotal: previewSlotTimings?.length ?? 1,
      "program.name": name,
      logoUrl: String(skinOptions.logoUrl ?? ""),
      pointColor: skinOptions.pointColor ?? "#C8F31D",
    };
    const videoUrl = current.videoId ? videoMap[current.videoId]?.url ?? null : null;
    const baseHref = typeof window !== "undefined" ? `${window.location.origin}/` : "/";
    const srcdoc = buildHtmlSkinStepPreviewDocument({
      screens: skinScreens,
      screenId: current.screenId ?? undefined,
      tokens,
      videoUrl,
      nextVideoUrl,
      slotVideoUrls,
      nextSlotVideoUrls,
      baseHref,
    });
    const key = `${selected}:${current.screenId ?? ""}:${videoUrl ?? ""}:${nextVideoUrl ?? ""}:${(slotVideoUrls ?? []).join(",")}:${(nextSlotVideoUrls ?? []).join(",")}`;
    const sandbox =
      (videoUrl && parseYouTubeVideoId(videoUrl)) || (nextVideoUrl && parseYouTubeVideoId(nextVideoUrl))
        ? "allow-scripts allow-same-origin"
        : "";
    return { srcdoc, key, sandbox };
  }, [isHtmlSkin, current, selected, steps, videoMap, name, skinOptions, skinScreens, videos]);

  useEffect(() => {
    if (!isHtmlSkin || !htmlPreview) return;
    const wrap = htmlPreviewWrapRef.current;
    const iframe = htmlPreviewIframeRef.current;
    if (!wrap || !iframe) return;

    const relayout = () => {
      const width = wrap.clientWidth;
      if (!width) return;
      const scale = width / 1920;
      iframe.style.transform = `scale(${scale})`;
      wrap.style.height = `${1080 * scale}px`;
    };

    relayout();
    const observer = new ResizeObserver(relayout);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [isHtmlSkin, htmlPreview]);

  if (loading) {
    return <p className="subtle" style={{ padding: 24 }}>프로그램을 불러오는 중이에요</p>;
  }

  if (empty) {
    return (
      <div className="page-head" style={{ padding: 24 }}>
        <div>
          <h1 className="t-title">프로그램</h1>
          <p>아직 만든 프로그램이 없어요. 첫 초안을 만들면 TV 단계 편집기를 바로 쓸 수 있어요.</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void createProgram()}>
          <Plus className="i" aria-hidden />
          새 프로그램
        </button>
        {error ? <p className="form-error">{error}</p> : null}
      </div>
    );
  }

  function renderStepRow(step: Step, index: number) {
    const screenMissing = isHtmlSkin && stepScreenMissing(step, skinScreens);
    const videoMissing =
      isHtmlSkin && (stepVideoMissing(step, skinScreens) || stepMissingSlotLabels(step, skinScreens).length > 0);
    const sameGroup = (a: number, b: number) =>
      a >= 0 && b >= 0 && a < steps.length && b < steps.length && (steps[a].groupKey ?? null) === (steps[b].groupKey ?? null);
    const canUp = sameGroup(index, index - 1);
    const canDown = sameGroup(index, index + 1);
    return (
      <div
        key={`${step.label}-${index}`}
        className={["step", index === selected ? "sel" : "", step.kind === "rest" ? "rest" : ""].filter(Boolean).join(" ")}
        role="button"
        tabIndex={0}
        aria-label={step.label}
        draggable
        onDragStart={() => {
          dragFrom.current = index;
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={() => {
          if (dragFrom.current != null) move(dragFrom.current, index);
          dragFrom.current = null;
        }}
        onClick={() => selectPreviewStep(index)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectPreviewStep(index);
          }
        }}
      >
        <GripVertical className="i grip" aria-hidden />
        <span className="n">{index + 1}</span>
        <span
          className={`ty ${step.kind === "countdown" ? "ty-c" : step.kind === "rest" ? "ty-r" : "ty-e"}`}
          style={thumbFor(step) && step.kind === "exercise" && THUMB[step.label] ? { background: "#fff", border: "1px solid var(--gray-100)" } : undefined}
        >
          {THUMB[step.label] && step.kind === "exercise" ? (
            <img src={THUMB[step.label]} alt="" />
          ) : step.kind === "rest" ? (
            <Coffee className="i i-sm" aria-hidden />
          ) : step.kind === "countdown" ? (
            <Timer className="i i-sm" aria-hidden />
          ) : (
            <Play className="i i-sm" aria-hidden />
          )}
        </span>
        <div className="nm">
          <b>{step.label}</b>
          {screenMissing ? (
            <small style={{ color: "var(--danger, #b91c1c)", display: "block" }}>화면 없음</small>
          ) : videoMissing ? (
            <small style={{ color: "var(--danger, #b91c1c)", display: "block" }}>영상 없음</small>
          ) : step.subtitle ? (
            <small>{step.subtitle}</small>
          ) : null}
        </div>
        <span className="dur">{clock(step.seconds)}</span>
        <div className="ord">
          <button
            type="button"
            className="ord-btn"
            aria-label="위로"
            title="위로"
            disabled={!canUp}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              moveBy(index, -1);
            }}
          >
            ▲
          </button>
          <button
            type="button"
            className="ord-btn"
            aria-label="아래로"
            title="아래로"
            disabled={!canDown}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              moveBy(index, 1);
            }}
          >
            ▼
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <header className="editbar">
        <a
          className="icon-btn"
          href="/"
          aria-label="대시보드"
          onClick={(event) => {
            if (!confirmIfDirty()) event.preventDefault();
          }}
        >
          <ArrowLeft className="i" aria-hidden />
        </a>
        <div className="crumbs">
          <span>프로그램</span>
          <ChevronRight className="i" aria-hidden />
        </div>
        <input
          className="title"
          value={name}
          onFocus={(event) => {
            if (nameDefaultUntouched.current && name === "새 프로그램") {
              event.currentTarget.select();
            }
          }}
          onChange={(event) => {
            nameDefaultUntouched.current = false;
            setName(event.target.value);
          }}
          aria-label="프로그램 이름"
          style={{ border: 0, background: "transparent", width: 180 }}
        />
        <span className="badge badge-warn">
          <span className="dot" />
          {status === "published" ? "게시됨" : "초안"}
        </span>
        {showRepublishBadge ? <span className="badge badge-outline" style={{ color: "var(--danger, #b91c1c)" }}>재게시 필요</span> : null}
        <span className={`saved${isDirty ? " text-warn" : ""}`} data-testid="builder-save-status">
          <CheckCheck className="i i-sm" aria-hidden />
          {saving
            ? "저장 중…"
            : isDirty
              ? "저장 안 됨"
              : savedAt
                ? `저장됨 · ${savedAt}`
                : loading
                  ? "불러오는 중"
                  : "—"}
        </span>
        <div className="row" style={{ marginLeft: "auto" }}>
          <span className="t-sm subtle" style={{ marginRight: 4 }}>
            {published ? `발행본 v${published}` : "아직 발행 전이에요"}
          </span>
          <button type="button" className="icon-btn" aria-label="버전 기록" onClick={() => void openVersions()}>
            <History className="i" aria-hidden />
          </button>
          <span className="vsep" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNotice("TV 미리보기 전송 API가 아직 없어요")}>
            <Cast className="i" aria-hidden />
            TV로 미리보기
          </button>
          <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => void deleteProgram()}>
            <Trash2 className="i" aria-hidden />
            삭제
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-testid="builder-save"
            disabled={saving || busy || !isDirty}
            onClick={() => void saveDraft()}
          >
            <Save className="i" aria-hidden />
            {saving ? "저장 중…" : "저장"}
          </button>
          <button
            type="button"
            className="btn btn-accent btn-sm"
            disabled={publishing || busy || saving}
            onClick={() => void publish()}
          >
            <Send className="i" aria-hidden />
            {publishing ? "발행 중…" : published != null ? "재발행" : "발행하기"}
          </button>
        </div>
      </header>
      {error ? (
        <p className="form-error" style={{ margin: "8px 16px 0" }}>
          {error}
          {saveConflict ? (
            <>
              {" "}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.location.reload()}>
                새로고침
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {notice ? (
        <p className="pair-box" style={{ margin: "8px 16px 0" }}>
          {notice}
        </p>
      ) : null}
      {versionsOpen ? (
        <div className="pair-box" style={{ margin: "8px 16px 0", maxHeight: 160, overflow: "auto", display: "block" }}>
          <b style={{ display: "block", marginBottom: 8 }}>발행 버전</b>
          {versions.length === 0 ? (
            <span className="subtle">아직 발행한 버전이 없어요</span>
          ) : (
            versions.map((version) => (
              <div key={version.id} className="row" style={{ justifyContent: "space-between", padding: "4px 0" }}>
                <span>
                  v{version.version} · {version.name}
                </span>
                <span className="subtle">
                  {version.stepCount}단계 · {selectedSkinSlug} ·{" "}
                  {new Date(version.publishedAt).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </span>
              </div>
            ))
          )}
        </div>
      ) : null}
      {!AUDIO_CUSTOM_ENABLED ? null : (
        <section className="program-settings" data-testid="builder-program-settings" aria-label="프로그램 설정">
          <div className="program-settings-head">
            <h2>프로그램 설정</h2>
            <small>프로그램 전체에 적용돼요</small>
          </div>
          {!isCloudDataMode() ? (
          <div className="insp-body">
                  <div className="field">
                    <span className="label">배경음악</span>
                    <select
                      className="input"
                      value={skinOptions.musicId ?? ""}
                      onChange={(event) =>
                        setSkinOptions((prev) => ({
                          ...prev,
                          musicId: event.target.value || undefined,
                        }))
                      }
                    >
                      <option value="">기본 음악</option>
                      {audioItems
                        .filter((item) => item.kind === "music")
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                    </select>
                    <small data-testid="builder-music-default-hint">설정하지 않으면 기본 음악이 재생돼요</small>
                  </div>
                  <div className="field">
                    <span className="label">음성 팩</span>
                    <select
                      className="input"
                      value={skinOptions.voicePackId ?? ""}
                      onChange={(event) =>
                        setSkinOptions((prev) => ({
                          ...prev,
                          voicePackId: event.target.value || undefined,
                        }))
                      }
                    >
                      <option value="">기본 음성 팩</option>
                      {voicePacks.map((pack) => (
                        <option key={pack.id} value={pack.id}>
                          {pack.name}
                          {pack.isDefault ? " (기본)" : ""}
                        </option>
                      ))}
                    </select>
                    <small>게시에 url이 스냅샷에 풀립니다</small>
                    <small data-testid="builder-voice-default-hint" style={{ display: "block" }}>
                      설정하지 않으면 기본 카운트다운 음성(5·4·3·2·1)이 나와요
                    </small>
                  </div>
                </div>
              ) : (
                <BuilderAudioCloud
                  musicId={skinOptions.musicId}
                  voicePackId={skinOptions.voicePackId}
                  onChange={(next) =>
                    setSkinOptions((prev) => {
                      const copy = { ...prev };
                      if (next.musicId !== undefined) {
                        if (next.musicId) copy.musicId = next.musicId;
                        else delete copy.musicId;
                      }
                      if (next.voicePackId !== undefined) {
                        if (next.voicePackId) copy.voicePackId = next.voicePackId;
                        else delete copy.voicePackId;
                      }
                      return copy;
                    })
                  }
                />
              )}
        </section>
      )}
      <div className="builder">
        <section className="steps">
          <div className="panel-head">
            <div>
              <h2>단계</h2>
              <small>
                {steps.length}단계 · 총 {clock(total)} · 운동 {clock(exercise)} / 휴식 {clock(rest)}
              </small>
            </div>
          </div>
          <div className="step-scroll">
            {blocks.map((block) => {
              if (block.type === "single") return renderStepRow(block.step, block.index);
              const closed = collapsed[block.key];
              return (
                <div key={block.key} className={closed ? "group collapsed" : "group"}>
                  <div
                    className="group-head"
                    role="button"
                    tabIndex={0}
                    onClick={() => setCollapsed((current) => ({ ...current, [block.key]: !current[block.key] }))}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setCollapsed((current) => ({ ...current, [block.key]: !current[block.key] }));
                      }
                    }}
                  >
                    {closed ? <ChevronRight className="i i-sm" aria-hidden /> : <ChevronDown className="i i-sm" aria-hidden />}
                    {block.label}
                    <span className="rep">
                      <Repeat2 className="i i-sm" style={{ width: 11, height: 11 }} aria-hidden />
                      {block.repeat}
                    </span>
                    {closed ? <span className="subtle" style={{ fontWeight: 500 }}>{block.indices.length}단계</span> : null}
                    <span className="t">{clock(block.seconds * Math.max(1, block.repeat))}</span>
                  </div>
                  {closed ? null : block.indices.map((index) => renderStepRow(steps[index], index))}
                </div>
              );
            })}
          </div>
          <div className="add-row">
            <button type="button" className="btn btn-sm btn-dashed" onClick={addStep}>
              <Plus className="i" aria-hidden />
              단계 추가
            </button>
            <button type="button" className="btn btn-sm btn-dashed" onClick={addGroup}>
              <Repeat2 className="i" aria-hidden />
              반복 그룹
            </button>
          </div>
        </section>

        <section className="stage">
          <div className="stage-bar">
            <span className="lbl">
              <Tv className="i i-sm" aria-hidden />
              TV 미리보기 · 1920×1080
            </span>
            {!isHtmlSkin && !skinFrameOk ? (
            <div className="seg-dark" style={{ marginLeft: "auto" }}>
              {(
                [
                  ["exercise", "운동"],
                  ["next", "NEXT 예고"],
                  ["rest", "휴식"],
                ] as const
              ).map(([id, label]) => (
                <span
                  key={id}
                  role="button"
                  tabIndex={0}
                  className={frame === id ? "on" : undefined}
                  onClick={() => setFrame(id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setFrame(id);
                    }
                  }}
                >
                  {label}
                </span>
              ))}
            </div>
            ) : null}
            <select
              className="sel-dark"
              value={selectedSkinSlug}
              onChange={(e) => setSelectedSkinSlug(e.target.value)}
              style={{
                marginLeft: !isHtmlSkin && !skinFrameOk ? undefined : "auto",
                background: "var(--gray-800)",
                border: "1px solid var(--gray-600)",
                borderRadius: 6,
                padding: "4px 8px",
                color: "#fff",
                fontSize: 13,
              }}
            >
              {skins
                .filter((s) => s.isActive || s.slug === selectedSkinSlug)
                .map((s) => (
                  <option key={s.id} value={s.slug}>
                    {s.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="tv-wrap" style={{ alignItems: "center" }}>
            <div className="tv">
              {isHtmlSkin && htmlPreview ? (
                <div
                  ref={htmlPreviewWrapRef}
                  style={{
                    position: "relative",
                    width: "100%",
                    aspectRatio: "16 / 9",
                    overflow: "hidden",
                    borderRadius: 5,
                    background: "#000",
                  }}
                >
                  <iframe
                    key={htmlPreview.key}
                    ref={htmlPreviewIframeRef}
                    title="HTML 스킨 미리보기"
                    sandbox={htmlPreview.sandbox || undefined}
                    srcDoc={htmlPreview.srcdoc}
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      width: 1920,
                      height: 1080,
                      border: 0,
                      background: "#000",
                      transformOrigin: "top left",
                      display: "block",
                    }}
                  />
                </div>
              ) : skinFrameOk ? (
                <iframe
                  ref={previewRef}
                  title="네온 아케이드 미리보기"
                  src="/skins/neon-arcade/index.html"
                  style={{ width: "100%", aspectRatio: "16 / 9", border: 0, borderRadius: 5, background: "#000", display: "block" }}
                  onLoad={() => {
                    previewRef.current?.contentWindow?.postMessage(
                      { type: "mvn:program", program: { ...sharedProgram, playItems, videos: videoMap } },
                      "*",
                    );
                  }}
                />
              ) : (
                <>
                  <img src={preview.src} alt={preview.alt} />
                  <span className="tv-tag">
                    <Eye className="i i-sm" aria-hidden />
                    {skinFrameOk === false ? "스킨 파일 없음 · 내장 미리보기" : preview.tag}
                  </span>
                </>
              )}
            </div>
            <div className="transport" style={{ width: "100%", maxWidth: 760, marginTop: 16, padding: 0 }}>
              <span className="ttime">
                <b>{clock(Math.floor(playElapsed))}</b> / {clock(total)}
              </span>
              <button
                type="button"
                className="tbtn"
                aria-label="이전 단계"
                onClick={() => selectPreviewStep(selected - 1)}
              >
                <SkipBack className="i" aria-hidden />
              </button>
              <button
                type="button"
                className="tbtn play"
                aria-label={previewPlaying ? "일시정지" : "재생 미리보기"}
                onClick={() => togglePreviewPlayback()}
              >
                {previewPlaying ? <Pause className="i" aria-hidden /> : <Play className="i" aria-hidden />}
              </button>
              <button
                type="button"
                className="tbtn"
                aria-label="다음 단계"
                onClick={() => selectPreviewStep(selected + 1)}
              >
                <SkipForward className="i" aria-hidden />
              </button>
              <span className="ttime" style={{ textAlign: "right" }}>
                단계 {steps.length ? selected + 1 : 0}
                {stepRemainMs != null ? ` · 남음 ${clock(Math.ceil(stepRemainMs / 1000))}` : ""}
                {current?.groupRepeat ? ` · 1/${current.groupRepeat}세트` : ""}
              </span>
            </div>
          </div>
          <div className="timeline">
            <div className="tl-head">
              <span>타임라인 · {clock(total)}</span>
              <div className="legend">
                <span>
                  <i style={{ background: "#5D6661" }} />
                  카운트다운
                </span>
                <span>
                  <i style={{ background: "#D7DCD8" }} />
                  운동
                </span>
                <span>
                  <i style={{ background: "var(--sofa-500)" }} />
                  휴식
                </span>
                <span>
                  <i style={{ background: "var(--volt-500)" }} />
                  선택
                </span>
              </div>
            </div>
            <div className="tl">
              <div className="tl-groups">
                {groups.map((group) => (
                  <span key={`${group.label}-${group.left}`} style={{ left: `${group.left}%`, width: `${group.width}%` }}>
                    {group.label}
                  </span>
                ))}
              </div>
              <div className="tl-track">
                {playItems.map((item) => {
                  const stepIndex = Number(item.stepId.replace("step-", ""));
                  const selectedSeg = stepIndex === selected;
                  return (
                    <i
                      key={`${item.stepId}-${item.index}`}
                      className={selectedSeg ? "seg-e sel" : item.type === "guide" ? "seg-c" : item.type === "rest" ? "seg-r" : "seg-e"}
                      style={{ flex: Math.max(item.durationSec, 1), cursor: "pointer" }}
                      onClick={() => {
                        if (Number.isFinite(stepIndex)) selectPreviewStep(stepIndex);
                      }}
                    />
                  );
                })}
              </div>
              {total ? <span className="playhead" style={{ left: `${playhead}%` }} /> : null}
            </div>
            <div className="ticks">
              {ticks.map((tick) => (
                <span key={tick}>{tick}</span>
              ))}
            </div>
          </div>
        </section>

        <aside className="insp">
          <div className="panel-head">
            <div>
              <h2>단계 설정</h2>
              <small>
                {steps.length ? `${selected + 1} / ${steps.length}` : "0 / 0"}
                {current?.groupLabel ? ` · ${current.groupLabel}` : ""}
              </small>
            </div>
          </div>
          {current ? (
            <>
              <div className="insp-body">
                {isHtmlSkin ? (
                  <div className="field">
                    <span className="label">
                      화면
                      {currentScreenMissing ? (
                        <span className="badge badge-outline" style={{ marginLeft: 8, color: "var(--danger, #b91c1c)" }}>
                          화면 없음
                        </span>
                      ) : null}
                    </span>
                    <select
                      className="input"
                      value={current.screenId ?? ""}
                      onChange={(event) => {
                        const screen = skinScreens.find((s) => s.id === event.target.value);
                        const patch: Partial<Step> = {
                          screenId: event.target.value || null,
                          kind: stepKindFromScreen(screen),
                          label: screen?.title ?? current.label,
                        };
                        if (!screen?.hasVideoSlot) {
                          patch.videoId = null;
                          patch.slotVideoIds = undefined;
                        }
                        if (screen) {
                          const video = current.videoId ? videos.find((item) => item.id === current.videoId) : undefined;
                          const timing = timingForScreenChange(current, screen, "user_picked_screen", video);
                          patch.seconds = timing.durationSec;
                          patch.repeatCount = timing.repeatCount;
                          patch.durationUserEdited = false;
                          patch.durationManual = false;
                        }
                        update(selected, patch);
                      }}
                    >
                      <option value="">화면 선택</option>
                      {currentScreenMissing && current.screenId ? (
                        <option value={current.screenId}>화면 없음 (삭제됨)</option>
                      ) : null}
                      {skinScreens.map((screen) => (
                        <option key={screen.id} value={screen.id}>
                          {screen.title}
                          {screen.hasVideoSlot ? " · 영상" : screen.hasNextVideoSlot ? " · 다음 영상" : screen.titleOnly ? " · 타이틀" : ""}
                        </option>
                      ))}
                    </select>
                    {currentScreen?.hasNextVideoSlot ? (
                      <small>다음 영상은 이후 운동 스텝 영상을 플레이어가 자동 사용해요</small>
                    ) : null}
                  </div>
                ) : (
                  <div className="field">
                    <span className="label">단계 유형</span>
                    <div className="seg seg-full">
                      {(
                        [
                          ["countdown", "카운트다운"],
                          ["exercise", "운동"],
                          ["rest", "휴식"],
                        ] as const
                      ).map(([kind, label]) => (
                        <button key={kind} type="button" className={current.kind === kind ? "on" : undefined} onClick={() => update(selected, { kind })}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {showExerciseVideo ? (
                  <div className="field">
                    <span className="label" data-testid={currentSlots.length >= 2 ? "builder-slot-label-0" : undefined}>
                      운동 영상{currentSlots.length >= 2 ? ` · ${currentSlots[0]?.label ?? "01"}` : ""}
                      {currentVideoMissing ? (
                        <span className="badge badge-outline" style={{ marginLeft: 8, color: "var(--danger, #b91c1c)" }}>
                          영상 없음
                        </span>
                      ) : null}
                    </span>
                    <div className="media" data-testid="builder-selected-video">
                      {(() => {
                        const picked = videos.find((video) => video.id === current.videoId);
                        return (
                          <>
                            <span className="thumb" data-testid="builder-selected-video-thumb">
                              {picked ? (
                                <VideoCardThumb key={picked.id} video={picked} />
                              ) : (
                                <div
                                  data-testid="video-thumb-placeholder"
                                  style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", background: "#f3f4f6" }}
                                >
                                  <Video className="i" aria-hidden style={{ color: "#9ca3af" }} />
                                </div>
                              )}
                            </span>
                            <div className="grow" style={{ minWidth: 0, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
                              <b
                                data-testid="builder-selected-video-name"
                                title={picked ? picked.name : undefined}
                                style={{
                                  maxWidth: "100%",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                  color: picked ? undefined : "var(--muted, #6b7280)",
                                  fontWeight: picked ? 600 : 400,
                                }}
                              >
                                {picked ? picked.name : "선택된 영상 없음"}
                              </b>
                              {isCloudDataMode() ? (
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  disabled={r2PickBusy}
                                  onClick={() => {
                                    setR2PickSlot(0);
                                    setR2FolderPickError("");
                                    setR2FolderModalOpen(true);
                                  }}
                                >
                                  {picked ? "영상 바꾸기" : "R2 폴더에서 찾아보기"}
                                </button>
                              ) : null}
                        <R2FolderPickerModal
                          open={r2FolderModalOpen}
                          folderPrefix={r2FolderPrefix}
                          onFolderPrefixChange={setR2FolderPrefix}
                          onClose={() => {
                            if (!r2PickBusy) {
                              setR2FolderModalOpen(false);
                              setR2FolderPickError("");
                            }
                          }}
                          publicBaseConfigured={r2PublicBaseConfigured}
                          videos={videos}
                          pickBusy={r2PickBusy}
                          pickError={r2FolderPickError}
                          onPick={handleR2FolderModalPick}
                          onUploaded={(result) => {
                            const video = result.video;
                            if (!video) return;
                            const videoItem = adminVideoToVideoItem(video);
                            setVideos((cur) => (cur.some((v) => v.id === video.id) ? cur : [videoItem, ...cur]));
                            // 모달에서 업로드한 영상도 이 단계의 선택 영상으로 적용한다(기존 select 와 같은 반복·재생 시간 규칙).
                            applyVideoPickAtStep(selected, videoItem, undefined, r2PickSlot);
                            setR2FolderModalOpen(false);
                            setR2FolderPickError("");
                          }}
                        />
                        {currentSlots.length >= 2 && currentSlots[0] ? renderSlotTiming(currentSlots[0]) : (() => {
                          const picked = videos.find((video) => video.id === current.videoId);
                          return picked ? (
                            <>
                              {useRepeatCountInput && displayRepeatCount != null ? (
                                <div className="field" style={{ marginTop: 8 }}>
                                  <span className="label">반복 횟수</span>
                                  <div className="stepper">
                                    <button
                                      type="button"
                                      aria-label="반복 줄이기"
                                      onClick={() => update(selected, patchRepeatCount(displayRepeatCount - 1, picked, current.durationManual))}
                                    >
                                      <Minus className="i" aria-hidden />
                                    </button>
                                    <input
                                      className="input"
                                      type="number"
                                      min={1}
                                      max={99}
                                      step={1}
                                      style={{ width: 56, textAlign: "center" }}
                                      value={displayRepeatCount}
                                      onChange={(event) => {
                                        const raw = Number(event.target.value);
                                        if (Number.isFinite(raw)) update(selected, patchRepeatCount(raw, picked, current.durationManual));
                                      }}
                                    />
                                    <button
                                      type="button"
                                      aria-label="반복 늘리기"
                                      onClick={() => update(selected, patchRepeatCount(displayRepeatCount + 1, picked, current.durationManual))}
                                    >
                                      <Plus className="i" aria-hidden />
                                    </button>
                                  </div>
                                  <small>
                                    {current.durationManual
                                      ? `직접 입력 ${current.seconds}초 (영상 ${picked.durationSec}초 × ${displayRepeatCount}회 = ${computeVideoStepDurationSec(displayRepeatCount, picked.durationSec)}초)`
                                      : `영상 ${picked.durationSec}초 × ${displayRepeatCount}회 = ${current.seconds}초`}
                                  </small>
                                  {renderSecondsInput(picked)}
                                </div>
                              ) : (
                                <small>영상 길이를 알 수 없어요 · 아래에서 단계 시간을 직접 입력해 주세요</small>
                              )}
                            </>
                          ) : (
                            <small>URL 등록 방식 · GIF→mp4 변환은 나중에</small>
                          );
                        })()}
                            </div>
                            </>
                              );
                            })()}
                    </div>
                    <div className="two" style={{ marginTop: 8 }}>
                      <input
                        className="input"
                        placeholder="영상 이름"
                        value={videoForm.name}
                        onChange={(event) => setVideoForm((currentForm) => ({ ...currentForm, name: event.target.value }))}
                      />
                      <input
                        className="input"
                        placeholder="https://…mp4 또는 YouTube"
                        value={videoForm.url}
                        onChange={(event) => setVideoForm((currentForm) => ({ ...currentForm, url: event.target.value }))}
                        onBlur={() => {
                          const url = videoForm.url.trim();
                          if (url && isYouTubeUrl(url)) void probeBuilderYouTubeDuration(url);
                        }}
                      />
                    </div>
                    {videoUrlDurationBusy ? (
                      <small style={{ display: "block", marginTop: 6 }}>YouTube 길이 확인 중…</small>
                    ) : isYouTubeUrl(videoForm.url) && videoForm.durationSec > 0 ? (
                      <small style={{ display: "block", marginTop: 6 }}>YouTube 길이 {videoForm.durationSec}초</small>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ marginTop: 8 }}
                      disabled={!videoForm.url || videoUrlDurationBusy}
                      onClick={() => void registerVideo()}
                    >
                      영상 URL 등록
                    </button>
                  </div>
                ) : null}
                {showExerciseVideo && currentSlots.length >= 2
                  ? currentSlots
                      .filter((slot) => slot.index > 0)
                      .map((slot) => {
                        const slotVideoId = current.slotVideoIds?.[slot.index] ?? null;
                        const slotPicked = slotVideoId ? videos.find((video) => video.id === slotVideoId) : undefined;
                        return (
                          <div className="field" key={`slot-${slot.index}`} data-testid={`builder-slot-picker-${slot.index}`}>
                            <span className="label" data-testid={`builder-slot-label-${slot.index}`}>
                              운동 영상 · {slot.label}
                              {!slotPicked ? (
                                <span className="badge badge-outline" style={{ marginLeft: 8, color: "var(--danger, #b91c1c)" }}>
                                  영상 없음
                                </span>
                              ) : null}
                            </span>
                            <div className="media">
                              <span className="thumb">
                                {slotPicked ? (
                                  <VideoCardThumb key={slotPicked.id} video={slotPicked} />
                                ) : (
                                  <div
                                    style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "100%", height: "100%", background: "#f3f4f6" }}
                                  >
                                    <Video className="i" aria-hidden style={{ color: "#9ca3af" }} />
                                  </div>
                                )}
                              </span>
                              <div className="grow" style={{ minWidth: 0, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
                                <select
                                  className="input"
                                  aria-label={`${slot.label} 칸 영상`}
                                  data-testid={`builder-slot-select-${slot.index}`}
                                  value={slotVideoId ?? ""}
                                  onChange={(event) => {
                                    const id = event.target.value || null;
                                    update(selected, { slotVideoIds: withSlotVideoId(current.slotVideoIds, slot.index, id) });
                                  }}
                                >
                                  <option value="">선택된 영상 없음</option>
                                  {videos.map((video) => (
                                    <option key={video.id} value={video.id}>
                                      {video.name}
                                    </option>
                                  ))}
                                </select>
                                {isCloudDataMode() ? (
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    disabled={r2PickBusy}
                                    onClick={() => {
                                      setR2PickSlot(slot.index);
                                      setR2FolderPickError("");
                                      setR2FolderModalOpen(true);
                                    }}
                                  >
                                    R2 폴더에서 찾아보기
                                  </button>
                                ) : null}
                                {renderSlotTiming(slot)}
                              </div>
                            </div>
                          </div>
                        );
                      })
                  : null}
                {showExerciseVideo && currentSlots.length >= 2 ? (
                  <small style={{ display: "block", marginTop: -4, marginBottom: 8 }} data-testid="builder-split-total">
                    세트 순차 진행: {currentSlots.map((slot) => slot.label).join(" → ")} · 모든 칸 영상은 계속 반복되고 현재 세트 칸만 강조돼요.
                    <br />
                    단계 시간 ={" "}
                    {currentSlots.map((slot) => `${slot.label} ${currentSlotTimings?.[slot.index]?.durationSec ?? 0}초`).join(" + ")} ={" "}
                    {sumSlotDurationsSec(currentSlots.map((slot) => currentSlotTimings?.[slot.index]?.durationSec ?? 0))}초
                  </small>
                ) : null}
                <div className="field">
                  <span className="label">TV 표시 이름</span>
                  <input className="input" value={current.label} onChange={(event) => update(selected, { label: event.target.value })} />
                </div>
                <div className="field">
                  <span className="label">부제</span>
                  <input
                    className="input"
                    value={current.subtitle ?? ""}
                    onChange={(event) => update(selected, { subtitle: event.target.value || null })}
                    placeholder={current.kind === "rest" ? "선택" : "운동 · 12회"}
                  />
                </div>
                {!useRepeatCountInput ? (
                  <div className="field">
                    <span className="label">
                      {isHtmlSkin
                        ? currentScreen?.titleOnly
                          ? "재생 시간"
                          : "재생 시간"
                        : current.kind === "rest"
                          ? "휴식 시간"
                          : current.kind === "countdown"
                            ? "카운트다운"
                            : pickedVideo
                              ? "운동 시간"
                              : "운동 시간"}
                    </span>
                    <div className="stepper">
                      <button type="button" aria-label="5초 줄이기" onClick={() => update(selected, { seconds: Math.max(1, current.seconds - 5) })}>
                        <Minus className="i" aria-hidden />
                      </button>
                      <span className="v">{current.seconds}초</span>
                      <button type="button" aria-label="5초 늘리기" onClick={() => update(selected, { seconds: current.seconds + 5 })}>
                        <Plus className="i" aria-hidden />
                      </button>
                    </div>
                    <div className="chips">
                      {[15, 30, 40, 45, 60, 90].map((seconds) => (
                        <button key={seconds} type="button" className={current.seconds === seconds ? "chip on" : "chip"} onClick={() => update(selected, { seconds })}>
                          {seconds}초
                        </button>
                      ))}
                    </div>
                    {showExerciseVideo ? renderSecondsInput(pickedVideo) : null}
                  </div>
                ) : null}
                {current.groupKey ? (
                  <div className="two">
                    <div className="field">
                      <span className="label">그룹 이름</span>
                      <input
                        className="input"
                        value={current.groupLabel ?? ""}
                        onChange={(event) => updateGroup(current.groupKey!, { groupLabel: event.target.value })}
                      />
                    </div>
                    <div className="field">
                      <span className="label">반복</span>
                      <div className="stepper">
                        <button
                          type="button"
                          aria-label="반복 줄이기"
                          onClick={() => updateGroup(current.groupKey!, { groupRepeat: Math.max(2, (current.groupRepeat ?? 2) - 1) })}
                        >
                          <Minus className="i" aria-hidden />
                        </button>
                        <span className="v">{current.groupRepeat ?? 1}</span>
                        <button
                          type="button"
                          aria-label="반복 늘리기"
                          onClick={() => updateGroup(current.groupKey!, { groupRepeat: (current.groupRepeat ?? 1) + 1 })}
                        >
                          <Plus className="i" aria-hidden />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="insp-foot">
                <button type="button" className="btn btn-secondary btn-sm" style={{ flex: 1 }} onClick={() => duplicateStep(selected)}>
                  <Copy className="i" aria-hidden />
                  복제
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  style={{ flex: 1 }}
                  disabled={steps.length <= 1}
                  onClick={() => removeStep(selected)}
                >
                  <Trash2 className="i" aria-hidden />
                  삭제
                </button>
              </div>
            </>
          ) : null}
        </aside>
      </div>
    </>
  );
}
