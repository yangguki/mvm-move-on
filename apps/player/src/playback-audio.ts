import {
  countdownCueKey,
  defaultBgmUrl,
  defaultCountdownUrl,
  pickDefaultAudioExt,
  resolveBgmUrl,
  resolveCountdownCueUrl,
  resolveGoCueUrl,
  type DefaultAudioExt,
  type ProgramSkin,
} from "@mvn/shared";

const BGM_VOLUME = 0.35;
const CUE_VOLUME = 1;
const UNLOCK_EVENTS = ["pointerdown", "touchstart", "keydown", "click"] as const;

type AudioSkin = Pick<ProgramSkin, "music" | "voicePack">;

/**
 * 플레이어 배경음악(루프)과 카운트다운/시작 음성.
 * - 프로그램에 음악·음성 팩이 있으면 그것을, 없으면(또는 클라우드에서 제거됨) 기본 음원을 씁니다.
 * - 포맷은 canPlayType으로 mp3/ogg 중 재생 가능한 쪽을 고릅니다 (TV 브라우저 대응).
 * - 자동재생이 막히면(NotAllowedError) 다음 사용자 입력(리모컨 키/클릭/터치) 때 다시 시도합니다.
 */
export class PlaybackAudio {
  private readonly base: string;
  private readonly ext: DefaultAudioExt;
  private skin: AudioSkin | undefined;
  private bgm: HTMLAudioElement | null = null;
  private bgmUrl = "";
  private bgmFellBack = false;
  private active = false;
  private paused = false;
  private blocked = false;
  private cueCache = new Map<string, HTMLAudioElement>();
  private spokenKey = "";
  private unlockBound = false;

  constructor(base: string) {
    this.base = base;
    let ext: DefaultAudioExt = "mp3";
    try {
      const probe = document.createElement("audio");
      ext = pickDefaultAudioExt((mime) => probe.canPlayType(mime) !== "");
    } catch {
      /* keep mp3 */
    }
    this.ext = ext;
  }

  /** 재생 시작(또는 프로그램 갱신). 같은 음원이면 이어서 재생합니다. */
  begin(skin: AudioSkin | undefined): void {
    this.skin = skin;
    this.active = true;
    const url = resolveBgmUrl(skin, this.base, this.ext);
    if (!this.bgm || this.bgmUrl !== url) {
      this.disposeBgm();
      const el = document.createElement("audio");
      el.loop = true;
      el.preload = "auto";
      el.volume = BGM_VOLUME;
      el.dataset.mvnBgm = "1";
      el.style.display = "none";
      el.src = url;
      el.addEventListener("error", () => this.fallbackBgm(el));
      document.body.appendChild(el);
      this.bgm = el;
      this.bgmUrl = url;
      this.bgmFellBack = false;
    }
    this.preloadCues();
    this.playBgm();
  }

  /** 사용자 지정 음악을 못 불러오면 기본 배경음악으로 대체(한 번만). bgmUrl 은 요청한 url 로 두어 재생성을 막습니다. */
  private fallbackBgm(el: HTMLAudioElement): void {
    if (this.bgm !== el || this.bgmFellBack) return;
    const fallback = defaultBgmUrl(this.base, this.ext);
    if (this.bgmUrl === fallback) return;
    this.bgmFellBack = true;
    try {
      el.src = fallback;
      el.load();
    } catch {
      /* ignore */
    }
    this.playBgm();
  }

  /** 카운트다운 5~1 과 go 를 미리 만들어 실패(404 등)를 재생 전에 알아채고 기본 음성으로 바꿉니다. */
  private preloadCues(): void {
    for (const left of [5, 4, 3, 2, 1]) {
      const url = resolveCountdownCueUrl(this.skin, left, this.base, this.ext);
      if (url) this.getCue(url, this.defaultCue(left));
    }
    const go = resolveGoCueUrl(this.skin, this.base, this.ext);
    if (go) this.getCue(go, defaultCountdownUrl(this.base, "go", this.ext));
  }

