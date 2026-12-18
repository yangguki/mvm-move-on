/**
 * 프로그램 빌더: HTML 스킨을 다른 HTML 스킨으로 바꿨을 때 기존 단계의 screenId 를
 * 새 스킨의 화면으로 다시 연결하는 순수 함수.
 *
 * 매핑 우선순위
 *  1) 이전 화면 title 과 정규화(trim + 공백 합치기 + 소문자) 후 같은 새 화면
 *  2) 이전 화면과 역할(hasVideoSlot / hasNextVideoSlot / titleOnly)과 분할 슬롯 수가 같은 새 화면
 *  3) 단계 종류(kind) 기준: exercise → hasVideoSlot, rest → hasNextVideoSlot && !hasVideoSlot → hasNextVideoSlot,
 *     countdown → titleOnly, 그래도 없으면 새 스킨의 첫 화면
 *
 * screenId 외의 필드(videoId, slotVideoIds, seconds, repeatCount, slotTimings, label ...)는 바꾸지 않는다.
 */

export type SkinSwitchScreen = {
  id: string;
  title: string;
  html?: string;
  hasVideoSlot: boolean;
  hasNextVideoSlot: boolean;
  titleOnly: boolean;
};

export type SkinSwitchStep = {
  kind: string;
  screenId: string | null;
};

export function normalizeScreenTitle(title: string | null | undefined): string {
  return (title ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

function roleKey(screen: SkinSwitchScreen, slotCountOf: (screen: SkinSwitchScreen) => number): string {
  const slots = screen.hasVideoSlot ? slotCountOf(screen) : 0;
  return [screen.hasVideoSlot ? 1 : 0, screen.hasNextVideoSlot ? 1 : 0, screen.titleOnly ? 1 : 0, slots >= 2 ? slots : 1].join("|");
}

/** 이전 화면 하나에 대응하는 새 스킨 화면을 고른다. stepKind 는 이전 화면 정보가 없을 때 쓴다. */
export function findRemappedScreen<S extends SkinSwitchScreen>(
  prevScreen: S | SkinSwitchScreen | undefined,
  stepKind: string,
  newScreens: S[],
  slotCountOf: (screen: SkinSwitchScreen) => number = () => 0,
): S | undefined {
  if (!newScreens.length) return undefined;
  if (prevScreen) {
    const title = normalizeScreenTitle(prevScreen.title);
    if (title) {
      const byTitle = newScreens.find((screen) => normalizeScreenTitle(screen.title) === title);
      if (byTitle) return byTitle;
    }
    const role = roleKey(prevScreen, slotCountOf);
    const byRole = newScreens.find((screen) => roleKey(screen, slotCountOf) === role);
    if (byRole) return byRole;
  }
  const byKind =
    stepKind === "rest"
      ? (newScreens.find((screen) => screen.hasNextVideoSlot && !screen.hasVideoSlot) ??
        newScreens.find((screen) => screen.hasNextVideoSlot))
      : stepKind === "countdown"
        ? newScreens.find((screen) => screen.titleOnly)
        : newScreens.find((screen) => screen.hasVideoSlot);
  return byKind ?? newScreens[0];
}

/**
 * 스킨 전환 후 단계들의 screenId 를 새 스킨 화면으로 옮긴다.
 * - newScreens 가 비어 있으면(로딩 중) 아무것도 바꾸지 않는다.
 * - screenId 가 비었거나 이미 newScreens 에 있으면 그대로 둔다.
 * - 바뀐 단계가 없으면 입력 배열을 그대로 돌려준다.
 */
export function remapStepsForSkinSwitch<T extends SkinSwitchStep, S extends SkinSwitchScreen>(
  steps: T[],
  opts: {
    prevScreens: SkinSwitchScreen[];
    newScreens: S[];
    slotCountOf?: (screen: SkinSwitchScreen) => number;
  },
): T[] {
  const { prevScreens, newScreens } = opts;
  if (!newScreens.length) return steps;
  const newIds = new Set(newScreens.map((screen) => screen.id));
  const prevById = new Map(prevScreens.map((screen) => [screen.id, screen]));
  let changed = false;
  const next = steps.map((step) => {
    const screenId = step.screenId?.trim();
    if (!screenId || newIds.has(screenId)) return step;
    const target = findRemappedScreen(prevById.get(screenId), step.kind, newScreens, opts.slotCountOf);
    if (!target || target.id === step.screenId) return step;
    changed = true;
    return { ...step, screenId: target.id };
  });
  return changed ? next : steps;
}

/**
 * 스킨 전환 대기 상태를 보고 지금 다시 연결해도 되는지 판단한다.
 * - pendingFromSkinId: 사용자가 다른 스킨으로 바꿨을 때 기록한 "이전 스킨 id" (전환이 아니면 null)
 * - loadedSkinId: 현재 skinScreens 가 어느 스킨에서 불러온 것인지
 * 새 스킨의 화면이 실제로 로드된 뒤에만 true.
 */
export function shouldRemapAfterSkinSwitch(input: {
  pendingFromSkinId: string | null;
  selectedSkinId: string | null | undefined;
  selectedIsHtml: boolean;
  loadedSkinId: string | null;
  loadedScreenCount: number;
}): boolean {
  if (!input.pendingFromSkinId || !input.selectedSkinId || !input.selectedIsHtml) return false;
  if (input.pendingFromSkinId === input.selectedSkinId) return false;
  if (input.loadedSkinId !== input.selectedSkinId) return false;
  return input.loadedScreenCount > 0;
}

export type BuilderSkinChoice = { slug: string; isActive: boolean };

/**
 * 빌더 스킨 <select> 의 기본값.
 * - 저장된 스킨 slug 가 스킨 목록에 있으면(비활성 포함 — 드롭다운에도 `slug === selectedSkinSlug` 로 남음) 그대로 둔다.
 * - 비었거나 목록에 없으면(삭제된 스킨, 예전 기본값 등) 목록 순서대로 첫 번째 활성 스킨,
 *   활성 스킨이 없으면 첫 번째 스킨, 목록이 비면 "".
 * 목록 순서는 GET /api/admin/v1/skins 순서(사용자 스킨 최신순 → 기본 제공 스킨)를 그대로 따른다.
 */
export function resolveBuilderDefaultSkinSlug(
  savedSlug: string | null | undefined,
  skins: BuilderSkinChoice[],
): string {
  const saved = savedSlug?.trim() ?? "";
  if (saved && skins.some((skin) => skin.slug === saved)) return saved;
  return skins.find((skin) => skin.isActive)?.slug ?? skins[0]?.slug ?? "";
}
