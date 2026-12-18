import { api } from "./api";

export type ConvertedSkinImage = {
  id: string;
  originalName: string;
  webpBlob: Blob;
  dataUrl: string;
  sizeBytes: number;
  origWidth: number;
  origHeight: number;
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("이미지를 읽지 못했어요"));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("이미지를 디코딩하지 못했어요"));
    };
    img.src = url;
  });
}

/** 브라우저 Canvas 로 1920x1080 WebP 로 변환하고 미리보기 dataUrl 을 생성합니다. */
export async function convertImageToWebp1920(
  source: Blob,
  originalName: string,
  quality = 0.88,
): Promise<ConvertedSkinImage> {
  const canvas = document.createElement("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("브라우저 Canvas 를 초기화하지 못했어요");
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, 1920, 1080);

  let origWidth = 1920;
  let origHeight = 1080;
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(source);
    try {
      origWidth = bitmap.width;
      origHeight = bitmap.height;
      ctx.drawImage(bitmap, 0, 0, 1920, 1080);
    } finally {
      bitmap.close();
    }
  } else {
    const img = await loadHtmlImage(source);
    origWidth = img.naturalWidth || 1920;
    origHeight = img.naturalHeight || 1080;
    ctx.drawImage(img, 0, 0, 1920, 1080);
  }

  const webpBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("WebP 변환에 실패했어요"))),
      "image/webp",
      quality,
    );
  });
  const dataUrl = await blobToDataUrl(webpBlob);
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    originalName,
    webpBlob,
    dataUrl,
    sizeBytes: webpBlob.size,
    origWidth,
    origHeight,
  };
}

export async function uploadSkinBetaAsset(
  slug: string,
  filename: string,
  webpBlob: Blob,
): Promise<{ key: string; url: string; contentType: string; sizeBytes: number }> {
  const q = new URLSearchParams({ slug, filename });
  return api(`/admin/v1/skins/assets/upload?${q.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "image/webp" },
    body: webpBlob,
  });
}

export async function deleteSkinBetaAssets(slug: string): Promise<void> {
  await api(`/admin/v1/skins/assets/${encodeURIComponent(slug)}`, { method: "DELETE" }).catch(() => undefined);
}
