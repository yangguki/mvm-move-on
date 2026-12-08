/** Trim only leading/trailing whitespace, then require an exact store-name match. */
export function storeNameMatchesConfirmation(storeName: string, typed: string): boolean {
  return typed.trim() === storeName.trim();
}
