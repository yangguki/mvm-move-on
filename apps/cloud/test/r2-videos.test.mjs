import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import initSqlJs from "sql.js";
import {
  MAX_UPLOAD_BYTES,
  defaultDisplayNameFromKey,
  publicUrlForKey,
  parseOptionalUploadDurationSec,
  sanitizeVideoKey,
} from "../src/r2-videos.ts";
import {
  handleVideoBucketDelete,
  handleVideoBucketList,
  handleVideoBucketRegister,
  handleVideoUpload,
} from "../src/routes/video-r2.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createFakeBucket() {
  /** @type {Map<string, { size: number, uploaded: Date, body?: Uint8Array, customMetadata?: Record<string, string> }>} */
  const objects = new Map();
  return {
    objects,
    async put(key, body, opts) {
      let size = 0;
      if (body instanceof ReadableStream) {
        const reader = body.getReader();
        const chunks = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          size += value.byteLength;
        }
        objects.set(key, {
          size,
          uploaded: new Date(),
          body: Uint8Array.from(chunks.flatMap((c) => [...c])),
          customMetadata: opts?.customMetadata,
        });
        return;
      }
      if (body instanceof Uint8Array) size = body.byteLength;
      objects.set(key, { size, uploaded: new Date(), customMetadata: opts?.customMetadata });
    },
    async head(key) {
      const obj = objects.get(key);
      if (!obj) return null;
      return { size: obj.size, uploaded: obj.uploaded };
    },
    async list({ prefix = "", limit = 1000, cursor, delimiter } = {}) {
      if (!delimiter) {
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        let start = 0;
        if (cursor) start = keys.indexOf(cursor) + 1;
        const slice = keys.slice(start, start + limit);
        const truncated = start + limit < keys.length;
        return {
          objects: slice.map((key) => ({
            key,
            size: objects.get(key).size,
            uploaded: objects.get(key).uploaded,
          })),
          truncated,
          cursor: truncated ? slice[slice.length - 1] : undefined,
        };
      }

      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const delimitedPrefixes = new Set();
      const directKeys = [];
      for (const key of keys) {
        const rest = key.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf("/");
        if (slash === -1) {
          directKeys.push(key);
        } else {
          delimitedPrefixes.add(`${prefix}${rest.slice(0, slash + 1)}`);
        }
      }
      const prefixes = [...delimitedPrefixes].sort();
      let start = 0;
      if (cursor) start = directKeys.indexOf(cursor) + 1;
      const slice = directKeys.slice(start, start + limit);
      const truncated = start + limit < directKeys.length;
      return {
        objects: slice.map((key) => ({
          key,
          size: objects.get(key).size,
          uploaded: objects.get(key).uploaded,
        })),
        delimitedPrefixes: prefixes,
        truncated,
        cursor: truncated ? slice[slice.length - 1] : undefined,
      };
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

function sqlRows(db, querySql, params = []) {
  const stmt = db.prepare(querySql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

async function createTestDb() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  for (const f of ["0001_init.sql", "0002_device_last_seen.sql", "0003_video_folders.sql"]) {
    db.run(fs.readFileSync(path.join(__dirname, "../d1/migrations", f), "utf8"));
  }
  return {
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) {
          params = p;
          return stmt;
        },
        async all() {
          if (/^SELECT \* FROM videos ORDER BY/i.test(sql.trim())) {
            return { results: sqlRows(db, "SELECT * FROM videos ORDER BY created_at DESC") };
          }
          if (/SELECT id, url FROM videos/i.test(sql)) {
            return { results: sqlRows(db, "SELECT id, url FROM videos") };
          }
          if (/SELECT \* FROM videos WHERE url/i.test(sql)) {
            return { results: sqlRows(db, "SELECT * FROM videos WHERE url = ?", params) };
          }
          if (/SELECT \* FROM videos WHERE id/i.test(sql)) {
            return { results: sqlRows(db, "SELECT * FROM videos WHERE id = ?", params) };
          }
          return { results: [] };
        },
        async run() {
          db.run(sql, params);
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
}

test("sanitizeVideoKey and publicUrlForKey helpers", () => {
  const fixed = new Date("2026-01-02T03:04:05Z");
  const key = sanitizeVideoKey("QA-TEST-My Clip!!.mp4", fixed);
  // 대소문자는 유지하고, 키의 파일명 부분은 ASCII만 사용합니다.
  assert.match(key, /^videos\/20260102030405-QA-TEST-My-Clip\.mp4$/);
  assert.equal(sanitizeVideoKey("weird@@@name.mp4", 999), "videos/999-weird-name.mp4");
  assert.equal(sanitizeVideoKey("스쿼트 영상.mp4", 999), "videos/999-video.mp4");
  assert.equal(sanitizeVideoKey("Squat 스쿼트 v2.mp4", 999), "videos/999-Squat-v2.mp4");
  assert.equal(sanitizeVideoKey("스쿼트 영상.mp4", 999, "videos/하체/"), "videos/하체/999-video.mp4");
  assert.equal(defaultDisplayNameFromKey("videos/12345-qa-test-foo.mp4"), "qa-test-foo");
  assert.equal(publicUrlForKey("https://cdn.example.com", "videos/a b.mp4"), "https://cdn.example.com/videos/a%20b.mp4");
  assert.equal(publicUrlForKey("", "videos/x.mp4"), null);
  assert.equal(publicUrlForKey(null, "videos/x.mp4"), null);
  assert.equal(MAX_UPLOAD_BYTES, 95 * 1024 * 1024);
});

test("parseOptionalUploadDurationSec", () => {
  assert.equal(parseOptionalUploadDurationSec("8"), 8);
  assert.equal(parseOptionalUploadDurationSec("0"), undefined);
  assert.equal(parseOptionalUploadDurationSec("3601"), undefined);
  assert.equal(parseOptionalUploadDurationSec("bad"), undefined);
});

test("handleVideoUpload register stores durationSec from query", async () => {
  const bucket = createFakeBucket();
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.r2.dev/bucket",
  };
  const body = new Uint8Array([1, 2, 3]);
  const req = new Request("http://local/api/admin/v1/videos/upload?register=1&durationSec=8", {
    method: "POST",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(body.byteLength),
      "X-File-Name": encodeURIComponent("clip.mp4"),
    },
    body,
  });
  const res = await handleVideoUpload(req, env);
  assert.equal(res.status, 201);
  const json = await res.json();
  assert.equal(json.video.durationSec, 8);

  const reqInvalid = new Request("http://local/api/admin/v1/videos/upload?register=1&durationSec=99999", {
    method: "POST",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(body.byteLength),
      "X-File-Name": encodeURIComponent("clip2.mp4"),
    },
    body,
  });
  const resInvalid = await handleVideoUpload(reqInvalid, env);
  const jsonInvalid = await resInvalid.json();
  assert.equal(jsonInvalid.video.durationSec, 1);
});

