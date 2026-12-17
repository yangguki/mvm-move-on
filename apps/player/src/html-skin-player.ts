import {
  buildHtmlSkinSrcdoc,
  collectMp4PreloadTargets,
  createMediaPool,
  createPlaybackCountdownController,
  createPreloadProgress,
  HTML_SKIN_NEXT_HAS_VIDEO_TOKEN,
  MP4_PRELOAD_MAX_WAIT_MS,
  parseHtmlSkinStepText,
  parseYouTubeVideoId,
  PLAYBACK_COUNTDOWN_FALLBACK_MS,
  computeHtmlSkinSlotOverlayBox,
  directMediaSlotOverlayCss,
  htmlSkinSlotKey,
  normalizeHtmlSkinSlotBorderRadius,
  normalizeHtmlSkinSlotClipPath,
  resolveSplitSlotTick,
  splitSlotHighlightStyle,
  resolvePlayStepNav,
  resolveStepScreen,
  screenHasNextVideoSlot,
  youtubeCoverTransform,
  youtubeThumbnailUrl,
  youtubeWrapperSlotOverlayCss,
  type HtmlSkinScreensMap,
  type MediaPool,
  type PlayItem,
  type PublishedSnapshot,
  type SkinScreenSnapshot,
} from "@mvn/shared";
import { PlaybackAudio } from "./playback-audio";
import { stepStartGoTag, tickAudioCues } from "./split-set-audio";
import { loadYouTubeIframeApi, youtubePlayerVars, type YouTubeIframeApi } from "./youtube-iframe-api";

type HtmlSkinProgram = PublishedSnapshot & {
  playItems: PlayItem[];
  publishedVersion: number;
  publishedAt: string;
};

type SlotRect = { left: number; top: number; width: number; height: number; clipPath?: string; borderRadius?: string };

type SlotMount = {
  slot: "main" | "next";
  /** 분할 화면 추가 슬롯 번호(1..). 없으면 0 = 기존 단일 슬롯 */
  slotIndex?: number;
  el: HTMLElement;
  kind: "video" | "youtube" | "thumbnail";
  pooled?: boolean;
  onPlaying?: () => void;
  ytPlayer?: {
    destroy: () => void;
    pauseVideo: () => void;
    playVideo: () => void;
    getIframe?: () => HTMLIFrameElement;
  };
};

const FALLBACK_HTML = `
<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;background:#111;color:#fff;font-family:system-ui,sans-serif">
  <h1 style="font-size:64px;margin:0 0 24px">{{label}}</h1>
  <p style="font-size:120px;margin:0;color:{{pointColor}}">{{remainingSec}}</p>
  <div data-mvn-video style="width:640px;height:360px;background:#333;margin-top:32px;border-radius:16px"></div>
</div>
`.trim();

const FALLBACK_CSS = "";

export type HtmlSkinPlayerCallbacks = {
  onDone: () => void;
  onPreloadProgress?: (settled: number, total: number) => void;
  onPreloadWaitEnd?: () => void;
};

export class HtmlSkinPlayer {
  private wrap: HTMLElement;
  private iframe: HTMLIFrameElement | null = null;
  private slotMounts: SlotMount[] = [];
  private timer: number | null = null;
  private index = 0;
  private program: HtmlSkinProgram | null = null;
  private callbacks: HtmlSkinPlayerCallbacks;
  private scale = 1;
  private stageOffsetX = 0;
  private stageOffsetY = 0;
  /** "main"/"next" = 슬롯 0 (기존), "main:1" 등 = 분할 화면 추가 슬롯 */
  private slotRects: Record<string, SlotRect | undefined> = {};
  private resizeObserver: ResizeObserver | null = null;
  private relayoutRaf: number | null = null;
  private paused = false;
  private tickLeft = 0;
  private tickItem: PlayItem | null = null;
  private tickPlayIndex = 0;
  /** 분할 화면 세트 순차 진행: 현재 슬롯(0..). slotDurationsSec 없는 단계는 항상 0 */
  private activeSlot = 0;
  private currentScreen: SkinScreenSnapshot | null = null;
  private currentItem: PlayItem | null = null;
  private mountGeneration = 0;
  private playbackCountdownStartGen = 0;
  private startGeneration = 0;
  /** `startGeneration` value for which preload wait already finished (showStep 0 ran once). */
  private preloadWaitDoneGen = 0;
  private preloadWaitTimer: number | null = null;
  private mediaPool: MediaPool<HTMLVideoElement> | null = null;
  private preloadUrlById = new Map<string, string>();
  private lastStepNavAt = 0;
  private static readonly STEP_NAV_DEBOUNCE_MS = 250;
  private readonly audio = new PlaybackAudio(import.meta.env.BASE_URL);
  private readonly playbackCountdown = createPlaybackCountdownController({
    fallbackMs: PLAYBACK_COUNTDOWN_FALLBACK_MS,
    schedule: (fn, ms) => window.setTimeout(fn, ms),
    cancel: (id) => window.clearTimeout(id as number),
    onStart: () => {
      if (this.playbackCountdownStartGen !== this.mountGeneration) return;
      if (!this.paused) {
        // 운동 단계 시작 신호(go). 5초 이하 단계는 카운트다운 숫자와 겹치지 않게 생략
        // 세트 순차 진행 단계는 첫 슬롯(1set) 길이 기준
        const goTag = stepStartGoTag(this.tickItem);
        if (goTag) this.audio.go(goTag);
        this.startTickTimer();
      }
    },
  });

