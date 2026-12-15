import { AUDIO_CUSTOM_ENABLED, presentPlayerProgramSnapshot, type PlayItem, type PublishedSnapshot } from "@mvn/shared";
import { attachLegacyNextVideo } from "./legacy-next-video";
import {
  isCloudDataMode,
  playerApiPrefix,
  PROGRAM_PUBLISH_CHECK_MS,
} from "./data-mode";
import { decideListMode, initialFocusIndex, sameProgramList } from "./program-list";

type ScreenName = "pair" | "list" | "play" | "done";
type Program = {
  id: string;
  name: string;
  publishedVersion: number;
  publishedAt: string;
};
type ProgramDetail = Program & {
  playItems: Array<{ index: number; durationSec: number }>;
  skin: { id: string; kind?: string; options: Record<string, unknown>; screens?: Record<string, unknown> };
  videos: Record<string, unknown>;
};

const TOKEN_KEY = "mvn_device_token";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const screens: Record<ScreenName, HTMLElement> = {
  pair: $("pair-screen"),
  list: $("list-screen"),
  play: $("play-screen"),
  done: $("done-screen"),
};
const loadingOverlay = $("loading-overlay");
const LOADING_OVERLAY_DEFAULT = "불러오는 중...";
const loadingOverlayText = () => loadingOverlay.querySelector(".loading");
const pauseOverlay = $("pause-overlay");
const errorOverlay = $("error-overlay");

let currentScreen: ScreenName = "pair";
let programs: Program[] = [];
let selectedProgram: Program | null = null;
let deviceToken: string | null = null;
let isPaused = false;
let skinIframe: HTMLIFrameElement | null = null;
let legacyNextVideoDetach: (() => void) | null = null;
let htmlSkinPlayer: import("./html-skin-player").HtmlSkinPlayer | null = null;
let playingProgramId: string | null = null;
let playingPublishedVersion: number | null = null;
let lastPlayedProgramId: string | null = null;
let lastPlayedPublishedVersion: number | null = null;
let programPollTimer: number | null = null;
/** 클라우드: 사용자가 뒤로가기로 목록에 돌아온 경우, 노출 1개여도 자동 재생하지 않고 목록을 보여 준다. */
let stayOnListAfterBack = false;
/** 클라우드: 1개 자동 재생으로 재생 중인지 (목록이 바뀌면 다시 판단) */
let autoPlayedSingle = false;
/** 클라우드: 목록에서 마지막으로 포커스한 프로그램 */
let focusedProgramId: string | null = null;
let listPollBusy = false;
const cloudListMode = isCloudDataMode();
const assetBase = import.meta.env.BASE_URL;

if (isCloudDataMode()) {
  (window as unknown as { __MVN_PROGRAM_POLL_MS?: number }).__MVN_PROGRAM_POLL_MS = PROGRAM_PUBLISH_CHECK_MS;
}

function playerPath(suffix: string): string {
  const base = playerApiPrefix();
  return `${base}${suffix.startsWith("/") ? suffix : `/${suffix}`}`;
}

function assetUrl(path: string): string {
  const normalized = path.startsWith("/") ? path.slice(1) : path;
  return `${assetBase}${normalized}`;
}

function showScreen(name: ScreenName) {
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle("active", key === name);
  });
  currentScreen = name;
}

function showLoading(show: boolean) {
  loadingOverlay.classList.toggle("show", show);
}

function showError(msg: string) {
  $("error-msg").textContent = msg;
  errorOverlay.classList.add("show");
}

function hideError() {
  errorOverlay.classList.remove("show");
}

class PlayerApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

function revokeDeviceSession() {
  localStorage.removeItem(TOKEN_KEY);
  deviceToken = null;
  if (programPollTimer != null) {
    clearInterval(programPollTimer);
    programPollTimer = null;
  }
  if (pairingPollTimer != null) {
    clearInterval(pairingPollTimer);
    pairingPollTimer = null;
  }
  cleanup();
  programs = [];
  selectedProgram = null;
  showScreen("pair");
  initPairing();
}

