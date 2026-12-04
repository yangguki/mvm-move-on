export type VideoDbRow = {
  id: string;
  name: string;
  url: string;
  duration_sec: number;
  thumbnail_url: string;
  width: number;
  height: number;
  status: string;
  source_type: string;
  error: string | null;
  size_bytes: number | null;
  created_at: string;
};

export function presentVideo(row: VideoDbRow) {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    durationSec: row.duration_sec,
    thumbnailUrl: row.thumbnail_url,
    width: row.width,
    height: row.height,
    status: row.status,
    sourceType: row.source_type,
    error: row.error,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
  };
}