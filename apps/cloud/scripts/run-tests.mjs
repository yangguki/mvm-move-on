// 클라우드 테스트 실행기.
// - 대부분 테스트: 기존과 같은 방식(node --import tsx/esm --experimental-strip-types --test)
// - BUNDLED 목록: esbuild 로 CJS 번들을 만들어 실행 (tsx 로 programs 라우트를 불러올 때 나는 @mvn/shared 로딩 문제 회피)
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testDir = path.join(root, "test");
const BUNDLED = new Set(["audio-publish.test.mjs", "split-slot-publish.test.mjs", "store-programs.test.mjs", "player-store-programs.test.mjs"]);

const all = readdirSync(testDir).filter((f) => f.endsWith(".test.mjs"));
const plain = all.filter((f) => !BUNDLED.has(f)).map((f) => path.join("test", f));
const bundled = all.filter((f) => BUNDLED.has(f));

let failed = false;
if (plain.length) {
  const r = spawnSync(process.execPath, ["--import", "tsx/esm", "--experimental-strip-types", "--test", ...plain], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) failed = true;
}

if (bundled.length) {
  const requireFromWrangler = createRequire(createRequire(path.join(root, "package.json")).resolve("wrangler/package.json"));
  const esbuild = requireFromWrangler("esbuild");
  // sql.js 는 package.json export 를 막아서 엔트리 경로로 dist 폴더를 찾는다.
  const sqlEntry = createRequire(path.join(root, "package.json")).resolve("sql.js");
  const wasm = path.join(path.dirname(sqlEntry), "sql-wasm.wasm");
  // 테스트가 process.cwd()/test 기준으로 마이그레이션을 읽으므로 cloud 루트 아래에 둔다.
  const outRoot = mkdtempSync(path.join(os.tmpdir(), "mvn-cloud-test-"));
  try {
    for (const f of bundled) {
      const dir = path.join(outRoot, f);
      mkdirSync(dir, { recursive: true });
      const outfile = path.join(dir, f.replace(/\.mjs$/, ".cjs"));
      await esbuild.build({
        entryPoints: [path.join(testDir, f)],
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile,
        logLevel: "error",
      });
      copyFileSync(wasm, path.join(dir, "sql-wasm.wasm"));
      const r = spawnSync(process.execPath, ["--test", outfile], { cwd: root, stdio: "inherit" });
      if (r.status !== 0) failed = true;
    }
  } finally {
    rmSync(outRoot, { recursive: true, force: true });
  }
}

process.exitCode = failed ? 1 : 0;
