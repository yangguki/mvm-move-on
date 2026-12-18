"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { skinDetailPath } from "@/lib/admin-paths";
import { api, ApiError } from "@/lib/api";
import { Ellipsis, Plus } from "lucide-react";
import { SkinDeleteDialog, type SkinDeleteBlockReason } from "@/components/skin-delete-dialog";
import { SkinCardThumbnail, type SkinPreviewScreen } from "./skin-card-thumbnail";

type SkinItem = {
  id: string;
  slug: string;
  name: string;
  tone: string;
  kind?: string;
  isActive: boolean;
  screenCount?: number;
  programCount?: number;
  usedInPrograms: string[];
  previewScreen: SkinPreviewScreen | null;
  isBuiltin?: boolean;
  storeCount?: number;
  deleteBlockedReason?: SkinDeleteBlockReason | null;
};

export function SkinsView() {
  const [skins, setSkins] = useState<SkinItem[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: SkinItem[] }>("/admin/v1/skins");
      setSkins(
        data.items.map((skin) => ({
          ...skin,
          programCount: skin.programCount ?? skin.usedInPrograms?.length ?? 0,
        })),
      );
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "스킨을 불러오지 못했어요");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleActive(skin: SkinItem) {
    setError("");
    try {
      await api(`/admin/v1/skins/${skin.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !skin.isActive }),
      });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "스킨 활성 상태를 바꾸지 못했어요");
    }
  }

  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SkinItem | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="t-title">스킨</h1>
          <p>TV 화면 테마 목록입니다. 카드를 누르면 상세로 이동해요.</p>
        </div>
        <div className="row">
          <Link href="/skins/new" className="btn btn-primary">
            <Plus className="i" aria-hidden />
            새 스킨
          </Link>
        </div>
      </div>
      {error ? <p className="form-error" style={{ marginTop: -8 }}>{error}</p> : null}
      {loading ? <p className="subtle">불러오는 중…</p> : null}
      {!loading && skins.length === 0 ? <p className="subtle">등록된 스킨이 없어요.</p> : null}
      <div className="tpl-grid">
        {skins.map((skin) => (
          <div
            key={skin.id}
            className="tpl"
            style={{
              opacity: skin.isActive ? 1 : 0.62,
            }}
          >
          <Link
            href={skinDetailPath(skin.id)}
            style={{
              display: "block",
              textDecoration: "none",
              color: "inherit",
            }}
          >
            <SkinCardThumbnail
              previewScreen={skin.kind === "html" ? skin.previewScreen : null}
              tone={skin.tone}
              name={skin.name}
            />
            <b>{skin.name}</b>
            <small>
              화면 {skin.screenCount ?? 0}개 · 프로그램 {skin.programCount ?? 0}개
              {skin.kind === "html" ? " · HTML" : ""}
              {!skin.isActive ? " · 비활성" : ""}
            </small>
          </Link>
          <button
            type="button"
            className="icon-btn"
            aria-label={`${skin.name} 더보기`}
            aria-haspopup="menu"
            data-testid="skin-card-menu-button"
            style={{ position: "absolute", top: 10, right: 10, background: "var(--surface)", border: "1px solid var(--border)" }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMenuOpen(menuOpen === skin.id ? null : skin.id);
            }}
          >
            <Ellipsis className="i" aria-hidden />
          </button>
          {menuOpen === skin.id ? (
            <div
              ref={menuRef}
              className="dropdown-menu"
              role="menu"
              data-testid="skin-card-menu"
              style={{ position: "absolute", right: 10, top: 46, zIndex: 50 }}
            >
              <button
                type="button"
                role="menuitem"
                data-testid="skin-card-menu-toggle-active"
                onClick={() => {
                  setMenuOpen(null);
                  void toggleActive(skin);
                }}
              >
                {skin.isActive ? "비활성화" : "활성화"}
              </button>
              <button
                type="button"
                role="menuitem"
                style={{ color: "var(--err-700)" }}
                data-testid="skin-card-menu-delete"
                onClick={() => {
                  setMenuOpen(null);
                  setDeleteTarget(skin);
                }}
              >
                삭제
              </button>
            </div>
          ) : null}
          </div>
        ))}
      </div>
      {deleteTarget ? (
        <SkinDeleteDialog
          skin={{
            id: deleteTarget.id,
            name: deleteTarget.name,
            screenCount: deleteTarget.screenCount,
            deleteBlockedReason: deleteTarget.deleteBlockedReason,
            usedInPrograms: deleteTarget.usedInPrograms,
            deviceCount: deleteTarget.storeCount,
          }}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => {
            setDeleteTarget(null);
            void load();
          }}
        />
      ) : null}
    </>
  );
}