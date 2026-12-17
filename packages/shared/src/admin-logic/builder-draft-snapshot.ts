/** 빌더 dirty 비교용 step 필드 (UI 전용 필드 제외). */
export type BuilderDirtyStep = {
  kind: string;
  label: string;
  subtitle: string | null;
  seconds: number;
  repeatCount?: number;
  /** 영상 단계 시간을 직접 입력함 (저장되는 값이라 dirty 비교에 포함) */
  durationManual?: boolean;
  videoId: string | null;
  /** 분할 화면 슬롯별 영상([1].. 사용, [0] 은 videoId). 없으면 생략 → 기존 dirty 키와 동일 */
  slotVideoIds?: Array<string | null>;
  /** 분할 화면 슬롯별 반복/시간 (빌더 입력 상태). 없으면 생략 → 기존 dirty 키와 동일 */
  slotTimings?: Array<{ repeatCount?: number; seconds?: number; durationManual?: boolean } | null>;
  screenId: string | null;
  groupKey: string | null;
  groupLabel: string | null;
  groupRepeat: number | null;
};

export function stripStaleBuilderStepVideoIds<
  T extends Pick<BuilderDirtyStep, "videoId" | "screenId" | "slotVideoIds">,
>(stepList: T[], screens: Array<{ id: string; hasVideoSlot: boolean }>): T[] {
  return stepList.map((step) => {
    if (!step.screenId?.trim()) return step;
    if (!step.videoId?.trim() && !step.slotVideoIds) return step;
    const screen = screens.find((s) => s.id === step.screenId);
    if (screen && !screen.hasVideoSlot) {
      if (step.slotVideoIds) {
        const { slotVideoIds: _drop, ...rest } = step as T & { slotTimings?: unknown };
        delete (rest as { slotTimings?: unknown }).slotTimings;
        return { ...rest, videoId: null } as T;
      }
      return { ...step, videoId: null };
    }
    return step;
  });
}

export function normalizeBuilderDirtySteps<
  T extends BuilderDirtyStep & { durationUserEdited?: boolean },
>(stepList: T[]): BuilderDirtyStep[] {
  return stepList.map(
    ({
      kind,
      label,
      subtitle,
      seconds,
      repeatCount,
      durationManual,
      videoId,
      slotVideoIds,
      slotTimings,
      screenId,
      groupKey,
      groupLabel,
      groupRepeat,
    }) => ({
      kind,
      label,
      subtitle,
      seconds,
      repeatCount,
      durationManual: durationManual ? true : undefined,
      videoId,
      ...(slotVideoIds && slotVideoIds.some((id, slot) => slot > 0 && id) ? { slotVideoIds: slotVideoIds.map((id, slot) => (slot === 0 ? null : id || null)) } : {}),
      ...(slotTimings && slotTimings.some(Boolean)
        ? {
            slotTimings: slotTimings.map((t) =>
              t ? { repeatCount: t.repeatCount, seconds: t.seconds, durationManual: t.durationManual ? true : undefined } : null,
            ),
          }
        : {}),
      screenId,
      groupKey,
      groupLabel,
      groupRepeat,
    }),
  );
}

export function builderDraftSnapshotKey(
  name: string,
  skinSlug: string,
  skinOpts: Record<string, unknown>,
  stepList: BuilderDirtyStep[],
): string {
  return JSON.stringify({ name, skin: { id: skinSlug, options: skinOpts }, steps: stepList });
}