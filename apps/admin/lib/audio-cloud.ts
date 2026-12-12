import { api, ApiError } from "./api";

export type CloudAudioKind = "music" | "voice";

export type CloudAudio = {
  id: string;
  name: string;
  kind: CloudAudioKind | string;
  url: string;
  durationSec: number;
  sizeBytes: number | null;
  createdAt: string;
};

export const VOICE_CUES = [
  { key: "countdown5", label: "5", match: "5" },
  { key: "countdown4", label: "4", match: "4" },
  { key: "countdown3", label: "3", match: "3" },
  { key: "countdown2", label: "2", match: "2" },
  { key: "countdown1", label: "1", match: "1" },
  { key: "go", label: "GO", match: "go" },
] as const;

export type VoiceCueKey = (typeof VOICE_CUES)[number]["key"];

export type CloudVoicePack = {
  id: string;
  name: string;
  cues: Partial<Record<VoiceCueKey, string>>;
  resolvedCues: Record<VoiceCueKey, { id: string; name: string; url: string; durationSec: number } | null>;
  isBuiltin: boolean;
};

export const AUDIO_SIZE_LIMIT_MESSAGE = "파일이 너무 커요 (배경음악 최대 20MB, 음성 최대 2MB)";
export const AUDIO_TYPE_MESSAGE = "mp3 파일만 올릴 수 있어요";
const MAX_BYTES: Record<CloudAudioKind, number> = { music: 20 * 1024 * 1024, voice: 2 * 1024 * 1024 };

/** 파일명에서 카운트다운 칸을 고른다. "go" 가 있으면 go, 아니면 1~5 한 자리 숫자. */
export function cueFromFileName(fileName: string): VoiceCueKey | null {
  const base = fileName.replace(/\.[^.]+$/, "").toLowerCase();
  if (/(^|[^a-z])go([^a-z]|$)/.test(base) || base === "go") return "go";
  const digit = base.match(/(?<!\d)([1-5])(?!\d)/);
  if (digit) return `countdown${digit[1]}` as VoiceCueKey;
  return null;
}

export function validateAudioFile(file: File, kind: CloudAudioKind): string | null {
  if (!/\.mp3$/i.test(file.name) || (file.type && file.type !== "audio/mpeg" && file.type !== "audio/mp3")) {
    return AUDIO_TYPE_MESSAGE;
  }
  if (file.size > MAX_BYTES[kind]) return AUDIO_SIZE_LIMIT_MESSAGE;
  return null;
}

/** 브라우저 메타데이터로 길이(초)를 읽는다. 실패하면 0. */
export function readMp3DurationSec(file: File, timeoutMs = 8000): Promise<number> {
  if (typeof document === "undefined") return Promise.resolve(0);
  return new Promise((resolve) => {
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(0), timeoutMs);
    audio.addEventListener("loadedmetadata", () => {
      const d = audio.duration;
      finish(Number.isFinite(d) && d > 0 ? Math.round(Math.min(d, 3600) * 1000) / 1000 : 0);
    });
    audio.addEventListener("error", () => finish(0));
    audio.src = url;
  });
}

export async function uploadCloudAudio(file: File, kind: CloudAudioKind): Promise<CloudAudio> {
  const invalid = validateAudioFile(file, kind);
  if (invalid) throw new Error(invalid);
  const durationSec = await readMp3DurationSec(file);
  const qs = new URLSearchParams({ kind });
  if (durationSec > 0) qs.set("durationSec", String(durationSec));
  return api<CloudAudio>(`/admin/v1/audio/upload?${qs.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "audio/mpeg", "X-File-Name": encodeURIComponent(file.name) },
    body: file,
  });
}

type ConflictData = { programs?: Array<{ name?: string } | string>; voicePacks?: Array<{ name?: string } | string> };

function names(list: ConflictData["programs"]): string[] {
  return (list ?? []).map((x) => (typeof x === "string" ? x : (x?.name ?? ""))).filter(Boolean);
}

/** 오류를 한국어 문구로 바꾼다. subject 는 409 문구의 앞말("이 배경음악은", "이 음성 팩은"). */
export function audioErrorMessage(caught: unknown, fallback: string, subject = "이 항목은"): string {
  if (caught instanceof ApiError) {
    if (caught.status === 413) return AUDIO_SIZE_LIMIT_MESSAGE;
    if (caught.status === 415) return AUDIO_TYPE_MESSAGE;
    if (caught.status === 409) {
      const data = (caught.data ?? {}) as ConflictData;
      const programs = names(data.programs);
      const packs = names(data.voicePacks);
      const parts: string[] = [];
      if (programs.length) parts.push(`프로그램: ${programs.join(", ")}`);
      if (packs.length) parts.push(`음성 팩: ${packs.join(", ")}`);
      if (parts.length) return `${subject} 사용 중이라 삭제할 수 없어요 (${parts.join(" / ")})`;
      return caught.message || `${subject} 사용 중이라 삭제할 수 없어요`;
    }
    return caught.message || fallback;
  }
  return caught instanceof Error && caught.message ? caught.message : fallback;
}

export function formatAudioDuration(sec: number): string {
  if (!sec || sec <= 0) return "길이 미상";
  if (sec < 10) return `${sec.toFixed(1)}초`;
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function formatAudioSize(bytes: number | null): string {
  if (!bytes) return "";
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}
