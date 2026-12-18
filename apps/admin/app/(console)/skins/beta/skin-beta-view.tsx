"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  autoMapFilesToTemplate,
  buildSkinBetaScreenHtml,
  extractImagesFromZip,
  isValidSkinBetaSlug,
  matchSpaceScreenRoles,
  SKIN_BETA_TEMPLATES,
  suggestSkinBetaSlug,
  type SkinBetaTemplate,
  type SkinBetaTemplateScreen,
} from "@mvn/shared";
import { api, ApiError } from "@/lib/api";
import { skinDetailPath } from "@/lib/admin-paths";
import {
  convertImageToWebp1920,
  deleteSkinBetaAssets,
  uploadSkinBetaAsset,
  type ConvertedSkinImage,
} from "@/lib/skin-beta-client";
import { CheckCircle2, FileArchive, ImagePlus, RefreshCw, Sparkles, Upload } from "lucide-react";
import { SkinCardThumbnail, type SkinPreviewScreen } from "../skin-card-thumbnail";
import { SkinBetaFreeEditor } from "./skin-beta-free-editor";

type ExistingSkinSummary = { id: string; slug: string; name: string };

type RegisterResult = {
  skinId: string;
  name: string;
  slug: string;
  isActive: boolean;
  screenCount: number;
  uploadedCount: number;
};

function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function slotBadgeText(screen: SkinBetaTemplateScreen): string {
  if (screen.roleKey.includes("3split")) return screen.hasVideoSlot ? "운동 3분할" : "미리보기 3분할";
  if (screen.roleKey.includes("2split")) return screen.hasVideoSlot ? "운동 2분할" : "미리보기 2분할";
  if (screen.hasVideoSlot && screen.hasNextVideoSlot) return "영상 + NEXT";
  if (screen.hasVideoSlot) return "영상 1분할";
  if (screen.hasNextVideoSlot) return "NEXT 미리보기";
  return "타이틀/배경";
}

