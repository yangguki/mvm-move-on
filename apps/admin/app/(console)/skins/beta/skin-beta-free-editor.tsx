"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  buildFreeDesignScreenHtmlCss,
  buildFreeDesignSkinPayload,
  buildHtmlSkinStepPreviewDocument,
  createFreeDesignElement,
  detectWhiteBoxesFromRgba,
  extractImagesFromZip,
  FREE_DESIGN_SET_PRESETS,
  FREE_DESIGN_TIMER_PRESETS,
  FREE_DESIGN_TITLE_PRESETS,
  HTML_SKIN_SAMPLE_TOKENS,
  isValidSkinBetaSlug,
  suggestSkinBetaSlug,
  type FreeDesignElement,
  type FreeDesignElementType,
  type FreeDesignScreen,
  type FreeDesignScreenRole,
  type FreeDesignTextAlign,
} from "@mvn/shared";
import { api, ApiError } from "@/lib/api";
import { skinDetailPath } from "@/lib/admin-paths";
import {
  convertImageToWebp1920,
  deleteSkinBetaAssets,
  uploadSkinBetaAsset,
  type ConvertedSkinImage,
} from "@/lib/skin-beta-client";
import {
  CheckCircle2,
  Copy,
  Eye,
  Plus,
  ScanSearch,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";

type ExistingSkinSummary = { id: string; slug: string; name: string };

type RegisterResult = {
  skinId: string;
  name: string;
  slug: string;
  isActive: boolean;
  screenCount: number;
  uploadedCount: number;
};

type FreeScreenItem = FreeDesignScreen & {
  bgImage: ConvertedSkinImage | null;
};

type DragState =
  | {
      kind: "move";
      elementId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
      canvasW: number;
      canvasH: number;
    }
  | {
      kind: "resize";
      handle: "nw" | "ne" | "sw" | "se";
      elementId: string;
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
      canvasW: number;
      canvasH: number;
    };

const ELEMENT_TYPE_LABEL: Record<FreeDesignElementType, string> = {
  video: "영상 슬롯",
  "next-video": "다음 영상",
  timer: "타이머",
  set: "세트 번호",
  title: "제목",
  text: "고정 텍스트",
};

const ELEMENT_ACCENT: Record<FreeDesignElementType, { border: string; bg: string; badge: string }> = {
  video: { border: "#22c55e", bg: "rgba(34,197,94,0.18)", badge: "#15803d" },
  "next-video": { border: "#3b82f6", bg: "rgba(59,130,246,0.18)", badge: "#1d4ed8" },
  timer: { border: "#eab308", bg: "rgba(234,179,8,0.18)", badge: "#a16207" },
  set: { border: "#a855f7", bg: "rgba(168,85,247,0.18)", badge: "#7e22ce" },
  title: { border: "#ec4899", bg: "rgba(236,72,153,0.18)", badge: "#be185d" },
  text: { border: "#f97316", bg: "rgba(249,115,22,0.18)", badge: "#c2410c" },
};

const ROLE_OPTIONS: Array<{ value: FreeDesignScreenRole; label: string }> = [
  { value: "exercise", label: "운동 (exercise)" },
  { value: "rest", label: "휴식 (rest)" },
  { value: "countdown", label: "카운트다운 (countdown)" },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function createInitialScreen(index: number, title?: string): FreeScreenItem {
  const id = `screen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    title: title ?? `화면 ${index}`,
    role: "exercise",
    defaultDurationSec: 45,
    bgFileName: `bg-screen-${index}.webp`,
    elements: [],
    bgImage: null,
  };
}

function baseNameWithoutExt(fileName: string): string {
  const base = fileName.split("/").pop() ?? fileName;
  return base.replace(/\.[^.]+$/, "").trim() || "화면";
}

async function readDataUrlRgba(
  dataUrl: string,
  sampleWidth = 640,
  sampleHeight = 360,
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = sampleWidth;
      canvas.height = sampleHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas 를 초기화하지 못했어요"));
        return;
      }
      ctx.drawImage(img, 0, 0, sampleWidth, sampleHeight);
      const imageData = ctx.getImageData(0, 0, sampleWidth, sampleHeight);
      resolve({ data: imageData.data, width: sampleWidth, height: sampleHeight });
    };
    img.onerror = () => reject(new Error("배경 이미지를 불러오지 못했어요"));
    img.src = dataUrl;
  });
}

export function SkinBetaFreeEditor({
  existingSkins,
  onRegistered,
}: {
  existingSkins: ExistingSkinSummary[];
  onRegistered: () => void;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [activateAfterRegister, setActivateAfterRegister] = useState(false);

  const [screens, setScreens] = useState<FreeScreenItem[]>(() => [createInitialScreen(1, "운동 화면")]);
  const [activeScreenId, setActiveScreenId] = useState<string>(() => "");
  const [selectedElId, setSelectedElId] = useState<string | null>(null);

  const [threshold, setThreshold] = useState(240);
  const [replaceVideoOnDetect, setReplaceVideoOnDetect] = useState(true);
  const [detectStatus, setDetectStatus] = useState("");
  const [showLivePreview, setShowLivePreview] = useState(true);

  const [processing, setProcessing] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<RegisterResult | null>(null);

  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const activeScreen = useMemo(
    () => screens.find((s) => s.id === activeScreenId) ?? screens[0]!,
    [screens, activeScreenId],
  );

  useEffect(() => {
    if (!activeScreenId && screens[0]) {
      setActiveScreenId(screens[0].id);
    }
  }, [activeScreenId, screens]);

  const selectedElement = useMemo(
    () => activeScreen.elements.find((el) => el.id === selectedElId) ?? null,
    [activeScreen, selectedElId],
  );

  const existingSlugs = useMemo(
    () => new Set(existingSkins.map((s) => s.slug.toLowerCase())),
    [existingSkins],
  );

  const normalizedSlug = slug.trim().toLowerCase();
  const slugValid = normalizedSlug.length > 0 && isValidSkinBetaSlug(normalizedSlug);
  const slugDuplicate = normalizedSlug.length > 0 && existingSlugs.has(normalizedSlug);

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugTouched) {
      setSlug(nextName.trim() ? suggestSkinBetaSlug(nextName) : "");
    }
  }

  function handleSlugChange(nextSlug: string) {
    setSlugTouched(true);
    setSlug(nextSlug.toLowerCase().replace(/[^a-z0-9-]/g, ""));
  }

  function updateActiveScreen(updater: (screen: FreeScreenItem) => FreeScreenItem) {
    setScreens((prev) => prev.map((s) => (s.id === activeScreen.id ? updater(s) : s)));
  }

  function updateElement(elId: string, patch: Partial<FreeDesignElement>) {
    updateActiveScreen((s) => ({
      ...s,
      elements: s.elements.map((el) => (el.id === elId ? { ...el, ...patch } : el)),
    }));
  }

  function deleteElement(elId: string) {
    updateActiveScreen((s) => ({
      ...s,
      elements: s.elements.filter((el) => el.id !== elId),
    }));
    setSelectedElId((prev) => (prev === elId ? null : prev));
  }

  function addElement(type: FreeDesignElementType) {
    const el = createFreeDesignElement(type);
    updateActiveScreen((s) => ({ ...s, elements: [...s.elements, el] }));
    setSelectedElId(el.id);
  }

  function addScreen() {
    const next = createInitialScreen(screens.length + 1);
    setScreens((prev) => [...prev, next]);
    setActiveScreenId(next.id);
    setSelectedElId(null);
    setDetectStatus("");
  }

  function duplicateActiveScreen() {
    const copy: FreeScreenItem = {
      ...activeScreen,
      id: `screen-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${activeScreen.title} 복사`,
      bgFileName: `bg-screen-${screens.length + 1}.webp`,
      elements: activeScreen.elements.map((el, idx) => ({
        ...el,
        id: `el-${el.type}-${Date.now().toString(36)}-${idx}`,
      })),
    };
    setScreens((prev) => [...prev, copy]);
    setActiveScreenId(copy.id);
    setSelectedElId(null);
  }

  function removeScreen(id: string) {
    if (screens.length <= 1) return;
    const remaining = screens.filter((s) => s.id !== id);
    setScreens(remaining);
    if (activeScreen.id === id) {
      setActiveScreenId(remaining[0]!.id);
      setSelectedElId(null);
    }
  }

  // Delete / Backspace 키로 선택 요소 삭제 (입력 필드 포커스 시 제외)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!selectedElId) return;
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      e.preventDefault();
      deleteElement(selectedElId);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedElId, activeScreen.id]);

  // Pointer drag / resize 처리
  useEffect(() => {
    function onPointerMove(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag) return;
      const dxPct = ((e.clientX - drag.startClientX) / drag.canvasW) * 100;
      const dyPct = ((e.clientY - drag.startClientY) / drag.canvasH) * 100;

      if (drag.kind === "move") {
        const nextX = round2(clamp(drag.origX + dxPct, 0, Math.max(0, 100 - drag.origW)));
        const nextY = round2(clamp(drag.origY + dyPct, 0, Math.max(0, 100 - drag.origH)));
        updateElement(drag.elementId, { x: nextX, y: nextY });
        return;
      }

      // resize
      const minSize = 3;
      let nextX = drag.origX;
      let nextY = drag.origY;
      let nextW = drag.origW;
      let nextH = drag.origH;

      if (drag.handle === "se" || drag.handle === "ne") {
        nextW = clamp(drag.origW + dxPct, minSize, 100 - drag.origX);
      } else {
        const maxDx = drag.origW - minSize;
        const clampedDx = clamp(dxPct, -drag.origX, maxDx);
        nextX = drag.origX + clampedDx;
        nextW = drag.origW - clampedDx;
      }

      if (drag.handle === "se" || drag.handle === "sw") {
        nextH = clamp(drag.origH + dyPct, minSize, 100 - drag.origY);
      } else {
        const maxDy = drag.origH - minSize;
        const clampedDy = clamp(dyPct, -drag.origY, maxDy);
        nextY = drag.origY + clampedDy;
        nextH = drag.origH - clampedDy;
      }

      updateElement(drag.elementId, {
        x: round2(nextX),
        y: round2(nextY),
        w: round2(nextW),
        h: round2(nextH),
      });
    }

    function onPointerUp() {
      dragRef.current = null;
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  });

  function startMove(e: React.PointerEvent, el: FreeDesignElement) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    setSelectedElId(el.id);
    dragRef.current = {
      kind: "move",
      elementId: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.w,
      origH: el.h,
      canvasW: rect.width,
      canvasH: rect.height,
    };
  }

  function startResize(e: React.PointerEvent, el: FreeDesignElement, handle: "nw" | "ne" | "sw" | "se") {
    if (e.button !== 0) return;
    e.stopPropagation();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    setSelectedElId(el.id);
    dragRef.current = {
      kind: "resize",
      handle,
      elementId: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.w,
      origH: el.h,
      canvasW: rect.width,
      canvasH: rect.height,
    };
  }

  async function handleBgFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    setError("");
    setDetectStatus("");
    setProcessing("이미지 변환 중…");
    try {
      const rawImages: Array<{ name: string; blob: Blob }> = [];
      for (const f of incoming) {
        const lower = f.name.toLowerCase();
        if (lower.endsWith(".zip") || f.type === "application/zip") {
          setProcessing(`ZIP 압축 해제 중: ${f.name}`);
          const buf = await f.arrayBuffer();
          const extracted = await extractImagesFromZip(buf);
          if (!extracted.length) {
            throw new Error(`"${f.name}" 안에 PNG/JPG/WebP 이미지가 없어요`);
          }
          for (const item of extracted) {
            rawImages.push({ name: item.name, blob: new Blob([item.bytes as BlobPart], { type: item.mimeType }) });
          }
        } else if (f.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(lower)) {
          rawImages.push({ name: f.name, blob: f });
        }
      }
      if (!rawImages.length) {
        throw new Error("PNG, JPG, WebP 이미지나 ZIP 파일을 선택해 주세요");
      }

      const converted: ConvertedSkinImage[] = [];
      for (let i = 0; i < rawImages.length; i += 1) {
        const item = rawImages[i]!;
        setProcessing(`1920×1080 WebP 변환 중 (${i + 1}/${rawImages.length}): ${item.name}`);
        converted.push(await convertImageToWebp1920(item.blob, item.name));
      }

      if (converted.length === 1) {
        const img = converted[0]!;
        updateActiveScreen((s) => ({ ...s, bgImage: img }));
      } else {
        setScreens((prev) => {
          const next = [...prev];
          const currIdx = next.findIndex((s) => s.id === activeScreen.id);
          let start = 0;
          if (currIdx >= 0 && !next[currIdx]!.bgImage) {
            next[currIdx] = { ...next[currIdx]!, bgImage: converted[0]! };
            start = 1;
          }
          for (let i = start; i < converted.length; i += 1) {
            const img = converted[i]!;
            const scr = createInitialScreen(next.length + 1, baseNameWithoutExt(img.originalName));
            scr.bgImage = img;
            next.push(scr);
          }
          return next;
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "배경 이미지 처리에 실패했어요");
    } finally {
      setProcessing("");
      if (bgInputRef.current) bgInputRef.current.value = "";
    }
  }

  async function handleAutoDetectWhiteBoxes() {
    if (!activeScreen.bgImage) {
      setDetectStatus("먼저 현재 화면에 배경 이미지를 올려 주세요.");
      return;
    }
    setError("");
    setDetectStatus("흰 박스 분석 중…");
    try {
      const rgba = await readDataUrlRgba(activeScreen.bgImage.dataUrl);
      const boxes = detectWhiteBoxesFromRgba({
        data: rgba.data,
        width: rgba.width,
        height: rgba.height,
        threshold,
      });

      if (!boxes.length) {
        setDetectStatus(
          `임계값 ${threshold}에서 감지된 흰 박스가 없어요. 임계값을 조금 낮추거나 "+ 영상 슬롯"으로 직접 추가해 주세요.`,
        );
        return;
      }

      const newVideoEls = boxes.map((box, idx) =>
        createFreeDesignElement("video", {
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          borderRadius: 18,
          slotLabel: String(idx + 1).padStart(2, "0"),
        }),
      );

      updateActiveScreen((s) => ({
        ...s,
        elements: [
          ...(replaceVideoOnDetect ? s.elements.filter((el) => el.type !== "video") : s.elements),
          ...newVideoEls,
        ],
      }));
      setSelectedElId(newVideoEls[0]!.id);
      setDetectStatus(`흰 박스 ${boxes.length}개 감지됨 → 영상 슬롯 ${boxes.length}개 자동 생성`);
    } catch (e) {
      setDetectStatus("");
      setError(e instanceof Error ? e.message : "흰 박스 감지에 실패했어요");
    }
  }

  const compiledActive = useMemo(
    () => buildFreeDesignScreenHtmlCss(activeScreen, activeScreen.bgImage?.dataUrl ?? ""),
    [activeScreen],
  );

  const previewDoc = useMemo(() => {
    const baseHref = typeof window !== "undefined" ? `${window.location.origin}/` : "/";
    return buildHtmlSkinStepPreviewDocument({
      screens: [
        {
          id: activeScreen.id,
          title: activeScreen.title,
          html: compiledActive.html,
          css: compiledActive.css,
          hasVideoSlot: compiledActive.hasVideoSlot,
          hasNextVideoSlot: compiledActive.hasNextVideoSlot,
          titleOnly: compiledActive.titleOnly,
        },
      ],
      screenId: activeScreen.id,
      tokens: HTML_SKIN_SAMPLE_TOKENS,
      baseHref,
    });
  }, [activeScreen.id, activeScreen.title, compiledActive]);

  const videoSlotIndexById = useMemo(() => {
    const map = new Map<string, number>();
    let idx = 0;
    for (const el of activeScreen.elements) {
      if (el.type === "video") map.set(el.id, idx++);
    }
    return map;
  }, [activeScreen.elements]);

  const canSubmit =
    !submitting &&
    !processing &&
    name.trim().length > 0 &&
    slugValid &&
    !slugDuplicate &&
    screens.length > 0 &&
    screens.every((s) => s.title.trim().length > 0);

  async function handleRegister() {
    if (!canSubmit) return;
    setError("");
    setResult(null);
    setSubmitting(true);
    let uploadedAny = false;
    let createdSkinId: string | null = null;
    try {
      const bgUrlsByScreenId: Record<string, string> = {};
      const uploadedByFileId = new Map<string, string>();
      let uploadedCount = 0;

      for (let i = 0; i < screens.length; i += 1) {
        const scr = screens[i]!;
        if (!scr.bgImage) continue;
        const cached = uploadedByFileId.get(scr.bgImage.id);
        if (cached) {
          bgUrlsByScreenId[scr.id] = cached;
          continue;
        }
        const assetName = `bg-free-${i + 1}.webp`;
        setProgress(`R2 이미지 업로드 중 (${i + 1}/${screens.length}): ${assetName}`);
        const uploaded = await uploadSkinBetaAsset(normalizedSlug, assetName, scr.bgImage.webpBlob);
        uploadedAny = true;
        uploadedCount += 1;
        uploadedByFileId.set(scr.bgImage.id, uploaded.url);
        bgUrlsByScreenId[scr.id] = uploaded.url;
      }

      const payload = buildFreeDesignSkinPayload({
        name: name.trim(),
        slug: normalizedSlug,
        screens,
        bgUrlsByScreenId,
      });

      setProgress("스킨 정보를 저장하는 중…");
      const created = await api<{ id: string; slug: string; name: string }>("/admin/v1/skins", {
        method: "POST",
        body: JSON.stringify(payload.skin),
      });
      createdSkinId = created.id;

      await api(`/admin/v1/skins/${created.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      });

      for (let i = 0; i < payload.screens.length; i += 1) {
        const scr = payload.screens[i]!;
        setProgress(`화면 등록 중 (${i + 1}/${payload.screens.length}): ${scr.title}`);
        await api(`/admin/v1/skins/${created.id}/screens`, {
          method: "POST",
          body: JSON.stringify(scr),
        });
      }

      if (activateAfterRegister) {
        setProgress("스킨 활성화 중…");
        await api(`/admin/v1/skins/${created.id}`, {
          method: "PATCH",
          body: JSON.stringify({ isActive: true }),
        });
      }

      setResult({
        skinId: created.id,
        name: created.name,
        slug: created.slug,
        isActive: activateAfterRegister,
        screenCount: payload.screens.length,
        uploadedCount,
      });
      setProgress("");
      onRegistered();
    } catch (e) {
      if (createdSkinId) {
        await api(`/admin/v1/skins/${createdSkinId}`, { method: "DELETE" }).catch(() => undefined);
      }
      if (uploadedAny) {
        await deleteSkinBetaAssets(normalizedSlug).catch(() => undefined);
      }
      setProgress("");
      setError(
        e instanceof ApiError
          ? e.message
          : e instanceof Error
            ? e.message
            : "스킨 등록 중 오류가 발생했어요",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div data-testid="free-design-editor">
      {/* 1. 기본 정보 */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, margin: "0 0 14px" }}>1. 스킨 기본 정보</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: 14,
          }}
        >
          <div>
            <label className="label" htmlFor="free-skin-name">
              스킨 이름 *
            </label>
            <input
              id="free-skin-name"
              data-testid="free-skin-name"
              className="input"
              placeholder="예: 커스텀 네온 자유 스킨"
              maxLength={60}
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
            />
          </div>

          <div>
            <label className="label" htmlFor="free-skin-slug">
              Slug (영문 소문자 · 숫자 · 하이픈) *
            </label>
            <input
              id="free-skin-slug"
              data-testid="free-skin-slug"
              className="input"
              placeholder="예: custom-neon-free"
              maxLength={63}
              value={slug}
              onChange={(e) => handleSlugChange(e.target.value)}
            />
            {slug.trim() ? (
              slugDuplicate ? (
                <small style={{ color: "#dc2626", display: "block", marginTop: 4 }} data-testid="free-slug-status">
                  이미 사용 중인 slug예요. 다른 값을 입력해 주세요.
                </small>
              ) : !slugValid ? (
                <small style={{ color: "#dc2626", display: "block", marginTop: 4 }} data-testid="free-slug-status">
                  영문 소문자·숫자로 시작하고 하이픈(-)만 쓸 수 있어요.
                </small>
              ) : (
                <small style={{ color: "#15803d", display: "block", marginTop: 4 }} data-testid="free-slug-status">
                  사용 가능한 slug · R2 경로: skins/{normalizedSlug}/
                </small>
              )
            ) : (
              <small style={{ color: "var(--muted)", display: "block", marginTop: 4 }}>
                이름을 입력하면 자동 제안되며 직접 수정할 수 있어요.
              </small>
            )}
          </div>
        </div>

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            marginTop: 14,
            fontSize: 13,
            cursor: "pointer",
            userSelect: "none",
          }}
        >
          <input
            type="checkbox"
            data-testid="free-activate-toggle"
            checked={activateAfterRegister}
            onChange={(e) => setActivateAfterRegister(e.target.checked)}
          />
          <span>
            등록 후 바로 활성화{" "}
            <small style={{ color: "var(--muted)" }}>(기본 꺼짐 · 확인 후 스킨 관리에서 켤 수 있어요)</small>
          </span>
        </label>
      </div>

      {/* 2. 화면 목록 + 배경 업로드 + 흰 박스 자동 감지 */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 12,
          }}
        >
          <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
            2. 화면 구성 & 16:9 자유 배치 ({screens.length}개 화면)
          </h2>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={addScreen} data-testid="free-add-screen">
              <Plus className="i" aria-hidden />
              화면 추가
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={duplicateActiveScreen}>
              <Copy className="i" aria-hidden />
              현재 화면 복제
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowLivePreview((v) => !v)}
              data-testid="free-toggle-preview"
            >
              <Eye className="i" aria-hidden />
              {showLivePreview ? "실시간 미리보기 숨기기" : "실시간 16:9 HTML 미리보기"}
            </button>
          </div>
        </div>

        {/* 화면 탭 바 */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
          {screens.map((scr, idx) => {
            const active = scr.id === activeScreen.id;
            return (
              <div
                key={scr.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: active ? "1.5px solid var(--accent, #84cc16)" : "1px solid var(--border)",
                  background: active ? "var(--accent-weak, #eef7d6)" : "var(--surface)",
                  fontSize: 13,
                  fontWeight: active ? 700 : 500,
                }}
              >
                <button
                  type="button"
                  style={{ background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: "inherit" }}
                  onClick={() => {
                    setActiveScreenId(scr.id);
                    setSelectedElId(null);
                    setDetectStatus("");
                  }}
                >
                  {idx + 1}. {scr.title || "화면"} ({scr.elements.length})
                </button>
                {screens.length > 1 ? (
                  <button
                    type="button"
                    aria-label="화면 삭제"
                    style={{
                      background: "none",
                      border: "none",
                      padding: 2,
                      cursor: "pointer",
                      color: "var(--muted)",
                      display: "inline-flex",
                    }}
                    onClick={() => removeScreen(scr.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>

        {/* 현재 화면 속성 + 배경 업로드 + 흰 박스 자동 감지 */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: 10,
            padding: 12,
            borderRadius: 10,
            background: "var(--bg-subtle, #f8fafc)",
            border: "1px solid var(--border)",
            marginBottom: 14,
          }}
        >
          <div>
            <label className="label" htmlFor="free-screen-title">
              화면 이름
            </label>
            <input
              id="free-screen-title"
              data-testid="free-screen-title"
              className="input"
              value={activeScreen.title}
              maxLength={60}
              onChange={(e) => updateActiveScreen((s) => ({ ...s, title: e.target.value }))}
            />
          </div>
          <div>
            <label className="label" htmlFor="free-screen-role">
              화면 역할
            </label>
            <select
              id="free-screen-role"
              className="input"
              value={activeScreen.role}
              onChange={(e) =>
                updateActiveScreen((s) => ({ ...s, role: e.target.value as FreeDesignScreenRole }))
              }
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="free-screen-duration">
              기본 시간 (초, 선택)
            </label>
            <input
              id="free-screen-duration"
              className="input"
              type="number"
              min={1}
              max={3600}
              placeholder="예: 45"
              value={activeScreen.defaultDurationSec ?? ""}
              onChange={(e) => {
                const v = e.target.value.trim();
                updateActiveScreen((s) => ({
                  ...s,
                  defaultDurationSec: v ? clamp(Number(v), 1, 3600) : null,
                }));
              }}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 6 }}>
            <input
              ref={bgInputRef}
              type="file"
              accept=".zip,image/png,image/jpeg,image/webp"
              multiple
              style={{ display: "none" }}
              data-testid="free-bg-input"
              onChange={(e) => {
                if (e.target.files) void handleBgFiles(e.target.files);
              }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={Boolean(processing)}
              onClick={() => bgInputRef.current?.click()}
              data-testid="free-bg-upload-btn"
            >
              <Upload className="i" aria-hidden />
              {activeScreen.bgImage ? "배경 교체 (PNG/JPG/ZIP)" : "배경 올리기 (PNG/JPG/ZIP)"}
            </button>
          </div>
        </div>

        {/* 흰 박스 자동 감지 바 */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            padding: "10px 12px",
            borderRadius: 10,
            border: "1px solid var(--border)",
            marginBottom: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!activeScreen.bgImage || Boolean(processing)}
              onClick={() => void handleAutoDetectWhiteBoxes()}
              data-testid="free-autodetect-btn"
            >
              <ScanSearch className="i" aria-hidden />
              흰 박스 자동 감지
            </button>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <span>민감도(임계값 {threshold})</span>
              <input
                type="range"
                min={180}
                max={252}
                value={threshold}
                data-testid="free-threshold-slider"
                onChange={(e) => setThreshold(Number(e.target.value))}
              />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={replaceVideoOnDetect}
                onChange={(e) => setReplaceVideoOnDetect(e.target.checked)}
              />
              기존 영상 슬롯 교체
            </label>
          </div>
          {detectStatus ? (
            <small
              data-testid="free-detect-status"
              style={{ fontWeight: 600, color: "#15803d", fontSize: 12 }}
            >
              {detectStatus}
            </small>
          ) : processing ? (
            <small style={{ color: "var(--muted)", fontSize: 12 }}>{processing}</small>
          ) : null}
        </div>

        {/* 빠른 요소 추가 툴바 */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addElement("video")} data-testid="free-add-video">
            + 영상 슬롯
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addElement("next-video")} data-testid="free-add-next-video">
            + 다음 영상
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addElement("timer")} data-testid="free-add-timer">
            + 타이머
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addElement("set")} data-testid="free-add-set">
            + 세트 번호
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addElement("title")} data-testid="free-add-title">
            + 제목
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => addElement("text")} data-testid="free-add-text">
            + 고정 텍스트
          </button>
        </div>

        {/* 중앙 16:9 캔버스 + 우측 속성 패널 */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) 310px",
            gap: 16,
            alignItems: "start",
          }}
        >
          {/* 16:9 인터랙티브 캔버스 */}
          <div>
            <div
              ref={canvasRef}
              data-testid="free-canvas"
              onPointerDown={() => setSelectedElId(null)}
              style={{
                position: "relative",
                width: "100%",
                aspectRatio: "16 / 9",
                borderRadius: 10,
                overflow: "hidden",
                border: "1px solid var(--border)",
                backgroundColor: "#0b0e14",
                backgroundImage: activeScreen.bgImage ? `url('${activeScreen.bgImage.dataUrl}')` : undefined,
                backgroundSize: "100% 100%",
                backgroundRepeat: "no-repeat",
                userSelect: "none",
                touchAction: "none",
              }}
            >
              {!activeScreen.bgImage && activeScreen.elements.length === 0 ? (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#94a3b8",
                    fontSize: 13,
                    gap: 6,
                    pointerEvents: "none",
                  }}
                >
                  <span>배경 이미지를 올리거나 위 버튼으로 요소를 추가해 배치하세요</span>
                  <span style={{ fontSize: 12 }}>요소를 드래그해 이동 · 모서리 핸들로 크기 조절</span>
                </div>
              ) : null}

              {activeScreen.elements.map((el) => {
                const selected = el.id === selectedElId;
                const accent = ELEMENT_ACCENT[el.type];
                const slotIdx = el.type === "video" ? videoSlotIndexById.get(el.id) : undefined;
                const badgeText =
                  el.type === "video" && slotIdx !== undefined
                    ? `영상 #${slotIdx + 1}`
                    : ELEMENT_TYPE_LABEL[el.type];
                const previewText =
                  el.type === "video"
                    ? `영상 슬롯 ${slotIdx !== undefined ? slotIdx + 1 : ""}`
                    : el.type === "next-video"
                      ? "NEXT 영상"
                      : el.type === "text"
                        ? el.text || "텍스트"
                        : el.token || "";

                return (
                  <div
                    key={el.id}
                    data-testid={`free-el-${el.type}`}
                    data-el-id={el.id}
                    data-el-type={el.type}
                    onPointerDown={(e) => startMove(e, el)}
                    style={{
                      position: "absolute",
                      left: `${el.x}%`,
                      top: `${el.y}%`,
                      width: `${el.w}%`,
                      height: `${el.h}%`,
                      border: selected ? `2.5px solid ${accent.border}` : `1.5px dashed ${accent.border}`,
                      background: accent.bg,
                      borderRadius: Math.max(2, Math.round((el.borderRadius / 1920) * 600)),
                      boxSizing: "border-box",
                      cursor: "move",
                      display: "flex",
                      alignItems: "center",
                      justifyContent:
                        el.textAlign === "left"
                          ? "flex-start"
                          : el.textAlign === "right"
                            ? "flex-end"
                            : "center",
                      padding: "0 6px",
                      color: el.type === "video" || el.type === "next-video" ? "#fff" : el.color,
                      fontWeight: el.fontWeight,
                      fontSize: Math.max(11, Math.min(24, Math.round(el.fontSize * 0.25))),
                      textShadow: "0 1px 4px rgba(0,0,0,0.8)",
                      zIndex: selected ? 10 : 2,
                    }}
                  >
                    <span
                      style={{
                        position: "absolute",
                        top: 3,
                        left: 4,
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "1px 5px",
                        borderRadius: 4,
                        background: accent.badge,
                        color: "#fff",
                        pointerEvents: "none",
                        textShadow: "none",
                      }}
                    >
                      {badgeText}
                    </span>
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        pointerEvents: "none",
                      }}
                    >
                      {previewText}
                    </span>

                    {selected
                      ? (["nw", "ne", "sw", "se"] as const).map((h) => (
                          <div
                            key={h}
                            data-testid={`free-resize-${h}`}
                            onPointerDown={(e) => startResize(e, el, h)}
                            style={{
                              position: "absolute",
                              width: 11,
                              height: 11,
                              borderRadius: 2,
                              background: "#fff",
                              border: `2px solid ${accent.border}`,
                              top: h.startsWith("n") ? -6 : undefined,
                              bottom: h.startsWith("s") ? -6 : undefined,
                              left: h.endsWith("w") ? -6 : undefined,
                              right: h.endsWith("e") ? -6 : undefined,
                              cursor: h === "nw" || h === "se" ? "nwse-resize" : "nesw-resize",
                            }}
                          />
                        ))
                      : null}
                  </div>
                );
              })}
            </div>
            <div style={{ marginTop: 6, fontSize: 12, color: "var(--muted)" }}>
              요소 {activeScreen.elements.length}개 · 영상 슬롯 {videoSlotIndexById.size}개
              {videoSlotIndexById.size >= 2 ? " (다중 분할 자동 인식)" : ""} · 클릭 후 드래그 이동, 모서리 리사이즈, Delete 키로 삭제
            </div>
          </div>

          {/* 우측 속성 인스펙터 */}
          <div
            data-testid="free-inspector"
            style={{
              padding: 14,
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--surface)",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>속성 편집</div>
            {!selectedElement ? (
              <p style={{ fontSize: 12, color: "var(--muted)", margin: 0 }}>
                캔버스에서 요소를 클릭하면 좌표(%), 크기, 글자, 토큰 속성을 편집할 수 있어요.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>
                    {ELEMENT_TYPE_LABEL[selectedElement.type]}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ color: "#dc2626" }}
                    onClick={() => deleteElement(selectedElement.id)}
                    data-testid="free-delete-el"
                  >
                    <Trash2 size={13} /> 삭제
                  </button>
                </div>

                {/* 좌표 / 크기 */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {(
                    [
                      ["x", "X (%)"],
                      ["y", "Y (%)"],
                      ["w", "너비 (%)"],
                      ["h", "높이 (%)"],
                    ] as const
                  ).map(([field, label]) => (
                    <div key={field}>
                      <label className="label" style={{ fontSize: 11 }}>
                        {label}
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        className="input"
                        data-testid={`free-prop-${field}`}
                        value={selectedElement[field]}
                        onChange={(e) =>
                          updateElement(selectedElement.id, {
                            [field]: round2(clamp(Number(e.target.value), 0, 100)),
                          })
                        }
                      />
                    </div>
                  ))}
                </div>

                <div>
                  <label className="label" style={{ fontSize: 11 }}>
                    모서리 반경 (px · 1920×1080 기준)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    className="input"
                    data-testid="free-prop-radius"
                    value={selectedElement.borderRadius}
                    onChange={(e) =>
                      updateElement(selectedElement.id, {
                        borderRadius: Math.round(clamp(Number(e.target.value), 0, 200)),
                      })
                    }
                  />
                </div>

                {selectedElement.type === "video" && videoSlotIndexById.size >= 2 ? (
                  <div>
                    <label className="label" style={{ fontSize: 11 }}>
                      분할 슬롯 라벨 (예: 01, BASIC)
                    </label>
                    <input
                      className="input"
                      maxLength={24}
                      value={selectedElement.slotLabel ?? ""}
                      onChange={(e) => updateElement(selectedElement.id, { slotLabel: e.target.value })}
                    />
                  </div>
                ) : null}

                {selectedElement.type === "timer" ||
                selectedElement.type === "set" ||
                selectedElement.type === "title" ? (
                  <div>
                    <label className="label" style={{ fontSize: 11 }}>
                      MVN 토큰 프리셋
                    </label>
                    <select
                      className="input"
                      data-testid="free-prop-token-select"
                      value={selectedElement.token ?? ""}
                      onChange={(e) => updateElement(selectedElement.id, { token: e.target.value })}
                    >
                      {(selectedElement.type === "timer"
                        ? FREE_DESIGN_TIMER_PRESETS
                        : selectedElement.type === "set"
                          ? FREE_DESIGN_SET_PRESETS
                          : FREE_DESIGN_TITLE_PRESETS
                      ).map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                {selectedElement.type === "text" ? (
                  <div>
                    <label className="label" style={{ fontSize: 11 }}>
                      표시 텍스트
                    </label>
                    <input
                      className="input"
                      data-testid="free-prop-text"
                      value={selectedElement.text ?? ""}
                      maxLength={120}
                      onChange={(e) => updateElement(selectedElement.id, { text: e.target.value })}
                    />
                  </div>
                ) : null}

                {selectedElement.type !== "video" && selectedElement.type !== "next-video" ? (
                  <>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <div>
                        <label className="label" style={{ fontSize: 11 }}>
                          글자 크기 (px)
                        </label>
                        <input
                          type="number"
                          min={12}
                          max={320}
                          className="input"
                          data-testid="free-prop-fontSize"
                          value={selectedElement.fontSize}
                          onChange={(e) =>
                            updateElement(selectedElement.id, {
                              fontSize: Math.round(clamp(Number(e.target.value), 12, 320)),
                            })
                          }
                        />
                      </div>
                      <div>
                        <label className="label" style={{ fontSize: 11 }}>
                          굵기
                        </label>
                        <select
                          className="input"
                          value={selectedElement.fontWeight}
                          onChange={(e) =>
                            updateElement(selectedElement.id, { fontWeight: Number(e.target.value) })
                          }
                        >
                          {[400, 600, 700, 800, 900].map((w) => (
                            <option key={w} value={w}>
                              {w}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <div>
                        <label className="label" style={{ fontSize: 11 }}>
                          글자색
                        </label>
                        <input
                          type="color"
                          className="input"
                          style={{ padding: 2, height: 34 }}
                          value={selectedElement.color}
                          onChange={(e) => updateElement(selectedElement.id, { color: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="label" style={{ fontSize: 11 }}>
                          정렬
                        </label>
                        <select
                          className="input"
                          value={selectedElement.textAlign}
                          onChange={(e) =>
                            updateElement(selectedElement.id, {
                              textAlign: e.target.value as FreeDesignTextAlign,
                            })
                          }
                        >
                          <option value="left">왼쪽</option>
                          <option value="center">가운데</option>
                          <option value="right">오른쪽</option>
                        </select>
                      </div>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <div>
                        <label className="label" style={{ fontSize: 11 }}>
                          배경색
                        </label>
                        <input
                          type="color"
                          className="input"
                          style={{ padding: 2, height: 34 }}
                          value={selectedElement.bgColor}
                          onChange={(e) => updateElement(selectedElement.id, { bgColor: e.target.value })}
                        />
                      </div>
                      <div>
                        <label className="label" style={{ fontSize: 11 }}>
                          배경 투명도 ({Math.round(selectedElement.bgOpacity * 100)}%)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          style={{ width: "100%", marginTop: 8 }}
                          value={selectedElement.bgOpacity}
                          onChange={(e) =>
                            updateElement(selectedElement.id, { bgOpacity: Number(e.target.value) })
                          }
                        />
                      </div>
                    </div>
                  </>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. 실시간 16:9 MVN HTML 미리보기 */}
      {showLivePreview ? (
        <div className="card" style={{ padding: 20, marginBottom: 16 }} data-testid="free-live-preview">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
              3. 실시간 16:9 HTML 미리보기 ({activeScreen.title})
            </h2>
            <small style={{ color: "var(--muted)" }}>
              실제 MVN 샘플 토큰(케틀벨 스윙 · SET 2 · 38초)을 적용한 최종 렌더 결과
            </small>
          </div>
          <div
            style={{
              width: "100%",
              maxWidth: 960,
              aspectRatio: "16 / 9",
              borderRadius: 10,
              overflow: "hidden",
              border: "1px solid var(--border)",
              background: "#000",
            }}
          >
            <iframe
              title="자유 디자인 실시간 미리보기"
              data-testid="free-preview-iframe"
              sandbox="allow-same-origin"
              srcDoc={previewDoc}
              style={{ width: "100%", height: "100%", border: "none", display: "block" }}
            />
          </div>
        </div>
      ) : null}

      {/* 4. 등록 */}
      <div className="card" style={{ padding: 20 }}>
        {error ? (
          <div
            data-testid="free-error"
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#b91c1c",
              fontSize: 13,
              marginBottom: 12,
            }}
          >
            {error}
          </div>
        ) : null}

        {result ? (
          <div
            data-testid="free-register-result"
            style={{
              padding: 14,
              borderRadius: 10,
              background: "#f0fdf4",
              border: "1px solid #86efac",
              marginBottom: 12,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <CheckCircle2 size={20} color="#16a34a" />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  "{result.name}" 자유 디자인 스킨을 등록했어요 (slug: {result.slug})
                </div>
                <small style={{ color: "#166534" }}>
                  R2 WebP {result.uploadedCount}개 업로드 · {result.screenCount}개 화면 생성 · 상태:{" "}
                  {result.isActive ? "활성" : "비활성"}
                </small>
                {!result.isActive ? (
                  <div
                    data-testid="free-register-inactive-note"
                    style={{
                      marginTop: 8,
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "#fffbeb",
                      border: "1px solid #fcd34d",
                      color: "#92400e",
                      fontSize: 13,
                    }}
                  >
                    이 스킨은 <b>비활성</b> 상태로 등록됐어요. 프로그램 빌더에 표시하려면 <b>스킨 상세 보기</b> 또는{" "}
                    <b>스킨 관리 목록</b>에서 활성화해 주세요.
                  </div>
                ) : null}
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Link href={skinDetailPath(result.skinId)} className="btn btn-primary btn-sm">
                스킨 상세 보기
              </Link>
              <Link href="/skins" className="btn btn-secondary btn-sm">
                스킨 관리 목록
              </Link>
            </div>
          </div>
        ) : null}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ fontSize: 13, color: "var(--muted)" }}>
            {progress ? (
              <strong>{progress}</strong>
            ) : !name.trim() || !slugValid || slugDuplicate ? (
              "스킨 이름과 사용 가능한 slug를 입력하면 등록할 수 있어요."
            ) : (
              `준비 완료 · ${screens.length}개 자유 디자인 화면을 R2(skins/${normalizedSlug}/)와 함께 등록합니다.`
            )}
          </div>
          <button
            type="button"
            data-testid="free-register-btn"
            className="btn btn-primary"
            disabled={!canSubmit}
            onClick={() => void handleRegister()}
          >
            <Sparkles className="i" aria-hidden />
            {submitting ? "등록 중…" : "자유 스킨 등록하기"}
          </button>
        </div>
      </div>
    </div>
  );
}
