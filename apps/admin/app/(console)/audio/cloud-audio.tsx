"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic2, Music2, Pencil, Play, Plus, Square, Trash2, Upload, X } from "lucide-react";
import { api } from "@/lib/api";
import {
  VOICE_CUES,
  audioErrorMessage,
  cueFromFileName,
  formatAudioDuration,
  formatAudioSize,
  uploadCloudAudio,
  validateAudioFile,
  type CloudAudio,
  type CloudVoicePack,
  type VoiceCueKey,
} from "@/lib/audio-cloud";

const BORDER = "1px solid var(--border, #e5e7eb)";
const MUTED = { color: "var(--muted, #6b7280)" } as const;

export default function CloudAudioPage() {
  const [tab, setTab] = useState<"music" | "voice">("music");
  const [music, setMusic] = useState<CloudAudio[]>([]);
  const [packs, setPacks] = useState<CloudVoicePack[]>([]);
  const [selectedPackId, setSelectedPackId] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [newPackName, setNewPackName] = useState("");
  const [packRename, setPackRename] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const bulkInputRef = useRef<HTMLInputElement | null>(null);
  const slotInputRef = useRef<HTMLInputElement | null>(null);
  const slotTargetRef = useRef<VoiceCueKey | null>(null);

  const reload = useCallback(async () => {
    const [audio, voice] = await Promise.all([
      api<{ items: CloudAudio[] }>("/admin/v1/audio?kind=music"),
      api<{ items: CloudVoicePack[] }>("/admin/v1/voice-packs"),
    ]);
    setMusic(audio.items);
    setPacks(voice.items);
    setSelectedPackId((current) => (voice.items.some((p) => p.id === current) ? current : (voice.items[0]?.id ?? "")));
    setLoaded(true);
  }, []);

  useEffect(() => {
    void reload().catch((caught) => setError(audioErrorMessage(caught, "오디오를 불러오지 못했어요")));
    return () => {
      audioRef.current?.pause();
    };
  }, [reload]);

  const selectedPack = packs.find((p) => p.id === selectedPackId) ?? null;

  function stopPlayback() {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlayingId(null);
  }

  function togglePlay(playId: string, url: string) {
    if (playingId === playId) {
      stopPlayback();
      return;
    }
    stopPlayback();
    const el = new Audio(url);
    el.addEventListener("ended", () => setPlayingId((cur) => (cur === playId ? null : cur)));
    el.addEventListener("error", () => {
      setPlayingId((cur) => (cur === playId ? null : cur));
      setError("재생할 수 없어요. 파일 주소를 확인해 주세요");
    });
    audioRef.current = el;
    setPlayingId(playId);
    void el.play().catch(() => {
      setPlayingId((cur) => (cur === playId ? null : cur));
      setError("재생할 수 없어요. 파일 주소를 확인해 주세요");
    });
  }

  async function run(task: () => Promise<void>, fallback: string, subject?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (caught) {
      setError(audioErrorMessage(caught, fallback, subject));
    } finally {
      setBusy(false);
    }
  }

  /* ---------- 배경음악 ---------- */

  async function uploadMusicFiles(files: File[]) {
    await run(async () => {
      const failures: string[] = [];
      for (const file of files) {
        try {
          const invalid = validateAudioFile(file, "music");
          if (invalid) throw new Error(invalid);
          await uploadCloudAudio(file, "music");
        } catch (caught) {
          failures.push(`${file.name}: ${audioErrorMessage(caught, "업로드에 실패했어요")}`);
        }
      }
      await reload();
      if (failures.length) setError(failures.join("\n"));
    }, "업로드에 실패했어요");
  }

  async function renameMusic(id: string) {
    const name = renameValue.trim();
    if (!name) return;
    await run(async () => {
      await api(`/admin/v1/audio/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
      setRenamingId(null);
      await reload();
    }, "이름을 바꾸지 못했어요");
  }

  async function deleteMusic(item: CloudAudio) {
    if (!window.confirm(`'${item.name}' 배경음악을 삭제할까요?`)) return;
    if (playingId === item.id) stopPlayback();
    await run(async () => {
      await api(`/admin/v1/audio/${item.id}`, { method: "DELETE" });
      await reload();
    }, "삭제에 실패했어요", "이 배경음악은");
  }

  /* ---------- 음성 팩 ---------- */

  async function createPack() {
    const name = newPackName.trim();
    if (!name) {
      setError("음성 팩 이름을 입력해 주세요");
      return;
    }
    await run(async () => {
      const created = await api<CloudVoicePack>("/admin/v1/voice-packs", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setNewPackName("");
      await reload();
      setSelectedPackId(created.id);
    }, "음성 팩을 만들지 못했어요");
  }

  async function renamePack() {
    if (!selectedPack || packRename == null) return;
    const name = packRename.trim();
    if (!name) return;
    await run(async () => {
      await api(`/admin/v1/voice-packs/${selectedPack.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
      setPackRename(null);
      await reload();
    }, "이름을 바꾸지 못했어요");
  }

  /** 정리용: 더 이상 쓰지 않는 음성 파일을 지운다. 다른 곳에서 쓰면(409) 그대로 둔다. */
  async function dropVoiceAudioQuietly(ids: Array<string | undefined>) {
    for (const id of ids) {
      if (!id) continue;
      try {
        await api(`/admin/v1/audio/${id}`, { method: "DELETE" });
      } catch {
        /* 사용 중이거나 이미 없으면 그대로 둔다 */
      }
    }
  }

  async function deletePack() {
    if (!selectedPack) return;
    if (!window.confirm(`'${selectedPack.name}' 음성 팩을 삭제할까요?`)) return;
    const pack = selectedPack;
    stopPlayback();
    await run(async () => {
      await api(`/admin/v1/voice-packs/${pack.id}`, { method: "DELETE" });
      await dropVoiceAudioQuietly(Object.values(pack.cues));
      await reload();
    }, "삭제에 실패했어요", "이 음성 팩은");
  }

  async function assignCue(pack: CloudVoicePack, cue: VoiceCueKey, file: File) {
    const invalid = validateAudioFile(file, "voice");
    if (invalid) throw new Error(invalid);
    const previous = pack.cues[cue];
    const uploaded = await uploadCloudAudio(file, "voice");
    try {
      await api(`/admin/v1/voice-packs/${pack.id}/cues/${cue}`, {
        method: "PUT",
        body: JSON.stringify({ audioId: uploaded.id }),
      });
    } catch (caught) {
      await dropVoiceAudioQuietly([uploaded.id]);
      throw caught;
    }
    if (previous && previous !== uploaded.id) await dropVoiceAudioQuietly([previous]);
  }

  async function uploadSlot(cue: VoiceCueKey, file: File) {
    if (!selectedPack) return;
    const pack = selectedPack;
    await run(async () => {
      await assignCue(pack, cue, file);
      await reload();
    }, "업로드에 실패했어요");
  }

  /** 여러 파일: 파일명에 1~5 또는 go 가 있으면 해당 칸으로 자동 배정한다. */
  async function uploadBulk(files: File[]) {
    if (!selectedPack) {
      setError("먼저 음성 팩을 만들거나 선택해 주세요");
      return;
    }
    const pack = selectedPack;
    await run(async () => {
      const done: string[] = [];
      const skipped: string[] = [];
      const taken = new Set<VoiceCueKey>();
      for (const file of files) {
        const cue = cueFromFileName(file.name);
        if (!cue) {
          skipped.push(`${file.name} (칸을 알 수 없어요)`);
          continue;
        }
        if (taken.has(cue)) {
          skipped.push(`${file.name} (같은 칸에 이미 배정됨)`);
          continue;
        }
        try {
          await assignCue(pack, cue, file);
          taken.add(cue);
          done.push(`${VOICE_CUES.find((c) => c.key === cue)?.label}`);
        } catch (caught) {
          skipped.push(`${file.name} (${audioErrorMessage(caught, "업로드에 실패했어요")})`);
        }
      }
      await reload();
      if (done.length) setNotice(`${done.join("·")} 칸에 배정했어요`);
      if (skipped.length) setError(`배정하지 못한 파일: ${skipped.join(", ")}`);
    }, "업로드에 실패했어요");
  }

  async function clearSlot(cue: VoiceCueKey) {
    if (!selectedPack) return;
    const pack = selectedPack;
    const previous = pack.cues[cue];
    if (playingId === `cue:${pack.id}:${cue}`) stopPlayback();
    await run(async () => {
      await api(`/admin/v1/voice-packs/${pack.id}/cues/${cue}`, { method: "DELETE" });
      await dropVoiceAudioQuietly([previous]);
      await reload();
    }, "비우지 못했어요");
  }

  const dropProps = (handler: (files: File[]) => void) => ({
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      if (files.length) handler(files);
    },
  });

  const dropZoneStyle: React.CSSProperties = {
    border: "2px dashed var(--border, #e5e7eb)",
    borderRadius: 8,
    padding: "12px 16px",
    display: "flex",
    alignItems: "center",
    gap: 8,
    cursor: busy ? "wait" : "pointer",
    background: "var(--bg-subtle, #f9fafb)",
    marginBottom: 16,
  };

  return (
    <div style={{ padding: "24px 28px", maxWidth: 1100 }}>
      <header style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>오디오</h1>
        <p style={{ margin: "6px 0 0", fontSize: 14, ...MUTED }}>
          배경음악과 카운트다운 음성 팩을 관리해요. mp3만 가능하고, 배경음악 최대 20MB · 음성 최대 2MB예요.
        </p>
      </header>

      <div className="seg" style={{ marginBottom: 16, display: "inline-flex" }}>
        <button type="button" className={tab === "music" ? "on" : undefined} onClick={() => setTab("music")}>
          <Music2 className="i i-sm" aria-hidden /> 배경음악
        </button>
        <button
          type="button"
          className={tab === "voice" ? "on" : undefined}
          onClick={() => {
            stopPlayback();
            setTab("voice");
          }}
        >
          <Mic2 className="i i-sm" aria-hidden /> 음성 팩
        </button>
      </div>

      {error ? (
        <p style={{ color: "var(--danger, #b91c1c)", marginBottom: 12, whiteSpace: "pre-line" }} role="alert" data-testid="audio-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p style={{ color: "#15803d", marginBottom: 12 }} role="status">
          {notice}
        </p>
      ) : null}

      {tab === "music" ? (
        <section>
          <div
            {...dropProps((files) => void uploadMusicFiles(files))}
            style={dropZoneStyle}
            onClick={() => !busy && musicInputRef.current?.click()}
          >
            <Upload className="i" aria-hidden />
            <span>mp3 파일을 드래그하거나 클릭해서 업로드</span>
            <input
              ref={musicInputRef}
              type="file"
              accept=".mp3,audio/mpeg"
              multiple
              hidden
              data-testid="music-upload-input"
              disabled={busy}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) void uploadMusicFiles(files);
              }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
            {music.map((item) => {
              const playing = playingId === item.id;
              return (
                <div key={item.id} style={{ border: BORDER, borderRadius: 8, background: "#fff", padding: "12px 14px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      aria-label={playing ? "정지" : "미리듣기"}
                      onClick={() => togglePlay(item.id, item.url)}
                    >
                      {playing ? <Square className="i i-sm" aria-hidden /> : <Play className="i i-sm" aria-hidden />}
                    </button>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      {renamingId === item.id ? (
                        <input
                          className="input"
                          autoFocus
                          value={renameValue}
                          maxLength={100}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void renameMusic(item.id);
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                        />
                      ) : (
                        <strong style={{ fontSize: 14, lineHeight: 1.3, wordBreak: "break-all" }}>{item.name}</strong>
                      )}
                      <div style={{ fontSize: 12, marginTop: 2, ...MUTED }}>
                        {formatAudioDuration(item.durationSec)}
                        {item.sizeBytes ? ` · ${formatAudioSize(item.sizeBytes)}` : ""}
                      </div>
                    </div>
                  </div>
                  <div style={{ marginTop: 10, display: "flex", gap: 4 }}>
                    {renamingId === item.id ? (
                      <>
                        <button type="button" className="btn btn-primary btn-sm" style={{ flex: 1 }} disabled={busy} onClick={() => void renameMusic(item.id)}>
                          저장
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" style={{ flex: 1 }} onClick={() => setRenamingId(null)}>
                          취소
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ flex: 1 }}
                          onClick={() => {
                            setRenamingId(item.id);
                            setRenameValue(item.name);
                          }}
                        >
                          <Pencil className="i i-sm" aria-hidden />
                          이름 변경
                        </button>
                        <button type="button" className="btn btn-secondary btn-sm" style={{ flex: 1 }} disabled={busy} onClick={() => void deleteMusic(item)}>
                          <Trash2 className="i i-sm" aria-hidden />
                          삭제
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {loaded && music.length === 0 ? (
            <p style={{ padding: 20, ...MUTED }}>등록된 배경음악이 없어요. 없으면 기본 배경음악이 재생돼요.</p>
          ) : null}
        </section>
      ) : (
        <section style={{ display: "grid", gridTemplateColumns: "minmax(220px, 280px) 1fr", gap: 20, alignItems: "start" }}>
          <div>
            <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              <input
                className="input"
                placeholder="새 음성 팩 이름"
                value={newPackName}
                maxLength={100}
                onChange={(e) => setNewPackName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void createPack()}
              />
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void createPack()}>
                <Plus className="i i-sm" aria-hidden />
                만들기
              </button>
            </div>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
              {packs.map((pack) => {
                const filled = Object.values(pack.cues).filter(Boolean).length;
                const active = pack.id === selectedPackId;
                return (
                  <li key={pack.id}>
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        setPackRename(null);
                        setSelectedPackId(pack.id);
                      }}
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "10px 12px",
                        border: active ? "1px solid var(--volt-500, #3b82f6)" : BORDER,
                        background: active ? "var(--bg-subtle, #f3f4f6)" : "#fff",
                        borderRadius: 8,
                        cursor: "pointer",
                      }}
                    >
                      <strong style={{ fontSize: 14 }}>{pack.name}</strong>
                      <small style={{ display: "block", ...MUTED }}>{filled}/6 칸 설정됨</small>
                    </button>
                  </li>
                );
              })}
            </ul>
            {loaded && packs.length === 0 ? (
              <p style={{ fontSize: 13, ...MUTED }}>음성 팩이 없어요. 없으면 기본 카운트다운 음성이 재생돼요.</p>
            ) : null}
          </div>

          <div>
            {selectedPack ? (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                  {packRename != null ? (
                    <>
                      <input
                        className="input"
                        style={{ maxWidth: 240 }}
                        autoFocus
                        value={packRename}
                        maxLength={100}
                        onChange={(e) => setPackRename(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void renamePack();
                          if (e.key === "Escape") setPackRename(null);
                        }}
                      />
                      <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void renamePack()}>
                        저장
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPackRename(null)}>
                        취소
                      </button>
                    </>
                  ) : (
                    <>
                      <h2 style={{ fontSize: 17, margin: 0 }}>{selectedPack.name}</h2>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPackRename(selectedPack.name)}>
                        <Pencil className="i i-sm" aria-hidden />
                        이름 변경
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void deletePack()}>
                        <Trash2 className="i i-sm" aria-hidden />
                        팩 삭제
                      </button>
                    </>
                  )}
                </div>

                <div
                  {...dropProps((files) => void uploadBulk(files))}
                  style={dropZoneStyle}
                  onClick={() => !busy && bulkInputRef.current?.click()}
                >
                  <Upload className="i" aria-hidden />
                  <span>
                    여러 mp3를 한 번에 올리면 파일명(1~5, go)에 맞춰 칸에 자동 배정돼요
                  </span>
                  <input
                    ref={bulkInputRef}
                    type="file"
                    accept=".mp3,audio/mpeg"
                    multiple
                    hidden
                    data-testid="voice-bulk-input"
                    disabled={busy}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (files.length) void uploadBulk(files);
                    }}
                  />
                </div>

                <input
                  ref={slotInputRef}
                  type="file"
                  accept=".mp3,audio/mpeg"
                  hidden
                  data-testid="voice-slot-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    const cue = slotTargetRef.current;
                    e.target.value = "";
                    if (file && cue) void uploadSlot(cue, file);
                  }}
                />

                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 10 }}>
                  {VOICE_CUES.map((cue) => {
                    const resolved = selectedPack.resolvedCues[cue.key];
                    const playId = `cue:${selectedPack.id}:${cue.key}`;
                    const playing = playingId === playId;
                    return (
                      <div key={cue.key} data-testid={`slot-${cue.key}`} style={{ border: BORDER, borderRadius: 8, padding: "10px 12px", background: "#fff" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <strong style={{ fontSize: 15 }}>{cue.label}</strong>
                          {resolved ? (
                            <span style={{ fontSize: 11, padding: "2px 6px", borderRadius: 4, background: "#16a34a20", color: "#16a34a" }}>
                              설정됨
                            </span>
                          ) : null}
                        </div>
                        <div style={{ fontSize: 12, margin: "6px 0 10px", minHeight: 34, wordBreak: "break-all", ...MUTED }}>
                          {resolved ? (
                            <>
                              {resolved.name}
                              <br />
                              {formatAudioDuration(resolved.durationSec)}
                            </>
                          ) : (
                            "기본 음성 사용"
                          )}
                        </div>
                        <div style={{ display: "flex", gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            aria-label={playing ? "정지" : "미리듣기"}
                            disabled={!resolved}
                            onClick={() => resolved && togglePlay(playId, resolved.url)}
                          >
                            {playing ? <Square className="i i-sm" aria-hidden /> : <Play className="i i-sm" aria-hidden />}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            style={{ flex: 1 }}
                            disabled={busy}
                            onClick={() => {
                              slotTargetRef.current = cue.key;
                              slotInputRef.current?.click();
                            }}
                          >
                            <Upload className="i i-sm" aria-hidden />
                            {resolved ? "교체" : "업로드"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            aria-label="비우기"
                            title="비우기 (기본 음성 사용)"
                            disabled={busy || !resolved}
                            onClick={() => void clearSlot(cue.key)}
                          >
                            <X className="i i-sm" aria-hidden />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p style={{ padding: 20, ...MUTED }}>왼쪽에서 음성 팩을 만들거나 선택해 주세요.</p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
