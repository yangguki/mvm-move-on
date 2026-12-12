import { first, query, run } from "../db";
import type { CloudEnv } from "../env";
import { json, nestConflict, nestError } from "../http";
import { findProgramsUsingAudioOption, type AudioUsageProgramRow, type AudioUsagePublishedRow } from "../audio-usage";

/** 클라우드 음성 팩 cue: 카운트다운 5~1 과 팩 고유 go */
export const VOICE_PACK_CUE_KEYS = ["countdown5", "countdown4", "countdown3", "countdown2", "countdown1", "go"] as const;
export type VoicePackCueKey = (typeof VOICE_PACK_CUE_KEYS)[number];

type CueMap = Partial<Record<VoicePackCueKey, string>>;

type VoicePackRow = {
  id: string;
  name: string;
  cues: string;
  is_builtin: number;
  created_at: string;
  updated_at: string;
};

type AudioRefRow = { id: string; name: string; kind: string; url: string; duration_sec: number };

const NAME_MAX = 100;
const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

function isCueKey(value: string): value is VoicePackCueKey {
  return (VOICE_PACK_CUE_KEYS as readonly string[]).includes(value);
}

function validateName(raw: unknown): { ok: true; name: string } | { ok: false; message: string } {
  if (typeof raw !== "string") return { ok: false, message: "이름을 입력해 주세요" };
  const name = raw.normalize("NFC").trim();
  if (!name) return { ok: false, message: "이름을 입력해 주세요" };
  if (Array.from(name).length > NAME_MAX) return { ok: false, message: `이름은 ${NAME_MAX}자 이하여야 해요` };
  if (CONTROL_CHARS.test(name)) return { ok: false, message: "이름에 사용할 수 없는 문자가 있어요" };
  return { ok: true, name };
}

function parseCues(raw: unknown): CueMap {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = {};
    }
  }
  const out: CueMap = {};
  if (value && typeof value === "object") {
    for (const key of VOICE_PACK_CUE_KEYS) {
      const v = (value as Record<string, unknown>)[key];
      if (typeof v === "string" && v) out[key] = v;
    }
  }
  return out;
}

/**
 * cues 입력 검증. 알 수 없는 키 400, 값이 null/"" 이면 비움.
 * 값은 kind=voice 인 audio_assets id 여야 한다.
 */
async function validateCueInput(
  env: CloudEnv,
  raw: unknown,
): Promise<{ ok: true; cues: Record<string, string | null> } | { ok: false; message: string }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, message: "cues는 객체여야 해요" };
  const out: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isCueKey(key)) return { ok: false, message: `알 수 없는 cue 키예요: ${key}` };
    if (value === null || value === "") {
      out[key] = null;
      continue;
    }
    if (typeof value !== "string") return { ok: false, message: `cues.${key}는 음원 id 여야 해요` };
    const audio = await first<{ id: string; kind: string }>(env.DB, `SELECT id, kind FROM audio_assets WHERE id = ? LIMIT 1`, value);
    if (!audio) return { ok: false, message: `cues.${key}의 음원을 찾을 수 없어요` };
    if (audio.kind !== "voice") return { ok: false, message: `cues.${key}에는 음성(voice) 음원만 넣을 수 있어요` };
    out[key] = value;
  }
  return { ok: true, cues: out };
}

function applyCuePatch(current: CueMap, patch: Record<string, string | null>): CueMap {
  const next: CueMap = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key as VoicePackCueKey];
    else next[key as VoicePackCueKey] = value;
  }
  return next;
}

