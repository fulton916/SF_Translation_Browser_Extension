// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Runs before `npm test`: installs jsdom (package-lock.json) when neither this folder nor a folder above it has it,
// so a fresh clone or worktree needs no separate install step. No package's install script runs.
import { execSync } from 'node:child_process';

try {
  await import('jsdom'); // loaded, not only looked up: an install that was cut off leaves the folder without all its files
} catch {
  console.log('jsdom is not installed, or not completely: running npm ci --ignore-scripts');
  execSync('npm ci --ignore-scripts', { cwd: new URL('..', import.meta.url), stdio: 'inherit' });
}