async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (deviceToken) headers["X-Device-Token"] = deviceToken;
  let res: Response;
  try {
    res = await fetch(playerPath(path), { ...options, headers: { ...headers, ...options.headers } });
  } catch (err) {
    throw new PlayerApiError(err instanceof Error ? err.message : "네트워크 오류", null);
  }
  if (res.status === 401) {
    revokeDeviceSession();
    const body = await res.json().catch(() => ({}));
    throw new PlayerApiError((body as { message?: string }).message || "기기 인증이 필요해요", 401);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new PlayerApiError((body as { message?: string }).message || `HTTP ${res.status}`, res.status);
  }
  return res.json();
}

var pairingPollTimer: number | null = null;

function initPairing() {
  var codeDisplay = $("code-display");
  var statusEl = $("pair-status");
  var errorEl = $("pair-error");
  var currentCode = "";

  async function requestCode() {
    errorEl.textContent = "";
    statusEl.textContent = "코드 발급 중...";
    codeDisplay.textContent = "------";
    try {
      var res = await api<{ code: string; expiresAt: string }>("/code", { method: "POST" });
      currentCode = res.code;
      codeDisplay.textContent = res.code;
      statusEl.textContent = "관리자 화면에서 이 코드를 입력하세요";
      startPolling();
    } catch (err) {
      errorEl.textContent = err instanceof Error ? err.message : "코드 발급 실패";
      statusEl.textContent = "5초 후 재시도...";
      setTimeout(function() { requestCode(); }, 5000);
    }
  }

  function startPolling() {
    if (pairingPollTimer) clearInterval(pairingPollTimer);
    pairingPollTimer = window.setInterval(function() { checkStatus(); }, 3000);
  }

  async function checkStatus() {
    if (!currentCode) return;
    try {
      var res = await api<{ status: string; token?: string }>("/code/" + currentCode + "/status");
      if (res.status === "approved" && res.token) {
        if (pairingPollTimer) clearInterval(pairingPollTimer);
        deviceToken = res.token;
        localStorage.setItem(TOKEN_KEY, res.token);
        statusEl.textContent = "승인 완료!";
        await loadPrograms();
        showScreen("list");
        ensureProgramPoll();
        if (cloudListMode) {
          renderPrograms(null);
          await applyCloudListMode(false);
        }
      } else if (res.status === "expired") {
        statusEl.textContent = "코드 만료, 재발급 중...";
        requestCode();
      }
    } catch (err) {
      // polling error, continue
    }
  }

  requestCode();
}

async function loadPrograms() {
  showLoading(true);
  try {
    const res = await api<{ items: Program[] }>("/programs");
    programs = res.items;
    renderPrograms();
  } catch (err) {
    if (err instanceof PlayerApiError && err.status === 401) throw err;
    if (err instanceof PlayerApiError && err.status === null) {
      showError("연결할 수 없어요. 네트워크를 확인해 주세요");
      return;
    }
    showError(err instanceof Error ? err.message : "프로그램 목록 불러오기 실패");
  } finally {
    showLoading(false);
  }
}

function listSubtitle(): HTMLElement | null {
  return screens.list.querySelector<HTMLElement>(".subtitle");
}

