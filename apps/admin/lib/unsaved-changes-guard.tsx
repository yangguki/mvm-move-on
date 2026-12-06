"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";

export const UNSAVED_LEAVE_MESSAGE =
  "저장하지 않은 변경 사항이 있어요. 이 페이지를 나가면 변경 내용이 사라져요. 나갈까요?";

type UnsavedChangesGuardValue = {
  setDirty: (dirty: boolean) => void;
  confirmIfDirty: () => boolean;
  isDirty: () => boolean;
};

const UnsavedChangesGuardContext = createContext<UnsavedChangesGuardValue | null>(null);

function isModifiedClick(event: MouseEvent) {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function sameDocumentNavigation(href: string): boolean {
  try {
    const target = new URL(href, window.location.href);
    if (target.origin !== window.location.origin) return false;
    if (target.protocol !== "http:" && target.protocol !== "https:") return false;
    const current = window.location;
    if (target.pathname === current.pathname && target.search === current.search) {
      return target.hash.length > 0;
    }
    return true;
  } catch {
    return false;
  }
}

export function UnsavedChangesGuardProvider({ children }: { children: ReactNode }) {
  const dirtyRef = useRef(false);

  const setDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);

  const isDirty = useCallback(() => dirtyRef.current, []);

  const confirmIfDirty = useCallback(() => {
    if (!dirtyRef.current) return true;
    return window.confirm(UNSAVED_LEAVE_MESSAGE);
  }, []);

  useEffect(() => {
    const onDocumentClick = (event: MouseEvent) => {
      if (!dirtyRef.current || event.defaultPrevented || isModifiedClick(event)) return;
      const anchor = (event.target as Element | null)?.closest("a[href]");
      if (!anchor) return;
      if (anchor.getAttribute("target") === "_blank") return;
      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
        return;
      }
      if (!sameDocumentNavigation(rawHref)) return;
      if (!window.confirm(UNSAVED_LEAVE_MESSAGE)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", onDocumentClick, true);
    return () => document.removeEventListener("click", onDocumentClick, true);
  }, []);

  const value = useMemo(
    () => ({
      setDirty,
      confirmIfDirty,
      isDirty,
    }),
    [setDirty, confirmIfDirty, isDirty],
  );

  return <UnsavedChangesGuardContext.Provider value={value}>{children}</UnsavedChangesGuardContext.Provider>;
}

export function useUnsavedChangesGuard(): UnsavedChangesGuardValue {
  const ctx = useContext(UnsavedChangesGuardContext);
  if (!ctx) {
    throw new Error("useUnsavedChangesGuard must be used within UnsavedChangesGuardProvider");
  }
  return ctx;
}