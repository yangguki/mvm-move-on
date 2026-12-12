import type { ProgramSkin, ResolvedAudioRef, ResolvedVoicePack } from "@mvn/shared";
import { first, query } from "./db";

/** 클라우드 음성 팩 cue 키 (routes/voice-packs.ts 와 동일) */
const CLOUD_CUE_KEYS = ["countdown5", "countdown4", "countdown3", "countdown2", "countdown1", "go"] as const;

type AudioRow = {
  id: string;
  name: string;
  kind: string;
  url: string;
  mime_type: string;
  duration_sec: number;
};

function asRef(row: AudioRow): ResolvedAudioRef {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    durationSec: row.duration_sec,
    mimeType: row.mime_type,
  };
}

async function loadAudio(db: D1Database, id: string): Promise<AudioRow | null> {
  return first<AudioRow>(db, `SELECT id, name, kind, url, mime_type, duration_sec FROM audio_assets WHERE id = ? LIMIT 1`, id);
}

/**
 * 게시 스냅샷용: skin.options.musicId → skin.music, voicePackId → skin.voicePack (legacy resolveSkinAudio 와 같은 형식).
 * 레거시와 달리 기본 음원을 스냅샷에 넣지 않습니다. 없는/삭제된/종류가 다른 id 는 해당 필드를 비워
 * 플레이어가 기본 음원으로 대체하게 합니다. 어떤 경우에도 예외를 던지지 않습니다(게시 실패 방지).
 * draft 는 건드리지 않고 새 skin 객체를 돌려줍니다.
 */
export async function resolveCloudSkinAudio(db: D1Database, skin: ProgramSkin): Promise<ProgramSkin> {
  const next: ProgramSkin = { ...skin };
  delete next.music;
  delete next.voicePack;

  const musicId = skin.options?.musicId;
  if (typeof musicId === "string" && musicId) {
    try {
      const row = await loadAudio(db, musicId);
      if (row && row.kind === "music" && row.url) next.music = asRef(row);
    } catch {
      /* 조회 실패 시 기본 배경음악으로 대체 */
    }
  }

  const packId = skin.options?.voicePackId;
  if (typeof packId === "string" && packId) {
    try {
      const pack = await first<{ id: string; name: string; cues: string }>(
        db,
        `SELECT id, name, cues FROM voice_packs WHERE id = ? LIMIT 1`,
        packId,
      );
      if (pack) {
        let raw: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(pack.cues || "{}");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
        } catch {
          raw = {};
        }
        const ids = [...new Set(CLOUD_CUE_KEYS.map((k) => raw[k]).filter((v): v is string => typeof v === "string" && !!v))];
        const refs = new Map<string, AudioRow>();
        if (ids.length) {
          const rows = await query<AudioRow>(
            db,
            `SELECT id, name, kind, url, mime_type, duration_sec FROM audio_assets WHERE id IN (${ids.map(() => "?").join(",")})`,
            ...ids,
          );
          for (const r of rows) refs.set(r.id, r);
        }
        const cues: ResolvedVoicePack["cues"] = {};
        for (const key of CLOUD_CUE_KEYS) {
          const id = raw[key];
          const row = typeof id === "string" ? refs.get(id) : undefined;
          // 삭제됐거나 voice 가 아닌 cue 는 비워 둡니다(기본 음성으로 대체).
          if (row && row.kind === "voice" && row.url) cues[key] = asRef(row);
        }
        next.voicePack = { id: pack.id, name: pack.name, cues };
      }
    } catch {
      /* 조회 실패 시 기본 음성으로 대체 */
    }
  }
  return next;
}