  constructor(wrap: HTMLElement, callbacks: HtmlSkinPlayerCallbacks) {
    this.wrap = wrap;
    this.callbacks = callbacks;
    window.addEventListener("message", this.onMessage);
    window.addEventListener("resize", this.relayout);
    this.resizeObserver = new ResizeObserver(() => this.relayout());
    this.resizeObserver.observe(wrap);
  }

  destroy(): void {
    this.startGeneration += 1;
    this.clearPreloadWaitTimer();
    this.playbackCountdown.dispose();
    this.stopTimer();
    this.audio.stop();
    this.clearSlotMounts();
    this.disposeMediaPool();
    if (this.iframe) this.iframe.remove();
    this.iframe = null;
    if (this.relayoutRaf != null) {
      cancelAnimationFrame(this.relayoutRaf);
      this.relayoutRaf = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener("message", this.onMessage);
    window.removeEventListener("resize", this.relayout);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.audio.setPaused(paused);
    if (paused) {
      this.stopTimer();
    } else if (this.playbackCountdown.hasStarted()) {
      this.startTickTimer();
    }
    this.syncSlotPlaybackPaused();
  }

  /** Remote next step (ArrowRight / MediaTrackNext). Paused: stay paused with full countdown on new item. */
  stepNext(): void {
    this.applyStepNav("next");
  }

  /** Remote previous step (ArrowLeft / MediaTrackPrevious). First item: restart from full duration. */
  stepPrev(): void {
    this.applyStepNav("prev");
  }

  private syncSlotPlaybackPaused(): void {
    this.slotMounts.forEach((mount) => {
      if (mount.kind === "video") {
        const video = mount.el as HTMLVideoElement;
        if (this.paused) video.pause();
        else void video.play();
        return;
      }
      if (mount.kind === "youtube" && mount.ytPlayer) {
        if (this.paused) mount.ytPlayer.pauseVideo();
        else mount.ytPlayer.playVideo();
      }
    });
  }

  private applyStepNav(direction: "next" | "prev"): void {
    if (!this.program) return;
    const now = Date.now();
    if (now - this.lastStepNavAt < HtmlSkinPlayer.STEP_NAV_DEBOUNCE_MS) return;
    this.lastStepNavAt = now;
    const items = this.program.playItems;
    const nav = resolvePlayStepNav(this.index, items.length, direction);
    if (nav.kind === "done") {
      this.callbacks.onDone();
      return;
    }
    const target = nav.kind === "restart" ? 0 : nav.index;
    this.showStep(target);
    if (this.paused) this.syncSlotPlaybackPaused();
  }

  start(program: HtmlSkinProgram): void {
    this.startGeneration += 1;
    const startGen = this.startGeneration;
    this.clearPreloadWaitTimer();
    this.disposeMediaPool();
    this.program = program;
    this.index = 0;
    this.paused = false;
    this.wrap.innerHTML = "";
    this.wrap.style.position = "relative";
    this.wrap.style.width = "100%";
    this.wrap.style.height = "100%";
    this.wrap.style.overflow = "hidden";
    this.iframe = document.createElement("iframe");
    this.iframe.className = "mvn-html-skin-iframe";
    this.iframe.setAttribute("sandbox", "allow-scripts");
    this.iframe.style.position = "absolute";
    this.iframe.style.left = "0";
    this.iframe.style.top = "0";
    this.iframe.style.width = "1920px";
    this.iframe.style.height = "1080px";
    this.iframe.style.border = "0";
    this.iframe.style.background = "transparent";
    this.iframe.style.transformOrigin = "top left";
    this.iframe.style.zIndex = "0";
    this.wrap.appendChild(this.iframe);
    this.relayout();

    const targets = collectMp4PreloadTargets(program.playItems);
    const total = targets.length;
    if (total === 0) {
      this.showStep(0);
      return;
    }

    this.preloadUrlById.clear();
    for (const t of targets) this.preloadUrlById.set(t.id, t.url);

    this.mediaPool = createMediaPool<HTMLVideoElement>({
      create: (id) => this.createPoolVideo(this.preloadUrlById.get(id) ?? "", id, false),
      dispose: (video) => this.disposePoolVideo(video),
    });

    const progress = createPreloadProgress(total, (settled, m) => {
      if (startGen !== this.startGeneration) return;
      if (this.preloadWaitDoneGen === startGen) return;
      this.callbacks.onPreloadProgress?.(settled, m);
    });

    const settleIfReady = (id: string, video: HTMLVideoElement): void => {
      if (video.error || video.readyState >= 3) progress.markSettled(id);
    };

    const onSettled = (id: string) => (): void => {
      progress.markSettled(id);
      if (this.preloadWaitDoneGen === startGen) return;
      if (progress.isDone) this.finishPreloadWait(startGen);
    };

    for (const target of targets) {
      const video = this.createPoolVideo(target.url, target.id, true);
      video.preload = "auto";
      video.load();
      this.mediaPool.register(target.id, video);
      this.wrap.appendChild(video);
      settleIfReady(target.id, video);
      video.addEventListener("canplaythrough", onSettled(target.id), { once: true });
      video.addEventListener("loadeddata", onSettled(target.id), { once: true });
      video.addEventListener("canplay", onSettled(target.id), { once: true });
      video.addEventListener("error", onSettled(target.id), { once: true });
    }

    this.callbacks.onPreloadProgress?.(0, total);
    if (progress.isDone) {
      this.finishPreloadWait(startGen);
      return;
    }

    this.preloadWaitTimer = window.setTimeout(() => this.finishPreloadWait(startGen), MP4_PRELOAD_MAX_WAIT_MS);
  }

  private clearPreloadWaitTimer(): void {
    if (this.preloadWaitTimer != null) {
      window.clearTimeout(this.preloadWaitTimer);
      this.preloadWaitTimer = null;
    }
  }

  private finishPreloadWait(startGen: number): void {
    if (startGen !== this.startGeneration) return;
    if (this.preloadWaitDoneGen === startGen) return;
    this.preloadWaitDoneGen = startGen;
    this.clearPreloadWaitTimer();
    this.callbacks.onPreloadWaitEnd?.();
    if (!this.program || !this.iframe) return;
    this.showStep(0);
  }

  private disposeMediaPool(): void {
    this.mediaPool?.disposeAll();
    this.mediaPool = null;
    this.preloadUrlById.clear();
  }

  private relayout = (): void => {
    if (!this.iframe) return;
    if (!this.wrap.clientWidth || !this.wrap.clientHeight) {
      if (this.relayoutRaf == null) {
        this.relayoutRaf = requestAnimationFrame(() => {
          this.relayoutRaf = null;
          this.relayout();
        });
      }
      return;
    }
    const scaleX = this.wrap.clientWidth / 1920;
    const scaleY = this.wrap.clientHeight / 1080;
    this.scale = Math.min(scaleX, scaleY);
    const stageW = 1920 * this.scale;
    const stageH = 1080 * this.scale;
    this.stageOffsetX = (this.wrap.clientWidth - stageW) / 2;
    this.stageOffsetY = (this.wrap.clientHeight - stageH) / 2;
    this.iframe.style.left = `${this.stageOffsetX}px`;
    this.iframe.style.top = `${this.stageOffsetY}px`;
    this.iframe.style.transform = `scale(${this.scale})`;
    this.positionSlotMounts();
  };

  private screensMap(): HtmlSkinScreensMap {
    return this.program?.skin?.screens ?? {};
  }

  private orderedScreens(): SkinScreenSnapshot[] {
    const map = this.screensMap();
    return Object.values(map);
  }

  private onMessage = (ev: MessageEvent): void => {
    if (ev.data?.type !== "mvn:html-skin-slot" || !this.iframe) return;
    const slot = ev.data.slot === "next" ? "next" : "main";
    const rect = ev.data.rect;
    if (rect && typeof rect.left === "number") {
      this.slotRects[htmlSkinSlotKey(slot, ev.data.index)] = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        clipPath: normalizeHtmlSkinSlotClipPath(ev.data.clipPath),
        borderRadius: normalizeHtmlSkinSlotBorderRadius(ev.data.borderRadius),
      };
    }
    this.positionSlotMounts();
  };