export function SkinBetaView() {
  const [mode, setMode] = useState<"template" | "free">("template");
  const [existingSkins, setExistingSkins] = useState<ExistingSkinSummary[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [templateId, setTemplateId] = useState<SkinBetaTemplate["id"]>("space-standard-19");
  const [activateAfterRegister, setActivateAfterRegister] = useState(false);

  const [files, setFiles] = useState<ConvertedSkinImage[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [processing, setProcessing] = useState<string>("");
  const [dragOver, setDragOver] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<RegisterResult | null>(null);

  const bulkInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetRoleRef = useRef<string | null>(null);

  const template = useMemo(
    () => SKIN_BETA_TEMPLATES.find((t) => t.id === templateId) ?? SKIN_BETA_TEMPLATES[0]!,
    [templateId],
  );

  const loadExistingSkins = useCallback(async () => {
    try {
      const data = await api<{ items: ExistingSkinSummary[] }>("/admin/v1/skins");
      setExistingSkins(data.items ?? []);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void loadExistingSkins();
  }, [loadExistingSkins]);

  const existingSlugs = useMemo(
    () => new Set(existingSkins.map((s) => s.slug.toLowerCase())),
    [existingSkins],
  );

  const normalizedSlug = slug.trim().toLowerCase();
  const slugValid = normalizedSlug.length > 0 && isValidSkinBetaSlug(normalizedSlug);
  const slugDuplicate = normalizedSlug.length > 0 && existingSlugs.has(normalizedSlug);

  const fileById = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);

  const mappedCount = useMemo(
    () => template.screens.filter((s) => !!mapping[s.roleKey] && fileById.has(mapping[s.roleKey]!)).length,
    [template.screens, mapping, fileById],
  );

  const unmappedScreens = useMemo(
    () => template.screens.filter((s) => !mapping[s.roleKey] || !fileById.has(mapping[s.roleKey]!)),
    [template.screens, mapping, fileById],
  );

  function handleNameChange(nextName: string) {
    setName(nextName);
    if (!slugTouched) {
      setSlug(nextName.trim() ? suggestSkinBetaSlug(nextName) : "");
    }
  }

  function handleSlugChange(nextSlug: string) {
    setSlugTouched(true);
    setSlug(nextSlug.toLowerCase().replace(/\s+/g, "-"));
  }

  async function ingestFileList(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setError("");
    setResult(null);
    setProcessing("파일을 읽는 중…");
    try {
      const rawImages: Array<{ name: string; blob: Blob }> = [];
      for (const f of incoming) {
        const lower = f.name.toLowerCase();
        if (lower.endsWith(".zip") || f.type === "application/zip" || f.type === "application/x-zip-compressed") {
          setProcessing(`ZIP 압축 해제 중: ${f.name}`);
          const buf = await f.arrayBuffer();
          const extracted = await extractImagesFromZip(buf);
          if (extracted.length === 0) {
            throw new Error(`ZIP 안에 이미지(.png/.jpg/.webp)가 없어요: ${f.name}`);
          }
          for (const item of extracted) {
            const copy = new Uint8Array(item.bytes.byteLength);
            copy.set(item.bytes);
            rawImages.push({ name: item.name, blob: new Blob([copy], { type: item.mimeType }) });
          }
        } else if (/\.(png|jpe?g|webp)$/i.test(lower) || f.type.startsWith("image/")) {
          rawImages.push({ name: f.name, blob: f });
        }
      }

      if (rawImages.length === 0) {
        setError("지원하는 이미지(.png, .jpg, .webp)나 .zip 파일을 선택해 주세요");
        return;
      }

      const converted: ConvertedSkinImage[] = [];
      for (let i = 0; i < rawImages.length; i += 1) {
        const item = rawImages[i]!;
        setProcessing(`1920×1080 WebP 변환 중 (${i + 1}/${rawImages.length}): ${item.name}`);
        converted.push(await convertImageToWebp1920(item.blob, item.name));
      }

      setFiles((prev) => {
        const nextFiles = [...prev, ...converted];
        setMapping((prevMap) => {
          const nextMap = { ...prevMap };
          const auto = autoMapFilesToTemplate(
            converted.map((c) => ({ id: c.id, name: c.originalName })),
            template,
          );
          for (const [roleKey, fileId] of Object.entries(auto)) {
            if (!nextMap[roleKey]) nextMap[roleKey] = fileId;
          }
          return nextMap;
        });
        return nextFiles;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "파일 처리에 실패했어요");
    } finally {
      setProcessing("");
      if (bulkInputRef.current) bulkInputRef.current.value = "";
    }
  }

  function triggerReplaceScreen(roleKey: string) {
    replaceTargetRoleRef.current = roleKey;
    replaceInputRef.current?.click();
  }

  async function handleReplaceFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const targetRole = replaceTargetRoleRef.current;
    event.target.value = "";
    if (!file || !targetRole) return;
    setError("");
    setProcessing(`개별 이미지 변환 중: ${file.name}`);
    try {
      const converted = await convertImageToWebp1920(file, file.name);
      setFiles((prev) => [...prev, converted]);
      setMapping((prev) => ({ ...prev, [targetRole]: converted.id }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "이미지 변환에 실패했어요");
    } finally {
      setProcessing("");
    }
  }

  function reapplyAutoMap() {
    setMapping(
      autoMapFilesToTemplate(
        files.map((f) => ({ id: f.id, name: f.originalName })),
        template,
      ),
    );
  }

  const canSubmit =
    !submitting &&
    !processing &&
    name.trim().length > 0 &&
    slugValid &&
    !slugDuplicate &&
    mappedCount === template.screens.length;

  async function handleRegister() {
    if (!canSubmit) return;
    setError("");
    setResult(null);
    setSubmitting(true);
    let uploadedAny = false;
    let createdSkinId: string | null = null;
    try {
      // 1) 파일별 R2 업로드 목록 구성 (같은 파일이 여러 화면에 공용 매핑된 경우 1번만 업로드)
      const assetUrlByFileId = new Map<string, string>();
      const uploadPlan: Array<{ file: ConvertedSkinImage; assetName: string }> = [];
      const usedAssetNames = new Set<string>();

      for (const screen of template.screens) {
        const fileId = mapping[screen.roleKey];
        const file = fileId ? fileById.get(fileId) : undefined;
        if (!file) throw new Error(`"${screen.title}" 화면의 배경 이미지가 비어 있어요`);
        if (uploadPlan.some((p) => p.file.id === file.id)) continue;
        let assetName = screen.defaultAssetName;
        if (usedAssetNames.has(assetName)) {
          assetName = `bg-${screen.roleKey}.webp`;
        }
        usedAssetNames.add(assetName);
        uploadPlan.push({ file, assetName });
      }

      for (let i = 0; i < uploadPlan.length; i += 1) {
        const item = uploadPlan[i]!;
        setProgress(`R2 이미지 업로드 중 (${i + 1}/${uploadPlan.length}): ${item.assetName}`);
        const uploaded = await uploadSkinBetaAsset(normalizedSlug, item.assetName, item.file.webpBlob);
        uploadedAny = true;
        assetUrlByFileId.set(item.file.id, uploaded.url);
      }

      // 2) 스킨 생성 (기존 POST /api/admin/v1/skins 사용)
      setProgress("스킨 정보를 저장하는 중…");
      const created = await api<{ id: string; slug: string; name: string }>("/admin/v1/skins", {
        method: "POST",
        body: JSON.stringify({
          kind: "html",
          name: name.trim(),
          slug: normalizedSlug,
          tone: template.tone,
          description: `${template.name} 템플릿으로 등록됨 (베타)`,
        }),
      });
      createdSkinId = created.id;

      // 안전: 화면 19개가 모두 올라가기 전까지 먼저 비활성화
      await api(`/admin/v1/skins/${created.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      });

      // 3) 19개 화면 생성 (기존 POST /api/admin/v1/skins/:id/screens 사용)
      for (let i = 0; i < template.screens.length; i += 1) {
        const screen = template.screens[i]!;
        const fileId = mapping[screen.roleKey]!;
        const bgUrl = assetUrlByFileId.get(fileId)!;
        setProgress(`화면 등록 중 (${i + 1}/${template.screens.length}): ${screen.title}`);
        await api(`/admin/v1/skins/${created.id}/screens`, {
          method: "POST",
          body: JSON.stringify({
            title: screen.title,
            html: buildSkinBetaScreenHtml(screen, bgUrl),
            css: template.css,
            hasVideoSlot: screen.hasVideoSlot,
            hasNextVideoSlot: screen.hasNextVideoSlot,
            titleOnly: screen.titleOnly,
          }),
        });
      }

      // 4) "등록 후 바로 활성화"가 ON 일 때만 활성화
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
        screenCount: template.screens.length,
        uploadedCount: uploadPlan.length,
      });
      await loadExistingSkins();
    } catch (e) {
      if (uploadedAny && !createdSkinId) {
        await deleteSkinBetaAssets(normalizedSlug);
      }
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : "스킨 등록에 실패했어요");
    } finally {
      setSubmitting(false);
      setProgress("");
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 className="t-title" style={{ margin: 0 }}>
              스킨 추가 (베타)
            </h1>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "3px 8px",
                borderRadius: 999,
                background: "var(--accent-weak, #eef7d6)",
                color: "var(--accent-ink, #3f5c00)",
              }}
            >
              {mode === "template" ? "1단계 · 표준 템플릿형" : "2단계 · 자유 디자인 모드"}
            </span>
          </div>
          <p>
            배경 이미지 ZIP(또는 개별 파일)을 올려 스페이스 표준 19화면 스킨을 빠르게 등록해요. 기존 스킨·프로그램·TV에는 영향이 없습니다.
          </p>
        </div>
        <div className="row">
          <Link href="/skins" className="btn btn-secondary">
            스킨 관리로 이동
          </Link>
        </div>
      </div>

      {/* 모드 전환 탭: 1단계 표준 템플릿형 / 2단계 자유 디자인 */}
      <div
        role="tablist"
        aria-label="스킨 추가 모드"
        style={{
          display: "inline-flex",
          gap: 6,
          padding: 4,
          borderRadius: 10,
          background: "var(--surface)",
          border: "1px solid var(--border)",
          marginBottom: 16,
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "template"}
          data-testid="beta-mode-template"
          className={mode === "template" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
          onClick={() => setMode("template")}
        >
          표준 템플릿형
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "free"}
          data-testid="beta-mode-free"
          className={mode === "free" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm"}
          onClick={() => setMode("free")}
        >
          자유 디자인 (직접 배치)
        </button>
      </div>

      {mode === "free" ? (
        <SkinBetaFreeEditor existingSkins={existingSkins} onRegistered={() => void loadExistingSkins()} />
      ) : (
        <>
      {/* 1. 기본 정보 & 템플릿 */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, margin: "0 0 14px" }}>1. 스킨 기본 정보 & 기준 템플릿</h2>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: 14,
          }}
        >
          <div>
            <label className="label" htmlFor="beta-skin-name">
              스킨 이름 *
            </label>
            <input
              id="beta-skin-name"
              data-testid="beta-skin-name"
              className="input"
              placeholder="예: 스페이스 다크 에디션"
              maxLength={60}
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
            />
          </div>

          <div>
            <label className="label" htmlFor="beta-skin-slug">
              Slug (영문 소문자 · 숫자 · 하이픈) *
            </label>
            <input
              id="beta-skin-slug"
              data-testid="beta-skin-slug"
              className="input"
              placeholder="예: space-dark"
              maxLength={63}
              value={slug}
              onChange={(e) => handleSlugChange(e.target.value)}
            />
            {slug.trim() ? (
              slugDuplicate ? (
                <small style={{ color: "#dc2626", display: "block", marginTop: 4 }} data-testid="beta-slug-status">
                  이미 사용 중인 slug예요. 다른 값을 입력해 주세요.
                </small>
              ) : !slugValid ? (
                <small style={{ color: "#dc2626", display: "block", marginTop: 4 }} data-testid="beta-slug-status">
                  영문 소문자·숫자로 시작하고 하이픈(-)만 쓸 수 있어요.
                </small>
              ) : (
                <small style={{ color: "#15803d", display: "block", marginTop: 4 }} data-testid="beta-slug-status">
                  사용 가능한 slug · R2 경로: skins/{normalizedSlug}/
                </small>
              )
            ) : (
              <small style={{ color: "var(--muted)", display: "block", marginTop: 4 }}>
                이름을 입력하면 자동 제안되며 직접 수정할 수 있어요.
              </small>
            )}
          </div>

          <div>
            <label className="label" htmlFor="beta-skin-template">
              기준 템플릿
            </label>
            <select
              id="beta-skin-template"
              data-testid="beta-skin-template"
              className="input"
              value={templateId}
              onChange={(e) => setTemplateId(e.target.value as SkinBetaTemplate["id"])}
            >
              {SKIN_BETA_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.screens.length}화면)
                </option>
              ))}
            </select>
            <small style={{ color: "var(--muted)", display: "block", marginTop: 4 }}>
              {template.description}
            </small>
          </div>
        </div>

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            marginTop: 14,
            cursor: "pointer",
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          <input
            type="checkbox"
            data-testid="beta-skin-activate"
            checked={activateAfterRegister}
            onChange={(e) => setActivateAfterRegister(e.target.checked)}
          />
          등록 후 바로 활성화
          <span style={{ fontWeight: 400, color: "var(--muted)" }}>
            (기본 꺼짐 — 꺼 두면 비활성 상태로 안전하게 등록되어 스킨 관리에서 확인 후 켤 수 있어요)
          </span>
        </label>
      </div>

      {/* 2. ZIP 또는 개별 이미지 업로드 */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>2. 배경 이미지 업로드 (ZIP / PNG / JPG / WebP)</h2>
            <small style={{ color: "var(--muted)" }}>
              브라우저에서 1920×1080 WebP로 자동 변환되며, 파일명 규칙(1_로고, 2-A, 3-A~D, 4_운동, 4_B/C 등)으로 19화면에 자동 매핑됩니다.
            </small>
          </div>
          {files.length > 0 ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={reapplyAutoMap} disabled={!!processing}>
              <RefreshCw className="i" aria-hidden />
              자동 매핑 다시 적용
            </button>
          ) : null}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) void ingestFileList(e.dataTransfer.files);
          }}
          onClick={() => bulkInputRef.current?.click()}
          style={{
            border: `2px dashed ${dragOver ? "var(--accent, #84cc16)" : "var(--line, #d4d4d8)"}`,
            borderRadius: 12,
            padding: "24px 16px",
            textAlign: "center",
            cursor: "pointer",
            background: dragOver ? "rgba(132,204,22,0.06)" : "var(--surface-2, #fafafa)",
          }}
        >
          <input
            ref={bulkInputRef}
            data-testid="beta-file-input"
            type="file"
            accept=".zip,image/png,image/jpeg,image/webp"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) void ingestFileList(e.target.files);
            }}
          />
          <input
            ref={replaceInputRef}
            data-testid="beta-replace-input"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: "none" }}
            onChange={(e) => void handleReplaceFileChange(e)}
          />
          <div style={{ display: "flex", justifyContent: "center", gap: 8, marginBottom: 8, color: "var(--muted)" }}>
            <FileArchive size={22} />
            <Upload size={22} />
          </div>
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            {processing || "ZIP 파일 또는 배경 이미지 여러 장을 끌어다 놓거나 클릭해 선택하세요"}
          </div>
          <small style={{ color: "var(--muted)", display: "block", marginTop: 4 }}>
            예: space-skin-BG.zip · 모든 이미지는 등록 전 브라우저에서 1920×1080 WebP로 변환됩니다
          </small>
        </div>

        {files.length > 0 ? (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: "var(--muted)" }} data-testid="beta-upload-summary">
              변환 완료: {files.length}개 파일 (1920×1080 WebP) · 매핑 {mappedCount} / {template.screens.length}화면
            </div>
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
              {files.map((f) => {
                const autoRoles = matchSpaceScreenRoles(f.originalName);
                return (
                  <div
                    key={f.id}
                    style={{
                      flex: "0 0 148px",
                      border: "1px solid var(--line, #e4e4e7)",
                      borderRadius: 8,
                      padding: 6,
                      background: "#fff",
                    }}
                  >
                    <img
                      src={f.dataUrl}
                      alt={f.originalName}
                      style={{ width: "100%", aspectRatio: "16/9", objectFit: "cover", borderRadius: 4, display: "block", background: "#000" }}
                    />
                    <div
                      title={f.originalName}
                      style={{ fontSize: 11, fontWeight: 600, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                    >
                      {f.originalName}
                    </div>
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>
                      WebP {formatKb(f.sizeBytes)} · {autoRoles.length ? "자동매핑" : "수동선택"}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {/* 3. 19화면 매핑 & 실시간 HTML 미리보기 */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
          <div>
            <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>
              3. 19화면 자동 매핑 & 실시간 HTML 미리보기
            </h2>
            <small style={{ color: "var(--muted)" }}>
              각 화면의 슬롯·타이머·SET·clip-path가 적용된 실제 HTML 미리보기입니다. 원하면 드롭다운이나 개별 교체로 바꿀 수 있어요.
            </small>
          </div>
          <span
            data-testid="beta-mapped-badge"
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: "4px 10px",
              borderRadius: 999,
              background: mappedCount === template.screens.length ? "#dcfce7" : "#fef3c7",
              color: mappedCount === template.screens.length ? "#166534" : "#92400e",
            }}
          >
            매핑 {mappedCount} / {template.screens.length}
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))",
            gap: 14,
          }}
        >
          {template.screens.map((screen, idx) => {
            const assignedId = mapping[screen.roleKey] ?? "";
            const assignedFile = assignedId ? fileById.get(assignedId) : undefined;
            const previewScreen: SkinPreviewScreen | null = assignedFile
              ? {
                  id: screen.roleKey,
                  title: screen.title,
                  html: buildSkinBetaScreenHtml(screen, assignedFile.dataUrl),
                  css: template.css,
                  hasVideoSlot: screen.hasVideoSlot,
                  hasNextVideoSlot: screen.hasNextVideoSlot,
                  titleOnly: screen.titleOnly,
                }
              : null;

            return (
              <div
                key={screen.roleKey}
                data-testid={`beta-screen-card-${screen.roleKey}`}
                style={{
                  border: `1px solid ${assignedFile ? "var(--line, #e4e4e7)" : "#f59e0b"}`,
                  borderRadius: 10,
                  padding: 10,
                  background: "#fff",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    {idx + 1}. {screen.title}
                  </div>
                  <span style={{ fontSize: 11, color: "var(--muted)", background: "#f4f4f5", padding: "2px 6px", borderRadius: 6 }}>
                    {slotBadgeText(screen)}
                  </span>
                </div>

                {previewScreen ? (
                  <SkinCardThumbnail previewScreen={previewScreen} tone={template.tone} name={screen.title} />
                ) : (
                  <div
                    style={{
                      aspectRatio: "16/9",
                      borderRadius: 8,
                      background: "#18181b",
                      color: "#a1a1aa",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      padding: 12,
                      textAlign: "center",
                    }}
                  >
                    <span>배경 이미지 미지정</span>
                    <small style={{ color: "#71717a", marginTop: 4 }}>권장 파일명: {screen.roleHint}</small>
                  </div>
                )}

                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <select
                    aria-label={`${screen.title} 배경 이미지`}
                    data-testid={`beta-map-select-${screen.roleKey}`}
                    className="input"
                    style={{ flex: 1, minWidth: 0, fontSize: 12, height: 34, padding: "0 8px" }}
                    value={assignedId}
                    onChange={(e) => setMapping((prev) => ({ ...prev, [screen.roleKey]: e.target.value }))}
                  >
                    <option value="">— 미지정 ({screen.roleHint}) —</option>
                    {files.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.originalName} ({formatKb(f.sizeBytes)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ flexShrink: 0, height: 34 }}
                    onClick={() => triggerReplaceScreen(screen.roleKey)}
                    disabled={!!processing || submitting}
                  >
                    <ImagePlus size={14} />
                    교체
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. 등록 실행 & 결과 */}
      <div className="card" style={{ padding: 20 }}>
        {error ? (
          <div className="form-error" role="alert" style={{ marginBottom: 12 }} data-testid="beta-register-error">
            {error}
          </div>
        ) : null}

        {result ? (
          <div
            data-testid="beta-register-success"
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
                  "{result.name}" 스킨을 등록했어요 (slug: {result.slug})
                </div>
                <small style={{ color: "#166534" }}>
                  R2 WebP {result.uploadedCount}개 업로드 · {result.screenCount}개 화면 생성 · 상태:{" "}
                  {result.isActive ? "활성" : "비활성"}
                </small>
                {!result.isActive ? (
                  <div
                    data-testid="beta-register-inactive-note"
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
                    이 스킨은 <b>비활성</b> 상태로 등록됐어요. 비활성 스킨은 스킨 관리 목록에 흐리게 "비활성"으로 표시되고,
                    프로그램 빌더의 스킨 목록에는 나오지 않아요. <b>스킨 상세 보기</b>의 "활성화" 버튼이나,{" "}
                    <b>스킨 관리 목록</b>에서 이 스킨 카드 메뉴(⋯)의 "활성화"를 눌러 켜 주세요.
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
            ) : unmappedScreens.length > 0 ? (
              <>
                아직 매핑되지 않은 화면 {unmappedScreens.length}개:{" "}
                {unmappedScreens.slice(0, 4).map((s) => s.title).join(", ")}
                {unmappedScreens.length > 4 ? ` 외 ${unmappedScreens.length - 4}개` : ""}
              </>
            ) : !name.trim() || !slugValid || slugDuplicate ? (
              "스킨 이름과 사용 가능한 slug를 입력하면 등록할 수 있어요."
            ) : (
              `준비 완료 · R2(skins/${normalizedSlug}/)에 업로드 후 ${template.screens.length}개 화면으로 등록합니다.`
            )}
          </div>
          <button
            type="button"
            data-testid="beta-register-btn"
            className="btn btn-primary"
            disabled={!canSubmit}
            onClick={() => void handleRegister()}
          >
            <Sparkles className="i" aria-hidden />
            {submitting ? "등록 중…" : "스킨 등록하기"}
          </button>
        </div>
      </div>
        </>
      )}
    </>
  );
}
