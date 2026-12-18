import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectWhiteBoxesFromRgba,
  buildFreeDesignScreenHtmlCss,
  buildFreeDesignSkinPayload,
  createFreeDesignElement,
  FREE_DESIGN_TIMER_PRESETS,
  FREE_DESIGN_SET_PRESETS,
  FREE_DESIGN_TITLE_PRESETS,
  HTML_SKIN_TOKENS,
  HTML_SKIN_SAMPLE_TOKENS,
  htmlSkinScreenVideoSlots,
  parseHtmlSkinVideoSlots,
  screenHasNextVideoSlot,
  buildHtmlSkinStepPreviewDocument,
} from "../dist/index.js";

function makeRgba(width, height, bg = [18, 22, 40, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = bg[3];
  }
  return data;
}

function fillRect(data, width, height, x, y, w, h, rgba = [255, 255, 255, 255]) {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const idx = (py * width + px) * 4;
      data[idx] = rgba[0];
      data[idx + 1] = rgba[1];
      data[idx + 2] = rgba[2];
      data[idx + 3] = rgba[3];
    }
  }
}

describe("detectWhiteBoxesFromRgba", () => {
  it("detects a single white box cleanly", () => {
    const W = 320, H = 180;
    const data = makeRgba(W, H);
    fillRect(data, W, H, 80, 30, 160, 120);
    const boxes = detectWhiteBoxesFromRgba({ data, width: W, height: H });
    assert.equal(boxes.length, 1);
    assert.ok(Math.abs(boxes[0].x - 25) <= 1);
    assert.ok(Math.abs(boxes[0].w - 50) <= 1);
    assert.ok(boxes[0].fillRatio >= 0.99);
  });

  it("detects 2-split horizontal boxes sorted left-to-right", () => {
    const W = 1920, H = 1080;
    const data = makeRgba(W, H);
    // Left box: x=60..940, y=300..900
    fillRect(data, W, H, 60, 300, 880, 600);
    // Right box: x=980..1860, y=304..904 (slight y offset still same row)
    fillRect(data, W, H, 980, 304, 880, 600);
    const boxes = detectWhiteBoxesFromRgba({ data, width: W, height: H });
    assert.equal(boxes.length, 2);
    assert.ok(boxes[0].x < boxes[1].x);
    assert.ok(boxes[0].w > 40 && boxes[1].w > 40);
  });

  it("detects 3-split horizontal boxes in order 0, 1, 2", () => {
    const W = 960, H = 540;
    const data = makeRgba(W, H);
    fillRect(data, W, H, 30, 150, 280, 300);
    fillRect(data, W, H, 340, 150, 280, 300);
    fillRect(data, W, H, 650, 150, 280, 300);
    const boxes = detectWhiteBoxesFromRgba({ data, width: W, height: H });
    assert.equal(boxes.length, 3);
    assert.ok(boxes[0].x < boxes[1].x && boxes[1].x < boxes[2].x);
  });

  it("ignores small text/noise and non-rectangular thin L-shapes", () => {
    const W = 320, H = 180;
    const data = makeRgba(W, H);
    // Tiny text noise (10x6 px)
    fillRect(data, W, H, 10, 10, 10, 6);
    fillRect(data, W, H, 26, 10, 12, 6);
    // Thin hollow L-shape (large bbox, low fillRatio < 0.65)
    fillRect(data, W, H, 200, 30, 80, 6);
    fillRect(data, W, H, 200, 30, 6, 100);
    // One real white box
    fillRect(data, W, H, 30, 50, 110, 90);
    const boxes = detectWhiteBoxesFromRgba({ data, width: W, height: H });
    assert.equal(boxes.length, 1);
    assert.ok(boxes[0].x < 15);
  });

  it("respects threshold sensitivity", () => {
    const W = 320, H = 180;
    const data = makeRgba(W, H);
    // Off-white box (225, 225, 225)
    fillRect(data, W, H, 60, 40, 140, 100, [225, 225, 225, 255]);
    assert.equal(detectWhiteBoxesFromRgba({ data, width: W, height: H, threshold: 240 }).length, 0);
    assert.equal(detectWhiteBoxesFromRgba({ data, width: W, height: H, threshold: 220 }).length, 1);
  });
});

