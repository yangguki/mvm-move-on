import { nestError } from "./http";

export const PROGRAM_SAVE_REV_REQUIRED_MESSAGE = "rev가 필요해요. 새로고침 후 다시 시도해 주세요";

export function programSaveMissingRevResponse(rev: unknown): Response | null {
  if (typeof rev !== "number" || !Number.isFinite(rev)) {
    return nestError(PROGRAM_SAVE_REV_REQUIRED_MESSAGE, 400);
  }
  return null;
}