  private stopTimer(): void {
    if (this.timer != null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private clearSlotMounts(): void {
    this.slotMounts.forEach((mount) => {
      if (mount.kind === "video") {
        const video = mount.el as HTMLVideoElement;
        if (mount.onPlaying) {
          video.removeEventListener("playing", mount.onPlaying);
          mount.onPlaying = undefined;
        }
        if (mount.pooled) {
          video.pause();
          video.currentTime = 0;
          this.returnVideoToPool(video);
          return;
        }
      }
      try {
        mount.ytPlayer?.destroy();
      } catch {
        /* ignore */
      }
      mount.el.remove();
    });
    this.slotMounts = [];
    this.slotRects = {};
  }

  private postTokens(tokens: Record<string, string | number | boolean>): void {
    this.iframe?.contentWindow?.postMessage({ type: "mvn:html-skin-tokens", tokens }, "*");
  }

  private startTickTimer(): void {
    if (!this.iframe || !this.tickItem || this.paused) return;
    this.stopTimer();
    this.cueCountdown();
    this.timer = window.setInterval(() => {
      this.tickLeft -= 1;
      if (this.tickLeft <= 0) {
        this.stopTimer();
        this.showStep(this.tickPlayIndex + 1);
        return;
      }
      this.advanceSplitSlot();
      this.cueCountdown();
      const t = this.buildTokens(this.tickItem!, this.tickLeft);
      this.postTokens(t);
    }, 1000);
  }

  /** 분할 화면 세트 순차 진행: 슬롯이 바뀌는 순간 GO + 하이라이트 이동 (slotDurationsSec 없는 단계는 아무것도 안 함) */
  private advanceSplitSlot(): void {
    const durations = this.tickItem?.slotDurationsSec;
    if (!durations) return;
    const slot = resolveSplitSlotTick(durations, this.tickLeft).slot;
    if (slot !== this.activeSlot) {
      this.activeSlot = slot;
      this.applySplitHighlight();
    }
    const cue = tickAudioCues(this.tickItem, this.tickLeft, this.mountGeneration);
    if (cue.go) this.audio.go(cue.go);
  }

  /** 남은 시간이 1~5초면 카운트다운 숫자 음성 (프로그램 음성 팩 > 기본 음성). 세트 진행 단계는 슬롯마다 */
  private cueCountdown(): void {
    // 카운트다운 숫자 음성(기본 음성·음성 팩 모두)은 운동 단계에만 (규칙: split-set-audio.ts)
    const cue = tickAudioCues(this.tickItem, this.tickLeft, this.mountGeneration);
    if (cue.countdown) this.audio.countdown(cue.countdown.key, cue.countdown.left);
  }

  /** 세트 진행 단계: 현재 슬롯만 강조, 나머지는 어둡게 (메인 슬롯 오버레이만) */
  private applySplitHighlight(): void {
    if (!this.currentItem?.slotDurationsSec) return;
    const point = String(this.program?.skin.options.pointColor ?? "#C8F31D");
    this.slotMounts.forEach((mount) => {
      if (mount.slot !== "main") return;
      const index = mount.slotIndex ?? 0;
      const style = splitSlotHighlightStyle(index === this.activeSlot, point);
      mount.el.style.filter = style.filter;
      mount.el.style.boxShadow = style.boxShadow;
      mount.el.style.zIndex = style.zIndex;
      mount.el.style.transition = "filter .25s ease, box-shadow .25s ease";
      mount.el.style.borderRadius = this.slotRects[htmlSkinSlotKey("main", index)]?.borderRadius ?? "";
      mount.el.dataset.slotActive = index === this.activeSlot ? "1" : "0";
    });
  }

  private showStep(playIndex: number): void {
    if (!this.program || !this.iframe) return;
    const items = this.program.playItems;
    if (playIndex >= items.length) {
      this.callbacks.onDone();
      return;
    }
    // 배경음악 (프로그램 음악 > 기본 음악). 같은 음원이면 끊김 없이 이어서 재생
    this.audio.begin(this.program.skin);
    this.index = playIndex;
    this.mountGeneration += 1;
    this.playbackCountdown.reset();
    this.playbackCountdownStartGen = this.mountGeneration;
    this.stopTimer();
    this.clearSlotMounts();
    const item = items[playIndex];
    const screen =
      resolveStepScreen(item.screenId, this.screensMap(), this.orderedScreens()) ?? {
        id: "fallback",
        title: "fallback",
        html: FALLBACK_HTML,
        css: FALLBACK_CSS,
        hasVideoSlot: true,
        hasNextVideoSlot: false,
        titleOnly: false,
        version: 1,
      };
    this.currentScreen = screen;
    this.currentItem = item;
    const origins = {
      imgSrc: location.origin,
      mediaSrc: location.origin,
      fontSrc: location.origin,
    };
    try {
      this.iframe.srcdoc = buildHtmlSkinSrcdoc(screen.html, screen.css, origins);
    } catch {
      this.iframe.srcdoc = buildHtmlSkinSrcdoc(FALLBACK_HTML, FALLBACK_CSS, origins);
    }
    const remaining = item.durationSec;
    this.activeSlot = 0;
    this.tickItem = item;
    this.tickPlayIndex = playIndex;
    this.tickLeft = remaining;
    const tokens = this.buildTokens(item, remaining);
    this.iframe.onload = () => {
      this.postTokens(tokens);
      this.mountSlots(item, screen);
      const waitForPlayback = !!(screen.hasVideoSlot && item.video?.url);
      const mainMount = this.slotMounts.find((m) => m.slot === "main" && !m.slotIndex && m.kind === "video");
      this.playbackCountdown.arm({ waitForPlayback });
      if (mainMount) {
        const main = mainMount.el as HTMLVideoElement;
        const gen = this.mountGeneration;
        if (!this.paused && !main.paused && main.readyState >= 2) {
          this.playbackCountdown.notifyPlaybackStarted();
        }
        if (!this.paused) {
          void main.play().then(() => {
            if (gen !== this.mountGeneration) return;
            if (!main.paused) this.playbackCountdown.notifyPlaybackStarted();
          });
        } else {
          main.pause();
        }
      }
    };
  }

  private buildTokens(item: PlayItem, remainingSec: number): Record<string, string | number | boolean> {
    const prog = this.program!;
    const next = item.next;
    const meta = parseHtmlSkinStepText(item.text);
    // 세트 순차 진행: SET = 현재 슬롯 번호, 남은 초 = 현재 슬롯 남은 시간
    let slotTotalSec = item.durationSec;
    if (item.slotDurationsSec) {
      const tick = resolveSplitSlotTick(item.slotDurationsSec, remainingSec);
      meta.set = tick.slot + 1;
      meta.setTotal = item.slotDurationsSec.length;
      slotTotalSec = item.slotDurationsSec[tick.slot] ?? item.durationSec;
      remainingSec = tick.slotRemainingSec;
    }
    return {
      label: item.label,
      remainingSec,
      totalSec: slotTotalSec,
      "next.label": next?.label ?? "",
      "next.afterRest": next?.afterRest ?? false,
      [HTML_SKIN_NEXT_HAS_VIDEO_TOKEN]: Boolean(next?.video?.url?.trim()),
      round: meta.round,
      roundTotal: meta.roundTotal,
      stepIndex: item.index + 1,
      stepTotal: prog.playItems.length,
      set: meta.set,
      setTotal: meta.setTotal,
      "program.name": prog.name,
      logoUrl: String(prog.skin.options.logoUrl ?? ""),
      pointColor: prog.skin.options.pointColor ?? "#C8F31D",
    };
  }

  private mountSlots(item: PlayItem, screen: SkinScreenSnapshot): void {
    if (screen.hasVideoSlot && item.video?.url) {
      const url = item.video.url;
      const ytId = parseYouTubeVideoId(url);
      if (ytId) {
        void this.mountMainYouTube(ytId, this.mountGeneration);
      } else {
        const gen = this.mountGeneration;
        const videoId = item.video.id?.trim();
        const mount = this.acquireSlotVideo(url, videoId, "main", gen);
        this.slotMounts.push(mount);
      }
    }
    if (screenHasNextVideoSlot(screen) && item.next?.video?.url) {
      const url = item.next.video.url;
      const ytId = parseYouTubeVideoId(url);
      if (ytId) {
        const thumb = this.createSlotThumbnail(ytId, "next");
        this.wrap.appendChild(thumb);
        this.slotMounts.push({ slot: "next", el: thumb, kind: "thumbnail" });
      } else {
        const videoId = item.next.video.id?.trim();
        const mount = this.acquireSlotVideo(url, videoId, "next", this.mountGeneration);
        this.slotMounts.push(mount);
      }
    }
    // 분할 화면(2·3분할): 추가 슬롯 영상도 같은 시점에 올려 각자 반복 재생합니다. 단일 영상 단계는 slotVideos 가 없어 그대로.
    if (screen.hasVideoSlot) {
      item.slotVideos?.forEach((video, index) => {
        if (index > 0 && video?.url) this.mountExtraSlot("main", index, video.url, video.id);
      });
    }
    if (screenHasNextVideoSlot(screen)) {
      item.next?.slotVideos?.forEach((video, index) => {
        if (index > 0 && video?.url) this.mountExtraSlot("next", index, video.url, video.id);
      });
    }
    this.positionSlotMounts();
  }

  private mountExtraSlot(slot: "main" | "next", index: number, url: string, videoId: string | undefined): void {
    const ytId = parseYouTubeVideoId(url);
    if (ytId) {
      // YouTube 추가 슬롯은 썸네일로 표시 (메인 슬롯만 iframe 재생)
      const thumb = this.createSlotThumbnail(ytId, slot);
      thumb.dataset.slotIndex = String(index);
      this.wrap.appendChild(thumb);
      this.slotMounts.push({ slot, slotIndex: index, el: thumb, kind: "thumbnail" });
      return;
    }
    const mount = this.acquireSlotVideo(url, videoId?.trim(), slot, this.mountGeneration, false);
    mount.slotIndex = index;
    mount.el.dataset.slotIndex = String(index);
    this.slotMounts.push(mount);
  }

  private deferAfterYtDestroy(): Promise<void> {
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });
  }

