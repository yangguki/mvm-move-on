import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSkinAssetKey,
  isSkinAssetKey,
  looksLikeSkinImage,
  SKIN_ASSET_CACHE_CONTROL,
  skinAssetServingUrl,
} from "../src/r2-skins.ts";
import {
  handleSkinAssetDeleteBySlug,
  handleSkinAssetServe,
  handleSkinAssetUpload,
} from "../src/routes/skin-assets.ts";
import { matchRoute } from "../src/router-match.ts";

// 최소 R2 메모리 대역
function makeFakeBucket() {
  const store = new Map();
  return {
    store,
    async put(key, value, opts) {
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      store.set(key, {
        bytes,
        httpMetadata: opts?.httpMetadata ?? {},
        httpEtag: `"etag-${key}-${bytes.byteLength}"`,
      });
    },
    async get(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        body: item.bytes,
        httpMetadata: item.httpMetadata,
        httpEtag: item.httpEtag,
      };
    },
    async list({ prefix }) {
      const objects = [];
      for (const key of store.keys()) {
        if (!prefix || key.startsWith(prefix)) objects.push({ key });
      }
      return { objects, truncated: false };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
  };
}

// 최소 유효 WebP 헤더(RIFF....WEBP)
const VALID_WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);

describe("r2-skins: key validation & path-traversal protection", () => {
  it("accepts clean slug & filename under skins/ prefix", () => {
    assert.equal(buildSkinAssetKey("qa-beta-1", "bg-logo.webp"), "skins/qa-beta-1/bg-logo.webp");
    assert.equal(skinAssetServingUrl("qa-beta-1", "bg-logo.webp"), "/api/skins/assets/qa-beta-1/bg-logo.webp");
    assert.equal(isSkinAssetKey("skins/qa-beta-1/bg-logo.webp"), true);
    assert.equal(looksLikeSkinImage(VALID_WEBP, "image/webp"), true);
  });

  it("blocks path traversal, non-image extensions, and videos/audio prefixes", () => {
    assert.equal(buildSkinAssetKey("../videos", "bg.webp"), null);
    assert.equal(buildSkinAssetKey("qa", "../secret.webp"), null);
    assert.equal(buildSkinAssetKey("qa", "bg.svg"), null);
    assert.equal(buildSkinAssetKey("qa/nested", "bg.webp"), null);
    assert.equal(isSkinAssetKey("videos/foo.mp4"), false);
    assert.equal(isSkinAssetKey("audio/foo.mp3"), false);
    assert.equal(isSkinAssetKey("skins/qa/sub/bg.webp"), false);
    assert.equal(looksLikeSkinImage(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), "image/webp"), false);
  });

  it("router matches upload, public serve, and admin delete without colliding with skins/:id", () => {
    const u = matchRoute("POST", "/api/admin/v1/skins/assets/upload");
    assert.equal(u?.name, "skin-assets-upload");
    assert.equal(u?.auth, "admin");
    const g = matchRoute("GET", "/api/skins/assets/qa-beta/bg-logo.webp");
    assert.equal(g?.name, "skin-assets-serve");
    assert.equal(g?.auth, "none");
    assert.deepEqual(g?.params, { slug: "qa-beta", filename: "bg-logo.webp" });
    const d = matchRoute("DELETE", "/api/admin/v1/skins/assets/qa-beta");
    assert.equal(d?.name, "skin-assets-delete");
    assert.equal(d?.auth, "admin");
    const existing = matchRoute("GET", "/api/admin/v1/skins/space");
    assert.equal(existing?.name, "skins-detail");
  });
});

describe("skin-assets routes: upload, serve, delete", () => {
  it("uploads WebP to skins/<slug>/<filename>, serves with Cache-Control, and cleans up only skins/<slug>/", async () => {
    const bucket = makeFakeBucket();
    // 기존 videos/ 및 audio/ 객체가 절대 건드려지지 않는지 확인용
    await bucket.put("videos/keep.mp4", new Uint8Array([1, 2, 3]), {});
    await bucket.put("audio/keep.mp3", new Uint8Array([4, 5, 6]), {});
    const env = { VIDEOS_BUCKET: bucket };

    const upReq = new Request("http://local/api/admin/v1/skins/assets/upload?slug=qa-beta&filename=bg-logo.webp", {
      method: "POST",
      headers: { "Content-Type": "image/webp", "Content-Length": String(VALID_WEBP.byteLength) },
      body: VALID_WEBP,
    });
    const upRes = await handleSkinAssetUpload(upReq, env);
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    assert.equal(upJson.key, "skins/qa-beta/bg-logo.webp");
    assert.equal(upJson.url, "/api/skins/assets/qa-beta/bg-logo.webp");
    assert.equal(upJson.sizeBytes, VALID_WEBP.byteLength);

    // 공개 GET 서빙 + Cache-Control + ETag 304
    const getRes = await handleSkinAssetServe(new Request("http://local/api/skins/assets/qa-beta/bg-logo.webp"), env, "qa-beta", "bg-logo.webp");
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("Content-Type"), "image/webp");
    assert.equal(getRes.headers.get("Cache-Control"), SKIN_ASSET_CACHE_CONTROL);
    assert.equal(getRes.headers.get("X-Content-Type-Options"), "nosniff");
    const etag = getRes.headers.get("ETag");
    assert.ok(etag);
    const notMod = await handleSkinAssetServe(
      new Request("http://local/api/skins/assets/qa-beta/bg-logo.webp", { headers: { "If-None-Match": etag } }),
      env,
      "qa-beta",
      "bg-logo.webp",
    );
    assert.equal(notMod.status, 304);

    // 잘못된 Content-Type / 매직 바이트 / 경로 이탈 거부
    const badMime = await handleSkinAssetUpload(
      new Request("http://local/api/admin/v1/skins/assets/upload?slug=qa-beta&filename=bg-logo.webp", {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: VALID_WEBP,
      }),
      env,
    );
    assert.equal(badMime.status, 415);

    const badTraversal = await handleSkinAssetServe(new Request("http://local/api/skins/assets/..%2Fvideos/keep.mp4"), env, "..%2Fvideos", "keep.mp4");
    assert.equal(badTraversal.status, 400);

    // slug 단위 삭제 시 videos/audio 는 보존
    const delRes = await handleSkinAssetDeleteBySlug(new Request("http://local/api/admin/v1/skins/assets/qa-beta", { method: "DELETE" }), env, "qa-beta");
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.deleted, 1);
    assert.equal(bucket.store.has("skins/qa-beta/bg-logo.webp"), false);
    assert.equal(bucket.store.has("videos/keep.mp4"), true);
    assert.equal(bucket.store.has("audio/keep.mp3"), true);
  });
});
