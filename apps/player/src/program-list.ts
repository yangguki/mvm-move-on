/** 지점 노출 프로그램 목록에 따른 화면 결정 (클라우드 모드에서만 사용). */
export type ListMode = "guidance" | "autoplay" | "list";

export function decideListMode(count: number): ListMode {
  if (count <= 0) return "guidance";
  if (count === 1) return "autoplay";
  return "list";
}

/**
 * 목록 처음 포커스: 직전에 포커스/선택했던 프로그램이 아직 있으면 그것,
 * 없으면 마지막으로 재생한 프로그램, 그것도 없으면 첫 번째(관리자 순서 1번).
 */
export function initialFocusIndex(
  ids: string[],
  preferredId: string | null,
  lastPlayedId: string | null,
): number {
  if (!ids.length) return -1;
  if (preferredId) {
    const i = ids.indexOf(preferredId);
    if (i >= 0) return i;
  }
  if (lastPlayedId) {
    const i = ids.indexOf(lastPlayedId);
    if (i >= 0) return i;
  }
  return 0;
}

/** 목록 내용(순서 포함)이 같은지. 같으면 다시 그리지 않아 포커스를 유지한다. */
export function sameProgramList(
  a: Array<{ id: string; name: string; publishedVersion: number }>,
  b: Array<{ id: string; name: string; publishedVersion: number }>,
): boolean {
  if (a.length !== b.length) return false;
  return a.every((p, i) => p.id === b[i]!.id && p.name === b[i]!.name && p.publishedVersion === b[i]!.publishedVersion);
}