  private async mountMainYouTube(videoId: string, generation: number): Promise<void> {
    const { wrapper, target } = this.createYtSlotWrapper("main");
    wrapper.appendChild(target);
    this.wrap.appendChild(wrapper);
    const mount: SlotMount = { slot: "main", el: wrapper, kind: "youtube" };
    this.slotMounts.push(mount);
    this.positionSlotMounts();

    let yt: YouTubeIframeApi;
    try {
      yt = await loadYouTubeIframeApi();
    } catch {
      if (generation !== this.mountGeneration) return;
      this.replaceMountWithThumbnail(mount, videoId);
      return;
    }
    if (generation !== this.mountGeneration) return;

    await this.deferAfterYtDestroy();
    if (generation !== this.mountGeneration) return;

    const slot = this.slotRects.main;
    const w = slot && slot.width > 0 ? Math.round(slot.width) : 640;
    const h = slot && slot.height > 0 ? Math.round(slot.height) : 360;

    try {
      const player = new yt.Player(target, {
        host: "https://www.youtube-nocookie.com",
        videoId,
        width: w,
        height: h,
        playerVars: youtubePlayerVars(),
        events: {
          onReady: (event) => {
            if (generation !== this.mountGeneration) return;
            mount.ytPlayer = event.target;
            const iframe = event.target.getIframe?.() ?? mount.el.querySelector("iframe");
            this.applyYtCover(mount.el as HTMLDivElement, w, h, iframe);
            if (!this.paused) event.target.playVideo();
            else event.target.pauseVideo();
          },
          onStateChange: (event) => {
            if (generation !== this.mountGeneration) return;
            if (event.data === yt.PlayerState.PLAYING) {
              this.playbackCountdown.notifyPlaybackStarted();
            }
            if (event.data === yt.PlayerState.ENDED) {
              event.target.seekTo(0, true);
              event.target.playVideo();
            }
          },
          onError: () => {
            if (generation !== this.mountGeneration) return;
            this.replaceMountWithThumbnail(mount, videoId);
          },
        },
      });
      mount.ytPlayer = player;
    } catch {
      if (generation !== this.mountGeneration) return;
      this.replaceMountWithThumbnail(mount, videoId);
    }
  }