test("handleVideoBucketRegister body durationSec", async () => {
  const bucket = createFakeBucket();
  const key = "videos/20260101000000-qa-test-body-dur.mp4";
  await bucket.put(key, new Uint8Array(10));
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.r2.dev/bucket",
  };
  const regReq = new Request("http://local/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, durationSec: 12 }),
  });
  const res = await handleVideoBucketRegister(regReq, env);
  assert.equal(res.status, 201);
  const video = await res.json();
  assert.equal(video.durationSec, 12);
});

test("handleVideoUpload stores object and returns url null without public base", async () => {
  const bucket = createFakeBucket();
  const env = { DB: await createTestDb(), VIDEOS_BUCKET: bucket };
  const body = new Uint8Array([1, 2, 3]);
  const req = new Request("http://local/api/admin/v1/videos/upload?name=clip.mp4", {
    method: "POST",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(body.byteLength),
    },
    body,
  });
  const res = await handleVideoUpload(req, env);
  assert.equal(res.status, 201);
  const json = await res.json();
  assert.match(json.key, /^videos\/\d+-clip\.mp4$/);
  assert.equal(json.size, 3);
  assert.equal(json.url, null);
  assert.equal(bucket.objects.size, 1);
});

test("handleVideoUpload folder query param", async () => {
  const bucket = createFakeBucket();
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.r2.dev/bucket",
  };
  const body = new Uint8Array([9, 9]);

  const makeReq = (query) =>
    new Request(`http://local/api/admin/v1/videos/upload?${query}`, {
      method: "POST",
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(body.byteLength),
        "X-File-Name": encodeURIComponent("clip.mp4"),
      },
      body,
    });

  const defaultRes = await handleVideoUpload(makeReq("register=1"), env);
  assert.equal(defaultRes.status, 201);
  const defaultJson = await defaultRes.json();
  assert.match(defaultJson.key, /^videos\/\d+-clip\.mp4$/);

  bucket.objects.clear();

  const subRes = await handleVideoUpload(makeReq("folder=videos%2Fsub"), env);
  assert.equal(subRes.status, 201);
  const subJson = await subRes.json();
  assert.match(subJson.key, /^videos\/sub\/\d+-clip\.mp4$/);

  const videosOnlyRes = await handleVideoUpload(makeReq("folder=videos"), env);
  assert.equal(videosOnlyRes.status, 201);
  const videosOnlyJson = await videosOnlyRes.json();
  assert.match(videosOnlyJson.key, /^videos\/\d+-clip\.mp4$/);

  const badCases = [
    "folder=QA-TEST-folder",
    "folder=other",
    "folder=",
    "folder=videos%2F..%2Fevil",
    "folder=%5Cvideos",
    "folder=%2Fvideos",
    "folder=videos%2F%2Fsub",
  ];
  for (const q of badCases) {
    const before = bucket.objects.size;
    const res = await handleVideoUpload(makeReq(q), env);
    assert.equal(res.status, 400, q);
    assert.equal(bucket.objects.size, before, q);
  }
});

