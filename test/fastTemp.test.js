// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The folder test temp files go to.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { MIN_FREE_BYTES, useFastTemp } from "./helpers/fastTemp.js";

function setUp(t) {
  const base = mkdtempSync(join(tmpdir(), "fast-temp-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const env = {};
  const root = join(base, "runs");
  return { env, root, use: (changes = {}) => useFastTemp({ env, root, platform: "win32", normal: "D:\\Temp", free: () => MIN_FREE_BYTES, ...changes }) };
}

test("each run gets its own temp folder", (t) => {
  const { env, root, use } = setUp(t);
  const first = use();
  const second = use();
  assert.notEqual(first, second);
  assert.equal(dirname(second), root);
  assert.deepEqual(env, { TEMP: second, TMP: second });
});

test("nothing changes when it would not help", (t) => {
  const { env, root, use } = setUp(t);
  for (const changes of [{ platform: "linux" }, { normal: "c:\\Users\\x\\Temp" }, { free: () => MIN_FREE_BYTES - 1 }, { free: () => { throw new Error("no C: drive"); } }]) {
    assert.equal(use(changes), null);
  }
  assert.deepEqual(env, {});
  assert.equal(existsSync(root), false);
});

test("only a folder that is a day old is removed", (t) => {
  const { root, use } = setUp(t);
  for (const name of ["old", "new"]) mkdirSync(join(root, name), { recursive: true });
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  utimesSync(join(root, "old"), twoDaysAgo, twoDaysAgo);
  use();
  assert.deepEqual([existsSync(join(root, "old")), existsSync(join(root, "new"))], [false, true]);
});