describe("buildFreeDesignScreenHtmlCss & MVN compatibility", () => {
  it("uses only verified HTML_SKIN_TOKENS in all presets", () => {
    const allowed = new Set(HTML_SKIN_TOKENS);
    const allPresets = [
      ...FREE_DESIGN_TIMER_PRESETS,
      ...FREE_DESIGN_SET_PRESETS,
      ...FREE_DESIGN_TITLE_PRESETS,
    ];
    for (const preset of allPresets) {
      const matches = [...preset.value.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)];
      assert.ok(matches.length >= 1, `preset should contain token: ${preset.value}`);
      for (const m of matches) {
        assert.ok(allowed.has(m[1]), `unknown MVN token "${m[1]}" in preset "${preset.value}"`);
      }
    }
  });

  it("compiles single video slot + next-video + timer/set/title + escaped fixed text", () => {
    const compiled = buildFreeDesignScreenHtmlCss(
      {
        elements: [
          createFreeDesignElement("video", { x: 5, y: 20, w: 60, h: 65, borderRadius: 20 }),
          createFreeDesignElement("next-video", { x: 70, y: 50, w: 25, h: 35, borderRadius: 12 }),
          createFreeDesignElement("timer", { token: "{{remainingSec}}" }),
          createFreeDesignElement("set", { token: "SET {{set}} / {{setTotal}}" }),
          createFreeDesignElement("title", { token: "{{label}}" }),
          createFreeDesignElement("text", { text: "<script>alert(1)</script> & NEXT" }),
        ],
      },
      "/api/skins/assets/skin-qa-free/bg-1.webp",
    );

    assert.equal(compiled.hasVideoSlot, true);
    assert.equal(compiled.hasNextVideoSlot, true);
    assert.equal(compiled.titleOnly, false);
    assert.equal(parseHtmlSkinVideoSlots(compiled.html, "main").length, 1);
    assert.equal(htmlSkinScreenVideoSlots({ hasVideoSlot: true, html: compiled.html }).length, 0);
    assert.equal(screenHasNextVideoSlot({ hasNextVideoSlot: compiled.hasNextVideoSlot, html: compiled.html }), true);
    assert.ok(compiled.html.includes("{{remainingSec}}"));
    assert.ok(compiled.html.includes("SET {{set}} / {{setTotal}}"));
    assert.ok(compiled.html.includes("{{label}}"));
    assert.ok(!compiled.html.includes("<script>"));
    assert.ok(compiled.html.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; NEXT"));
  });

  it("compiles 2-split and 3-split video slots recognized by htmlSkinScreenVideoSlots", () => {
    const twoSplit = buildFreeDesignScreenHtmlCss(
      {
        elements: [
          createFreeDesignElement("video", { x: 4, y: 25, w: 44, h: 60 }),
          createFreeDesignElement("video", { x: 52, y: 25, w: 44, h: 60 }),
          createFreeDesignElement("timer", { token: "{{remainingSec}}" }),
        ],
      },
      "/api/skins/assets/skin-qa-free/bg-2split.webp",
    );
    const slots2 = htmlSkinScreenVideoSlots({ hasVideoSlot: twoSplit.hasVideoSlot, html: twoSplit.html });
    assert.equal(slots2.length, 2);
    assert.deepEqual(
      slots2.map((s) => s.index),
      [0, 1],
    );

    const threeSplit = buildFreeDesignScreenHtmlCss(
      {
        elements: [
          createFreeDesignElement("video", { x: 3, y: 25, w: 30, h: 60 }),
          createFreeDesignElement("video", { x: 35, y: 25, w: 30, h: 60 }),
          createFreeDesignElement("video", { x: 67, y: 25, w: 30, h: 60 }),
        ],
      },
      "/api/skins/assets/skin-qa-free/bg-3split.webp",
    );
    const slots3 = htmlSkinScreenVideoSlots({ hasVideoSlot: threeSplit.hasVideoSlot, html: threeSplit.html });
    assert.equal(slots3.length, 3);
    assert.deepEqual(
      slots3.map((s) => s.index),
      [0, 1, 2],
    );
  });

  it("sets titleOnly=true when no video or next-video slot exists", () => {
    const rest = buildFreeDesignScreenHtmlCss(
      {
        elements: [
          createFreeDesignElement("title", { token: "{{label}}" }),
          createFreeDesignElement("timer", { token: "{{remainingSec}}" }),
        ],
      },
      "/api/skins/assets/skin-qa-free/bg-rest.webp",
    );
    assert.equal(rest.hasVideoSlot, false);
    assert.equal(rest.hasNextVideoSlot, false);
    assert.equal(rest.titleOnly, true);
  });

  it("renders cleanly through buildHtmlSkinStepPreviewDocument without stripping attributes", () => {
    const compiled = buildFreeDesignScreenHtmlCss(
      {
        elements: [
          createFreeDesignElement("video", { x: 4, y: 28, w: 44, h: 55 }),
          createFreeDesignElement("video", { x: 52, y: 28, w: 44, h: 55 }),
          createFreeDesignElement("timer", { token: "{{remainingSec}}" }),
          createFreeDesignElement("set", { token: "SET {{set}}" }),
          createFreeDesignElement("title", { token: "{{label}}" }),
        ],
      },
      "data:image/webp;base64,AAAA",
    );

    const doc = buildHtmlSkinStepPreviewDocument({
      screens: [
        {
          id: "preview-1",
          title: "운동 2분할",
          html: compiled.html,
          css: compiled.css,
          hasVideoSlot: compiled.hasVideoSlot,
          hasNextVideoSlot: compiled.hasNextVideoSlot,
          titleOnly: compiled.titleOnly,
        },
      ],
      screenId: "preview-1",
      tokens: HTML_SKIN_SAMPLE_TOKENS,
      baseHref: "http://127.0.0.1:8788/",
    });

    assert.ok(doc.includes('data-mvn-video="0"'));
    assert.ok(doc.includes('data-mvn-video="1"'));
    assert.ok(doc.includes("케틀벨 스윙"));
    assert.ok(doc.includes("SET 2"));
    assert.ok(doc.includes(">38<"));
  });

  it("buildFreeDesignSkinPayload builds valid skin and screen create payloads", () => {
    const payload = buildFreeDesignSkinPayload({
      name: "QA 자유 스킨",
      slug: "skin-qa-free",
      screens: [
        {
          id: "s1",
          title: "운동 2분할",
          role: "exercise",
          defaultDurationSec: 45,
          bgFileName: "bg-1.webp",
          elements: [
            createFreeDesignElement("video", { x: 5, y: 25, w: 42, h: 55 }),
            createFreeDesignElement("video", { x: 53, y: 25, w: 42, h: 55 }),
          ],
        },
      ],
      bgUrlsByScreenId: { s1: "/api/skins/assets/skin-qa-free/bg-1.webp" },
    });

    assert.equal(payload.skin.kind, "html");
    assert.equal(payload.skin.slug, "skin-qa-free");
    assert.equal(payload.screens.length, 1);
    assert.equal(payload.screens[0].defaultDurationSec, 45);
    assert.equal(payload.screens[0].hasVideoSlot, true);
  });
});
