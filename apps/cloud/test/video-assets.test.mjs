import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  handleVideoAssetServe,
  isLocalRequestHost,
  localVideoAssetUrlForKey,
  parseByteRange,
  videoAssetKeyFromPath,
} from "../src/routes/video-assets.ts";
import { handleVideoUpload } from "../src/routes/video-r2.ts";
import { matchRoute } from "../src/router-match.ts";

const DATA = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 256));

function makeBucket() {
  const store = new Map();
  const meta = (key, item) => ({
    key,
    size: item.bytes.byteLength,
    httpMetadata: item.httpMetadata,
    httpEtag: item.httpEtag,
  });
  return {
    store,
    async put(key, value, opts) {
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(await new Response(value).arrayBuffer());
      store.set(key, { bytes, httpMetadata: opts?.httpMetadata ?? {}, httpEtag: `"etag-${bytes.byteLength}"` });
    },
    async head(key) {
      const item = store.get(key);
      return item ? meta(key, item) : null;
    },
    async get(key, opts) {
      const item = store.get(key);
      if (!item) return null;
      let bytes = item.bytes;
      if (opts?.range) bytes = bytes.slice(opts.range.offset, opts.range.offset + opts.range.length);
      return { ...meta(key, item), body: bytes };
    },
  };
}

async function envWithVideos() {
  const bucket = makeBucket();
  await bucket.put("videos/123-foo.mp4", DATA, { httpMetadata: { contentType: "video/mp4" } });
  await bucket.put("videos/SB/456-bar.mp4", DATA, { httpMetadata: { contentType: "video/mp4" } });
  await bucket.put("skins/qa/bg.webp", DATA, { httpMetadata: { contentType: "image/webp" } });
  return { VIDEOS_BUCKET: bucket, R2_PUBLIC_BASE_URL: "https://pub.example.r2.dev" };
}

const serve = (env, method, path, headers = {}) =>
  handleVideoAssetServe(new Request(`http://localhost/api/videos/assets/${path}`, { method, headers }), env, path);

describe("video assets: path validation", () => {
  it("accepts root and nested folder videos under videos/", () => {
    assert.equal(videoAssetKeyFromPath("123-foo.mp4"), "videos/123-foo.mp4");
    assert.equal(videoAssetKeyFromPath("SB/456-bar.mp4"), "videos/SB/456-bar.mp4");
    assert.equal(videoAssetKeyFromPath(encodeURIComponent("한글 영상.mp4")), "videos/한글 영상.mp4");
  });

  it("rejects traversal, encoded traversal, backslashes, empty and sloppy paths", () => {
    for (const bad of [
      "",
      "/123.mp4",
      "123.mp4/",
      "../skins/qa/bg.webp",
      "..%2Fskins%2Fqa%2Fbg.webp",
      "%2e%2e/skins/qa/bg.webp",
      "SB/%2e%2e/%2e%2e/skins/qa/bg.webp",
      "SB/./x.mp4",
      "SB%5Cx.mp4",
      "SB\\x.mp4",
      "a//b.mp4",
      "%E0%A4%A",
      "a%00.mp4",
    ]) {
      assert.equal(videoAssetKeyFromPath(bad), null, `should reject ${JSON.stringify(bad)}`);
    }
  });

  it("routes GET/HEAD publicly", () => {
    for (const m of ["GET", "HEAD"]) {
      const r = matchRoute(m, "/api/videos/assets/SB/456-bar.mp4");
      assert.equal(r?.name, "video-assets-serve");
      assert.equal(r?.auth, "none");
      assert.equal(r?.params.path, "SB/456-bar.mp4");
    }
  });
});

