import assert from "node:assert/strict";
import test from "node:test";
import {
  findRemappedScreen,
  normalizeScreenTitle,
  remapStepsForSkinSwitch,
  shouldRemapAfterSkinSwitch,
} from "./builder-skin-switch.ts";

const split = (n) =>
  `<div>` + Array.from({ length: n }, (_, i) => `<div data-mvn-video="${i}"></div>`).join("") + `</div>`;
const slotCountOf = (s) => {
  if (!s.hasVideoSlot) return 0;
  const n = (s.html ?? "").match(/data-mvn-video=/g)?.length ?? 0;
  return n >= 2 ? n : 0;
};

// 스페이스 19화면과 같은 구성 (id 접두어만 다름)
const SPACE_DEF = [
  ["수업 대기", 0, 0, 1],
  ["시작", 0, 0, 1],
  ["웜업 타이틀", 0, 0, 1],
  ["웜업", 1, 1, 0],
  ["웜업 마무리", 1, 0, 0],
  ["운동 대기", 0, 1, 0],
  ["미리보기", 0, 1, 0],
  ["미리보기 3분할", 0, 1, 0],
  ["미리보기 2분할", 0, 1, 0],
  ["운동", 1, 0, 0],
  ["운동 3분할", 1, 0, 0, 3],
  ["운동 2분할", 1, 0, 0, 2],
  ["휴식", 0, 0, 1],
  ["체인지", 0, 0, 1],
  ["체인지 후 미리보기", 0, 1, 0],
  ["쿨다운 타이틀", 0, 0, 1],
  ["쿨다운", 1, 1, 0],
  ["쿨다운 마무리", 1, 0, 0],
  ["완료", 0, 0, 1],
];
const mk = (prefix, defs) =>
  defs.map(([title, v, n, t, slots], i) => ({
    id: `${prefix}-${i}`,
    title,
    html: slots ? split(slots) : "",
    hasVideoSlot: !!v,
    hasNextVideoSlot: !!n,
    titleOnly: !!t,
  }));
const space = mk("space", SPACE_DEF);
const cyber = mk("cyber", SPACE_DEF);

const step = (screenId, extra = {}) => ({
  kind: "exercise",
  label: "라벨",
  subtitle: null,
  seconds: 30,
  videoId: null,
  screenId,
  groupKey: null,
  groupLabel: null,
  groupRepeat: null,
  ...extra,
});

test("normalizeScreenTitle trims, collapses whitespace, lowercases", () => {
  assert.equal(normalizeScreenTitle("  운동   3분할 "), "운동 3분할");
  assert.equal(normalizeScreenTitle("Warm Up"), "warm up");
});

test("title match: Space 19 screens -> Cyber 19 screens keeps each screen by title", () => {
  const steps = space.map((s) => step(s.id));
  const out = remapStepsForSkinSwitch(steps, { prevScreens: space, newScreens: cyber, slotCountOf });
  out.forEach((s, i) => assert.equal(s.screenId, `cyber-${i}`));
});

test("title match ignores whitespace/case differences", () => {
  const prev = [{ id: "p1", title: "Warm  Up", html: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false }];
  const next = [
    { id: "n-0", title: "Intro", html: "", hasVideoSlot: false, hasNextVideoSlot: false, titleOnly: true },
    { id: "n-1", title: " warm up ", html: "", hasVideoSlot: true, hasNextVideoSlot: false, titleOnly: false },
  ];
  const [out] = remapStepsForSkinSwitch([step("p1")], { prevScreens: prev, newScreens: next, slotCountOf });
  assert.equal(out.screenId, "n-1");
});

test("role + split slot count match when titles differ", () => {
  const prev = mk("p", [
    ["운동 3분할", 1, 0, 0, 3],
    ["운동 2분할", 1, 0, 0, 2],
    ["휴식", 0, 0, 1],
    ["운동", 1, 0, 0],
    ["미리보기", 0, 1, 0],
  ]);
  const next = mk("n", [
    ["Exercise", 1, 0, 0],
    ["Triple", 1, 0, 0, 3],
    ["Double", 1, 0, 0, 2],
    ["Break", 0, 0, 1],
    ["Preview", 0, 1, 0],
  ]);
  const out = remapStepsForSkinSwitch(prev.map((s) => step(s.id)), { prevScreens: prev, newScreens: next, slotCountOf });
  assert.deepEqual(out.map((s) => s.screenId), ["n-1", "n-2", "n-3", "n-0", "n-4"]);
});

test("step kind fallback when previous screen metadata is missing", () => {
  const next = mk("n", [
    ["Title", 0, 0, 1],
    ["Preview", 0, 1, 0],
    ["Work", 1, 0, 0],
  ]);
  assert.equal(findRemappedScreen(undefined, "exercise", next, slotCountOf).id, "n-2");
  assert.equal(findRemappedScreen(undefined, "rest", next, slotCountOf).id, "n-1");
  assert.equal(findRemappedScreen(undefined, "countdown", next, slotCountOf).id, "n-0");
  const out = remapStepsForSkinSwitch(
    [step("gone-1", { kind: "rest" }), step("gone-2", { kind: "countdown" })],
    { prevScreens: [], newScreens: next, slotCountOf },
  );
  assert.deepEqual(out.map((s) => s.screenId), ["n-1", "n-0"]);
  // 맞는 종류가 없으면 첫 화면
  const only = mk("o", [["Only", 0, 1, 0]]);
  assert.equal(findRemappedScreen(undefined, "countdown", only, slotCountOf).id, "o-0");
});

