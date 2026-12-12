import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestConflict, nestError } from "../http";
import {
  AUDIO_MP3_CONTENT_TYPE,
  MAX_AUDIO_BYTES,
  audioDisplayNameFromFileName,
  buildAudioKey,
  isAudioKind,
  isAudioObjectKey,
  looksLikeMp3,
  type AudioKind,
} from "../r2-audio";
import { parseContentLength, publicUrlForKey, resolveUploadFileName } from "../r2-videos";
import {
  audioInUseMessage,
  findProgramsUsingAudioOption,
  findVoicePacksUsingAudio,
  type AudioUsageProgramRow,
  type AudioUsagePublishedRow,
  type VoicePackCueRow,
} from "../audio-usage";

export type AudioDbRow = {
  id: string;
  name: string;
  kind: string;
  r2_key: string;
  url: string;
  mime_type: string;
  duration_sec: number;
  size_bytes: number | null;
  created_at: string;
  updated_at: string;
};

export function presentAudio(row: AudioDbRow) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    key: row.r2_key,
    url: row.url,
    mimeType: row.mime_type,
    durationSec: row.duration_sec,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const NAME_MAX = 100;
const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

function validateAudioName(raw: unknown): { ok: true; name: string } | { ok: false; message: string } {
  if (typeof raw !== "string") return { ok: false, message: "이름을 입력해 주세요" };
  const name = raw.normalize("NFC").trim();
  if (!name) return { ok: false, message: "이름을 입력해 주세요" };
  if (Array.from(name).length > NAME_MAX) return { ok: false, message: `이름은 ${NAME_MAX}자 이하여야 해요` };
  if (CONTROL_CHARS.test(name)) return { ok: false, message: "이름에 사용할 수 없는 문자가 있어요" };
  return { ok: true, name };
}

function parseDurationSec(raw: string | null): number {
  if (raw == null || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > 3600) return 0;
  return Math.round(n * 1000) / 1000;
}

/** GET /api/admin/v1/audio?kind=music|voice */
export async function handleAudioList(request: Request, env: CloudEnv): Promise<Response> {
  const kind = new URL(request.url).searchParams.get("kind");
  if (kind != null && kind !== "" && !isAudioKind(kind)) {
    return nestError("kind는 music 또는 voice 여야 해요", 400);
  }
  const rows = kind
    ? await query<AudioDbRow>(env.DB, `SELECT * FROM audio_assets WHERE kind = ? ORDER BY created_at DESC`, kind)
    : await query<AudioDbRow>(env.DB, `SELECT * FROM audio_assets ORDER BY created_at DESC`);
  return json({ items: rows.map(presentAudio) });
}

/** GET /api/admin/v1/audio/:id */
export async function handleAudioGet(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await first<AudioDbRow>(env.DB, `SELECT * FROM audio_assets WHERE id = ? LIMIT 1`, id);
  if (!row) return nestError("음원을 찾을 수 없어요", 404);
  return json(presentAudio(row));
}

/**
 * POST /api/admin/v1/audio/upload?kind=music|voice&durationSec=N
 * 본문: mp3 바이트. Content-Type audio/mpeg, 파일명(.mp3)은 X-File-Name 또는 ?name=.
 */
