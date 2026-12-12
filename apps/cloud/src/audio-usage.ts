export type AudioUsageProgramRow = { id: string; name: string; draft: unknown };
export type AudioUsagePublishedRow = { program_id: string; snapshot: unknown };
export type VoicePackCueRow = { id: string; name: string; cues: unknown };

export type AudioProgramUsage = { programId: string; name: string; inDraft: boolean; inPublished: boolean };
export type AudioPackUsage = { id: string; name: string };

function parse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function skinOption(doc: unknown, field: "musicId" | "voicePackId"): string | undefined {
  if (!doc || typeof doc !== "object") return undefined;
  const skin = (doc as { skin?: unknown }).skin;
  if (!skin || typeof skin !== "object") return undefined;
  const options = (skin as { options?: unknown }).options;
  if (!options || typeof options !== "object") return undefined;
  const v = (options as Record<string, unknown>)[field];
  return typeof v === "string" ? v : undefined;
}

/** 작업본(draft)이나 현재 발행본(snapshot)의 skin.options.<field> 가 이 id 인 프로그램 목록 */
export function findProgramsUsingAudioOption(
  field: "musicId" | "voicePackId",
  id: string,
  programs: AudioUsageProgramRow[],
  published: AudioUsagePublishedRow[],
): AudioProgramUsage[] {
  const publishedByProgram = new Map(published.map((row) => [row.program_id, row.snapshot]));
  const out: AudioProgramUsage[] = [];
  for (const program of programs) {
    const inDraft = skinOption(parse(program.draft), field) === id;
    const inPublished = skinOption(parse(publishedByProgram.get(program.id)), field) === id;
    if (inDraft || inPublished) out.push({ programId: program.id, name: program.name, inDraft, inPublished });
  }
  return out;
}

/** cues JSON 값 중 이 음원 id 를 쓰는 음성 팩 목록 */
export function findVoicePacksUsingAudio(audioId: string, packs: VoicePackCueRow[]): AudioPackUsage[] {
  const out: AudioPackUsage[] = [];
  for (const pack of packs) {
    const cues = parse(pack.cues);
    if (!cues || typeof cues !== "object") continue;
    if (Object.values(cues as Record<string, unknown>).some((v) => v === audioId)) {
      out.push({ id: pack.id, name: pack.name });
    }
  }
  return out;
}

export function audioInUseMessage(programs: AudioProgramUsage[], packs: AudioPackUsage[]): string {
  const parts: string[] = [];
  if (programs.length) {
    parts.push(`프로그램: ${programs.map((u) => `${u.name || "이름 없는 프로그램"}(${u.inPublished ? "발행됨" : "작업 중"})`).join(", ")}`);
  }
  if (packs.length) {
    parts.push(`음성 팩: ${packs.map((p) => p.name || "이름 없는 팩").join(", ")}`);
  }
  return `사용 중인 음원은 삭제할 수 없어요 (${parts.join(" / ")}). 먼저 사용처에서 빼 주세요.`;
}
