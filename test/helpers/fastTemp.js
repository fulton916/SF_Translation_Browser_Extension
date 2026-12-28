// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Test temp files on C: when the normal temp folder is on another drive, which can be a slow hard disk. Import this file
// before a test makes its first temp folder. It does nothing on Linux or macOS, when the temp folder is already on C:, or
// when C: has under 5 GB free. Each process gets its own folder, removed when it ends. One that was left, by a run that
// was stopped, is removed by a run a day later.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FAST_ROOT = "C:/Temp/test-runs";
export const MIN_FREE_BYTES = 5 * 1024 ** 3;
const DAY = 24 * 60 * 60 * 1000;

const freeBytes = () => {
  const drive = statfsSync("C:/");
  return drive.bavail * drive.bsize;
};
const remove = (folder) => {
  try { rmSync(folder, { recursive: true, force: true }); } catch { /* still open somewhere: a later run removes it */ }
};

/** The new temp folder, or null when nothing changed. */
export function useFastTemp({ env = process.env, platform = process.platform, normal = tmpdir(), root = FAST_ROOT, free = freeBytes } = {}) {
  if (platform !== "win32" || /^c:/i.test(normal)) return null;
  let folder;
  try {
    if (free() < MIN_FREE_BYTES) return null;
    mkdirSync(root, { recursive: true });
    for (const name of readdirSync(root)) {
      const old = join(root, name);
      if (Date.now() - (statSync(old, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > DAY) remove(old);
    }
    folder = mkdtempSync(join(root, "run-"));
  } catch {
    return null;
  }
  process.on("exit", () => remove(folder));
  env.TEMP = env.TMP = folder; // also for the programs a test starts
  return folder;
}

useFastTemp();
