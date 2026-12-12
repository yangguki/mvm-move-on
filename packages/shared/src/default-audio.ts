import type { ProgramSkin, StepType, VoiceCueKey } from "./program";

/** 플레이어 정적 파일(apps/player/public/audio) 안의 기본 음원 경로 */
export type DefaultAudioExt = "mp3" | "ogg";

export const DEFAULT_BGM_BASENAME = "audio/default-bgm";
export const DEFAULT_COUNTDOWN_DIR = "audio/countdown";

/** 카운트다운 숫자(1~5) → 음성 팩 cue 키 */
export function countdownCueKey(left: number): VoiceCueKey | null {
  switch (left) {
    case 5:
      return "countdown5";
    case 4:
      return "countdown4";
    case 3:
      return "countdown3";
    case 2:
      return "countdown2";
    case 1:
      return "countdown1";
    default:
      return null;
  }
}

/**
 * 브라우저가 재생할 수 있는 기본 음원 포맷을 고릅니다.
 * TV 브라우저(Tizen/webOS/구형 WebKit)는 ogg를 못 읽는 경우가 많아 mp3를 우선합니다.
 */
export function pickDefaultAudioExt(canPlay: (mimeType: string) => boolean): DefaultAudioExt {
  if (canPlay("audio/mpeg")) return "mp3";
  if (canPlay('audio/ogg; codecs="vorbis"') || canPlay("audio/ogg")) return "ogg";
  return "mp3";
}

function joinBase(base: string, path: string): string {
  const b = base.endsWith("/") ? base : `${base}/`;
  return `${b}${path.replace(/^\//, "")}`;
}

export function defaultBgmUrl(base: string, ext: DefaultAudioExt): string {
  return joinBase(base, `${DEFAULT_BGM_BASENAME}.${ext}`);
}

/** name: "1"~"5" 또는 "go" */
export function defaultCountdownUrl(base: string, name: "1" | "2" | "3" | "4" | "5" | "go", ext: DefaultAudioExt): string {
  return joinBase(base, `${DEFAULT_COUNTDOWN_DIR}/${name}.${ext}`);
}

/** 프로그램에 지정된 음악이 있으면 그것, 없으면(미설정 또는 클라우드에서 제거됨) 기본 BGM */
export function resolveBgmUrl(skin: Pick<ProgramSkin, "music"> | undefined, base: string, ext: DefaultAudioExt): string {
  const explicit = skin?.music?.url?.trim();
  return explicit ? explicit : defaultBgmUrl(base, ext);
}

/**
 * 남은 시간(1~5초)에 재생할 카운트다운 음성.
 * 음성 팩이 있으면 팩의 cue, 팩에 그 cue가 없거나 팩 자체가 없으면 기본 음성. 범위 밖이면 null.
 */
export function resolveCountdownCueUrl(
  skin: Pick<ProgramSkin, "voicePack"> | undefined,
  left: number,
  base: string,
  ext: DefaultAudioExt,
): string | null {
  const key = countdownCueKey(left);
  if (!key) return null;
  const explicit = skin?.voicePack?.cues?.[key]?.url?.trim();
  if (explicit) return explicit;
  return defaultCountdownUrl(base, String(left) as "1" | "2" | "3" | "4" | "5", ext);
}

/** 시작 신호("go"). 음성 팩에 go cue 가 있으면 그것, 없으면(팩 없음 포함) 기본 go. */
export function resolveGoCueUrl(
  skin: Pick<ProgramSkin, "voicePack"> | undefined,
  base: string,
  ext: DefaultAudioExt,
): string | null {
  const explicit = skin?.voicePack?.cues?.go?.url?.trim();
  if (explicit) return explicit;
  return defaultCountdownUrl(base, "go", ext);
}

/**
 * 이 단계에서 카운트다운 숫자(5→1) 음성을 낼지 결정합니다.
 * 기본 음성이든 프로그램 음성 팩이든 운동 단계의 마지막 5초에만 재생합니다 (휴식·가이드는 없음).
 * skin 인자는 호출부 호환을 위해 남겨 두며 판단에는 쓰지 않습니다.
 */
export function shouldPlayCountdownForStep(
  _skin: Pick<ProgramSkin, "voicePack"> | undefined,
  stepType: StepType | string | undefined,
): boolean {
  return stepType === "exercise";
}
