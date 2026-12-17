import type { SlotTiming } from "./split-sets";
import type { Group, HtmlSkinScreensMap, Program, ProgramItem, ResolvedVoicePack, SkinKind, Step, Video } from "./program";
import { VOICE_CUE_KEYS } from "./audio";
import { STEP_DURATION_SEC_MAX, STEP_REPEAT_COUNT_MAX, STEP_REPEAT_COUNT_MIN } from "./step-duration";
import { resolveExternalVideoThumbnail } from "./youtube";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field}가 필요해요`);
  return value.trim();
}

function asNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${field}는 숫자여야 해요`);
  return value;
}

/** 분할 화면 슬롯 수 상한 (현재 스킨은 최대 3분할) */
export const SLOT_VIDEO_IDS_MAX = 8;

function validateStep(raw: unknown, path: string): Step {
  if (!isRecord(raw)) throw new Error(`${path} 스텝 형식이 아니에요`);
  const type = asString(raw.type, `${path}.type`);
  if (type !== "exercise" && type !== "rest" && type !== "guide") {
    throw new Error(`${path}.type은 exercise|rest|guide 중 하나예요`);
  }
  const durationSec = asNumber(raw.durationSec, `${path}.durationSec`);
  if (!Number.isInteger(durationSec) || durationSec <= 0) throw new Error(`${path}.durationSec는 1 이상 정수예요`);
  if (durationSec > STEP_DURATION_SEC_MAX) throw new Error(`${path}.durationSec는 ${STEP_DURATION_SEC_MAX} 이하여야 해요`);
  const step: Step = {
    id: asString(raw.id, `${path}.id`),
    type,
    durationSec,
  };
  if (raw.videoId != null) step.videoId = asString(raw.videoId, `${path}.videoId`);
  if (raw.slotVideoIds != null) {
    // 분할 화면 슬롯별 영상(선택). 빈 슬롯은 "" 로 저장(게시 때 막음). [0] 은 videoId 를 따라갑니다.
    if (!Array.isArray(raw.slotVideoIds)) throw new Error(`${path}.slotVideoIds는 배열이어야 해요`);
    if (raw.slotVideoIds.length > SLOT_VIDEO_IDS_MAX) throw new Error(`${path}.slotVideoIds는 ${SLOT_VIDEO_IDS_MAX}개 이하여야 해요`);
    const ids = raw.slotVideoIds.map((id, slot) => {
      if (id == null) return "";
      if (typeof id !== "string") throw new Error(`${path}.slotVideoIds[${slot}]는 문자열이어야 해요`);
      return id.trim();
    });
    if (ids.length >= 2) {
      ids[0] = step.videoId ?? "";
      step.slotVideoIds = ids;
    }
  }
  if (raw.slotTimings != null) {
    // 분할 화면 세트 순차 진행(선택). slotVideoIds 와 길이가 다르면 무시(기존 동시 재생으로 폴백)
    if (!Array.isArray(raw.slotTimings)) throw new Error(`${path}.slotTimings는 배열이어야 해요`);
    const timings = raw.slotTimings.map((t, slot) => {
      const where = `${path}.slotTimings[${slot}]`;
      if (!isRecord(t)) throw new Error(`${where} 형식이 아니에요`);
      const sec = asNumber(t.durationSec, `${where}.durationSec`);
      if (!Number.isInteger(sec) || sec <= 0 || sec > STEP_DURATION_SEC_MAX) throw new Error(`${where}.durationSec는 1~${STEP_DURATION_SEC_MAX} 정수예요`);
      const timing: SlotTiming = { durationSec: sec };
      if (t.repeatCount != null) {
        const rc = asNumber(t.repeatCount, `${where}.repeatCount`);
        if (!Number.isInteger(rc) || rc < STEP_REPEAT_COUNT_MIN || rc > STEP_REPEAT_COUNT_MAX) {
          throw new Error(`${where}.repeatCount는 ${STEP_REPEAT_COUNT_MIN}~${STEP_REPEAT_COUNT_MAX} 정수예요`);
        }
        timing.repeatCount = rc;
      }
      if (t.durationManual === true) timing.durationManual = true;
      return timing;
    });
    if (step.slotVideoIds && timings.length === step.slotVideoIds.length) step.slotTimings = timings;
  }
  if (raw.screenId != null) step.screenId = asString(raw.screenId, `${path}.screenId`);
  if (raw.label != null) step.label = asString(raw.label, `${path}.label`);
  if (raw.text != null) step.text = asString(raw.text, `${path}.text`);
  if (raw.repeatCount != null) {
    if (type !== "exercise") throw new Error(`${path}.repeatCount는 exercise에만 넣을 수 있어요`);
    const repeatCount = asNumber(raw.repeatCount, `${path}.repeatCount`);
    if (!Number.isInteger(repeatCount) || repeatCount < STEP_REPEAT_COUNT_MIN || repeatCount > STEP_REPEAT_COUNT_MAX) {
      throw new Error(`${path}.repeatCount는 ${STEP_REPEAT_COUNT_MIN}~${STEP_REPEAT_COUNT_MAX} 정수예요`);
    }
    step.repeatCount = repeatCount;
  }
  if (raw.durationManual != null) {
    if (typeof raw.durationManual !== "boolean") throw new Error(`${path}.durationManual은 true/false예요`);
    if (raw.durationManual) step.durationManual = true;
  }
  return step;
}