test("sanitizeVideoKey optional folder prefix", () => {
  assert.equal(sanitizeVideoKey("x.mp4", 42), "videos/42-x.mp4");
  assert.equal(sanitizeVideoKey("x.mp4", 42, "videos/sub/"), "videos/sub/42-x.mp4");
});

test("handleVideoUpload rejects missing bucket and bad content type", async () => {
  const env = { DB: await createTestDb() };
  const req = new Request("http://local/upload?name=x.mp4", {
    method: "POST",
    headers: { "Content-Type": "text/plain", "Content-Length": "1" },
    body: "x",
  });
  assert.equal((await handleVideoUpload(req, env)).status, 503);
  env.VIDEOS_BUCKET = createFakeBucket();
  assert.equal((await handleVideoUpload(req, env)).status, 415);
});

test("handleVideoBucketRegister inserts r2 video and dedupes by url", async () => {
  const bucket = createFakeBucket();
  const key = "videos/20260101000000-qa-test-reg.mp4";
  await bucket.put(key, new Uint8Array(10));
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.r2.dev/bucket",
  };

  const regReq = new Request("http://local/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  const first = await handleVideoBucketRegister(regReq, env);
  assert.equal(first.status, 201);
  const v1 = await first.json();
  assert.equal(v1.sourceType, "r2");
  assert.equal(v1.url, `${env.R2_PUBLIC_BASE_URL}/${key}`);

  const second = await handleVideoBucketRegister(
    new Request("http://local/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    }),
    env,
  );
  assert.equal(second.status, 200);
  const v2 = await second.json();
  assert.equal(v2.id, v1.id);
});

test("handleVideoBucketList maps registeredVideoId", async () => {
  const bucket = createFakeBucket();
  const key = "videos/20260101000000-list.mp4";
  await bucket.put(key, new Uint8Array(4));
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.example",
  };
  const regReq = new Request("http://local/register", {
    method: "POST",
    body: JSON.stringify({ key }),
    headers: { "content-type": "application/json" },
  });
  const registered = await (await handleVideoBucketRegister(regReq, env)).json();

  const listRes = await handleVideoBucketList(new Request("http://local/bucket"), env);
  const list = await listRes.json();
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].registeredVideoId, registered.id);
  assert.equal(list.publicBaseConfigured, true);
});

test("handleVideoBucketDelete refuses keys outside videos/", async () => {
  const bucket = createFakeBucket();
  const env = { VIDEOS_BUCKET: bucket, DB: await createTestDb() };
  const bad = await handleVideoBucketDelete(new Request("http://local?key=other/x.mp4"), env);
  assert.equal(bad.status, 400);
  await bucket.put("videos/qa-test-del.mp4", new Uint8Array(1));
  const ok = await handleVideoBucketDelete(new Request("http://local?key=videos/qa-test-del.mp4"), env);
  assert.equal(ok.status, 200);
  assert.equal(bucket.objects.size, 0);
});