function renderPrograms(preferredId: string | null = null) {
  const list = $("program-list");
  list.innerHTML = "";
  const playBtn = $<HTMLButtonElement>("play-btn");
  if (!programs.length) {
    const empty = document.createElement("p");
    empty.className = "program-empty";
    if (cloudListMode) {
      empty.textContent = "이 지점에 노출된 프로그램이 없어요";
      const hint = document.createElement("p");
      hint.className = "program-empty-hint";
      empty.appendChild(document.createElement("br"));
      hint.textContent = "관리자에게 문의해 주세요";
      hint.style.marginTop = "0.5rem";
      hint.style.color = "#888";
      empty.appendChild(hint);
      empty.style.textAlign = "center";
      empty.style.fontSize = "1.2rem";
    } else {
      empty.textContent = "이 지점에 지정된 프로그램이 없어요";
    }
    list.appendChild(empty);
    playBtn.disabled = true;
    playBtn.style.display = cloudListMode ? "none" : "";
    selectedProgram = null;
    return;
  }
  playBtn.style.display = "";
  programs.forEach((prog, idx) => {
    const item = document.createElement("div");
    item.className = "program-item";
    item.tabIndex = 0;
    item.dataset.programId = prog.id;
    item.innerHTML = `
      <div class="program-name">${prog.name}</div>
      <div class="program-meta">v${prog.publishedVersion} · ${new Date(prog.publishedAt).toLocaleString("ko-KR")}</div>
    `;
    item.addEventListener("click", () => selectProgram(prog, item));
    item.addEventListener("focus", () => {
      focusedProgramId = prog.id;
      if (cloudListMode) {
        selectProgram(prog, item);
        item.scrollIntoView({ block: "nearest" });
      }
    });
    item.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectProgram(prog, item);
        if (cloudListMode) void startPlay();
      }
      if (e.key === "ArrowDown" && idx < programs.length - 1) {
        e.preventDefault();
        (list.children[idx + 1] as HTMLElement).focus();
      }
      if (e.key === "ArrowUp" && idx > 0) {
        e.preventDefault();
        (list.children[idx - 1] as HTMLElement).focus();
      }
    });
    list.appendChild(item);
  });
  if (programs.length) {
    const focusIdx = cloudListMode
      ? Math.max(0, initialFocusIndex(programs.map((p) => p.id), preferredId, lastPlayedProgramId))
      : 0;
    const el = list.children[focusIdx] as HTMLElement;
    selectProgram(programs[focusIdx]!, el);
    if (currentScreen === "list" || !cloudListMode) {
      el.focus();
      if (cloudListMode) el.scrollIntoView({ block: "nearest" });
    }
  }

  playBtn.addEventListener("click", () => void startPlay());
}

/** 클라우드: 목록 화면이 보일 때 선택 항목(없으면 처음 포커스 규칙)에 포커스를 둔다. */
function focusCurrentListItem() {
  if (currentScreen !== "list" || programs.length < 1) return;
  const list = $("program-list");
  const idx = Math.max(0, initialFocusIndex(programs.map((p) => p.id), focusedProgramId ?? selectedProgram?.id ?? null, lastPlayedProgramId));
  const el = list.children[idx] as HTMLElement | undefined;
  if (!el || !el.classList.contains("program-item")) return;
  el.focus();
  el.scrollIntoView({ block: "nearest" });
}

/** 클라우드: 목록 화면 진입/갱신 뒤 노출 개수에 따라 안내·자동 재생·목록을 정한다. */
async function applyCloudListMode(fromBack: boolean) {
  if (!cloudListMode) return;
  const mode = decideListMode(programs.length);
  const subtitle = listSubtitle();
  if (mode === "guidance") {
    autoPlayedSingle = false;
    if (subtitle) subtitle.textContent = "프로그램이 준비되면 자동으로 표시돼요";
    return;
  }
  if (subtitle) subtitle.textContent = "재생할 프로그램을 선택하세요";
  focusCurrentListItem();
  if (mode === "autoplay" && !(fromBack || stayOnListAfterBack) && currentScreen === "list") {
    selectedProgram = programs[0]!;
    autoPlayedSingle = true;
    await startPlay();
    return;
  }
  autoPlayedSingle = false;
}

/** 클라우드: 목록을 다시 불러온다. 내용이 바뀐 경우에만 다시 그린다. */
async function refreshCloudPrograms(opts: { enter?: boolean; fromBack?: boolean } = {}): Promise<void> {
  if (!cloudListMode || listPollBusy) return;
  listPollBusy = true;
  try {
    let items: Program[];
    try {
      items = (await api<{ items: Program[] }>("/programs")).items;
    } catch (err) {
      if (err instanceof PlayerApiError && err.status === 401) return;
      return; // 일시적 오류는 화면 유지
    }
    const changed = !sameProgramList(programs, items);
    const prevFocus = focusedProgramId ?? selectedProgram?.id ?? null;
    if (changed) {
      programs = items;
      if (opts.enter) focusedProgramId = null;
      renderPrograms(opts.enter ? null : prevFocus);
    } else if (opts.enter && currentScreen === "list" && programs.length > 1) {
      renderPrograms(null);
    }
    if (currentScreen === "list") {
      if (changed) stayOnListAfterBack = !!opts.fromBack && programs.length === 1;
      await applyCloudListMode(!!opts.fromBack);
    } else if (changed && (currentScreen === "play" || currentScreen === "done")) {
      const tracked = currentScreen === "play" ? playingProgramId : lastPlayedProgramId;
      if (tracked && !programs.some((p) => p.id === tracked)) {
        await leaveToListBecauseRemoved();
      } else if (autoPlayedSingle && programs.length !== 1) {
        // 자동 재생 중이던 1개 구성이 바뀌면(여러 개/0개) 목록 기준으로 다시 정한다.
        await leaveToListBecauseRemoved();
      }
    }
  } finally {
    listPollBusy = false;
  }
}

