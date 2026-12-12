"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { api } from "@/lib/api";
import type { CloudAudio, CloudVoicePack } from "@/lib/audio-cloud";

type Props = {
  musicId?: string;
  voicePackId?: string;
  onChange: (next: { musicId?: string | null; voicePackId?: string | null }) => void;
};

/** 클라우드 모드 빌더: 배경음악·카운트다운 음성 선택 + 미리듣기 */
export function BuilderAudioCloud({ musicId, voicePackId, onChange }: Props) {
  const [music, setMusic] = useState<CloudAudio[]>([]);
  const [packs, setPacks] = useState<CloudVoicePack[]>([]);
  const [playing, setPlaying] = useState<"music" | "voice" | null>(null);
  const [hint, setHint] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all([
      api<{ items: CloudAudio[] }>("/admin/v1/audio?kind=music"),
      api<{ items: CloudVoicePack[] }>("/admin/v1/voice-packs"),
    ])
      .then(([m, p]) => {
        if (!alive) return;
        setMusic(m.items);
        setPacks(p.items);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      audioRef.current?.pause();
    };
  }, []);

  function stop() {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(null);
  }

  function play(which: "music" | "voice", url: string) {
    if (playing === which) {
      stop();
      return;
    }
    stop();
    setHint("");
    const el = new Audio(url);
    el.addEventListener("ended", () => setPlaying((cur) => (cur === which ? null : cur)));
    el.addEventListener("error", () => {
      setPlaying((cur) => (cur === which ? null : cur));
      setHint("미리듣기를 재생할 수 없어요");
    });
    audioRef.current = el;
    setPlaying(which);
    void el.play().catch(() => {
      setPlaying((cur) => (cur === which ? null : cur));
      setHint("미리듣기를 재생할 수 없어요");
    });
  }

  function previewMusic() {
    if (playing === "music") {
      stop();
      return;
    }
    const item = music.find((m) => m.id === musicId);
    if (!item) {
      stop();
      setHint("기본 배경음악 사용");
      return;
    }
    play("music", item.url);
  }

  function previewVoice() {
    if (playing === "voice") {
      stop();
      return;
    }
    const pack = packs.find((p) => p.id === voicePackId);
    const cue = pack ? (pack.resolvedCues.countdown5 ?? pack.resolvedCues.go) : null;
    if (!cue) {
      stop();
      setHint("기본 음성 사용");
      return;
    }
    play("voice", cue.url);
  }

  const selectedMusicMissing = !!musicId && music.length > 0 && !music.some((m) => m.id === musicId);
  const selectedPackMissing = !!voicePackId && packs.length > 0 && !packs.some((p) => p.id === voicePackId);

  return (
    <div
      className="insp-body"
      data-testid="builder-audio-cloud"
      style={{ borderBottom: "1px solid var(--border, #e5e7eb)", paddingBottom: 12, marginBottom: 4 }}
    >
      <div className="field">
        <span className="label">배경음악</span>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <select
            className="input"
            style={{ flex: 1, minWidth: 0 }}
            data-testid="builder-music-select"
            value={musicId ?? ""}
            onChange={(event) => {
              stop();
              setHint("");
              onChange({ musicId: event.target.value || null });
            }}
          >
            <option value="">기본(설정 안 함)</option>
            {selectedMusicMissing ? <option value={musicId}>삭제된 배경음악</option> : null}
            {music.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-label={playing === "music" ? "배경음악 미리듣기 정지" : "배경음악 미리듣기"}
            onClick={previewMusic}
          >
            {playing === "music" ? <Square className="i i-sm" aria-hidden /> : <Play className="i i-sm" aria-hidden />}
          </button>
        </div>
        <small data-testid="builder-music-default-hint">설정하지 않으면 기본 음악이 재생돼요</small>
      </div>
      <div className="field">
        <span className="label">카운트다운 음성</span>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <select
            className="input"
            style={{ flex: 1, minWidth: 0 }}
            data-testid="builder-voice-select"
            value={voicePackId ?? ""}
            onChange={(event) => {
              stop();
              setHint("");
              onChange({ voicePackId: event.target.value || null });
            }}
          >
            <option value="">기본(설정 안 함)</option>
            {selectedPackMissing ? <option value={voicePackId}>삭제된 음성 팩</option> : null}
            {packs.map((pack) => (
              <option key={pack.id} value={pack.id}>
                {pack.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-label={playing === "voice" ? "카운트다운 음성 미리듣기 정지" : "카운트다운 음성 미리듣기"}
            onClick={previewVoice}
          >
            {playing === "voice" ? <Square className="i i-sm" aria-hidden /> : <Play className="i i-sm" aria-hidden />}
          </button>
        </div>
        <small data-testid="builder-voice-default-hint" style={{ display: "block" }}>
          설정하지 않으면 기본 카운트다운 음성(5·4·3·2·1)이 나와요
        </small>
      </div>
      {hint ? (
        <small role="status" data-testid="builder-audio-hint" style={{ display: "block" }}>
          {hint}
        </small>
      ) : null}
    </div>
  );
}