  private replaceMountWithThumbnail(mount: SlotMount, videoId: string): void {
    const idx = this.slotMounts.indexOf(mount);
    if (idx === -1) return;
    try {
      mount.ytPlayer?.destroy();
    } catch {
      /* ignore */
    }
    mount.el.remove();
    const thumb = this.createSlotThumbnail(videoId, mount.slot);
    this.wrap.appendChild(thumb);
    this.slotMounts[idx] = { slot: mount.slot, el: thumb, kind: "thumbnail" };
    this.positionSlotMounts();
  }

  private createYtSlotWrapper(slot: "main" | "next"): {
    wrapper: HTMLDivElement;
    target: HTMLDivElement;
  } {
    const wrapper = document.createElement("div");
    wrapper.dataset.slot = slot;
    wrapper.dataset.kind = "youtube";
    wrapper.style.display = "none";
    wrapper.style.position = "absolute";
    wrapper.style.pointerEvents = "none";
    wrapper.style.zIndex = "2";
    wrapper.style.overflow = "hidden";

    const target = document.createElement("div");
    target.dataset.ytPlaceholder = "1";
    target.style.width = "100%";
    target.style.height = "100%";
    return { wrapper, target };
  }

  private applyYtCover(
    wrapper: HTMLDivElement,
    slotW: number,
    slotH: number,
    iframe?: HTMLIFrameElement | null,
  ): void {
    const frame = iframe ?? wrapper.querySelector("iframe");
    if (!frame) return;
    const { scale } = youtubeCoverTransform(slotW, slotH);
    frame.style.position = "absolute";
    frame.style.left = "50%";
    frame.style.top = "50%";
    frame.style.width = "100%";
    frame.style.height = "100%";
    frame.style.transform = `translate(-50%, -50%) scale(${scale})`;
    frame.style.transformOrigin = "center center";
    frame.style.border = "0";
    frame.style.pointerEvents = "none";
  }

