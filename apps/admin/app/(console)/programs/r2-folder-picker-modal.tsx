"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Folder, Loader2, Upload } from "lucide-react";
import {
  buildR2FolderListRows,
  formatVideoDuration,
  r2FolderBreadcrumbFromPrefix,
  r2FolderParentPrefix,
  r2VideoUploadFolderBlockedReason,
  type VideoUrlRefLike,
} from "@mvn/shared";
import { ApiError } from "@/lib/api";
import { readMp4DurationSec } from "@/lib/mp4-duration";
import {
  fetchR2BucketList,
  registeredVideoForR2BucketItem,
  uploadR2VideoMp4,
  validateR2Mp4File,
  type R2BucketItem,
  type R2UploadResult,
} from "@/lib/r2-videos";

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatLocalTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ko-KR", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type Props = {
  open: boolean;
  folderPrefix: string;
  onFolderPrefixChange: (prefix: string) => void;
  onClose: () => void;
  publicBaseConfigured: boolean;
  videos: VideoUrlRefLike[];
  pickBusy: boolean;
  pickError: string;
  onPick: (item: R2BucketItem) => void;
  onUploaded?: (result: R2UploadResult) => void;
};

export function R2FolderPickerModal({
  open,
  folderPrefix,
  onFolderPrefixChange,
  onClose,
  publicBaseConfigured,
  videos,
  pickBusy,
  pickError,
  onPick,
  onUploaded,
}: Props) {
  const [items, setItems] = useState<R2BucketItem[]>([]);
  const [prefixes, setPrefixes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [publicBaseOk, setPublicBaseOk] = useState(publicBaseConfigured);
  const [durations, setDurations] = useState<Record<string, string>>({});
  const probed = useRef(new Set<string>());
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState("");

  const load = useCallback(async (prefix: string, append = false, cursorArg?: string | null) => {
      setLoading(true);
      if (!append) setLoadError("");
      try {
        const pageCursor = append ? (cursorArg ?? cursor) : undefined;
        const res = await fetchR2BucketList({
          delimiter: "/",
          prefix,
          cursor: pageCursor ?? undefined,
        });
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPrefixes(res.prefixes ?? []);
        setTruncated(res.truncated);
        setCursor(res.cursor);
        setPublicBaseOk(res.publicBaseConfigured);
      } catch (caught) {
        setLoadError(caught instanceof ApiError ? caught.message : "R2 폴더 목록을 불러오지 못했어요");
        if (!append) {
          setItems([]);
          setPrefixes([]);
        }
      } finally {
        setLoading(false);
      }
  }, [cursor]);

  useEffect(() => {
    if (!open) return;
    probed.current = new Set();
    setDurations({});
    setCursor(null);
    void load(folderPrefix, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when folder or open changes
  }, [open, folderPrefix]);

  useEffect(() => {
    if (!open) return;
    for (const item of items) {
      if (!item.url || !item.key.toLowerCase().endsWith(".mp4")) continue;
      if (probed.current.has(item.key)) continue;
      probed.current.add(item.key);
      void readMp4DurationSec(item.url).then((sec) => {
        setDurations((prev) => ({ ...prev, [item.key]: formatVideoDuration(sec) }));
      });
    }
  }, [open, items]);

  const rows = useMemo(() => buildR2FolderListRows(prefixes, items), [prefixes, items]);
  const crumbs = useMemo(() => r2FolderBreadcrumbFromPrefix(folderPrefix), [folderPrefix]);
  const parentPrefix = r2FolderParentPrefix(folderPrefix);

  async function handleFolderUpload(file: File) {
    if (uploadBusy || pickBusy) return;
    const validation = validateR2Mp4File(file);
    if (validation) {
      setUploadError(validation);
      return;
    }
    if (uploadBlockedReason) {
      setUploadError(uploadBlockedReason);
      return;
    }
    setUploadBusy(true);
    setUploadPct(0);
    setUploadError("");
    try {
      let durationSec: number | undefined;
      const probedSec = await readMp4DurationSec(file);
      if (probedSec != null && probedSec >= 1) {
        durationSec = probedSec;
      }
      const uploaded = await uploadR2VideoMp4(file, {
        folder: folderPrefix,
        register: true,
        durationSec,
        onProgress: setUploadPct,
      });
      setUploadPct(100);
      onUploaded?.(uploaded);
      probed.current = new Set();
      setDurations({});
      setCursor(null);
      await load(folderPrefix, false);
    } catch (caught) {
      setUploadError(
        caught instanceof ApiError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : "업로드에 실패했어요",
      );
    } finally {
      setUploadBusy(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
      setTimeout(() => setUploadPct(null), 800);
    }
  }

  const canPick = publicBaseOk && publicBaseConfigured;
  const uploadBlockedReason = r2VideoUploadFolderBlockedReason(folderPrefix);
  const uploadFolderEnabled =
    canPick && uploadBlockedReason == null && !uploadBusy && !pickBusy;

  const hasMp4 = items.some((i) => i.key.toLowerCase().endsWith(".mp4"));
  const emptyFolder = !loading && !loadError && prefixes.length === 0 && !hasMp4;

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 560, width: "min(560px, 94vw)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>R2 폴더에서 찾아보기</h3>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pickBusy}>
            닫기
          </button>
        </div>
        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {!canPick ? (
            <p style={{ margin: 0, color: "var(--danger, #b91c1c)" }}>R2_PUBLIC_BASE_URL 설정 필요</p>
          ) : null}
          <nav aria-label="폴더 경로" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, fontSize: 14 }}>
            {crumbs.map((seg, i) => (
              <span key={seg.prefix || "root"} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                {i > 0 ? <ChevronRight className="i" aria-hidden style={{ width: 14, height: 14, opacity: 0.5 }} /> : null}
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: "2px 6px", fontSize: 13 }}
                  disabled={pickBusy}
                  onClick={() => onFolderPrefixChange(seg.prefix)}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </nav>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ alignSelf: "flex-start", fontSize: 13 }}
            disabled={parentPrefix === null || pickBusy}
            onClick={() => {
              if (parentPrefix !== null) onFolderPrefixChange(parentPrefix);
            }}
          >
            상위 폴더
          </button>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <input
              ref={uploadInputRef}
              type="file"
              accept="video/mp4,.mp4"
              style={{ display: "none" }}
              disabled={!uploadFolderEnabled}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFolderUpload(file);
              }}
            />
            <button
              type="button"
              className="btn btn-outline"
              style={{ alignSelf: "flex-start", gap: 8 }}
              disabled={!uploadFolderEnabled}
              onClick={() => uploadInputRef.current?.click()}
            >
              {uploadBusy ? (
                <Loader2 className="i spin" aria-hidden />
              ) : (
                <Upload className="i" aria-hidden />
              )}
              이 폴더에 업로드
            </button>
            {uploadPct != null ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted, #6b7280)" }}>업로드 {uploadPct}%</p>
            ) : null}
            {uploadBlockedReason && canPick ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted, #6b7280)" }}>{uploadBlockedReason}</p>
            ) : null}
            {uploadError ? (
              <p style={{ margin: 0, color: "var(--danger, #b91c1c)" }}>{uploadError}</p>
            ) : null}
          </div>

          {loadError ? (
            <div>
              <p style={{ color: "var(--danger, #b91c1c)", margin: "0 0 8px" }}>{loadError}</p>
              <button type="button" className="btn btn-outline" onClick={() => void load(folderPrefix, false)} disabled={loading}>
                다시 시도
              </button>
            </div>
          ) : loading && items.length === 0 && prefixes.length === 0 ? (
            <p style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
              <Loader2 className="i spin" aria-hidden /> 불러오는 중…
            </p>
          ) : emptyFolder ? (
            <p style={{ margin: 0, color: "var(--muted, #6b7280)" }}>이 폴더에 영상이 없어요</p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
              {rows.map((row) => {
                if (row.kind === "folder") {
                  return (
                    <li key={row.prefix}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ width: "100%", justifyContent: "flex-start", gap: 8 }}
                        disabled={pickBusy}
                        onClick={() => onFolderPrefixChange(row.prefix)}
                      >
                        <Folder className="i" aria-hidden />
                        {row.name}
                      </button>
                    </li>
                  );
                }
                const item = items.find((x) => x.key === row.key);
                if (!item) return null;
                const registered = registeredVideoForR2BucketItem(item, videos);
                const disabled = !row.isMp4 || !canPick || pickBusy;
                return (
                  <li key={row.key}>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      style={{
                        width: "100%",
                        justifyContent: "space-between",
                        gap: 8,
                        opacity: row.isMp4 ? 1 : 0.45,
                        textAlign: "left",
                      }}
                      disabled={disabled}
                      onClick={() => onPick(item)}
                    >
                      <span>{row.name}</span>
                      <span style={{ fontSize: 12, color: "var(--muted, #6b7280)", flexShrink: 0 }}>
                        {formatMb(item.size)} · {formatLocalTime(item.uploaded)} · {durations[item.key] ?? "-"}
                        {registered ? " · 등록됨" : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {truncated && !loadError ? (
            <button type="button" className="btn btn-outline" disabled={loading} onClick={() => void load(folderPrefix, true)}>
              더 보기
            </button>
          ) : null}

          {pickError ? <p style={{ margin: 0, color: "var(--danger, #b91c1c)" }}>{pickError}</p> : null}
        </div>
      </div>
    </div>
  );
}