async function presentPack(env: CloudEnv, row: VoicePackRow) {
  const cues = parseCues(row.cues);
  const ids = [...new Set(Object.values(cues))];
  const refs = new Map<string, AudioRefRow>();
  if (ids.length) {
    const rows = await query<AudioRefRow>(
      env.DB,
      `SELECT id, name, kind, url, duration_sec FROM audio_assets WHERE id IN (${ids.map(() => "?").join(",")})`,
      ...ids,
    );
    for (const r of rows) refs.set(r.id, r);
  }
  const resolved: Record<string, { id: string; name: string; url: string; durationSec: number } | null> = {};
  for (const key of VOICE_PACK_CUE_KEYS) {
    const id = cues[key];
    const ref = id ? refs.get(id) : undefined;
    resolved[key] = ref ? { id: ref.id, name: ref.name, url: ref.url, durationSec: ref.duration_sec } : null;
  }
  return {
    id: row.id,
    name: row.name,
    cues,
    resolvedCues: resolved,
    isBuiltin: !!row.is_builtin,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function readJson(request: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false }> {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false };
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

async function loadPack(env: CloudEnv, id: string): Promise<VoicePackRow | null> {
  return first<VoicePackRow>(env.DB, `SELECT * FROM voice_packs WHERE id = ? LIMIT 1`, id);
}

/** GET /api/admin/v1/voice-packs */
export async function handleVoicePacksList(_request: Request, env: CloudEnv): Promise<Response> {
  const rows = await query<VoicePackRow>(env.DB, `SELECT * FROM voice_packs ORDER BY created_at DESC`);
  const items = [];
  for (const row of rows) items.push(await presentPack(env, row));
  return json({ items });
}

/** POST /api/admin/v1/voice-packs  { name, cues? } */
export async function handleVoicePackCreate(request: Request, env: CloudEnv): Promise<Response> {
  const parsed = await readJson(request);
  if (!parsed.ok) return nestError("JSON 본문이 필요해요", 400);
  const checked = validateName(parsed.body.name);
  if (!checked.ok) return nestError(checked.message, 400);
  let cues: CueMap = {};
  if (parsed.body.cues !== undefined) {
    const v = await validateCueInput(env, parsed.body.cues);
    if (!v.ok) return nestError(v.message, 400);
    cues = applyCuePatch({}, v.cues);
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await run(
    env.DB,
    `INSERT INTO voice_packs (id, name, cues, is_builtin, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`,
    id,
    checked.name,
    JSON.stringify(cues),
    now,
    now,
  );
  return json(await presentPack(env, (await loadPack(env, id))!), 201);
}

/** GET /api/admin/v1/voice-packs/:id */
export async function handleVoicePackGet(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await loadPack(env, id);
  if (!row) return nestError("음성 팩을 찾을 수 없어요", 404);
  return json(await presentPack(env, row));
}

/** PATCH /api/admin/v1/voice-packs/:id  { name } */
export async function handleVoicePackUpdate(request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await loadPack(env, id);
  if (!row) return nestError("음성 팩을 찾을 수 없어요", 404);
  const parsed = await readJson(request);
  if (!parsed.ok) return nestError("JSON 본문이 필요해요", 400);
  if (!("name" in parsed.body)) return nestError("name이 필요해요", 400);
  const checked = validateName(parsed.body.name);
  if (!checked.ok) return nestError(checked.message, 400);
  await run(env.DB, `UPDATE voice_packs SET name = ?, updated_at = ? WHERE id = ?`, checked.name, new Date().toISOString(), id);
  return json(await presentPack(env, (await loadPack(env, id))!));
}

/** PATCH /api/admin/v1/voice-packs/:id/cues  { countdown5?: id|null, ..., go?: id|null } — null 이면 해당 cue 비움 */
export async function handleVoicePackCuesPatch(request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await loadPack(env, id);
  if (!row) return nestError("음성 팩을 찾을 수 없어요", 404);
  const parsed = await readJson(request);
  if (!parsed.ok) return nestError("JSON 본문이 필요해요", 400);
  const v = await validateCueInput(env, parsed.body.cues !== undefined ? parsed.body.cues : parsed.body);
  if (!v.ok) return nestError(v.message, 400);
  const next = applyCuePatch(parseCues(row.cues), v.cues);
  await run(env.DB, `UPDATE voice_packs SET cues = ?, updated_at = ? WHERE id = ?`, JSON.stringify(next), new Date().toISOString(), id);
  return json(await presentPack(env, (await loadPack(env, id))!));
}

async function setSingleCue(env: CloudEnv, id: string, cue: string, audioId: string | null): Promise<Response> {
  const row = await loadPack(env, id);
  if (!row) return nestError("음성 팩을 찾을 수 없어요", 404);
  if (!isCueKey(cue)) return nestError(`알 수 없는 cue 키예요: ${cue}`, 400);
  const v = await validateCueInput(env, { [cue]: audioId });
  if (!v.ok) return nestError(v.message, 400);
  const next = applyCuePatch(parseCues(row.cues), v.cues);
  await run(env.DB, `UPDATE voice_packs SET cues = ?, updated_at = ? WHERE id = ?`, JSON.stringify(next), new Date().toISOString(), id);
  return json(await presentPack(env, (await loadPack(env, id))!));
}

/** PUT /api/admin/v1/voice-packs/:id/cues/:cue  { audioId } */
export async function handleVoicePackCueSet(request: Request, env: CloudEnv, id: string, cue: string): Promise<Response> {
  const parsed = await readJson(request);
  if (!parsed.ok) return nestError("JSON 본문이 필요해요", 400);
  const audioId = parsed.body.audioId;
  if (typeof audioId !== "string" || !audioId) return nestError("audioId가 필요해요", 400);
  return setSingleCue(env, id, cue, audioId);
}

/** DELETE /api/admin/v1/voice-packs/:id/cues/:cue */
export async function handleVoicePackCueClear(_request: Request, env: CloudEnv, id: string, cue: string): Promise<Response> {
  return setSingleCue(env, id, cue, null);
}

/** DELETE /api/admin/v1/voice-packs/:id — 프로그램이 쓰면 409. cue 음원 파일·행은 그대로 둔다. */
export async function handleVoicePackDelete(_request: Request, env: CloudEnv, id: string): Promise<Response> {
  const row = await loadPack(env, id);
  if (!row) return nestError("음성 팩을 찾을 수 없어요", 404);
  const programs = await query<AudioUsageProgramRow>(env.DB, `SELECT id, name, draft FROM programs`);
  const published = await query<AudioUsagePublishedRow>(
    env.DB,
    `SELECT p.id AS program_id, v.snapshot AS snapshot
       FROM programs p
       JOIN program_versions v ON v.program_id = p.id AND v.version = p.published_version
      WHERE p.published_version IS NOT NULL`,
  );
  const usages = findProgramsUsingAudioOption("voicePackId", id, programs, published);
  if (usages.length > 0) {
    const names = usages.map((u) => `${u.name || "이름 없는 프로그램"}(${u.inPublished ? "발행됨" : "작업 중"})`);
    return nestConflict({
      message: `다음 프로그램에서 사용 중인 음성 팩은 삭제할 수 없어요: ${names.join(", ")}. 프로그램에서 음성 팩을 먼저 바꿔 주세요.`,
      programs: usages.map((u) => ({ id: u.programId, name: u.name })),
    });
  }
  await run(env.DB, `DELETE FROM voice_packs WHERE id = ?`, id);
  return json({ ok: true });
}