  private resolveMediaUrl(url: string): string {
    const trimmed = url.trim();
    if (!trimmed) return trimmed;
    if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
    const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    return new URL(path, window.location.origin).href;
  }

  private createPoolVideo(url: string, videoId: string, primary: boolean): HTMLVideoElement {
    const video = document.createElement("video");
    video.src = this.resolveMediaUrl(url);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    if (primary) {
      video.dataset.mvnPool = "1";
      video.dataset.videoId = videoId;
    }
    video.style.display = "none";
    video.style.position = "absolute";
    video.style.width = "0";
    video.style.height = "0";
    video.style.pointerEvents = "none";
    video.style.overflow = "hidden";
    return video;
  }

  private disposePoolVideo(video: HTMLVideoElement): void {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  }

  private returnVideoToPool(video: HTMLVideoElement): void {
    delete video.dataset.slot;
    delete video.dataset.kind;
    delete video.dataset.slotIndex;
    delete video.dataset.slotActive;
    video.style.filter = "";
    video.style.boxShadow = "";
    video.style.borderRadius = "";
    video.style.transition = "";
    video.style.display = "none";
    video.style.width = "0";
    video.style.height = "0";
    video.style.left = "";
    video.style.top = "";
    video.style.zIndex = "";
    video.style.objectFit = "";
    video.autoplay = false;
    this.mediaPool?.release(video);
    if (!video.parentElement) this.wrap.appendChild(video);
  }

