"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import type { StoreProgramItem } from "./store-programs-cloud";

type Props = {
  items: StoreProgramItem[];
  loading: boolean;
  disabled?: boolean;
  onChange: (items: StoreProgramItem[]) => void;
};

/**
 * 클라우드 지점 수정: 게시 프로그램 노출 체크 + 노출 항목 순서(위/아래).
 * items 는 노출 항목(순서대로) 다음에 미노출 항목(이름순) 순서로 유지한다.
 */
export function StoreProgramsChecklist({ items, loading, disabled, onChange }: Props) {
  const exposed = items.filter((item) => item.isVisible);
  const hidden = items.filter((item) => !item.isVisible);

  function toggle(programId: string, checked: boolean) {
    const target = items.find((item) => item.programId === programId);
    if (!target) return;
    const nextExposed = exposed.filter((item) => item.programId !== programId);
    const nextHidden = hidden.filter((item) => item.programId !== programId);
    if (checked) nextExposed.push({ ...target, isVisible: true });
    else nextHidden.push({ ...target, isVisible: false });
    nextHidden.sort((a, b) => a.name.localeCompare(b.name));
    onChange([...nextExposed, ...nextHidden]);
  }

  function move(index: number, delta: number) {
    const next = [...exposed];
    const to = index + delta;
    if (to < 0 || to >= next.length) return;
    [next[index], next[to]] = [next[to]!, next[index]!];
    onChange([...next, ...hidden]);
  }

  if (loading) return <p className="subtle">프로그램 목록을 불러오는 중이에요…</p>;
  if (items.length === 0) {
    return (
      <p className="subtle" style={{ margin: 0 }}>
        발행된 프로그램이 없어요. 프로그램을 발행한 뒤 지점에 노출할 수 있어요.
      </p>
    );
  }

  const row = (item: StoreProgramItem, index: number | null) => (
    <div
      key={item.programId}
      className="row"
      data-testid="store-program-row"
      data-exposed={item.isVisible ? "1" : "0"}
      style={{ gap: 8, padding: "6px 0", borderBottom: "1px solid var(--border, #e5e7eb)" }}
    >
      {index !== null ? <span className="subtle" style={{ width: 18, textAlign: "right" }}>{index + 1}</span> : <span style={{ width: 18 }} />}
      <label className="row" style={{ gap: 8, flex: 1, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={item.isVisible}
          disabled={disabled}
          onChange={(event) => toggle(item.programId, event.target.checked)}
          aria-label={`${item.name} 노출`}
        />
        <span>{item.name}</span>
        {item.fromLegacy ? <small className="subtle">(기존 지정)</small> : null}
      </label>
      {index !== null ? (
        <span className="row" style={{ gap: 2 }}>
          <button type="button" className="icon-btn" aria-label={`${item.name} 위로`} disabled={disabled || index === 0} onClick={() => move(index, -1)}>
            <ChevronUp className="i i-sm" aria-hidden />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`${item.name} 아래로`}
            disabled={disabled || index === exposed.length - 1}
            onClick={() => move(index, 1)}
          >
            <ChevronDown className="i i-sm" aria-hidden />
          </button>
        </span>
      ) : null}
    </div>
  );

  return (
    <div data-testid="store-programs-checklist">
      <div className="subtle" style={{ fontSize: 12, marginBottom: 4 }}>노출 중 {exposed.length}개 · 위에서부터 TV에 보이는 순서예요</div>
      {exposed.map((item, index) => row(item, index))}
      {hidden.length ? (
        <div className="subtle" style={{ fontSize: 12, margin: "8px 0 4px" }}>노출 안 함</div>
      ) : null}
      {hidden.map((item) => row(item, null))}
    </div>
  );
}