  private defaultCue(left: number): string | null {
    return countdownCueKey(left) ? defaultCountdownUrl(this.base, String(left) as "1" | "2" | "3" | "4" | "5", this.ext) : null;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.bgm) return;
    if (paused) this.bgm.pause();
    else if (this.active) this.playBgm();
  }

  /** 남은 시간 1~5초에 숫자 음성. 같은 (step, 숫자)는 한 번만. */
  countdown(stepKey: string, left: number): void {
    if (!this.active || this.paused) return;
    const key = `${stepKey}:${left}`;
    if (key === this.spokenKey) return;
    const url = resolveCountdownCueUrl(this.skin, left, this.base, this.ext);
    if (!url) return;
    this.spokenKey = key;
    traceAudioCue({ cue: String(left), key: stepKey });
    this.playCue(url, this.defaultCue(left));
  }

  /** 운동 시작 신호 (tag: 기록용, 예 "slot1") */
  go(tag = ""): void {
    if (!this.active || this.paused) return;
    const url = resolveGoCueUrl(this.skin, this.base, this.ext);
    if (!url) return;
    traceAudioCue({ cue: "go", key: tag });
    this.playCue(url, defaultCountdownUrl(this.base, "go", this.ext));
  }

  stop(): void {
    this.active = false;
    this.disposeBgm();
    this.cueCache.forEach((a) => a.pause());
    this.cueCache.clear();
    this.spokenKey = "";
    this.unbindUnlock();
  }

  private playBgm(): void {
    const el = this.bgm;
    if (!el || this.paused) return;
    let p: Promise<void> | undefined;
    try {
      p = el.play();
    } catch {
      this.blocked = true;
      this.bindUnlock();
      return;
    }
    if (p && typeof p.then === "function") {
      p.then(
        () => {
          this.blocked = false;
          this.unbindUnlock();
        },
        (err: unknown) => {
          if ((err as { name?: string } | null)?.name === "NotSupportedError") {
            // 음원을 열 수 없음(404/형식 오류): 기본 배경음악으로 대체
            this.fallbackBgm(el);
            return;
          }
          // 자동재생 정책에 막힘: 다음 사용자 입력에서 재시도
          this.blocked = true;
          this.bindUnlock();
        },
      );
    }
  }

  private getCue(url: string, fallbackUrl: string | null): HTMLAudioElement {
    let a = this.cueCache.get(url);
    if (a) return a;
    a = new Audio(url);
    a.preload = "auto";
    a.volume = CUE_VOLUME;
    this.cueCache.set(url, a);
    if (fallbackUrl && fallbackUrl !== url) {
      const failed = a;
      failed.addEventListener("error", () => {
        // 사용자 지정 음성을 못 불러오면 그 번호의 기본 음성으로 대체하고, 이후에도 기본 음성을 씁니다.
        if (this.cueCache.get(url) !== failed) return;
        const fb = this.getCue(fallbackUrl, null);
        this.cueCache.set(url, fb);
        if (failed.dataset.wantPlay === "1" && this.active && !this.paused) {
          try {
            fb.currentTime = 0;
            const p = fb.play();
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch {
            /* ignore */
          }
        }
      });
    }
    return a;
  }

  private playCue(url: string, fallbackUrl: string | null = null): void {
    try {
      const a = this.getCue(url, fallbackUrl);
      a.dataset.wantPlay = "1";
      a.currentTime = 0;
      const p = a.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* 음성은 부가 기능: 실패해도 재생을 막지 않음 */
    }
  }

  private onUnlock = (): void => {
    if (this.active && this.blocked) this.playBgm();
  };

  private bindUnlock(): void {
    if (this.unlockBound) return;
    this.unlockBound = true;
    UNLOCK_EVENTS.forEach((ev) => window.addEventListener(ev, this.onUnlock, true));
  }

  private unbindUnlock(): void {
    if (!this.unlockBound) return;
    this.unlockBound = false;
    UNLOCK_EVENTS.forEach((ev) => window.removeEventListener(ev, this.onUnlock, true));
  }

  private disposeBgm(): void {
    if (!this.bgm) return;
    try {
      this.bgm.pause();
      this.bgm.removeAttribute("src");
      this.bgm.load();
    } catch {
      /* ignore */
    }
    this.bgm.remove();
    this.bgm = null;
    this.bgmUrl = "";
  }
}

/** QA·검증용 음성 트리거 기록: window.__MVN_AUDIO_TRACE__ 가 배열일 때만 push (평소에는 아무 동작 없음) */
function traceAudioCue(entry: { cue: string; key: string }): void {
  const trace = (globalThis as { __MVN_AUDIO_TRACE__?: unknown }).__MVN_AUDIO_TRACE__;
  if (Array.isArray(trace)) trace.push({ at: Date.now(), ...entry });
}
