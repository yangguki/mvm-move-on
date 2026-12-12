import { sanitizeVideoKeyStem } from "@mvn/shared/video-name";
import { validateR2ObjectKeyPath } from "./r2-videos";

/** 오디오는 영상과 같은 버킷의 audio/ 아래에 둔다. */
export const AUDIO_KEY_PREFIX = "audio/";

export type AudioKind = "music" | "voice";

export const AUDIO_KINDS: AudioKind[] = ["music", "voice"];

/** 크기 상한: 배경음악 20MB, 카운트다운 음성 2MB */
export const MAX_AUDIO_BYTES: Record<AudioKind, number> = {
  music: 20 * 1024 * 1024,
  voice: 2 * 1024 * 1024,
};

export const AUDIO_MP3_CONTENT_TYPE = "audio/mpeg";

export function isAudioKind(value: unknown): value is AudioKind {
  return value === "music" || value === "voice";
}

/** audio/ 아래의 mp3 키만 오디오 객체로 본다 (삭제 시 videos/ 등은 절대 건드리지 않음). */
export function isAudioObjectKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed.startsWith(AUDIO_KEY_PREFIX)) return false;
  if (!trimmed.toLowerCase().endsWith(".mp3")) return false;
  return validateR2ObjectKeyPath(trimmed, 1024) === null;
}

/** audio/{timestamp}-{safeName}.mp3 */
export function buildAudioKey(fileName: string, now: number = Date.now()): string {
  const stem = sanitizeVideoKeyStem(fileName.replace(/\.mp3$/i, ""));
  return `${AUDIO_KEY_PREFIX}${now}-${stem === "video" ? "audio" : stem}.mp3`;
}

/** 표시 이름: 원본 파일명(확장자 제외), NFC, 100자 제한 */
export function audioDisplayNameFromFileName(fileName: string): string {
  const normalized = fileName.replace(/\\/g, "/");
  const leaf = normalized.includes("/") ? normalized.slice(normalized.lastIndexOf("/") + 1) : normalized;
  const stem = leaf.normalize("NFC").trim().replace(/\.mp3$/i, "").trim();
  const capped = Array.from(stem).slice(0, 100).join("").trim();
  return capped || "audio";
}

/** MP3 로 보이는 바이트인지(ID3 태그 또는 MPEG 프레임 싱크). 빈 본문은 거부. */
export function looksLikeMp3(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 3) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true; // "ID3"
  return bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0;
}
