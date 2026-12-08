"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Folder, Loader2, Upload } from "lucide-react";
import {
  buildR2FolderListRows,
  r2FolderBreadcrumbFromPrefix,
  r2FolderParentPrefix,
  r2VideoUploadFolderBlockedReason,
} from "@mvn/shared";
import { ApiError } from "@/lib/api";
import { formatVideoDuration, readMp4DurationSec } from "@/lib/mp4-duration";
import {
  fetchR2BucketList,
  registerR2BucketVideo,
  uploadR2VideoMp4,
  validateR2Mp4File,
  type R2BucketItem,
} from "@/lib/r2-videos";

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatLocalTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const INITIAL_FOLDER_PREFIX = "videos/";

type Props = {
  onVideosChanged: () => Promise<void>;
  /** 상위 "새로고침" 버튼이 누를 때마다 증가시키면 현재 폴더의 버킷 목록을 다시 불러옵니다. */
  refreshKey?: number;
};

export function R2VideosSection({ onVideosChanged, refreshKey = 0 }: Props) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [folderPrefix, setFolderPrefix] = useState(INITIAL_FOLDER_PREFIX);
  const [r2Error, setR2Error] = useState("");
  const [listError, setListError] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [registerOnUpload, setRegisterOnUpload] = useState(true);
  const [rootUploadNote, setRootUploadNote] = useState("");
  const [bucketItems, setBucketItems] = useState<R2BucketItem[]>([]);
  const [prefixes, setPrefixes] = useState<string[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [publicBaseConfigured, setPublicBaseConfigured] = useState(true);
  const [bucketLoading, setBucketLoading] = useState(true);
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [durationNote, setDurationNote] = useState("");
  const [bucketDurations, setBucketDurations] = useState<Record<string, string>>({});
  const bucketDurationProbed = useRef(new Set<string>());

  const isBucketRoot = folderPrefix === "";
  const uploadBlockedReason = isBucketRoot ? null : r2VideoUploadFolderBlockedReason(folderPrefix);
  const uploadEnabled = !uploadBusy && uploadBlockedReason == null;

  const loadBucket = useCallback(
    async (prefix: string, append = false, cursorArg?: string | null) => {
      if (!append) setBucketLoading(true);
      if (!append) setListError("");
      try {
        const pageCursor = append ? (cursorArg ?? cursor) : undefined;
        const res = await fetchR2BucketList({
          delimiter: "/",
          prefix,
          cursor: pageCursor ?? undefined,
        });
        setBucketItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPrefixes(res.prefixes ?? []);
        setCursor(res.cursor);
        setTruncated(res.truncated);
        setPublicBaseConfigured(res.publicBaseConfigured);
      } catch (caught) {
        setListError(caught instanceof ApiError ? caught.message : "R2 버킷 목록을 불러오지 못했어요");
        if (!append) {
          setBucketItems([]);
          setPrefixes([]);
        }
      } finally {
        setBucketLoading(false);
      }
    },
    [cursor],
  );

  const lastRefreshKey = useRef(refreshKey);

  useEffect(() => {
    bucketDurationProbed.current = new Set();
    setCursor(null);
    void loadBucket(folderPrefix, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when folder changes
  }, [folderPrefix]);

  useEffect(() => {
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    void loadBucket(folderPrefix, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when parent refresh is requested
  }, [refreshKey]);

  useEffect(() => {
    for (const item of bucketItems) {
      if (!item.url || !item.key.toLowerCase().endsWith(".mp4")) continue;
      if (bucketDurationProbed.current.has(item.key)) continue;
      bucketDurationProbed.current.add(item.key);
      void readMp4DurationSec(item.url).then((sec) => {
        setBucketDurations((prev) => ({
          ...prev,
          [item.key]: formatVideoDuration(sec),
        }));
      });
    }
  }, [bucketItems]);

  const rows = useMemo(() => buildR2FolderListRows(prefixes, bucketItems), [prefixes, bucketItems]);
  const crumbs = useMemo(() => r2FolderBreadcrumbFromPrefix(folderPrefix), [folderPrefix]);
  const parentPrefix = r2FolderParentPrefix(folderPrefix);
  const hasMp4 = bucketItems.some((i) => i.key.toLowerCase().endsWith(".mp4"));
  const emptyFolder = !bucketLoading && !listError && prefixes.length === 0 && !hasMp4;

  async function measureDuration(source: File | string): Promise<number | undefined> {
    const sec = await readMp4DurationSec(source);
    if (sec == null) {
      setDurationNote("길이를 읽지 못했어요. 서버 기본값(1초)으로 등록될 수 있어요.");
      return undefined;
    }
    setDurationNote("");
    return sec;
  }

  async function handleUpload(file: File) {
    if (!uploadEnabled) return;
    const validation = validateR2Mp4File(file);
    if (validation) {
      setR2Error(validation);
      return;
    }
    setUploadBusy(true);
    setUploadPct(0);
    setR2Error("");
    setDurationNote("");
    setRootUploadNote("");
    try {
      const durationSec = await measureDuration(file);
      await uploadR2VideoMp4(file, {
        register: registerOnUpload,
        durationSec,
        onProgress: setUploadPct,
        ...(isBucketRoot ? {} : { folder: folderPrefix }),
      });
      setUploadPct(100);
      await onVideosChanged();
      if (isBucketRoot) {
        setRootUploadNote("버킷 루트에서 업로드한 파일은 videos/ 폴더에 저장됩니다.");
        setFolderPrefix(INITIAL_FOLDER_PREFIX);
      } else {
        bucketDurationProbed.current = new Set();
        setBucketDurations({});
        setCursor(null);
        await loadBucket(folderPrefix, false);
      }
    } catch (caught) {
      setR2Error(
        caught instanceof ApiError ? caught.message : caught instanceof Error ? caught.message : "업로드에 실패했어요",
      );
    } finally {
      setUploadBusy(false);
      setTimeout(() => setUploadPct(null), 800);
    }
  }

  async function handleRegister(item: R2BucketItem, durationSec?: number) {
    setRowBusyKey(item.key);
    setR2Error("");
    try {
      await registerR2BucketVideo(item.key, durationSec != null ? { durationSec } : {});
      await onVideosChanged();
      await loadBucket(folderPrefix, false);
    } catch (caught) {
      setR2Error(caught instanceof ApiError ? caught.message : "영상 등록에 실패했어요");
    } finally {
      setRowBusyKey(null);
    }
  }

  async function handleAssignToStep(item: R2BucketItem, durationSec?: number) {
    setRowBusyKey(item.key);
    setR2Error("");
    try {
      if (!item.registeredVideoId) {
        await registerR2BucketVideo(item.key, durationSec != null ? { durationSec } : {});
        await onVideosChanged();
        await loadBucket(folderPrefix, false);
      }
    } catch (caught) {
      setR2Error(caught instanceof ApiError ? caught.message : "영상 등록에 실패했어요");
      setRowBusyKey(null);
      return;
    }
    setRowBusyKey(null);
    router.push("/programs");
  }

  const sectionStyle = {
    border: "1px solid var(--border, #e5e7eb)",
    borderRadius: 8,
    padding: 14,
    marginBottom: 16,
    background: "#fff",
  } as const;

  return (
    <>
      <section style={sectionStyle}>
        <h2 style={{ margin: "0 0 8px", fontSize: 16, fontWeight: 700 }}>R2 업로드</h2>
        <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--muted, #6b7280)" }}>
          MP4를 R2 버킷에 직접 올립니다. 최대 95MB.
          {isBucketRoot ? " (현재 버킷 루트 — 파일은 videos/ 아래에 저장됩니다.)" : null}
        </p>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBottom: 10,
            fontSize: 14,
            cursor: uploadBusy ? "wait" : uploadEnabled ? "pointer" : "not-allowed",
          }}
        >
          <input
            type="checkbox"
            checked={registerOnUpload}
            disabled={uploadBusy}
            onChange={(e) => setRegisterOnUpload(e.target.checked)}
          />
          업로드 후 바로 영상으로 등록
        </label>
        <div
          style={{
            border: "2px dashed var(--border, #e5e7eb)",
            borderRadius: 8,
            padding: "12px 16px",
            display: "flex",
            alignItems: "center",
            gap: 8,
            cursor: uploadBusy ? "wait" : uploadEnabled ? "pointer" : "not-allowed",
            background: "var(--bg-subtle, #f9fafb)",
            opacity: uploadEnabled ? 1 : 0.55,
          }}
          onClick={() => uploadEnabled && fileInputRef.current?.click()}
        >
          {uploadBusy ? (
            <Loader2 className="i" style={{ animation: "spin 1s linear infinite" }} aria-hidden />
          ) : (
            <Upload className="i" aria-hidden />
          )}
          <span>{uploadBusy ? "업로드 중…" : "MP4 파일 선택"}</span>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/mp4,.mp4"
            hidden
            disabled={uploadBusy || !uploadEnabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUpload(file);
              e.target.value = "";
            }}
          />
        </div>
        {!isBucketRoot && uploadBlockedReason ? (
          <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--muted, #6b7280)" }}>{uploadBlockedReason}</p>
        ) : null}
        {rootUploadNote ? (
          <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--muted, #6b7280)" }}>{rootUploadNote}</p>
        ) : null}
        {durationNote ? (
          <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--muted, #6b7280)" }}>{durationNote}</p>
        ) : null}
        {uploadPct != null && (
          <div style={{ marginTop: 10 }}>
            <div
              style={{
                height: 8,
                borderRadius: 4,
                background: "var(--gray-100, #f3f4f6)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${uploadPct}%`,
                  background: "var(--volt-500, #3b82f6)",
                  transition: "width 0.15s",
                }}
              />
            </div>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted, #6b7280)" }}>{uploadPct}%</p>
          </div>
        )}
        {r2Error ? (
          <p style={{ color: "var(--danger, #b91c1c)", margin: "8px 0 0" }} role="alert">
            {r2Error}
          </p>
        ) : null}
      </section>

      <section style={{ ...sectionStyle, padding: 0, overflow: "hidden" }}>
        <div style={{ padding: "14px 14px 0" }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 700 }}>R2 버킷 영상</h2>
          <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--muted, #6b7280)" }}>
            버킷 객체 목록입니다. 등록하면 아래 운동 영상 목록과 프로그램 빌더에서 선택할 수 있어요.
          </p>
          <nav
            aria-label="폴더 경로"
            style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4, fontSize: 14, marginBottom: 8 }}
          >
            {crumbs.map((seg, i) => (
              <span key={seg.prefix || "root"} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                {i > 0 ? <ChevronRight className="i" aria-hidden style={{ width: 14, height: 14, opacity: 0.5 }} /> : null}
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: "2px 6px", fontSize: 13 }}
                  onClick={() => setFolderPrefix(seg.prefix)}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </nav>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ alignSelf: "flex-start", fontSize: 13, marginBottom: 8 }}
            disabled={parentPrefix === null}
            onClick={() => {
              if (parentPrefix !== null) setFolderPrefix(parentPrefix);
            }}
          >
            상위 폴더
          </button>
        </div>
        {listError ? (
          <div style={{ padding: "8px 14px" }}>
            <p style={{ color: "var(--danger, #b91c1c)", margin: "0 0 8px" }} role="alert">
              {listError}
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={bucketLoading}
              onClick={() => void loadBucket(folderPrefix, false)}
            >
              다시 시도
            </button>
          </div>
        ) : bucketLoading && bucketItems.length === 0 && prefixes.length === 0 ? (
          <p style={{ padding: 14, color: "var(--muted, #6b7280)" }}>불러오는 중…</p>
        ) : emptyFolder ? (
          <p style={{ padding: 14, color: "var(--muted, #6b7280)" }}>이 폴더에 영상이 없어요</p>
        ) : (
          <div style={{ overflow: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>이름</th>
                  <th>크기</th>
                  <th>길이</th>
                  <th>업로드 시각</th>
                  <th>상태</th>
                  <th style={{ width: 280 }}>동작</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  if (row.kind === "folder") {
                    return (
                      <tr key={row.prefix}>
                        <td colSpan={6}>
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ justifyContent: "flex-start", gap: 8, padding: "4px 0" }}
                            onClick={() => setFolderPrefix(row.prefix)}
                          >
                            <Folder className="i" aria-hidden />
                            {row.name}
                          </button>
                        </td>
                      </tr>
                    );
                  }
                  const item = bucketItems.find((x) => x.key === row.key);
                  if (!item) return null;
                  const registered = Boolean(item.registeredVideoId);
                  const busy = rowBusyKey === item.key;
                  const isMp4 = row.isMp4;
                  return (
                    <tr key={row.key} style={{ opacity: isMp4 ? 1 : 0.45 }}>
                      <td>
                        <div
                          className="cell-main"
                          style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis" }}
                          title={item.key}
                        >
                          {row.name}
                        </div>
                      </td>
                      <td>{formatMb(item.size)}</td>
                      <td>{item.url && isMp4 ? (bucketDurations[item.key] ?? "-") : "-"}</td>
                      <td>{formatLocalTime(item.uploaded)}</td>
                      <td>{isMp4 ? (registered ? "등록됨" : "미등록") : "-"}</td>
                      <td>
                        {isMp4 ? (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy || registered || !publicBaseConfigured}
                              title={!publicBaseConfigured ? "R2_PUBLIC_BASE_URL 설정 필요" : undefined}
                              onClick={() => {
                                void (async () => {
                                  const durationSec = item.url ? await measureDuration(item.url) : undefined;
                                  await handleRegister(item, durationSec);
                                })();
                              }}
                            >
                              영상으로 등록
                            </button>
                            {!publicBaseConfigured && !registered ? (
                              <span style={{ fontSize: 11, color: "var(--muted, #6b7280)", alignSelf: "center" }}>
                                R2_PUBLIC_BASE_URL 설정 필요
                              </span>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy || (!registered && !publicBaseConfigured)}
                              onClick={() => {
                                void (async () => {
                                  const durationSec = item.url ? await measureDuration(item.url) : undefined;
                                  await handleAssignToStep(item, durationSec);
                                })();
                              }}
                            >
                              {busy ? "처리 중…" : "프로그램 단계에 지정"}
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: "var(--muted, #6b7280)" }}>MP4만 등록할 수 있어요</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {truncated && cursor && !listError ? (
          <div style={{ padding: "10px 14px", borderTop: "1px solid var(--border, #e5e7eb)" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={bucketLoading}
              onClick={() => void loadBucket(folderPrefix, true)}
            >
              더 보기
            </button>
          </div>
        ) : null}
      </section>
    </>
  );
}