test("preserves videoId, slotVideoIds, seconds, repeatCount, slotTimings and other fields", () => {
  const original = step("space-10", {
    videoId: "v0",
    slotVideoIds: [null, "v1", "v2"],
    seconds: 95,
    repeatCount: 3,
    durationUserEdited: true,
    durationManual: true,
    slotTimings: [{ repeatCount: 1, seconds: 30 }, { repeatCount: 2, seconds: 35 }, null],
    label: "스쿼트",
    subtitle: "운동",
    groupKey: "g1",
  });
  const [out] = remapStepsForSkinSwitch([original], { prevScreens: space, newScreens: cyber, slotCountOf });
  assert.equal(out.screenId, "cyber-10");
  const { screenId: _a, ...restOut } = out;
  const { screenId: _b, ...restOrig } = original;
  assert.deepEqual(restOut, restOrig);
  assert.equal(original.screenId, "space-10");
});

test("leaves screenId untouched when it exists in newScreens, is empty, or newScreens is empty (loading)", () => {
  const steps = [step("cyber-3"), step(null), step("")];
  assert.equal(remapStepsForSkinSwitch(steps, { prevScreens: space, newScreens: cyber, slotCountOf }), steps);
  const stale = [step("space-3")];
  assert.equal(remapStepsForSkinSwitch(stale, { prevScreens: space, newScreens: [], slotCountOf }), stale);
});

test("remap only runs after a skin switch and after the new skin's screens are loaded", () => {
  const base = { pendingFromSkinId: "space-id", selectedSkinId: "cyber-id", selectedIsHtml: true, loadedSkinId: "cyber-id", loadedScreenCount: 19 };
  assert.equal(shouldRemapAfterSkinSwitch(base), true);
  // 초기 로드: 전환 없음
  assert.equal(shouldRemapAfterSkinSwitch({ ...base, pendingFromSkinId: null }), false);
  // 새 스킨 화면 로딩 중: 아직 이전 스킨 화면이 들어 있음
  assert.equal(shouldRemapAfterSkinSwitch({ ...base, loadedSkinId: "space-id" }), false);
  assert.equal(shouldRemapAfterSkinSwitch({ ...base, loadedScreenCount: 0 }), false);
  // 토큰 스킨으로 전환
  assert.equal(shouldRemapAfterSkinSwitch({ ...base, selectedIsHtml: false }), false);
});

// ---- 빌더 기본 스킨 ----
const { resolveBuilderDefaultSkinSlug } = await import("./builder-skin-switch.ts");
const SKINS = [
  { slug: "skin-beta-cyber", isActive: true },
  { slug: "space", isActive: true },
  { slug: "ipt-power-bell", isActive: true },
];

test("default skin: saved valid active skin is kept", () => {
  assert.equal(resolveBuilderDefaultSkinSlug("ipt-power-bell", SKINS), "ipt-power-bell");
  assert.equal(resolveBuilderDefaultSkinSlug("space", SKINS), "space");
});

test("default skin: saved valid inactive skin is kept", () => {
  const skins = [{ slug: "skin-beta-cyber", isActive: true }, { slug: "old-custom", isActive: false }];
  assert.equal(resolveBuilderDefaultSkinSlug("old-custom", skins), "old-custom");
});

test("default skin: empty saved skin -> first active skin in list order", () => {
  assert.equal(resolveBuilderDefaultSkinSlug("", SKINS), "skin-beta-cyber");
  assert.equal(resolveBuilderDefaultSkinSlug(null, SKINS), "skin-beta-cyber");
  assert.equal(resolveBuilderDefaultSkinSlug(undefined, SKINS), "skin-beta-cyber");
});

test("default skin: unknown/deleted saved skin -> first active skin (skipping inactive ones)", () => {
  assert.equal(resolveBuilderDefaultSkinSlug("wod-chalkboard", SKINS), "skin-beta-cyber");
  assert.equal(resolveBuilderDefaultSkinSlug("neon-arcade", SKINS), "skin-beta-cyber");
  const skins = [{ slug: "inactive-newest", isActive: false }, ...SKINS];
  assert.equal(resolveBuilderDefaultSkinSlug("gone", skins), "skin-beta-cyber");
});

test("default skin: no active skins -> first skin; empty list -> empty string", () => {
  assert.equal(resolveBuilderDefaultSkinSlug("", [{ slug: "a", isActive: false }, { slug: "b", isActive: false }]), "a");
  assert.equal(resolveBuilderDefaultSkinSlug("wod-chalkboard", []), "");
  assert.equal(resolveBuilderDefaultSkinSlug("", []), "");
});
