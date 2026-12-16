export type VideoUsageProgramRow = {
  id: string;
  name: string;
  draft: unknown;
};

export type VideoUsagePublishedRow = {
  program_id: string;
  snapshot: unknown;
};

export type VideoUsage = { programId: string; name: string; inDraft: boolean; inPublished: boolean };

function parse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** items/steps 어디에 있든(그룹 안 포함) videoId가 일치하는지 찾는다. */
export function itemsReferenceVideo(items: unknown, videoId: string): boolean {
  if (Array.isArray(items)) return items.some((item) => itemsReferenceVideo(item, videoId));
  if (!items || typeof items !== "object") return false;
  const record = items as Record<string, unknown>;
  if (record.videoId === videoId) return true;
  // 분할 화면 슬롯별 영상
  if (Array.isArray(record.slotVideoIds) && record.slotVideoIds.includes(videoId)) return true;
  return itemsReferenceVideo(record.steps, videoId);
}

/** 작업본(draft)이나 현재 발행본(snapshot)의 단계가 이 영상을 쓰는 프로그램 목록. */
export function findProgramsUsingVideo(
  videoId: string,
  programs: VideoUsageProgramRow[],
  published: VideoUsagePublishedRow[],
): VideoUsage[] {
  const publishedByProgram = new Map(published.map((row) => [row.program_id, row.snapshot]));
  const out: VideoUsage[] = [];
  for (const program of programs) {
    const draft = parse(program.draft) as { items?: unknown } | null;
    const snapshot = parse(publishedByProgram.get(program.id)) as { items?: unknown } | null;
    const inDraft = itemsReferenceVideo(draft?.items, videoId);
    const inPublished = itemsReferenceVideo(snapshot?.items, videoId);
    if (inDraft || inPublished) out.push({ programId: program.id, name: program.name, inDraft, inPublished });
  }
  return out;
}

export function videoInUseMessage(usages: VideoUsage[]): string {
  const names = usages.map((u) => `${u.name || "이름 없는 프로그램"}(${u.inPublished ? "발행됨" : "작업 중"})`);
  return `다음 프로그램에서 사용 중인 영상은 삭제할 수 없어요: ${names.join(", ")}. 프로그램에서 영상을 먼저 빼 주세요.`;
}
