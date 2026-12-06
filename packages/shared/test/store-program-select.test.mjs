import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isStoreProgramAssignable,
  storeProgramOptionDisabled,
  storeProgramOptionLabel,
} from "../dist/admin-logic/store-program-select.js";

describe("store program select", () => {
  it("assignable only when published", () => {
    assert.equal(isStoreProgramAssignable(null), false);
    assert.equal(isStoreProgramAssignable(1), true);
  });

  it("draft label explains publish requirement", () => {
    assert.equal(storeProgramOptionLabel("QA 프로그램", null), "QA 프로그램 (미발행 — 발행 후 배정 가능)");
    assert.equal(storeProgramOptionLabel("게시됨", 2), "게시됨");
  });

  it("draft disabled unless currently selected", () => {
    assert.equal(storeProgramOptionDisabled(null, "p-draft", "p-other"), true);
    assert.equal(storeProgramOptionDisabled(null, "p-draft", "p-draft"), false);
    assert.equal(storeProgramOptionDisabled(1, "p-pub", null), false);
  });
});