#!/usr/bin/env node
/**
 * 기존 영상 → 폴더 백필 (멱등). 0003_video_folders 마이그레이션 적용 후 실행.
 *
 *   pnpm --filter @mvn/cloud db:backfill-folders:local            # 로컬 D1
 *   pnpm --filter @mvn/cloud db:backfill-folders:local -- --dry-run
 *
 * 운영(--remote)은 별도 승인 후에만:  node --import tsx/esm scripts/backfill-video-folders.mjs --remote --yes
 * R2 키·URL은 바꾸지 않고 folders 행 추가 + videos.folder_id(비어 있는 것만) 채우기만 한다.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { folderBackfillStatements, planFolderBackfill } from "../src/folder-backfill.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const remote = args.has("--remote");
if (remote && !args.has("--yes")) {
  console.error("--remote 는 --yes 와 함께만 실행됩니다 (운영 DB 변경은 별도 승인 필요).");
  process.exit(1);
}
const target = remote ? "--remote" : "--local";
const dryRun = args.has("--dry-run");

function wrangler(extra) {
  return execFileSync("npx", ["wrangler", "d1", "execute", "mvn", target, ...extra], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

const raw = wrangler(["--json", "--command", "SELECT id, url, source_type, folder_id FROM videos"]);
const rows = JSON.parse(raw)[0]?.results ?? [];
// R2 공개 주소(경로 포함 가능)는 wrangler.toml 의 [vars] 에서 읽는다(.env/.dev.vars 는 열지 않음).
function publicBaseFromWranglerToml() {
  try {
    const toml = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
    const m = /^\s*R2_PUBLIC_BASE_URL\s*=\s*"([^"]*)"/m.exec(toml);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}
const plan = planFolderBackfill(rows, { publicBase: publicBaseFromWranglerToml() });
const statements = folderBackfillStatements(plan, new Date().toISOString(), () => randomUUID());
console.log(
  `[backfill] target=${target} videos=${rows.length} folderPaths=${plan.folders.length} ` +
    `assign=${plan.assignments.length} topLevel=${plan.topLevel.length} alreadyAssigned=${plan.alreadyAssigned.length}`,
);
if (dryRun || !statements.length) {
  if (dryRun) console.log(statements.join("\n"));
  process.exit(0);
}
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mvn-backfill-")), "backfill.sql");
fs.writeFileSync(file, statements.join("\n") + "\n");
wrangler(["--file", file]);
const check = JSON.parse(
  wrangler(["--json", "--command", "SELECT (SELECT COUNT(*) FROM folders) AS folders, (SELECT COUNT(*) FROM videos WHERE folder_id IS NOT NULL) AS linked"]),
)[0]?.results?.[0];
console.log(`[backfill] done folders=${check?.folders} linkedVideos=${check?.linked}`);
