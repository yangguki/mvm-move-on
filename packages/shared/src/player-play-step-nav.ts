export type PlayStepNavResult = { kind: "goto"; index: number } | { kind: "done" } | { kind: "restart" };

/** Next/prev play-item index with end-of-program and first-item restart rules. */
export function resolvePlayStepNav(
  currentIndex: number,
  itemCount: number,
  direction: "next" | "prev",
): PlayStepNavResult {
  if (itemCount <= 0) return { kind: "done" };
  const last = itemCount - 1;
  if (direction === "next") {
    if (currentIndex >= last) return { kind: "done" };
    return { kind: "goto", index: currentIndex + 1 };
  }
  if (currentIndex <= 0) return { kind: "restart" };
  return { kind: "goto", index: currentIndex - 1 };
}