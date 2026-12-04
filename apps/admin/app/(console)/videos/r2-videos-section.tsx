"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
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

type Props = {
  onVideosChanged: () => Promise<void>;
};

export function R2VideosSection({ onVideosChanged }: Props) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [r2Error, setR2Error] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [registerOnUpload, setRegisterOnUpload] = useState(true);
  const [bucketItems, setBucketItems] = useState<R2BucketItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [publicBaseConfigured, setPublicBaseConfigured] = useState(true);
  const [bucketLoading, setBucketLoading] = useState(true);
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [durationNote, setDurationNote] = useState("");
  const [bucketDurations, setBucketDurations] = useState<Record<string, string>>({});
  const bucketDurationProbed = useRef(new Set<string>());

  const loadBucket = useCallback(async (append = false) => {
    if (!append) setBucketLoading(true);
    setR2Error("");
    try {
      const res = await fetchR2BucketList(append && cursor ? { cursor } : undefined);
      setBucketItems((prev) => (append ? [...prev, ...res.items] : res.items));
      setCursor(res.cursor);
      setTruncated(res.truncated);
      setPublicBaseConfigured(res.publicBaseConfigured);
    } catch (caught) {
      setR2Error(caught instanceof ApiError ? caught.message : "R2 버킷 목록을 불러오지 못했어요");
    } finally {
      setBucketLoading(false);
    }
  }, [cursor]);

  useEffect(() => {
    void loadBucket(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load only
  }, []);

  useEffect(() => {
    for (const item of bucketItems) {
      if (!item.url || bucketDurationProbed.current.has(item.key)) continue;
      bucketDurationProbed.current.add(item.key);
      void readMp4DurationSec(item.url).then((sec) => {
        setBucketDurations((prev) => ({
          ...prev,
          [item.key]: formatVideoDuration(sec),
        }));
      });
    }
  }, [bucketItems]);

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
    const validation = validateR2Mp4File(file);
    if (validation) {
      setR2Error(validation);
      return;
    }
    setUploadBusy(true);
    setUploadPct(0);
    setR2Error("");
    setDurationNote("");
    try {
      const durationSec = await measureDuration(file);
      await uploadR2VideoMp4(file, {
        register: registerOnUpload,
        durationSec,
        onProgress: setUploadPct,
      });
      setUploadPct(100);
      await onVideosChanged();
      await loadBucket(false);
    } catch (caught) {
      setR2Error(caught instanceof ApiError ? caught.message : caught instanceof Error ? caught.message : "업로드에 실패했어요");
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
      await loadBucket(false);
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
        await loadBucket(false);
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
        </p>
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginBottom: 10,
            fontSize: 14,
            cursor: uploadBusy ? "wait" : "pointer",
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
            cursor: uploadBusy ? "wait" : "pointer",
            background: "var(--bg-subtle, #f9fafb)",
          }}
          onClick={() => !uploadBusy && fileInputRef.current?.click()}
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
            disabled={uploadBusy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUpload(file);
              e.target.value = "";
            }}
          />
        </div>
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
      </section>

      <section style={{ ...sectionStyle, padding: 0, overflow: "hidden" }}>
        <div style={{ padding: "14px 14px 0" }}>
          <h2 style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 700 }}>R2 버킷 영상</h2>
          <p style={{ margin: 0, fontSize: 13, color: "var(--muted, #6b7280)" }}>
            버킷 객체 목록입니다. 등록하면 아래 운동 영상 목록과 프로그램 빌더에서 선택할 수 있어요.
          </p>
        </div>
        {r2Error ? (
          <p style={{ color: "var(--danger, #b91c1c)", padding: "8px 14px", margin: 0 }} role="alert">
            {r2Error}
          </p>
        ) : null}
        {bucketLoading && bucketItems.length === 0 ? (
          <p style={{ padding: 14, color: "var(--muted, #6b7280)" }}>불러오는 중…</p>
        ) : bucketItems.length === 0 ? (
          <p style={{ padding: 14, color: "var(--muted, #6b7280)" }}>버킷에 MP4가 없어요.</p>
        ) : (
          <div style={{ overflow: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>키</th>
                  <th>크기</th>
                  <th>길이</th>
                  <th>업로드 시각</th>
                  <th>상태</th>
                  <th style={{ width: 280 }}>동작</th>
                </tr>
              </thead>
              <tbody>
                {bucketItems.map((item) => {
                  const registered = Boolean(item.registeredVideoId);
                  const busy = rowBusyKey === item.key;
                  return (
                    <tr key={item.key}>
                      <td>
                        <div className="cell-main" style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis" }}>
                          {item.key}
                        </div>
                      </td>
                      <td>{formatMb(item.size)}</td>
                      <td>{item.url ? (bucketDurations[item.key] ?? "-") : "-"}</td>
                      <td>{formatLocalTime(item.uploaded)}</td>
                      <td>{registered ? "등록됨" : "미등록"}</td>
                      <td>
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {truncated && cursor ? (
          <div style={{ padding: "10px 14px", borderTop: "1px solid var(--border, #e5e7eb)" }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={bucketLoading}
              onClick={() => void loadBucket(true)}
            >
              더 보기
            </button>
          </div>
        ) : null}
      </section>
    </>
  );
}