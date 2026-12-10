/**
 * 기존 등록 영상의 R2 키 접두사(videos/A/B/...)로 폴더를 만들고 videos.folder_id 를 채운다.
 * - 멱등: 이미 있는 폴더(같은 상위 + 대소문자 무시 같은 이름)는 다시 만들지 않고, folder_id 가 이미 있는 영상은 건드리지 않는다.
 * - R2 키, URL, 이름 등 다른 컬럼은 바꾸지 않는다.
 * - URL/YouTube 영상, 접두사가 없거나 읽을 수 없는 영상은 최상위(folder_id NULL)로 둔다.
 */
import { videoFolderNameKey, videoFolderPathFromUrl } from "@mvn/shared/video-folders";

export type BackfillVideoRow = { id: string; url: string; source_type: string | null; folder_id: string | null };

export type FolderBackfillPlan = {
  /** 만들 폴더 경로(상위부터, 중복 없음, 깊이 순) */
  folders: string[][];
  assignments: { videoId: string; path: string[] }[];
  topLevel: string[];
  alreadyAssigned: string[];
};

export function planFolderBackfill(
  rows: readonly BackfillVideoRow[],
  options: { publicBase?: string | null } = {},
): FolderBackfillPlan {
  const folderMap = new Map<string, string[]>();
  const assignments: FolderBackfillPlan["assignments"] = [];
  const topLevel: string[] = [];
  const alreadyAssigned: string[] = [];
  for (const row of rows) {
    if (row.folder_id) {
      alreadyAssigned.push(row.id);
      continue;
    }
    const path = videoFolderPathFromUrl(row.url, row.source_type, options.publicBase);
    if (!path) {
      topLevel.push(row.id);
      continue;
    }
    for (let i = 1; i <= path.length; i += 1) {
      const sub = path.slice(0, i);
      const key = sub.map(videoFolderNameKey).join("/");
      if (!folderMap.has(key)) folderMap.set(key, sub);
    }
    assignments.push({ videoId: row.id, path });
  }
  const folders = [...folderMap.values()].sort((a, b) => a.length - b.length);
  return { folders, assignments, topLevel, alreadyAssigned };
}

function sqlStr(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** 경로 → 폴더 id 를 찾는 서브쿼리 (상위부터 name_key 로 따라감). */
export function folderIdSubquery(path: readonly string[]): string {
  let parent = "";
  for (const name of path) {
    const cond = parent ? `parent_id = ${parent}` : "parent_id IS NULL";
    parent = `(SELECT id FROM folders WHERE ${cond} AND name_key = ${sqlStr(videoFolderNameKey(name))})`;
  }
  return parent;
}

/** 계획 → 여러 번 실행해도 결과가 같은 SQL 문 목록. */
export function folderBackfillStatements(
  plan: FolderBackfillPlan,
  nowIso: string,
  newId: () => string,
): string[] {
  const out: string[] = [];
  for (const path of plan.folders) {
    const name = path[path.length - 1]!;
    const parentPath = path.slice(0, -1);
    const parentExpr = parentPath.length ? folderIdSubquery(parentPath) : "NULL";
    const existsCond = parentPath.length ? `parent_id = ${parentExpr}` : "parent_id IS NULL";
    out.push(
      `INSERT INTO folders (id, name, name_key, parent_id, depth, path, created_at, updated_at) ` +
        `SELECT ${sqlStr(newId())}, ${sqlStr(name)}, ${sqlStr(videoFolderNameKey(name))}, ${parentExpr}, ${path.length}, ` +
        `${sqlStr(path.join("/"))}, ${sqlStr(nowIso)}, ${sqlStr(nowIso)} ` +
        `WHERE NOT EXISTS (SELECT 1 FROM folders WHERE ${existsCond} AND name_key = ${sqlStr(videoFolderNameKey(name))});`,
    );
  }
  for (const a of plan.assignments) {
    out.push(
      `UPDATE videos SET folder_id = ${folderIdSubquery(a.path)} WHERE id = ${sqlStr(a.videoId)} AND folder_id IS NULL;`,
    );
  }
  return out;
}
