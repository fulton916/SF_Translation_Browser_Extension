// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));

test('manifest.json version equals package.json version', () => {
  const manifest = read('manifest.json');
  const pkg = read('package.json');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
});

// Issue #220: npm keeps the version twice in the lock file, and a version bump by hand misses both.
test('package-lock.json versions equal package.json version', () => {
  const lock = read('package-lock.json');
  const pkg = read('package.json');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});

// Issue #131: the service worker reads the sid cookie of the normal window, so an incognito tab would act as its user.
test('the extension is off in incognito windows', () => {
  assert.equal(read('manifest.json').incognito, 'not_allowed');
});
