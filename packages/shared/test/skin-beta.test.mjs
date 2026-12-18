import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  autoMapFilesToTemplate,
  buildSkinBetaScreenHtml,
  extractImagesFromZip,
  isValidSkinBetaSlug,
  matchSpaceScreenRoles,
  SKIN_BETA_TEMPLATES,
  SPACE_STANDARD_19_SCREENS,
  suggestSkinBetaSlug,
} from "../dist/index.js";

describe("skin-beta: Space standard 19 template & auto-mapping", () => {
  it("template has 19 screens with clip-path, split slots, and remainingSec", () => {
    const tpl = SKIN_BETA_TEMPLATES[0];
    assert.equal(tpl.id, "space-standard-19");
    assert.equal(tpl.screens.length, 19);
    const ex1 = tpl.screens.find((s) => s.roleKey === "exercise");
    assert.match(ex1.htmlTemplate, /clip-path:polygon\(/);
    const ex3 = tpl.screens.find((s) => s.roleKey === "exercise-3split");
    assert.match(ex3.htmlTemplate, /data-mvn-video="2"/);
    assert.match(ex3.htmlTemplate, /\{\{remainingSec\}\}/);
    const ex2 = tpl.screens.find((s) => s.roleKey === "exercise-2split");
    assert.match(ex2.htmlTemplate, /data-mvn-slot-label="LEVEL UP"/);
    assert.match(ex2.htmlTemplate, /\{\{remainingSec\}\}/);
    const html = buildSkinBetaScreenHtml(ex1, "/api/skins/assets/qa-beta/bg-exercise.webp");
    assert.match(html, /url\('\/api\/skins\/assets\/qa-beta\/bg-exercise\.webp'\)/);
    assert.equal(html.includes("__BG_URL__"), false);
  });

  it("maps all 18 Space PNG filenames to all 19 screen roles (3-A shared by 2 screens)", () => {
    const names = [
      "1_로고 소개.png",
      "2-A 워밍업.png",
      "2-B 쿨다운.png",
      "2-C Finish WU.png",
      "2-C Finish CD.png",
      "3-A_동작 미리보기용.png",
      "3-B_동작 미리보기용.png",
      "3-C_동작 미리보기용 (3분할).png",
      "3-D_동작 미리보기용 (2분할).png",
      "4_운동화면_1분할.png",
      "4_B 운동화면_3분할.png",
      "4_C 운동화면_2분할.png",
      "5_Rest.png",
      "6_시작화면.png",
      "7_체인지.png",
      "8_마무리화면.png",
      "9_WU.png",
      "10_CD.png",
    ];
    const files = names.map((name, i) => ({ id: `f-${i}`, name }));
    const mapped = autoMapFilesToTemplate(files);
    assert.equal(Object.keys(mapped).length, 19);
    for (const s of SPACE_STANDARD_19_SCREENS) {
      assert.ok(mapped[s.roleKey], `missing mapping for ${s.roleKey}`);
    }
    assert.equal(mapped["preview-a"], mapped["change-preview"]);
    assert.deepEqual(matchSpaceScreenRoles("bg-exercise-3split.webp"), ["exercise-3split"]);
    assert.deepEqual(matchSpaceScreenRoles("10_CD.png"), ["cd-title"]);
    assert.deepEqual(matchSpaceScreenRoles("1_로고 소개.png"), ["logo"]);
  });

  it("slug suggestion & validation", () => {
    assert.equal(suggestSkinBetaSlug("QA-TEST Space 01"), "qa-test-space-01");
    assert.equal(suggestSkinBetaSlug("스페이스 새 버전", "v1"), "skin-v1");
    assert.equal(isValidSkinBetaSlug("qa-test-beta"), true);
    assert.equal(isValidSkinBetaSlug("../bad"), false);
    assert.equal(isValidSkinBetaSlug("Bad_Slug"), false);
  });

  it("extracts images from a real Space ZIP when present (CP949 + deflate)", async () => {
    const zipPath = path.join(process.env.HOME ?? "", "Documents/mvn-tasks/skin-space/space-skin-BG.zip");
    if (!fs.existsSync(zipPath)) return;
    const raw = fs.readFileSync(zipPath);
    const items = await extractImagesFromZip(raw);
    assert.equal(items.length, 18);
    // PNG magic bytes check
    for (const item of items) {
      assert.equal(item.mimeType, "image/png");
      assert.equal(item.bytes[0], 0x89);
      assert.equal(item.bytes[1], 0x50);
    }
    const mapped = autoMapFilesToTemplate(items.map((x, i) => ({ id: `z-${i}`, name: x.name })));
    assert.equal(Object.keys(mapped).length, 19);
  });
});
