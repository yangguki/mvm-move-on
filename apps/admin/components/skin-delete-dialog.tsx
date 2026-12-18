"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { ApiError, api } from "@/lib/api";

export type SkinDeleteBlockReason = "in_use" | "last_builtin" | "no_fallback";

export type SkinDeleteTarget = {
  id: string;
  name: string;
  screenCount?: number;
  deleteBlockedReason?: SkinDeleteBlockReason | null;
  usedInPrograms?: string[];
  deviceCount?: number;
};

type ConflictBody = {
  message?: string;
  reason?: SkinDeleteBlockReason;
  programs?: string[];
  deviceCount?: number;
};

export const SKIN_DELETE_LAST_BUILTIN_MESSAGE =
  "마지막으로 남은 기본 제공 스킨은 삭제할 수 없어요. 새 TV를 승인할 때 기본 스킨으로 쓰여요.";

/** 스킨 목록 카드와 스킨 상세가 함께 쓰는 삭제 확인 창. 차단 규칙(프로그램에서 사용 중, 마지막 기본 제공 스킨)은 서버와 같다. TV(devices.skin_id) 연결은 삭제를 막지 않고, 삭제할 때 서버가 다른 스킨으로 옮긴다. */
export function SkinDeleteDialog({
  skin,
  onClose,
  onDeleted,
}: {
  skin: SkinDeleteTarget;
  onClose: () => void;
  onDeleted: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [serverBlock, setServerBlock] = useState<SkinDeleteBlockReason | null>(null);
  const [serverDetail, setServerDetail] = useState<{ programs: string[]; deviceCount: number }>({ programs: [], deviceCount: 0 });

  const blocked = serverBlock ?? skin.deleteBlockedReason ?? null;
  const programs = serverBlock ? serverDetail.programs : skin.usedInPrograms ?? [];
  const deviceCount = serverBlock ? serverDetail.deviceCount : skin.deviceCount ?? 0;
  const screenCount = skin.screenCount ?? 0;

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await api(`/admin/v1/skins/${skin.id}`, { method: "DELETE" });
      await onDeleted();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        const body = caught.data as ConflictBody | undefined;
        if (body?.reason === "last_builtin" || body?.reason === "no_fallback") {
          setServerBlock(body.reason);
        } else {
          setServerBlock("in_use");
          setServerDetail({ programs: body?.programs ?? [], deviceCount: body?.deviceCount ?? 0 });
        }
        if (!body?.reason) setError(caught.message);
      } else {
        setError(caught instanceof ApiError ? caught.message : "스킨을 삭제하지 못했어요");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <div
        className="modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="skin-delete-title"
        data-testid="skin-delete-dialog"
      >
        <div className="modal-header">
          <h2 id="skin-delete-title">{blocked ? "스킨을 삭제할 수 없어요" : "스킨을 삭제할까요?"}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="닫기" disabled={busy}>
            <X className="i" aria-hidden />
          </button>
        </div>
        <div className="modal-body">
          {blocked === "last_builtin" ? (
            <p data-testid="skin-delete-blocked">{SKIN_DELETE_LAST_BUILTIN_MESSAGE}</p>
          ) : blocked === "in_use" ? (
            <div data-testid="skin-delete-blocked">
              <p>'{skin.name}' 스킨은 프로그램에서 사용 중이라 삭제할 수 없어요. 프로그램에서 다른 스킨으로 바꾼 뒤 다시 시도해 주세요.</p>
              {programs.length > 0 ? <p style={{ marginTop: 8 }}>프로그램: {programs.join(", ")}</p> : null}
            </div>
          ) : blocked === "no_fallback" ? (
            <p data-testid="skin-delete-blocked">TV가 이 스킨을 쓰고 있는데 옮길 다른 스킨이 없어 삭제할 수 없어요.</p>
          ) : (
            <p>
              '{skin.name}' 스킨을 삭제하면 이 스킨의 화면{screenCount > 0 ? ` ${screenCount}개` : ""}까지 전부 지워져요. 삭제한 뒤에는 되돌릴 수 없어요.
              {deviceCount > 0 ? (
                <>
                  {" "}
                  <span data-testid="skin-delete-device-note">
                    이 스킨으로 연결된 TV {deviceCount}대는 다른 기본 스킨으로 자동으로 옮겨져요.
                  </span>
                </>
              ) : null}
            </p>
          )}
          {error ? (
            <p className="form-error" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
              {error}
            </p>
          ) : null}
        </div>
        <div className="modal-footer">
          {blocked ? (
            <button type="button" className="btn" onClick={onClose}>닫기</button>
          ) : (
            <>
              <button type="button" className="btn" onClick={onClose} disabled={busy}>취소</button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ background: "var(--err-700)" }}
                disabled={busy}
                data-testid="skin-delete-confirm"
                onClick={() => void confirm()}
              >
                {busy ? "삭제 중…" : "스킨 삭제"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