function validateGroup(raw: unknown, path: string): Group {
  if (!isRecord(raw)) throw new Error(`${path} 그룹 형식이 아니에요`);
  const repeat = asNumber(raw.repeat, `${path}.repeat`);
  if (!Number.isInteger(repeat) || repeat < 2) throw new Error(`${path}.repeat는 2 이상이에요`);
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) throw new Error(`${path}.steps가 비어 있어요`);
  for (let i = 0; i < raw.steps.length; i++) {
    const step = raw.steps[i];
    if (isRecord(step) && step.type === "group") {
      throw new Error(`${path}.steps[${i}]에 그룹을 중첩할 수 없어요`);
    }
  }
  return {
    id: asString(raw.id, `${path}.id`),
    type: "group",
    repeat,
    steps: raw.steps.map((step, index) => validateStep(step, `${path}.steps[${index}]`)),
  };
}

function validateItem(raw: unknown, path: string): ProgramItem {
  if (!isRecord(raw)) throw new Error(`${path} 항목 형식이 아니에요`);
  if (raw.type === "group") return validateGroup(raw, path);
  return validateStep(raw, path);
}

/** draft/snapshot Program 형태를 검사하고 정규화합니다. */
export function validateProgram(raw: unknown): Program {
  if (!isRecord(raw)) throw new Error("프로그램 본문이 필요해요");
  if (!isRecord(raw.skin)) throw new Error("skin이 필요해요");
  const skinId = asString(raw.skin.id ?? "neon-arcade", "skin.id");
  if (!isRecord(raw.skin.options)) throw new Error("skin.options가 필요해요");
  const nextLeadSec = raw.skin.options.nextLeadSec == null ? 10 : asNumber(raw.skin.options.nextLeadSec, "skin.options.nextLeadSec");
  if (!Number.isInteger(nextLeadSec) || nextLeadSec < 0) throw new Error("nextLeadSec는 0 이상 정수예요");
  if (!Array.isArray(raw.items)) throw new Error("items 배열이 필요해요");
  const status = asString(raw.status ?? "draft", "status");
  if (status !== "draft" && status !== "published") throw new Error("status는 draft|published예요");
  const options: Program["skin"]["options"] = {
    pointColor: asString(raw.skin.options.pointColor ?? "#C8F31D", "skin.options.pointColor"),
    nextLeadSec,
  };
  if (raw.skin.options.logoUrl != null) options.logoUrl = asString(raw.skin.options.logoUrl, "skin.options.logoUrl");
  if (raw.skin.options.restImageUrl != null) options.restImageUrl = asString(raw.skin.options.restImageUrl, "skin.options.restImageUrl");
  if (raw.skin.options.musicId != null) options.musicId = asString(raw.skin.options.musicId, "skin.options.musicId");
  if (raw.skin.options.voicePackId != null) options.voicePackId = asString(raw.skin.options.voicePackId, "skin.options.voicePackId");
  const skin: Program["skin"] = { id: skinId, options };
  if (raw.skin.kind === "html" || raw.skin.kind === "tokens") skin.kind = raw.skin.kind as SkinKind;
  if (isRecord(raw.skin.tokens)) skin.tokens = raw.skin.tokens as Record<string, unknown>;
  if (isRecord(raw.skin.screens)) skin.screens = raw.skin.screens as HtmlSkinScreensMap;
  if (isRecord(raw.skin.music) && typeof raw.skin.music.url === "string") {
    skin.music = {
      id: asString(raw.skin.music.id, "skin.music.id"),
      name: asString(raw.skin.music.name, "skin.music.name"),
      url: asString(raw.skin.music.url, "skin.music.url"),
      durationSec: asNumber(raw.skin.music.durationSec, "skin.music.durationSec"),
      mimeType: typeof raw.skin.music.mimeType === "string" ? raw.skin.music.mimeType : undefined,
    };
  }
  if (isRecord(raw.skin.voicePack) && isRecord(raw.skin.voicePack.cues)) {
    const cues = raw.skin.voicePack.cues;
    const resolved: ResolvedVoicePack = {
      id: asString(raw.skin.voicePack.id, "skin.voicePack.id"),
      name: asString(raw.skin.voicePack.name, "skin.voicePack.name"),
      cues: {} as ResolvedVoicePack["cues"],
    };
    // 클라우드 음성 팩: go cue. 있으면 보존하고, 없으면 생략합니다(기존 스냅샷과 호환).
    if (isRecord(cues.go)) {
      const cue = cues.go;
      resolved.cues.go = {
        id: asString(cue.id, "skin.voicePack.cues.go.id"),
        name: asString(cue.name ?? "go", "skin.voicePack.cues.go.name"),
        url: asString(cue.url, "skin.voicePack.cues.go.url"),
        durationSec: asNumber(cue.durationSec ?? 1, "skin.voicePack.cues.go.durationSec"),
      };
    }
    for (const key of VOICE_CUE_KEYS) {
      const cue = cues[key];
      // 클라우드 스냅샷은 일부 cue 만 가질 수 있어 빠진 cue 는 건너뜁니다(레거시 스냅샷은 항상 6개가 있음).
      if (!isRecord(cue)) continue;
      resolved.cues[key] = {
        id: asString(cue.id, `skin.voicePack.cues.${key}.id`),
        name: asString(cue.name ?? key, `skin.voicePack.cues.${key}.name`),
        url: asString(cue.url, `skin.voicePack.cues.${key}.url`),
        durationSec: asNumber(cue.durationSec ?? 1, `skin.voicePack.cues.${key}.durationSec`),
      };
    }
    skin.voicePack = resolved;
  }
  return {
    id: asString(raw.id ?? "draft", "id"),
    name: asString(raw.name, "name"),
    status,
    draftUpdatedAt: typeof raw.draftUpdatedAt === "string" ? raw.draftUpdatedAt : new Date().toISOString(),
    publishedVersion: raw.publishedVersion == null ? null : asNumber(raw.publishedVersion, "publishedVersion"),
    skin,
    items: raw.items.map((item, index) => validateItem(item, `items[${index}]`)),
  };
}

export function validateVideoInput(raw: unknown): Omit<Video, "id"> & { id?: string } {
  if (!isRecord(raw)) throw new Error("영상 본문이 필요해요");
  const width = asNumber(raw.width ?? 1920, "width");
  const height = asNumber(raw.height ?? 1080, "height");
  const durationSec = asNumber(raw.durationSec, "durationSec");
  if (!Number.isInteger(durationSec) || durationSec <= 0) throw new Error("durationSec는 1 이상 정수예요");
  const url = asString(raw.url, "url");
  const thumbnailRaw =
    raw.thumbnailUrl != null ? asString(raw.thumbnailUrl, "thumbnailUrl") : undefined;
  const out: Omit<Video, "id"> & { id?: string } = {
    name: asString(raw.name, "name"),
    url,
    durationSec,
    thumbnailUrl: resolveExternalVideoThumbnail(url, thumbnailRaw ?? url),
    width,
    height,
  };
  if (raw.id != null) out.id = asString(raw.id, "id");
  return out;
}
