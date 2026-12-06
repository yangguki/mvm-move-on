/** Published programs can be newly assigned to a store. */
export function isStoreProgramAssignable(publishedVersion: number | null): boolean {
  return publishedVersion != null;
}

/** Dropdown label; drafts include why they cannot be assigned. */
export function storeProgramOptionLabel(name: string, publishedVersion: number | null): string {
  if (isStoreProgramAssignable(publishedVersion)) return name;
  return `${name} (미발행 — 발행 후 배정 가능)`;
}

/** Unpublished options are disabled unless already selected on this store. */
export function storeProgramOptionDisabled(
  publishedVersion: number | null,
  optionProgramId: string,
  selectedProgramId: string | null,
): boolean {
  if (isStoreProgramAssignable(publishedVersion)) return false;
  return optionProgramId !== selectedProgramId;
}