describe("video assets: serving", () => {
  it("GET full stream 200 with Accept-Ranges and Content-Length", async () => {
    const env = await envWithVideos();
    const res = await serve(env, "GET", "123-foo.mp4");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Accept-Ranges"), "bytes");
    assert.equal(res.headers.get("Content-Length"), "1000");
    assert.equal(res.headers.get("Content-Type"), "video/mp4");
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), DATA);
    const nested = await serve(env, "GET", "SB/456-bar.mp4");
    assert.equal(nested.status, 200);
  });

  it("GET Range bytes=0-99 -> 206", async () => {
    const env = await envWithVideos();
    const res = await serve(env, "GET", "SB/456-bar.mp4", { Range: "bytes=0-99" });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("Content-Range"), "bytes 0-99/1000");
    assert.equal(res.headers.get("Content-Length"), "100");
    assert.equal(res.headers.get("Accept-Ranges"), "bytes");
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), DATA.slice(0, 100));
  });

  it("GET open-ended and suffix ranges", async () => {
    const env = await envWithVideos();
    const open = await serve(env, "GET", "123-foo.mp4", { Range: "bytes=990-" });
    assert.equal(open.status, 206);
    assert.equal(open.headers.get("Content-Range"), "bytes 990-999/1000");
    const suffix = await serve(env, "GET", "123-foo.mp4", { Range: "bytes=-10" });
    assert.equal(suffix.status, 206);
    assert.equal(suffix.headers.get("Content-Range"), "bytes 990-999/1000");
    const beyond = await serve(env, "GET", "123-foo.mp4", { Range: "bytes=995-5000" });
    assert.equal(beyond.headers.get("Content-Range"), "bytes 995-999/1000");
  });

  it("GET out-of-range -> 416 with Content-Range bytes */size", async () => {
    const env = await envWithVideos();
    for (const r of ["bytes=1000-", "bytes=500-400", "bytes=-0"]) {
      const res = await serve(env, "GET", "123-foo.mp4", { Range: r });
      assert.equal(res.status, 416, r);
      assert.equal(res.headers.get("Content-Range"), "bytes */1000");
    }
    assert.equal(parseByteRange("bytes=abc", 10), null);
  });

  it("HEAD -> 200 with headers and empty body", async () => {
    const env = await envWithVideos();
    const res = await serve(env, "HEAD", "123-foo.mp4");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Length"), "1000");
    assert.equal(res.headers.get("Accept-Ranges"), "bytes");
    assert.equal((await res.arrayBuffer()).byteLength, 0);
  });

  it("missing object -> 404; invalid path -> 400; skins/ not reachable", async () => {
    const env = await envWithVideos();
    assert.equal((await serve(env, "GET", "missing.mp4")).status, 404);
    assert.equal((await serve(env, "HEAD", "missing.mp4")).status, 404);
    assert.equal((await serve(env, "GET", "%2e%2e/skins/qa/bg.webp")).status, 400);
    assert.equal((await serve(env, "GET", "../skins/qa/bg.webp")).status, 400);
    // videos/ 접두사가 강제되므로 skins 객체는 videos/skins/... 로만 찾는다 → 없음
    assert.equal((await serve(env, "GET", "skins/qa/bg.webp")).status, 404);
  });
});

describe("video URL branching: local host vs public host", () => {
  it("detects local hosts", () => {
    for (const h of ["localhost", "127.0.0.1", "::1", "[::1]", "10.82.32.75", "192.168.1.10", "172.16.0.1", "172.31.255.255"]) {
      assert.equal(isLocalRequestHost(h), true, h);
    }
    for (const h of ["mvm-cf2.pages.dev", "example.com", "8.8.8.8", "172.15.0.1", "172.32.0.1", ""]) {
      assert.equal(isLocalRequestHost(h), false, h);
    }
  });

  it("builds relative local URL without videos/ prefix, encoding segments", () => {
    assert.equal(localVideoAssetUrlForKey("videos/123-foo.mp4"), "/api/videos/assets/123-foo.mp4");
    assert.equal(localVideoAssetUrlForKey("videos/SB/456-bar.mp4"), "/api/videos/assets/SB/456-bar.mp4");
    assert.equal(localVideoAssetUrlForKey("videos/SB/한 글.mp4"), `/api/videos/assets/SB/${encodeURIComponent("한 글.mp4")}`);
    assert.equal(localVideoAssetUrlForKey("skins/qa/bg.webp"), null);
  });
});

// ---- 업로드 시 저장되는 재생 URL (로컬 호스트 → 상대 경로, 공개 호스트 → R2_PUBLIC_BASE_URL) ----
import fs from "node:fs";
import path from "node:path";
import initSqlJs from "sql.js";

