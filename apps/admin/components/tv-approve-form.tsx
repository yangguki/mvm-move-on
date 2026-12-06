"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { ApiError, api } from "@/lib/api";

export type TvApproveStore = { id: string; name: string };

type Props = {
  stores: TvApproveStore[];
  onSuccess?: () => void | Promise<void>;
  className?: string;
  style?: CSSProperties;
};

export function TvApproveForm({ stores, onSuccess, className = "card pair-box", style }: Props) {
  const [pairingCode, setPairingCode] = useState("");
  const [pairingStoreId, setPairingStoreId] = useState("");
  const [pairingStatus, setPairingStatus] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [pairingMsg, setPairingMsg] = useState("");

  async function approvePairing(event: FormEvent) {
    event.preventDefault();
    if (!pairingStoreId) {
      setPairingStatus("error");
      setPairingMsg("지점을 선택해 주세요");
      return;
    }
    if (!/^\d{6}$/.test(pairingCode)) {
      setPairingStatus("error");
      setPairingMsg("6자리 숫자 코드가 필요해요");
      return;
    }
    const chosenStore = stores.find((s) => s.id === pairingStoreId);
    setPairingStatus("loading");
    setPairingMsg("");
    try {
      const res = await api<{ ok: boolean; device: { code: string; name: string }; store?: { name: string } }>(
        "/admin/v1/approve-pairing",
        {
          method: "POST",
          body: JSON.stringify({ code: pairingCode, storeId: pairingStoreId }),
        },
      );
      setPairingStatus("success");
      const storeName = res.store?.name ?? chosenStore?.name ?? "";
      setPairingMsg(`TV 승인 완료 (${storeName}): ${res.device.code}`);
      setPairingCode("");
      await onSuccess?.();
      setTimeout(() => {
        setPairingStatus("idle");
        setPairingMsg("");
      }, 3000);
    } catch (caught) {
      setPairingStatus("error");
      setPairingMsg(caught instanceof ApiError ? caught.message : "승인 실패");
    }
  }

  return (
    <form className={className} onSubmit={(event) => void approvePairing(event)} style={style}>
      <span style={{ fontWeight: 600, marginRight: 8 }}>TV 승인</span>
      <select
        className="input"
        style={{ width: 160 }}
        aria-label="승인할 지점"
        value={pairingStoreId}
        onChange={(e) => setPairingStoreId(e.target.value)}
        required
      >
        <option value="">지점 선택</option>
        {stores.map((store) => (
          <option key={store.id} value={store.id}>
            {store.name}
          </option>
        ))}
      </select>
      <input
        className="input"
        style={{ width: 120 }}
        placeholder="6자리 코드"
        value={pairingCode}
        onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        maxLength={6}
      />
      <button type="submit" className="btn btn-primary btn-sm" disabled={pairingStatus === "loading"}>
        {pairingStatus === "loading" ? "승인 중..." : "승인"}
      </button>
      {pairingMsg ? (
        <span style={{ marginLeft: 12, color: pairingStatus === "success" ? "var(--volt-700)" : "var(--err-700)" }}>
          {pairingMsg}
        </span>
      ) : null}
    </form>
  );
}