  private preparePooledVideoForSlot(video: HTMLVideoElement, slot: "main" | "next"): void {
    video.dataset.slot = slot;
    delete video.dataset.slotIndex;
    delete video.dataset.slotActive;
    video.style.filter = "";
    video.style.boxShadow = "";
    video.style.borderRadius = "";
    video.dataset.kind = "video";
    video.controls = false;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.loop = true;
    video.style.display = "none";
    video.style.position = "absolute";
    video.style.pointerEvents = "none";
    video.style.zIndex = "2";
    video.style.overflow = "hidden";
    video.style.objectFit = "cover";
    video.style.width = "";
    video.style.height = "";
    video.currentTime = 0;
    if (!video.parentElement) this.wrap.appendChild(video);
    void video.play().catch(() => {});
  }

  private acquireSlotVideo(
    url: string,
    videoId: string | undefined,
    slot: "main" | "next",
    mountGeneration: number,
    notifyPlayback = slot === "main",
  ): SlotMount {
    const pool = this.mediaPool;
    if (videoId && pool?.has(videoId)) {
      const video = pool.acquire(videoId);
      this.preparePooledVideoForSlot(video, slot);
      void video.play().catch(() => {});
      const mount: SlotMount = { slot, el: video, kind: "video", pooled: true };
      if (notifyPlayback) {
        const onPlaying = () => {
          if (mountGeneration !== this.mountGeneration) return;
          this.playbackCountdown.notifyPlaybackStarted();
        };
        mount.onPlaying = onPlaying;
        video.addEventListener("playing", onPlaying);
      }
      return mount;
    }
    const fallback = this.createSlotVideo(url, slot);
    this.wrap.appendChild(fallback);
    if (notifyPlayback) {
      const onPlaying = () => {
        if (mountGeneration !== this.mountGeneration) return;
        this.playbackCountdown.notifyPlaybackStarted();
      };
      fallback.addEventListener("playing", onPlaying);
      return { slot, el: fallback, kind: "video", onPlaying };
    }
    return { slot, el: fallback, kind: "video" };
  }