/** 재생/완료 중이던 프로그램이 노출에서 빠졌을 때: 재생을 멈추고 목록 기준으로 다시 정한다. */
async function leaveToListBecauseRemoved() {
  cleanup();
  hideError();
  autoPlayedSingle = false;
  stayOnListAfterBack = false;
  showScreen("list");
  renderPrograms(null);
  await applyCloudListMode(false);
}

/** 목록 화면으로 돌아가며 목록을 새로 불러온다(클라우드). */
async function returnToList(fromBack: boolean) {
  showScreen("list");
  if (!cloudListMode) {
    (document.querySelector(".program-item") as HTMLElement | null)?.focus();
    return;
  }
  if (fromBack && programs.length === 1) stayOnListAfterBack = true;
  renderPrograms(null);
  await refreshCloudPrograms({ enter: true, fromBack });
}

function selectProgram(prog: Program, el: HTMLElement) {
  selectedProgram = prog;
  document.querySelectorAll(".program-item").forEach((item) => item.classList.remove("selected"));
  el.classList.add("selected");
  $<HTMLButtonElement>("play-btn").disabled = false;
}

/**
 * 클라우드 스냅샷의 오디오 정리.
 * 게시 시 해석된 skin.music / skin.voicePack(url 이 있는 것)이 있으면 그대로 쓰고,
 * 없거나 url 이 비어 있으면 해당 필드를 지워 플레이어 기본 음원으로 재생합니다.
 */
function stripAudioForCloud<T extends ProgramDetail>(program: T): T {
  if (!isCloudDataMode()) return program;
  const skin = { ...program.skin, options: { ...program.skin.options } } as T["skin"] & {
    music?: { url?: string };
    voicePack?: { cues?: Record<string, { url?: string } | undefined> };
  };
  if (!AUDIO_CUSTOM_ENABLED || !skin.music?.url?.trim()) delete skin.music;
  const hasCue = Object.values(skin.voicePack?.cues ?? {}).some((cue) => !!cue?.url?.trim());
  if (!AUDIO_CUSTOM_ENABLED || !hasCue) delete skin.voicePack;
  return { ...program, skin };
}

function enrichPlayerProgram<T extends ProgramDetail>(detail: T): T {
  const snap = detail as unknown as PublishedSnapshot;
  const { publishedVersion, publishedAt } = detail;
  return {
    ...detail,
    ...presentPlayerProgramSnapshot(snap, { publishedVersion, publishedAt }),
  } as T;
}

function ensureProgramPoll() {
  if (programPollTimer != null || PROGRAM_PUBLISH_CHECK_MS <= 0) return;
  programPollTimer = window.setInterval(() => void pollTrackedProgramVersion(), PROGRAM_PUBLISH_CHECK_MS);
}

function pollTarget(): { id: string; version: number } | null {
  if (currentScreen === "play" && playingProgramId != null && playingPublishedVersion != null) {
    return { id: playingProgramId, version: playingPublishedVersion };
  }
  if (currentScreen === "done" && lastPlayedProgramId != null && lastPlayedPublishedVersion != null) {
    return { id: lastPlayedProgramId, version: lastPlayedPublishedVersion };
  }
  if (currentScreen === "list" && selectedProgram) {
    return { id: selectedProgram.id, version: selectedProgram.publishedVersion };
  }
  return null;
}

function programListEntry(detail: ProgramDetail): Program {
  return {
    id: detail.id,
    name: detail.name,
    publishedVersion: detail.publishedVersion,
    publishedAt: detail.publishedAt,
  };
}

