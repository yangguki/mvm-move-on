"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Ellipsis, Plus, X } from "lucide-react";
import {
  isStoreProgramAssignable,
  storeNameMatchesConfirmation,
  storeProgramOptionDisabled,
  storeProgramOptionLabel,
} from "@mvn/shared";
import { TvApproveForm } from "@/components/tv-approve-form";
import { ApiError, api } from "@/lib/api";
import { isCloudDataMode } from "@/lib/data-mode";
import { StoreProgramsChecklist } from "./store-programs-checklist";
import { loadStorePrograms, saveStorePrograms, type StoreProgramItem } from "./store-programs-cloud";

type Store = {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  tvCount: number;
  online: number;
  offline: number;
  programName: string | null;
  program: { id: string; name: string } | null;
  skin: { name: string; tone: string } | null;
  exposedCount?: number;
  state: "ok" | "err" | "info" | "neutral";
};

type Program = { id: string; name: string; publishedVersion: number | null };

function serializePrograms(items: StoreProgramItem[]): string {
  return JSON.stringify(items.map((item) => [item.programId, item.isVisible]));
}

const LABEL = { ok: "정상", err: "확인 필요", info: "일부 오프라인", neutral: "대기" };

export function StoresScreen() {
  const [items, setItems] = useState<Store[]>([]);
  const [summary, setSummary] = useState({ storeCount: 0, tvCount: 0 });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [editStore, setEditStore] = useState<Store | null>(null);
  const [editName, setEditName] = useState("");
  const [editProgramId, setEditProgramId] = useState<string | null>(null);
  const [editIsActive, setEditIsActive] = useState(true);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [deleteStore, setDeleteStore] = useState<Store | null>(null);
  const [deleteNameInput, setDeleteNameInput] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const cloudMode = isCloudDataMode();
  const [programItems, setProgramItems] = useState<StoreProgramItem[]>([]);
  const [programItemsInitial, setProgramItemsInitial] = useState("");
  const [programItemsLoading, setProgramItemsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const deleteNameRef = useRef<HTMLInputElement | null>(null);
  async function load() {
    const data = await api<{ summary: { storeCount: number; tvCount: number }; items: Store[] }>("/admin/v1/stores");
    setSummary(data.summary);
    setItems(data.items);
  }

  async function loadPrograms() {
    const data = await api<{ items: Program[] }>("/admin/v1/programs");
    setPrograms(data.items.filter((p) => p.name));
  }

  useEffect(() => {
    void load().catch((caught) => setError(caught instanceof ApiError ? caught.message : "지점을 불러오지 못했어요"));
    if (!isCloudDataMode()) void loadPrograms().catch(() => {});
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!deleteStore) return;
    deleteNameRef.current?.focus();
  }, [deleteStore]);

  async function create(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api("/admin/v1/stores", { method: "POST", body: JSON.stringify({ name, code }) });
      setName("");
      setCode("");
      setOpen(false);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "지점을 추가하지 못했어요");
    }
  }

  function openEdit(store: Store) {
    setEditStore(store);
    setEditName(store.name);
    setEditProgramId(store.program?.id ?? null);
    setEditIsActive(store.isActive);
    setMenuOpen(null);
    if (isCloudDataMode()) {
      setProgramItems([]);
      setProgramItemsInitial("");
      setProgramItemsLoading(true);
      loadStorePrograms(store.id)
        .then((list) => {
          setProgramItems(list);
          setProgramItemsInitial(serializePrograms(list));
        })
        .catch((caught) => setError(caught instanceof ApiError ? caught.message : "지점 프로그램을 불러오지 못했어요"))
        .finally(() => setProgramItemsLoading(false));
    }
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editStore) return;
    setError("");
    try {
      const initialProgramId = editStore.program?.id ?? null;
      const programChanged = editProgramId !== initialProgramId;
      const payload: { name: string; isActive: boolean; programId?: string | null } = {
        name: editName.trim(),
        isActive: editIsActive,
      };
      if (programChanged) payload.programId = editProgramId;
      if (cloudMode) {
        // 클라우드: 이름·활성 상태는 PATCH(프로그램 지정은 보내지 않음), 노출 목록은 PUT. 한 번의 저장으로 처리한다.
        setSaving(true);
        await api(`/admin/v1/stores/${editStore.id}`, {
          method: "PATCH",
          body: JSON.stringify({ name: payload.name, isActive: payload.isActive }),
        });
        if (!programItemsLoading && serializePrograms(programItems) !== programItemsInitial) {
          await saveStorePrograms(editStore.id, programItems);
        }
      } else {
        await api(`/admin/v1/stores/${editStore.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      }
      setEditStore(null);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "지점을 수정하지 못했어요");
      if (cloudMode) await load().catch(() => {});
    } finally {
      setSaving(false);
    }
  }

  function openDelete(store: Store) {
    setMenuOpen(null);
    setDeleteNameInput("");
    setDeleteError("");
    setDeleteStore(store);
  }

  function closeDelete() {
    setDeleteStore(null);
    setDeleteNameInput("");
    setDeleteError("");
  }

  async function confirmDelete(event: FormEvent) {
    event.preventDefault();
    if (!deleteStore) return;
    if (!storeNameMatchesConfirmation(deleteStore.name, deleteNameInput)) return;
    setDeleteError("");
    const id = deleteStore.id;
    try {
      await api(`/admin/v1/stores/${id}`, { method: "DELETE" });
      closeDelete();
      await load();
    } catch (caught) {
      // 서버가 삭제를 막은 경우(연결된 TV·지정된 프로그램 등) 모달 안에 서버 문구를 보여 준다.
      setDeleteError(caught instanceof ApiError ? caught.message : "지점을 삭제하지 못했어요");
    }
  }

  async function toggleActive(store: Store) {
    setMenuOpen(null);
    setError("");
    try {
      await api(`/admin/v1/stores/${store.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !store.isActive }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "지점 상태를 변경하지 못했어요");
    }
  }

  const attention = items.filter((store) => store.offline > 0).length;
  const hasPublishedProgram = programs.some((p) => isStoreProgramAssignable(p.publishedVersion));
  const selectedProgram = programs.find((p) => p.id === editProgramId);
  const showUnpublishedAssignedNote =
    !!editProgramId &&
    selectedProgram != null &&
    !isStoreProgramAssignable(selectedProgram.publishedVersion);

  return (
    <div className="ops">
      <div className="page-head">
        <div>
          <h1 className="t-title">지점</h1>
          <p>
            등록된 지점 {summary.storeCount}곳 · 연결된 TV {summary.tvCount}대예요
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setOpen((value) => !value)}>
          <Plus className="i" aria-hidden />
          지점 추가
        </button>
      </div>
      {error ? <p className="form-error">{error}</p> : null}
      <TvApproveForm
        stores={items.filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name }))}
        onSuccess={() => load()}
        style={{ marginBottom: 16 }}
      />
      {open ? (
        <form className="card pair-box" onSubmit={(event) => void create(event)}>
          <input className="input" style={{ width: 220 }} placeholder="지점 이름" value={name} onChange={(event) => setName(event.target.value)} required />
          <input className="input" style={{ width: 120 }} placeholder="코드" value={code} onChange={(event) => setCode(event.target.value)} required />
          <button type="submit" className="btn btn-primary btn-sm">
            추가
          </button>
        </form>
      ) : null}
      <div className="filters">
        <div className="seg">
          <span className="on">
            전체 <span className="count">{summary.storeCount}</span>
          </span>
          <span>
            확인 필요 <span className="count" style={{ color: "var(--err-700)" }}>{attention}</span>
          </span>
        </div>
      </div>
      <div className="card table-card">
        <table className="table">
          <thead>
            <tr>
              <th>지점</th>
              <th>TV</th>
              <th>온라인</th>
              <th>오프라인</th>
              <th>오늘 편성</th>
              {cloudMode ? <th>노출 프로그램</th> : null}
              <th>스킨</th>
              <th>상태</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((store) => (
              <tr key={store.id}>
                <td>
                  <div className="cell-main">{store.name}</div>
                  <div className="cell-sub mono">{store.code}</div>
                </td>
                <td className="num">{store.tvCount}대</td>
                <td className="num">{store.online}</td>
                <td className="num" style={{ color: store.offline ? "var(--err-700)" : undefined, fontWeight: store.offline ? 650 : undefined }}>
                  {store.offline}
                </td>
                <td className={store.programName ? undefined : "subtle"}>{store.programName ?? "—"}</td>
                {cloudMode ? (
                  <td className={store.exposedCount ? undefined : "subtle"} data-testid="store-exposed-count">
                    {store.exposedCount ? `노출 ${store.exposedCount}개` : "없음"}
                  </td>
                ) : null}
                <td>
                  {store.skin ? (
                    <span className="row" style={{ gap: 8 }}>
                      <span className="swatch" style={{ background: store.skin.tone }} />
                      {store.skin.name}
                    </span>
                  ) : (
                    <span className="subtle">—</span>
                  )}
                </td>
                <td>
                  <span className={`badge badge-${store.state}`}>
                    <span className="dot" />
                    {LABEL[store.state]}
                  </span>
                </td>
                <td style={{ textAlign: "right", position: "relative" }}>
                  <button type="button" className="icon-btn" aria-label={`${store.name} 더보기`} onClick={() => setMenuOpen(menuOpen === store.id ? null : store.id)}>
                    <Ellipsis className="i" aria-hidden />
                  </button>
                  {menuOpen === store.id && (
                    <div ref={menuRef} className="dropdown-menu" style={{ position: "absolute", right: 0, top: "100%", zIndex: 50 }}>
                      <button type="button" onClick={() => openEdit(store)}>수정</button>
                      <button type="button" onClick={() => void toggleActive(store)}>{store.isActive ? "비활성화" : "활성화"}</button>
                      <button type="button" onClick={() => openDelete(store)} style={{ color: "var(--err-700)" }}>삭제</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="table-foot">
          <span>{summary.storeCount}곳</span>
        </div>
      </div>
      {editStore && (
        <div className="modal-backdrop" onClick={() => setEditStore(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>지점 수정</h2>
              <button type="button" className="icon-btn" onClick={() => setEditStore(null)} aria-label="닫기">
                <X className="i" aria-hidden />
              </button>
            </div>
            <form onSubmit={(event) => void saveEdit(event)}>
              <div className="modal-body">
                <div className="field">
                  <label>지점 이름</label>
                  <input className="input" value={editName} onChange={(e) => setEditName(e.target.value)} required />
                </div>
                <div className="field">
                  <label>코드 (읽기 전용)</label>
                  <input className="input" value={editStore.code} disabled />
                </div>
                {cloudMode ? (
                  <div className="field">
                    <label>노출 프로그램</label>
                    <StoreProgramsChecklist
                      items={programItems}
                      loading={programItemsLoading}
                      disabled={saving}
                      onChange={setProgramItems}
                    />
                    <p className="subtle" style={{ marginTop: 8 }}>
                      체크한 프로그램만 이 지점 TV에 보여요. 새로 발행한 프로그램은 체크하기 전까지 어느 지점에도 보이지 않아요.
                    </p>
                  </div>
                ) : (
                <div className="field">
                  <label>프로그램</label>
                  <select className="input" value={editProgramId ?? ""} onChange={(e) => setEditProgramId(e.target.value || null)}>
                    <option value="">선택 안 함</option>
                    {programs.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        disabled={storeProgramOptionDisabled(p.publishedVersion, p.id, editProgramId)}
                      >
                        {storeProgramOptionLabel(p.name, p.publishedVersion)}
                      </option>
                    ))}
                  </select>
                  {!hasPublishedProgram ? (
                    <p className="subtle" style={{ marginTop: 8 }}>
                      발행된 프로그램이 없어요. 프로그램을 발행한 뒤 지점에 배정할 수 있어요.
                    </p>
                  ) : null}
                  {showUnpublishedAssignedNote ? (
                    <p className="subtle" style={{ marginTop: 8 }}>
                      현재 지정된 프로그램은 미발행 상태예요. 다른 항목을 저장할 때는 그대로 유지되며, 발행 후에만 새 프로그램으로
                      바꿀 수 있어요.
                    </p>
                  ) : null}
                </div>
                )}
                <div className="field" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input type="checkbox" id="isActive" checked={editIsActive} onChange={(e) => setEditIsActive(e.target.checked)} />
                  <label htmlFor="isActive">활성 상태</label>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn" onClick={() => setEditStore(null)}>취소</button>
                <button type="submit" className="btn btn-primary" disabled={saving || (cloudMode && programItemsLoading)}>
                  {saving ? "저장 중…" : "저장"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {deleteStore && (
        <div className="modal-backdrop" onClick={closeDelete}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="store-delete-title">
            <div className="modal-header">
              <h2 id="store-delete-title">지점을 삭제할까요?</h2>
              <button type="button" className="icon-btn" onClick={closeDelete} aria-label="닫기">
                <X className="i" aria-hidden />
              </button>
            </div>
            <form onSubmit={(event) => void confirmDelete(event)}>
              <div className="modal-body">
                <p>
                  '{deleteStore.name}' 지점을 삭제하면 지점 정보만 삭제되고, 프로그램과 영상은 그대로 남아요. 연결된 TV가 있거나 프로그램이 지정돼 있으면 삭제할 수 없어요. 삭제한 뒤에는 되돌릴 수 없어요.
                </p>
                <div className="field" style={{ marginTop: 16 }}>
                  <label htmlFor="store-delete-name">
                    확인을 위해 지점 이름 '{deleteStore.name}'을 그대로 입력해 주세요.
                  </label>
                  <input
                    id="store-delete-name"
                    ref={deleteNameRef}
                    className="input"
                    value={deleteNameInput}
                    onChange={(e) => setDeleteNameInput(e.target.value)}
                    autoComplete="off"
                    aria-invalid={deleteNameInput.length > 0 && !storeNameMatchesConfirmation(deleteStore.name, deleteNameInput)}
                    aria-describedby={deleteNameInput.length > 0 && !storeNameMatchesConfirmation(deleteStore.name, deleteNameInput) ? "store-delete-mismatch" : undefined}
                  />
                  {deleteNameInput.length > 0 && !storeNameMatchesConfirmation(deleteStore.name, deleteNameInput) ? (
                    <p id="store-delete-mismatch" className="form-error" style={{ marginTop: 8, marginBottom: 0 }}>
                      지점 이름이 일치하지 않아요.
                    </p>
                  ) : null}
                </div>
              </div>
              {deleteError ? (
                <p className="form-error" role="alert" style={{ margin: "0 20px 12px" }}>
                  {deleteError}
                </p>
              ) : null}
              <div className="modal-footer">
                <button type="button" className="btn" onClick={closeDelete}>취소</button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ background: "var(--err-700)" }}
                  disabled={!storeNameMatchesConfirmation(deleteStore.name, deleteNameInput)}
                >
                  지점 삭제
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