test("handleVideoBucketList delimiter folder tree and backward compat", async () => {
  const bucket = createFakeBucket();
  await bucket.put("QA-TEST-folder/sub/clip.mp4", new Uint8Array(8));
  await bucket.put("QA-TEST-folder/sub/other.txt", new Uint8Array(1));
  await bucket.put("QA-TEST-folder/top.mp4", new Uint8Array(4));
  await bucket.put("QA-TEST-folder/nested/deep/x.mp4", new Uint8Array(2));
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.example",
  };

  const root = await handleVideoBucketList(new Request("http://local/bucket?delimiter=%2F&prefix="), env);
  const rootJson = await root.json();
  assert.equal(root.status, 200);
  assert.equal(rootJson.prefix, "");
  assert.ok(rootJson.prefixes.includes("QA-TEST-folder/"));
  assert.equal(rootJson.items.length, 0);

  const folder = await handleVideoBucketList(
    new Request("http://local/bucket?delimiter=%2F&prefix=QA-TEST-folder%2F"),
    env,
  );
  const folderJson = await folder.json();
  assert.equal(folderJson.prefix, "QA-TEST-folder/");
  assert.deepEqual(folderJson.prefixes, ["QA-TEST-folder/nested/", "QA-TEST-folder/sub/"]);
  assert.equal(folderJson.items.length, 1);
  assert.equal(folderJson.items[0].key, "QA-TEST-folder/top.mp4");

  const sub = await handleVideoBucketList(
    new Request("http://local/bucket?delimiter=%2F&prefix=QA-TEST-folder%2Fsub%2F"),
    env,
  );
  const subJson = await sub.json();
  assert.ok(subJson.items.some((row) => row.key === "QA-TEST-folder/sub/clip.mp4"));

  const empty = await handleVideoBucketList(
    new Request("http://local/bucket?delimiter=%2F&prefix=QA-TEST-folder%2Fnested%2Fdeep%2F"),
    env,
  );
  const emptyJson = await empty.json();
  assert.equal(emptyJson.prefixes.length, 0);
  assert.equal(emptyJson.items.length, 1);

  const badDelim = await handleVideoBucketList(new Request("http://local/bucket?delimiter=|"), env);
  assert.equal(badDelim.status, 400);

  const badPrefix = await handleVideoBucketList(
    new Request("http://local/bucket?delimiter=%2F&prefix=..%2F"),
    env,
  );
  assert.equal(badPrefix.status, 400);

  await bucket.put("videos/flat-compat.mp4", new Uint8Array(3));
  const flat = await handleVideoBucketList(new Request("http://local/bucket"), env);
  const flatJson = await flat.json();
  assert.ok(flatJson.items.some((row) => row.key === "videos/flat-compat.mp4"));
  assert.equal(flatJson.prefixes, undefined);
});

test("handleVideoBucketRegister nested mp4 and rejects invalid keys", async () => {
  const bucket = createFakeBucket();
  const nestedKey = "QA-TEST-folder/sub/clip.mp4";
  await bucket.put(nestedKey, new Uint8Array(12));
  const env = {
    DB: await createTestDb(),
    VIDEOS_BUCKET: bucket,
    R2_PUBLIC_BASE_URL: "https://pub.r2.dev/bucket",
  };

  const ok = await handleVideoBucketRegister(
    new Request("http://local/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: nestedKey, durationSec: 5 }),
    }),
    env,
  );
  assert.equal(ok.status, 201);

  const notMp4 = await handleVideoBucketRegister(
    new Request("http://local/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "QA-TEST-folder/sub/note.txt" }),
    }),
    env,
  );
  assert.equal(notMp4.status, 400);

  const dotDot = await handleVideoBucketRegister(
    new Request("http://local/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "evil/../x.mp4" }),
    }),
    env,
  );
  assert.equal(dotDot.status, 400);
});

test("bucket routes registered before videos detail", async () => {
  const { matchRoute } = await import("../src/router-match.ts");
  assert.equal(matchRoute("GET", "/api/admin/v1/videos/bucket")?.name, "videos-bucket-list");
  assert.equal(matchRoute("POST", "/api/admin/v1/videos/bucket/register")?.name, "videos-bucket-register");
  assert.equal(matchRoute("DELETE", "/api/admin/v1/videos/bucket")?.name, "videos-bucket-delete");
});