function patchProgramInList(detail: ProgramDetail) {
  const entry = programListEntry(detail);
  const idx = programs.findIndex((p) => p.id === detail.id);
  if (idx >= 0) programs[idx] = entry;
  if (selectedProgram?.id === detail.id) selectedProgram = entry;
  if (currentScreen === "list") {
    document.querySelectorAll(".program-item").forEach((el, i) => {
      const prog = programs[i];
      if (!prog || prog.id !== detail.id) return;
      const meta = el.querySelector(".program-meta");
      if (meta) {
        meta.textContent = `v${prog.publishedVersion} · ${new Date(prog.publishedAt).toLocaleString("ko-KR")}`;
      }
    });
  }
}

function applyProgramUpdate(detail: ProgramDetail) {
  const payload = stripAudioForCloud(enrichPlayerProgram(detail));
  if (payload.skin?.kind === "html") {
    htmlSkinPlayer?.start(payload as never);
    return;
  }
  skinIframe?.contentWindow?.postMessage({ type: "mvn:program", program: payload, loop: false }, "*");
  legacyNextVideoDetach?.();
  legacyNextVideoDetach = skinIframe
    ? attachLegacyNextVideo(skinIframe, (payload as unknown as { playItems?: PlayItem[] }).playItems)
    : null;
}

async function pollTrackedProgramVersion() {
  if (cloudListMode && currentScreen === "list") {
    await refreshCloudPrograms();
    return;
  }
  if (cloudListMode && (currentScreen === "play" || currentScreen === "done")) {
    await refreshCloudPrograms();
    if (currentScreen !== "play" && currentScreen !== "done") return;
  }
  if (currentScreen === "list" && !pollTarget()) {
    try {
      await api<{ items: Program[] }>("/programs");
    } catch (err) {
      if (err instanceof PlayerApiError && err.status === 401) return;
    }
    return;
  }
  const target = pollTarget();
  if (!target) return;
  try {
    const detail = enrichPlayerProgram(stripAudioForCloud(await api<ProgramDetail>(`/programs/${target.id}`)));
    if (detail.publishedVersion === target.version) return;
    await onTrackedProgramRepublished(detail);
  } catch (err) {
    if (err instanceof PlayerApiError && err.status === 401) return;
    if (cloudListMode && err instanceof PlayerApiError && err.status === 404) {
      // 노출에서 빠진 프로그램
      await leaveToListBecauseRemoved();
      return;
    }
    // keep UI on transient errors
  }
}

async function onTrackedProgramRepublished(detail: ProgramDetail) {
  lastPlayedProgramId = detail.id;
  lastPlayedPublishedVersion = detail.publishedVersion;
  patchProgramInList(detail);

  if (currentScreen === "play" && playingProgramId === detail.id) {
    playingPublishedVersion = detail.publishedVersion;
    applyProgramUpdate(detail);
    return;
  }

  if (currentScreen === "done") {
    selectedProgram = programListEntry(detail);
    await beginPlayWithDetail(detail);
    return;
  }

  if (currentScreen === "list") {
    selectedProgram = programListEntry(detail);
  }
}

function beginPlayWithDetail(detail: ProgramDetail) {
  showScreen("play");
  launchSkin(detail);
  playingProgramId = detail.id;
  playingPublishedVersion = detail.publishedVersion;
  lastPlayedProgramId = detail.id;
  lastPlayedPublishedVersion = detail.publishedVersion;
  ensureProgramPoll();
}

async function startPlay() {
  if (!selectedProgram) return;
  showLoading(true);
  hideError();
  try {
    const detail = enrichPlayerProgram(stripAudioForCloud(await api<ProgramDetail>(`/programs/${selectedProgram.id}`)));
    beginPlayWithDetail(detail);
  } catch (err) {
    if (err instanceof PlayerApiError && err.status === 401) return;
    if (cloudListMode && err instanceof PlayerApiError && err.status === 404) {
      await leaveToListBecauseRemoved();
      return;
    }
    showError(err instanceof Error ? err.message : "프로그램 불러오기 실패");
  } finally {
    showLoading(false);
  }
}

