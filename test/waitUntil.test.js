// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/waitUntil.js';

const { untilFound, answered } = globalThis.sftlWait;

// A fake clock: pause() advances time instead of sleeping.
function fake() {
  let now = 0;
  return { clock: () => now, pause: async (ms) => { now += ms; }, advance: (ms) => { now += ms; } };
}

test('untilFound returns the first hit at once', async () => {
  const f = fake();
  let calls = 0;
  const r = await untilFound(async () => { calls++; return ['x']; }, { clock: f.clock, pause: f.pause });
  assert.deepEqual(r, ['x']);
  assert.equal(calls, 1);
});

test('untilFound retries until something is found', async () => {
  const f = fake();
  let calls = 0;
  const r = await untilFound(async () => (++calls < 3 ? [] : ['hit']), { clock: f.clock, pause: f.pause });
  assert.deepEqual(r, ['hit']);
  assert.equal(calls, 3);
});

test('untilFound gives an empty array (or null) on timeout, and flags the last attempt', async () => {
  const f = fake();
  const lasts = [];
  const r = await untilFound(async (last) => { lasts.push(last); return []; }, { timeout: 1000, clock: f.clock, pause: f.pause });
  assert.deepEqual(r, []);
  assert.equal(lasts.at(-1), true);
  assert.equal(lasts.filter(Boolean).length, 1);

  const g = fake();
  assert.equal(await untilFound(async () => null, { timeout: 600, clock: g.clock, pause: g.pause }), null);
});

test('untilFound does not search while busy or not ready', async () => {
  const f = fake();
  let busyLeft = 3;
  let searched = 0;
  const r = await untilFound(async () => { searched++; return ['ok']; }, {
    clock: f.clock, pause: f.pause,
    busy: () => busyLeft-- > 0,
  });
  assert.deepEqual(r, ['ok']);
  assert.equal(searched, 1);
});

test('untilFound drops a hit when the page stopped being ready after the search', async () => {
  const f = fake();
  let ready = true;
  let calls = 0;
  const r = await untilFound(async () => { calls++; if (calls === 1) ready = false; else ready = true; return ['hit']; }, {
    clock: f.clock, pause: f.pause, ready: () => ready,
  });
  assert.deepEqual(r, ['hit']);
  assert.equal(calls, 2);
});

test('untilFound on the final run counts a hit only when ready', async () => {
  const f = fake();
  const r = await untilFound(async () => ['hit'], { timeout: 500, clock: f.clock, pause: f.pause, ready: () => false });
  assert.deepEqual(r, []);
});

// Issue #56: the next list change goes out only after the page applied the previous answer (its ViewState changed).
test('answered sends once and waits until the page state changes', async () => {
  const f = fake();
  let state = 'vs1';
  let sent = 0;
  let polls = 0;
  const ok = await answered(() => sent++, () => { if (++polls === 4) state = 'vs2'; return state; }, { clock: f.clock, pause: f.pause });
  assert.equal(ok, true);
  assert.equal(sent, 1);
  assert.equal(state, 'vs2');
  assert.ok(f.clock() > 0, 'it waited');
});

test('answered reads the state before it sends', async () => {
  const f = fake();
  let state = 'vs1';
  // The send applies its answer at once (a fast page): no wait at all.
  const ok = await answered(() => { state = 'vs2'; }, () => state, { clock: f.clock, pause: f.pause });
  assert.equal(ok, true);
  assert.equal(f.clock(), 0);
});

test('answered gives false after the timeout when no answer comes', async () => {
  const f = fake();
  const ok = await answered(() => {}, () => 'same', { timeout: 2000, clock: f.clock, pause: f.pause });
  assert.equal(ok, false);
  assert.ok(f.clock() >= 2000);
});

test('answered does not wait when the page has no state to watch', async () => {
  const f = fake();
  let sent = 0;
  const ok = await answered(() => sent++, () => null, { clock: f.clock, pause: f.pause });
  assert.equal(ok, true);
  assert.equal(sent, 1);
  assert.equal(f.clock(), 0);
});
