import { api } from "./api";
import type { AdminVideo } from "./r2-videos";

export type VideoFolder = {
  id: string;
  name: string;
  parentId: string | null;
  depth: number;
  path: string;
  createdAt: string;
  videoCount?: number;
  folderCount?: number;
};

export type VideoBrowseResponse = {
  folder: VideoFolder | null;
  breadcrumb: { id: string; name: string }[];
  folders: VideoFolder[];
  videos: AdminVideo[];
  maxDepth: number;
  canCreateFolder: boolean;
  uploadPrefix: string;
};

export function fetchVideoBrowse(folderId: string | null): Promise<VideoBrowseResponse> {
  const q = folderId ? `?folderId=${encodeURIComponent(folderId)}` : "";
  return api<VideoBrowseResponse>(`/admin/v1/videos/browse${q}`);
}

export function createVideoFolder(name: string, parentId: string | null): Promise<VideoFolder> {
  return api<VideoFolder>("/admin/v1/folders", {
    method: "POST",
    body: JSON.stringify({ name, parentId }),
  });
}

export function deleteVideoFolder(id: string): Promise<{ ok: true }> {
  return api<{ ok: true }>(`/admin/v1/folders/${encodeURIComponent(id)}`, { method: "DELETE" });
}
