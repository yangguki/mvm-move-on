import assert from "node:assert/strict";
import test from "node:test";
import { updateWithRev } from "../src/db.ts";
import { nestConflict } from "../src/http.ts";
import {
  PROGRAM_SAVE_REV_REQUIRED_MESSAGE,
  programSaveMissingRevResponse,
} from "../src/programs-rev-guard.ts";

const PROGRAM_ID = "prog-rev-test";

function mockProgramsRevDb(initialRev = 2) {
  const row = { id: PROGRAM_ID, rev: initialRev };
  return {
    db: {
      prepare(sql) {
        let params = [];
        const stmt = {
          bind(...p) {
            params = p;
            return stmt;
          },
          async all() {
            if (/SELECT id, rev FROM programs/.test(sql)) {
              return params[0] === PROGRAM_ID ? { results: [{ ...row }] } : { results: [] };
            }
            return { results: [] };
          },
          async run() {
            if (/UPDATE programs SET/.test(sql) && /rev = rev \+ 1/.test(sql)) {
              const expectedRev = params[params.length - 1];
              const id = params[params.length - 2];
              if (id !== PROGRAM_ID || expectedRev !== row.rev) {
                return { meta: { changes: 0 } };
              }
              row.rev += 1;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          },
        };
        return stmt;
      },
    },
    get rev() {
      return row.rev;
    },
  };
}

test("program save conflict matches admin builder 409 copy", async () => {
  const res = nestConflict({ message: "다른 곳에서 변경됨, 새로고침 필요" });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.statusCode, 409);
  assert.equal(body.message, "다른 곳에서 변경됨, 새로고침 필요");
});

test("programs-save route is registered", async () => {
  const { matchRoute } = await import("../src/router-match.ts");
  assert.equal(matchRoute("PUT", "/api/admin/v1/programs/p1")?.name, "programs-save");
});

test("program save without rev returns 400", async () => {
  const res = programSaveMissingRevResponse(undefined);
  assert.ok(res);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.message, PROGRAM_SAVE_REV_REQUIRED_MESSAGE);
});

test("program save stale rev returns 409 via updateWithRev", async () => {
  const mock = mockProgramsRevDb(5);
  const env = { DB: mock.db };
  const locked = await updateWithRev(
    env,
    "programs",
    PROGRAM_ID,
    2,
    "name = ?, status = 'draft', draft = ?, draft_updated_at = ?",
    ["n", "{}", "2025-01-01T00:00:00.000Z"],
  );
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, "rev_mismatch");
  assert.equal(mock.rev, 5);
});

test("program save correct rev increments via updateWithRev", async () => {
  const mock = mockProgramsRevDb(3);
  const env = { DB: mock.db };
  const locked = await updateWithRev(
    env,
    "programs",
    PROGRAM_ID,
    3,
    "name = ?, status = 'draft', draft = ?, draft_updated_at = ?",
    ["n", "{}", "2025-01-01T00:00:00.000Z"],
  );
  assert.equal(locked.ok, true);
  assert.equal(mock.rev, 4);
});