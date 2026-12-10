import {
  displayNameFromR2ObjectKey,
  filterUnregisteredR2BucketItems,
  registeredVideoForR2BucketItem,
} from "@mvn/shared";
import { api, apiUrl, ApiError } from "./api";
import { isCloudDataMode } from "./data-mode";

export {
  displayNameFromR2ObjectKey,
  filterUnregisteredR2BucketItems as unregisteredR2BucketItems,
  registeredVideoForR2BucketItem,
};

/** Must match apps/cloud `MAX_UPLOAD_BYTES`. */
export const R2_MAX_UPLOAD_BYTES = 95 * 1024 * 1024;

export type AdminVideo = {
  id: string;
  name: string;
  url: string;
  durationSec: number;
  thumbnailUrl: string;
  width: number;
  height: number;
  status: string;
  sourceType: string;
  error: string | null;
  sizeBytes: number | null;
  createdAt: string;
  /** 운동 영상 폴더 (null = 최상위). 클라우드 모드만 */
  folderId?: string | null;
};

export type R2BucketItem = {
  key: string;
  size: number;
  uploaded: string;
  url: string | null;
  registeredVideoId: string | null;
};

export type R2BucketListResponse = {
  items: R2BucketItem[];
  cursor: string | null;
  truncated: boolean;
  publicBaseConfigured: boolean;
  prefixes?: string[];
  prefix?: string;
};

export type R2UploadResult = {
  key: string;
  size: number;
  uploaded: string;
  url: string | null;
  video?: AdminVideo;
};

function messageOf(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "message" in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message) && typeof message[0] === "string") return message[0];
  }
  return fallback;
}

export function validateR2Mp4File(file: File): string | null {
  const ext = file.name.match(/\.[^.]+$/)?.[0]?.toLowerCase() ?? "";
  const typeOk = !file.type || file.type === "video/mp4";
  const extOk = ext === ".mp4";
  if (!typeOk && !extOk) {
    return "MP4(video/mp4) 파일만 업로드할 수 있어요";
  }
  if (!extOk) {
    return "파일 확장자는 .mp4 여야 해요";
  }
  if (file.size > R2_MAX_UPLOAD_BYTES) {
    return `파일 크기는 95MB(${R2_MAX_UPLOAD_BYTES}바이트) 이하여야 해요`;
  }
  return null;
}

export const R2_PICKER_VALUE_PREFIX = "r2:";

export function r2PickerSelectValue(key: string): string {
  return `${R2_PICKER_VALUE_PREFIX}${key}`;
}

export function parseR2PickerSelectValue(value: string): string | null {
  if (!value.startsWith(R2_PICKER_VALUE_PREFIX)) return null;
  const key = value.slice(R2_PICKER_VALUE_PREFIX.length);
  return key.length ? key : null;
}

export function formatR2BucketPickerLabel(item: Pick<R2BucketItem, "key" | "size">): string {
  const mb = (item.size / (1024 * 1024)).toFixed(2);
  return `${displayNameFromR2ObjectKey(item.key)} · ${mb} MB`;
}

export async function fetchR2BucketList(params?: {
  cursor?: string;
  prefix?: string;
  delimiter?: "/";
}): Promise<R2BucketListResponse> {
  const q = new URLSearchParams();
  if (params?.delimiter === "/") {
    q.set("delimiter", "/");
    if (params.prefix !== undefined) q.set("prefix", params.prefix);
  } else if (params?.prefix) {
    q.set("prefix", params.prefix);
  } else {
    q.set("prefix", "videos/");
  }
  if (params?.cursor) q.set("cursor", params.cursor);
  return api<R2BucketListResponse>(`/admin/v1/videos/bucket?${q.toString()}`);
}

export async function registerR2BucketVideo(
  key: string,
  body: { name?: string; durationSec?: number; width?: number; height?: number; thumbnailUrl?: string } = {},
): Promise<AdminVideo> {
  return api<AdminVideo>("/admin/v1/videos/bucket/register", {
    method: "POST",
    body: JSON.stringify({ key, ...body }),
  });
}

export function uploadR2VideoMp4(
  file: File,
  options: {
    durationSec?: number;
    /** 빌더: R2 접두사 직접 지정 */
    folder?: string;
    /** 운동 영상 화면: DB 폴더 id (null = 최상위). 지정하면 folder 보다 우선 */
    folderId?: string | null;
    onProgress?: (percent: number) => void;
  } = {},
): Promise<R2UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    // 업로드한 영상은 항상 R2 저장 + 등록(DB)까지 한 번에 처리합니다.
    const q = new URLSearchParams({ register: "1" });
    if (options.durationSec != null && Number.isInteger(options.durationSec) && options.durationSec >= 1 && options.durationSec <= 3600) {
      q.set("durationSec", String(options.durationSec));
    }
    if (options.folderId !== undefined) {
      q.set("folderId", options.folderId ?? "");
    } else if (options.folder) {
      q.set("folder", options.folder);
    }
    const query = q.toString();
    const url = apiUrl(`/admin/v1/videos/upload${query ? `?${query}` : ""}`);
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", "video/mp4");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    if (isCloudDataMode()) {
      xhr.withCredentials = true;
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && options.onProgress) {
        options.onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as R2UploadResult);
        return;
      }
      const fallback =
        xhr.status === 503
          ? "R2 버킷 바인딩이 설정되지 않았어요"
          : xhr.status === 413
            ? "업로드 크기가 제한을 초과했어요"
            : xhr.status === 415
              ? "MP4 형식이 아니에요"
              : xhr.status === 411
                ? "Content-Length가 필요해요"
                : "업로드에 실패했어요";
      reject(new ApiError(messageOf(body, fallback), xhr.status, body));
    };
    xhr.onerror = () => reject(new Error("네트워크 오류로 업로드에 실패했어요"));
    xhr.send(file);
  });
}