  /** HTML 스킨 슬롯 오버레이 — controls 없음, muted autoplay playsinline loop */
  private createSlotVideo(url: string, slot: "main" | "next"): HTMLVideoElement {
    const video = document.createElement("video");
    video.src = this.resolveMediaUrl(url);
    video.controls = false;
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    video.loop = true;
    video.dataset.slot = slot;
    video.dataset.kind = "video";
    video.style.display = "none";
    video.style.position = "absolute";
    video.style.pointerEvents = "none";
    video.style.zIndex = "2";
    video.style.overflow = "hidden";
    video.style.objectFit = "cover";
    video.addEventListener(
      "loadeddata",
      () => {
        void video.play().catch(() => {});
      },
      { once: true },
    );
    void video.play().catch(() => {});
    return video;
  }

  private createSlotThumbnail(videoId: string, slot: "main" | "next"): HTMLImageElement {
    const img = document.createElement("img");
    img.src = youtubeThumbnailUrl(videoId);
    img.alt = "";
    img.dataset.slot = slot;
    img.dataset.kind = "thumbnail";
    img.style.display = "none";
    img.style.position = "absolute";
    img.style.pointerEvents = "none";
    img.style.zIndex = "2";
    img.style.overflow = "hidden";
    img.style.objectFit = "cover";
    img.referrerPolicy = "strict-origin-when-cross-origin";
    return img;
  }

  private positionSlotMounts(): void {
    if (!this.iframe) return;
    const s = this.scale;
    const slots = this.slotRects;
    const ox = this.stageOffsetX;
    const oy = this.stageOffsetY;
    const screen = this.currentScreen;
    const item = this.currentItem;
    this.slotMounts.forEach((mount) => {
      const isNext = mount.slot === "next";
      const slotIndex = mount.slotIndex ?? 0;
      if (!screen) {
        mount.el.style.display = "none";
        return;
      }
      if (slotIndex > 0) {
        const extra = isNext
          ? screenHasNextVideoSlot(screen) && item?.next?.slotVideos?.[slotIndex]?.url
          : screen.hasVideoSlot && item?.slotVideos?.[slotIndex]?.url;
        if (!extra) {
          mount.el.style.display = "none";
          return;
        }
      } else if (isNext) {
        if (!screenHasNextVideoSlot(screen) || !item?.next?.video?.url) {
          mount.el.style.display = "none";
          return;
        }
      } else if (!screen.hasVideoSlot || !item?.video?.url) {
        mount.el.style.display = "none";
        return;
      }
      const slot = slots[htmlSkinSlotKey(mount.slot, slotIndex)];
      if (!slot || slot.width <= 0 || slot.height <= 0) {
        mount.el.style.display = "none";
        return;
      }
      const box = computeHtmlSkinSlotOverlayBox(ox, oy, slot.left, slot.top, slot.width, slot.height, s);
      // 스킨이 슬롯에 clip-path 를 지정한 경우에만 같은 모양으로 자릅니다(없으면 기존 사각형 그대로).
      mount.el.style.clipPath = slot.clipPath ?? "";
      if (mount.kind === "video" || mount.kind === "thumbnail") {
        const css = directMediaSlotOverlayCss(box);
        const media = mount.el as HTMLVideoElement | HTMLImageElement;
        media.style.display = css.display ?? "block";
        media.style.left = css.left ?? "0";
        media.style.top = css.top ?? "0";
        media.style.width = css.width ?? "0";
        media.style.height = css.height ?? "0";
        media.style.overflow = css.overflow ?? "hidden";
        media.style.objectFit = (css.objectFit as CSSStyleDeclaration["objectFit"]) ?? "cover";
      } else if (mount.kind === "youtube") {
        const wrapper = mount.el as HTMLDivElement;
        const css = youtubeWrapperSlotOverlayCss(box);
        wrapper.style.display = css.display ?? "block";
        wrapper.style.left = css.left ?? "0";
        wrapper.style.top = css.top ?? "0";
        wrapper.style.width = css.width ?? "0";
        wrapper.style.height = css.height ?? "0";
        wrapper.style.overflow = css.overflow ?? "hidden";
        const iframe = mount.ytPlayer?.getIframe?.() ?? wrapper.querySelector("iframe");
        this.applyYtCover(wrapper, Math.round(slot.width), Math.round(slot.height), iframe);
      }
    });
    this.applySplitHighlight();
  }
}