export async function handleAudioUpload(request: Request, env: CloudEnv): Promise<Response> {
  if (!env.VIDEOS_BUCKET) {
    return nestError("R2 버킷 바인딩(VIDEOS_BUCKET)이 설정되지 않았어요", 503);
  }
  const publicBase = (env.R2_PUBLIC_BASE_URL ?? "").trim();
  if (!publicBase) {
    return nestError("R2_PUBLIC_BASE_URL이 설정되지 않아 재생 URL을 만들 수 없어요", 400);
  }

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  if (!isAudioKind(kind)) {
    return nestError("kind는 music 또는 voice 여야 해요", 400);
  }

  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== AUDIO_MP3_CONTENT_TYPE) {
    return nestError("Content-Type은 audio/mpeg 여야 해요", 415);
  }

  const fileName = resolveUploadFileName(request, url);
  if (!fileName || !fileName.toLowerCase().endsWith(".mp3")) {
    return nestError("파일 이름은 .mp3로 끝나야 해요", 415);
  }

  const limit = MAX_AUDIO_BYTES[kind as AudioKind];
  const contentLength = parseContentLength(request);
  if (contentLength == null) {
    return nestError("Content-Length 헤더가 필요해요", 411);
  }
  if (contentLength <= 0) {
    return nestError("요청 본문이 필요해요", 400);
  }
  if (contentLength > limit) {
    return nestError(`업로드 크기는 ${Math.round(limit / 1024 / 1024)}MB 이하여야 해요`, 413);
  }
  if (!request.body) {
    return nestError("요청 본문이 필요해요", 400);
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > limit) {
    return nestError(`업로드 크기는 ${Math.round(limit / 1024 / 1024)}MB 이하여야 해요`, 413);
  }
  if (!looksLikeMp3(bytes)) {
    return nestError("MP3 파일이 아니에요", 415);
  }

  const key = buildAudioKey(fileName, Date.now());
  if (!isAudioObjectKey(key)) {
    return nestError("키를 만들 수 없어요", 400);
  }
  const publicUrl = publicUrlForKey(publicBase, key);
  if (!publicUrl) {
    return nestError("R2_PUBLIC_BASE_URL이 설정되지 않아 재생 URL을 만들 수 없어요", 400);
  }

  await env.VIDEOS_BUCKET.put(key, bytes, {
    httpMetadata: { contentType: AUDIO_MP3_CONTENT_TYPE },
    customMetadata: { originalName: fileName },
  });

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await run(
      env.DB,
      `INSERT INTO audio_assets (id, name, kind, r2_key, url, mime_type, duration_sec, size_bytes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      audioDisplayNameFromFileName(fileName),
      kind,
      key,
      publicUrl,
      AUDIO_MP3_CONTENT_TYPE,
      parseDurationSec(url.searchParams.get("durationSec")),
      bytes.byteLength,
      now,
      now,
    );
  } catch (error) {
    // DB 등록 실패 시 방금 올린 객체만 정리
    try {
      await env.VIDEOS_BUCKET.delete(key);
    } catch {
      /* ignore */
    }
    return nestError(error instanceof Error ? error.message : "음원 등록에 실패했어요", 500);
  }
  const row = await first<AudioDbRow>(env.DB, `SELECT * FROM audio_assets WHERE id = ?`, id);
  return json(presentAudio(row!), 201);
}

/** PATCH /api/admin/v1/audio/:id  { name } — 이름만 바꿉니다. */
export async function handleAudioUpdate(request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await first<AudioDbRow>(env.DB, `SELECT * FROM audio_assets WHERE id = ? LIMIT 1`, id);
  if (!current) return nestError("음원을 찾을 수 없어요", 404);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return nestError("JSON 본문이 필요해요", 400);
  }
  if (!body || typeof body !== "object" || !("name" in body)) {
    return nestError("name이 필요해요", 400);
  }
  const checked = validateAudioName((body as { name: unknown }).name);
  if (!checked.ok) return nestError(checked.message, 400);
  await run(env.DB, `UPDATE audio_assets SET name = ?, updated_at = ? WHERE id = ?`, checked.name, new Date().toISOString(), id);
  const row = await first<AudioDbRow>(env.DB, `SELECT * FROM audio_assets WHERE id = ?`, id);
  return json(presentAudio(row!));
}

/** DELETE /api/admin/v1/audio/:id — 사용 중이면 409, R2 는 audio/ 아래 키만 삭제 */
export async function handleAudioDelete(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const current = await first<AudioDbRow>(env.DB, `SELECT * FROM audio_assets WHERE id = ? LIMIT 1`, id);
  if (!current) return nestError("음원을 찾을 수 없어요", 404);

  const programs = await query<AudioUsageProgramRow>(env.DB, `SELECT id, name, draft FROM programs`);
  const published = await query<AudioUsagePublishedRow>(
    env.DB,
    `SELECT p.id AS program_id, v.snapshot AS snapshot
       FROM programs p
       JOIN program_versions v ON v.program_id = p.id AND v.version = p.published_version
      WHERE p.published_version IS NOT NULL`,
  );
  const packs = await query<VoicePackCueRow>(env.DB, `SELECT id, name, cues FROM voice_packs`);

  // 종류와 상관없이 두 설정(musicId, voicePackId)을 모두 확인한다.
  const programUsages = [
    ...findProgramsUsingAudioOption("musicId", id, programs, published),
    ...findProgramsUsingAudioOption("voicePackId", id, programs, published),
  ];
  const packUsages = findVoicePacksUsingAudio(id, packs);

  // 음성 cue 는 프로그램이 voicePackId 로 팩을 통해 간접 사용하므로, 팩이 프로그램에서 쓰이는지도 본다.
  const packProgramUsages: ReturnType<typeof findProgramsUsingAudioOption> = [];
  for (const pack of packUsages) {
    for (const u of findProgramsUsingAudioOption("voicePackId", pack.id, programs, published)) {
      if (!packProgramUsages.some((x) => x.programId === u.programId)) packProgramUsages.push(u);
    }
  }
  const allProgramUsages = [...programUsages, ...packProgramUsages];

  if (allProgramUsages.length > 0 || packUsages.length > 0) {
    return nestConflict({
      message: audioInUseMessage(allProgramUsages, packUsages),
      programs: allProgramUsages.map((u) => ({ id: u.programId, name: u.name })),
      voicePacks: packUsages,
    });
  }

  if (current.r2_key) {
    if (!isAudioObjectKey(current.r2_key)) {
      return nestError("audio/ 아래 키만 삭제할 수 있어요", 400);
    }
    if (env.VIDEOS_BUCKET) {
      await env.VIDEOS_BUCKET.delete(current.r2_key);
    }
  }
  await run(env.DB, `DELETE FROM audio_assets WHERE id = ?`, id);
  return json({ ok: true });
}