function launchSkin(program: ProgramDetail) {
  const wrap = $("player-wrap");
  wrap.innerHTML = "";
  if (program.skin?.kind === "html") {
    void import("./html-skin-player").then(({ HtmlSkinPlayer }) => {
      htmlSkinPlayer = new HtmlSkinPlayer(wrap, {
        onDone: () => {
          cleanup();
          showScreen("done");
        },
        onPreloadProgress: (settled, total) => {
          const el = loadingOverlayText();
          if (el) el.textContent = `영상 준비 중 ${settled}/${total}`;
          showLoading(true);
        },
        onPreloadWaitEnd: () => {
          const el = loadingOverlayText();
          if (el) el.textContent = LOADING_OVERLAY_DEFAULT;
          showLoading(false);
        },
      });
      htmlSkinPlayer.start(program as never);
    });
    return;
  }
  skinIframe = document.createElement("iframe");
  skinIframe.src = "/skins/neon-arcade/index.html";
  skinIframe.allow = "autoplay";
  wrap.appendChild(skinIframe);

  skinIframe.onload = () => {
    skinIframe?.contentWindow?.postMessage({ type: "mvn:program", program, loop: false }, "*");
    legacyNextVideoDetach?.();
    legacyNextVideoDetach = skinIframe
      ? attachLegacyNextVideo(skinIframe, (program as unknown as { playItems?: PlayItem[] }).playItems)
      : null;
  };

  window.addEventListener("message", onSkinMessage);
}

function onSkinMessage(ev: MessageEvent) {
  if (ev.data?.type === "mvn:done") {
    cleanup();
    showScreen("done");
  }
}

function cleanup() {
  if (playingProgramId != null) {
    lastPlayedProgramId = playingProgramId;
    lastPlayedPublishedVersion = playingPublishedVersion;
  }
  playingProgramId = null;
  playingPublishedVersion = null;
  window.removeEventListener("message", onSkinMessage);
  htmlSkinPlayer?.destroy();
  htmlSkinPlayer = null;
  legacyNextVideoDetach?.();
  legacyNextVideoDetach = null;
  skinIframe = null;
  isPaused = false;
  pauseOverlay.classList.remove("show");
}

function togglePause() {
  if (currentScreen !== "play") return;
  isPaused = !isPaused;
  pauseOverlay.classList.toggle("show", isPaused);
  if (htmlSkinPlayer) {
    htmlSkinPlayer.setPaused(isPaused);
    return;
  }
  skinIframe?.contentWindow?.postMessage({ type: isPaused ? "mvn:pause" : "mvn:resume" }, "*");
}

const PLAY_STEP_NEXT_KEYS = new Set(["ArrowRight", "MediaTrackNext"]);
const PLAY_STEP_PREV_KEYS = new Set(["ArrowLeft", "MediaTrackPrevious"]);

function handleKeydown(e: KeyboardEvent) {
  if (currentScreen === "play") {
    if (e.key === "Enter" || e.keyCode === 13) {
      e.preventDefault();
      togglePause();
      return;
    }
    if (PLAY_STEP_NEXT_KEYS.has(e.key)) {
      e.preventDefault();
      htmlSkinPlayer?.stepNext();
      return;
    }
    if (PLAY_STEP_PREV_KEYS.has(e.key)) {
      e.preventDefault();
      htmlSkinPlayer?.stepPrev();
      return;
    }
    if (e.key === "Escape" || e.key === "GoBack" || e.keyCode === 10009) {
      e.preventDefault();
      cleanup();
      void returnToList(true);
    }
  }
  if (currentScreen === "done" && (e.key === "Enter" || e.keyCode === 13)) {
    e.preventDefault();
    void returnToList(true);
  }
}

function init() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(assetUrl("sw.js")).catch(() => {});
  }

  const saved = localStorage.getItem(TOKEN_KEY);
  if (saved) {
    deviceToken = saved;
    loadPrograms()
      .then(() => {
        showScreen("list");
        ensureProgramPoll();
        if (cloudListMode) {
          renderPrograms(null);
          void applyCloudListMode(false);
        }
      })
      .catch((err) => {
        if (err instanceof PlayerApiError && err.status === 401) return;
        if (err instanceof PlayerApiError && err.status === null) {
          showScreen("list");
          showError("연결할 수 없어요. 네트워크를 확인해 주세요");
          return;
        }
        showScreen("pair");
        initPairing();
      });
  } else {
    initPairing();
  }

  $("back-btn").addEventListener("click", () => {
    void returnToList(true);
  });

  $("retry-btn").addEventListener("click", () => {
    hideError();
    void startPlay();
  });

  window.addEventListener("keydown", handleKeydown);
}

init();