async function createDbEnv(bucket) {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run("PRAGMA foreign_keys = ON");
  for (const f of ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql", "0004_audio.sql", "0005_store_programs.sql"]) {
    db.run(fs.readFileSync(path.join(process.cwd(), "d1/migrations", f), "utf8"));
  }
  const rows = (sql, params) => {
    const s = db.prepare(sql);
    try {
      if (params.length) s.bind(params);
      const out = [];
      while (s.step()) out.push(s.getAsObject());
      return out;
    } finally {
      s.free();
    }
  };
  const DB = {
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) {
          params = p.map((v) => (v === undefined ? null : v));
          return stmt;
        },
        async all() {
          return { results: rows(sql, params) };
        },
        async first() {
          return rows(sql, params)[0] ?? null;
        },
        async run() {
          db.run(sql, params);
          return { meta: { changes: db.getRowsModified() } };
        },
      };
      return stmt;
    },
  };
  return { DB, VIDEOS_BUCKET: bucket, R2_PUBLIC_BASE_URL: "https://pub.example.r2.dev", db };
}

describe("video upload: stored playback URL depends on request host", () => {
  const cases = [
    ["localhost", true],
    ["127.0.0.1", true],
    ["[::1]", true],
    ["10.82.32.75", true],
    ["192.168.1.10", true],
    ["172.16.0.1", true],
    ["mvm-cf2.pages.dev", false],
  ];
  for (const [host, local] of cases) {
    it(`${host} -> ${local ? "/api/videos/assets/..." : "R2_PUBLIC_BASE_URL/..."}`, async () => {
      const bucket = makeBucket();
      const env = await createDbEnv(bucket);
      const res = await handleVideoUpload(
        new Request(`http://${host}:8788/api/admin/v1/videos/upload?register=1&durationSec=1`, {
          method: "POST",
          headers: {
            "Content-Type": "video/mp4",
            "Content-Length": String(DATA.byteLength),
            "X-File-Name": encodeURIComponent("QA-TEST-재생확인.mp4"),
          },
          body: DATA,
        }),
        env,
      );
      assert.equal(res.status, 201);
      const body = await res.json();
      if (local) {
        assert.match(body.url, /^\/api\/videos\/assets\/\d+-QA-TEST\.mp4$/);
      } else {
        assert.match(body.url, /^https:\/\/pub\.example\.r2\.dev\/videos\/\d+-QA-TEST\.mp4$/);
      }
      assert.equal(body.video.url, body.url);
      const stored = env.db.exec(`SELECT url FROM videos`)[0].values[0][0];
      assert.equal(stored, body.url);
    });
  }
});

// ---- 로컬 호스트 응답 URL 재작성 ----
const { rewriteVideoUrlForLocalHost, rewritePlayerPayloadForLocalHost } = await import("../src/routes/video-assets.ts");
const { handleVideosList } = await import("../src/routes/videos.ts");
const PUB = "https://pub-9a8fa9fa98d848868f9ac9575071b6c3.r2.dev";

describe("rewriteVideoUrlForLocalHost", () => {
  it("rewrites public R2 video URLs on local hosts (root, nested, encoded segments preserved)", () => {
    for (const host of ["localhost", "127.0.0.1", "10.82.32.75"]) {
      const req = new Request(`http://${host}:8788/api/admin/v1/videos`);
      assert.equal(rewriteVideoUrlForLocalHost(`${PUB}/videos/SB/foo.mp4`, PUB, req), "/api/videos/assets/SB/foo.mp4", host);
      assert.equal(rewriteVideoUrlForLocalHost(`${PUB}/videos/123-foo.mp4`, PUB, host), "/api/videos/assets/123-foo.mp4", host);
      const enc = `${PUB}/videos/SB/${encodeURIComponent("한글 영상.mp4")}`;
      assert.equal(rewriteVideoUrlForLocalHost(enc, PUB, req), `/api/videos/assets/SB/${encodeURIComponent("한글 영상.mp4")}`, host);
      assert.equal(rewriteVideoUrlForLocalHost(`${PUB}/videos/SB/foo.mp4`, `${PUB}/`, req), "/api/videos/assets/SB/foo.mp4");
    }
  });

  it("keeps URLs unchanged on public hosts", () => {
    const url = `${PUB}/videos/SB/foo.mp4`;
    assert.equal(rewriteVideoUrlForLocalHost(url, PUB, new Request("https://mvm-cf2.pages.dev/api/admin/v1/videos")), url);
    assert.equal(rewriteVideoUrlForLocalHost(url, PUB, "mvm-cf2.pages.dev"), url);
  });

  it("keeps non-matching URLs unchanged on local hosts", () => {
    const req = new Request("http://localhost:8788/api/admin/v1/videos");
    for (const url of [
      "/skins/neon-arcade/mvn_shoulder_press.mp4",
      "https://youtube.com/watch?v=abc",
      "/api/videos/assets/SB/foo.mp4",
      "http://localhost:8788/local-test/kakao-test.mp4",
      `${PUB}/skins/qa/bg.webp`,
      `${PUB}/audio/music/a.mp3`,
    ]) {
      assert.equal(rewriteVideoUrlForLocalHost(url, PUB, req), url);
    }
    assert.equal(rewriteVideoUrlForLocalHost(`${PUB}/videos/SB/foo.mp4`, "", req), `${PUB}/videos/SB/foo.mp4`);
  });
});

