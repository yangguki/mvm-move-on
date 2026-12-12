// 플레이어 단위 테스트: test/*.test.mjs 를 esbuild(vite 의존성)로 묶어 node --test 로 실행합니다.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireFromVite = createRequire(createRequire(path.join(root, "package.json")).resolve("vite"));
const esbuild = requireFromVite("esbuild");
const out = mkdtempSync(path.join(tmpdir(), "mvn-player-test-"));
try {
  const entries = readdirSync(path.join(root, "test")).filter((f) => f.endsWith(".test.mjs"));
  const files = [];
  for (const f of entries) {
    const outfile = path.join(out, f);
    await esbuild.build({
      entryPoints: [path.join(root, "test", f)],
      bundle: true,
      platform: "node",
      format: "esm",
      outfile,
      logLevel: "error",
      define: { "import.meta.env.BASE_URL": '"/player/"' },
    });
    files.push(outfile);
  }
  const res = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
  process.exitCode = res.status ?? 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
