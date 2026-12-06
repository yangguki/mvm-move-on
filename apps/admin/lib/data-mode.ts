export type MvnDataMode = "api" | "cloud";

export function getDataMode(): MvnDataMode {
  const raw = process.env.NEXT_PUBLIC_MVN_DATA_MODE;
  return raw === "cloud" ? "cloud" : "api";
}

export function isCloudDataMode(): boolean {
  return getDataMode() === "cloud";
}

/** Admin API prefix (always same-origin `/api` in both modes). */
export function apiBaseUrl(): string {
  return "/api";
}

/** Direct URL access to these paths (and nested paths) is blocked in cloud mode. */
export const CLOUD_HIDDEN_NAV_PATHS = ["/audio", "/accounts"] as const;

export const CLOUD_HIDDEN_NAV_NOTICE_KEY = "mvn-cloud-hidden-nav-notice";

function normalizePathname(pathname: string): string {
  const path = pathname.split("?")[0]?.split("#")[0] ?? pathname;
  if (path.length > 1 && path.endsWith("/")) return path.slice(0, -1);
  return path || "/";
}

export function isPathHiddenInCloud(pathname: string): boolean {
  if (!isCloudDataMode()) return false;
  const path = normalizePathname(pathname);
  for (const href of CLOUD_HIDDEN_NAV_PATHS) {
    if (path === href || path.startsWith(`${href}/`)) return true;
  }
  return false;
}

export function isNavHiddenInCloud(href: string): boolean {
  return isPathHiddenInCloud(href);
}

export function consumeCloudHiddenNavNotice(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  if (sessionStorage.getItem(CLOUD_HIDDEN_NAV_NOTICE_KEY) !== "1") return false;
  sessionStorage.removeItem(CLOUD_HIDDEN_NAV_NOTICE_KEY);
  return true;
}