describe("endpoint responses rewrite on local host only", () => {
  async function seeded() {
    const env = await createDbEnv(makeBucket());
    env.R2_PUBLIC_BASE_URL = PUB;
    env.db.run(
      `INSERT INTO videos (id, name, url, duration_sec, thumbnail_url, width, height, status, source_type, created_at, updated_at)
       VALUES ('v-sb', 'videos_sb0071', '${PUB}/videos/SB/1797573997642-videos_1796394280485-sb0071.mp4', 5, '', 1920, 1080, 'ready', 'r2', '2026-01-01', '2026-01-01')`,
    );
    return env;
  }

  it("GET /api/admin/v1/videos", async () => {
    const env = await seeded();
    const local = await (await handleVideosList(new Request("http://127.0.0.1:8788/api/admin/v1/videos"), env)).json();
    assert.equal(local.items[0].url, "/api/videos/assets/SB/1797573997642-videos_1796394280485-sb0071.mp4");
    const pub = await (await handleVideosList(new Request("https://mvm-cf2.pages.dev/api/admin/v1/videos"), env)).json();
    assert.equal(pub.items[0].url, `${PUB}/videos/SB/1797573997642-videos_1796394280485-sb0071.mp4`);
    // DB 값은 그대로
    assert.equal(env.db.exec(`SELECT url FROM videos WHERE id = 'v-sb'`)[0].values[0][0], `${PUB}/videos/SB/1797573997642-videos_1796394280485-sb0071.mp4`);
  });

  it("player payload videos and playItems", async () => {
    const payload = {
      videos: { a: { id: "a", url: `${PUB}/videos/SB/foo.mp4` }, b: { id: "b", url: "https://youtube.com/watch?v=x" } },
      playItems: [{ video: { id: "a", url: `${PUB}/videos/123.mp4` }, slotVideos: [{ id: "a", url: `${PUB}/videos/SB/foo.mp4` }, null] }],
      skin: { music: { url: `${PUB}/audio/music/m.mp3` } },
    };
    const local = rewritePlayerPayloadForLocalHost(payload, PUB, new Request("http://localhost:8788/api/player/v1/programs/p"));
    assert.equal(local.videos.a.url, "/api/videos/assets/SB/foo.mp4");
    assert.equal(local.videos.b.url, "https://youtube.com/watch?v=x");
    assert.equal(local.playItems[0].video.url, "/api/videos/assets/123.mp4");
    assert.equal(local.playItems[0].slotVideos[0].url, "/api/videos/assets/SB/foo.mp4");
    assert.equal(local.playItems[0].slotVideos[1], null);
    assert.equal(local.skin.music.url, `${PUB}/audio/music/m.mp3`);
    assert.equal(payload.videos.a.url, `${PUB}/videos/SB/foo.mp4`);
    const pub = rewritePlayerPayloadForLocalHost(payload, PUB, new Request("https://mvm-cf2.pages.dev/api/player/v1/programs/p"));
    assert.deepEqual(pub, payload);
  });
});
