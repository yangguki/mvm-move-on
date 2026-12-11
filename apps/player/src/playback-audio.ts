import {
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
      document.body.appendChild(el);
      this.bgm = el;
      this.bgmUrl = url;
    }
    this.playBgm();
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
    this.playCue(url);
  }

  /** 운동 시작 신호 */
  go(): void {
    if (!this.active || this.paused) return;
    const url = resolveGoCueUrl(this.skin, this.base, this.ext);
    if (url) this.playCue(url);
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
        () => {
          // 자동재생 정책에 막힘: 다음 사용자 입력에서 재시도
          this.blocked = true;
          this.bindUnlock();
        },
      );
    }
  }

  private playCue(url: string): void {
    try {
      let a = this.cueCache.get(url);
      if (!a) {
        a = new Audio(url);
        a.preload = "auto";
        a.volume = CUE_VOLUME;
        this.cueCache.set(url, a);
      }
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
