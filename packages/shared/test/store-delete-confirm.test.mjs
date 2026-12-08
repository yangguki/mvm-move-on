import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { storeNameMatchesConfirmation } from "../dist/admin-logic/store-delete-confirm.js";

describe("storeNameMatchesConfirmation", () => {
  it("matches the exact store name", () => {
    assert.equal(storeNameMatchesConfirmation("강남점", "강남점"), true);
  });

  it("trims only leading and trailing whitespace", () => {
    assert.equal(storeNameMatchesConfirmation("강남점", "  강남점  "), true);
    assert.equal(storeNameMatchesConfirmation(" 강남점 ", "강남점"), true);
  });

  it("does not match internal whitespace, case, or a partial name", () => {
    assert.equal(storeNameMatchesConfirmation("강남점", "강남 점"), false);
    assert.equal(storeNameMatchesConfirmation("Gangnam", "gangnam"), false);
    assert.equal(storeNameMatchesConfirmation("강남점", "강남"), false);
    assert.equal(storeNameMatchesConfirmation("강남점", ""), false);
    assert.equal(storeNameMatchesConfirmation("강남점", "   "), false);
  });
});
