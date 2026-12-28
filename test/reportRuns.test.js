// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// How the report's runs are kept in extension storage, small enough for many languages (issue #128).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE } from '../src/report.js';
import { CHANGE, compareRun, makeSnapshot, optionsKey, runsKey } from '../src/reportCompare.js';
import { dropUnusedLists, keepRun, keptRunKeys, pack, readRuns, unpack, writeRuns } from '../src/reportRuns.js';

const ORG = '00D000000000001AAA';
const ALL = { scoped: false, orgDefault: 'en_US' };
const SCOPED = { scoped: true, orgDefault: 'en_US' };
const QUOTA = 10 * 1024 * 1024; // chrome.storage.local

/** chrome.storage.local in memory: values as JSON, its size limit, and no getKeys on an older Chrome. */
function fakeStore(data = {}, { getKeys = true } = {}) {
  const held = new Map(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));
  const size = (m) => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const pick = (keys) => Object.fromEntries((keys ?? [...held.keys()]).filter((k) => held.has(k)).map((k) => [k, JSON.parse(held.get(k))]));
  return {
    get: async (keys) => pick(keys),
    set: async (values) => {
      const next = new Map(held);
      for (const [k, v] of Object.entries(values)) next.set(k, JSON.stringify(v));
      if (size(next) > QUOTA) throw new Error('QUOTA_BYTES quota exceeded');
      for (const [k, v] of next) held.set(k, v);
    },
    remove: async (keys) => keys.forEach((k) => held.delete(k)),
    ...(getKeys ? { getKeys: async () => [...held.keys()] } : {}),
    keys: () => [...held.keys()].sort(),
    size: () => size(held),
  };
}
const item = (language, name, translated) => ({ language, type: ITEM_TYPE.CUSTOM_LABEL, object: null, name, translated });
const items = (language, states) => Object.entries(states).map(([name, translated]) => item(language, name, translated));
const lists = (store) => store.keys().filter((k) => k.includes(':list:'));

/** One run of the report: read, compare, and keep it with the step reportPage.js calls. */
async function run(store, rows, { options = ALL, at = 1, runs = null } = {}) {
  const languages = [...new Set(rows.map((i) => i.language))].map((code) => ({ code }));
  const kept = runs || (await readRuns(store, ORG, languages.map((l) => l.code)));
  const out = compareRun({ entries: kept.entries, items: rows, languages, options, at });
  const written = await keepRun(store, kept, out.snapshots);
  return { ...out, runs: kept, written };
}

test('text is packed and unpacked unchanged, small and long', async () => {
  for (const text of ['', '["Été|日本|😀"]', 'LABEL||Demo_'.repeat(50_000)]) assert.equal(await unpack(await pack(text)), text);
  assert.ok((await pack('LABEL||Demo_'.repeat(50_000))).length < 6000);
});

test('a kept run reads back as it was: the same translated and missing items per language', async () => {
  const store = fakeStore();
  const rows = [...items('fr', { A: true, B: false, C: true }), ...items('de', { A: false, B: false, 'D|x': true })];
  await run(store, rows, { at: 7 });
  const { entries } = await readRuns(store, ORG, ['fr', 'de', 'it']);
  assert.deepEqual(Object.keys(entries), ['fr', 'de'], 'no entry for a language never run');
  for (const code of ['fr', 'de']) assert.deepEqual(entries[code], { [optionsKey(ALL)]: makeSnapshot(rows.filter((i) => i.language === code), { at: 7, options: ALL }) });
  assert.equal(lists(store).length, 1, 'one list for both languages');
});

test('the next run shows every kind of change, as before', async () => {
  const store = fakeStore();
  await run(store, items('fr', { Same: true, Done: false, Lost: true, Old: false }));
  const out = await run(store, items('fr', { Same: true, Done: true, Lost: false, New: false, NewDone: true }), { at: 2 });
  assert.deepEqual(Object.fromEntries([...out.changes].map(([k, c]) => [k.split('|').pop(), c])), { Done: CHANGE.TRANSLATED, Lost: CHANGE.LOST, New: CHANGE.NEW_MISSING, Old: CHANGE.GONE });
  assert.deepEqual(out.gone.map((g) => g.name), ['Old']);
  assert.equal(lists(store).length, 1, 'the first list is removed: no run uses it');
});

test('all rows and scoped rows of one run share its list, and each is compared with its own', async () => {
  const store = fakeStore();
  const { runs } = await run(store, items('fr', { A: true, B: false, C: false }));
  await run(store, items('fr', { A: true, B: false }), { options: SCOPED, runs });
  assert.equal(lists(store).length, 1);
  const { entries } = await readRuns(store, ORG, ['fr']);
  assert.deepEqual(Object.values(entries.fr).map((s) => [s.options.scoped, s.t.length, s.m.length]), [[false, 1, 2], [true, 1, 1]]);
  // A later run of all rows with other items keeps the scoped run, and the list it needs.
  await run(store, items('fr', { Z: true }), { at: 3 });
  assert.equal(lists(store).length, 2);
  assert.equal((await readRuns(store, ORG, ['fr'])).entries.fr[optionsKey(SCOPED)].m.length, 1);
});

test('languages left out of a run keep theirs; runs with the same items share a list even from different days', async () => {
  const store = fakeStore();
  await run(store, items('fr', { A: true, B: false }));
  await run(store, items('de', { A: false, B: false }), { at: 2 });
  assert.equal(lists(store).length, 1);
  const { entries } = await readRuns(store, ORG, ['fr', 'de']);
  assert.deepEqual([entries.fr, entries.de].map((e) => Object.values(e)[0].at), [1, 2]);
});

test('runs kept before v0.3.50 are compared with, and change form at the next run, also those of other languages', async () => {
  const old = (rows, options = ALL) => makeSnapshot(rows, { at: 1, options });
  const de = old(items('de', { A: true, Gone: false }));
  const frScoped = old(items('fr', { A: false }), SCOPED);
  const store = fakeStore({
    [runsKey(ORG, 'fr')]: { [optionsKey(ALL)]: old(items('fr', { A: false, B: true })), [optionsKey(SCOPED)]: frScoped },
    [runsKey(ORG, 'de')]: { [optionsKey(ALL)]: de },
  });
  const out = await run(store, items('fr', { A: true, B: true }), { at: 2 });
  assert.deepEqual([...out.changes.values()], [CHANGE.TRANSLATED]);
  const kept = await store.get([runsKey(ORG, 'fr'), runsKey(ORG, 'de')]);
  for (const entry of Object.values(kept)) for (const s of Object.values(entry)) assert.ok(s.list && s.states && !s.t && !s.m);
  const { entries } = await readRuns(store, ORG, ['fr', 'de']);
  assert.deepEqual(entries.de[optionsKey(ALL)], de);
  assert.deepEqual(entries.fr[optionsKey(SCOPED)], frScoped);
});

test('a kept run whose list is gone or damaged counts as never kept, and the report goes on', async () => {
  const store = fakeStore();
  await run(store, items('fr', { A: true }));
  await store.remove(lists(store));
  assert.deepEqual((await readRuns(store, ORG, ['fr'])).entries, {});
  const out = await run(store, items('fr', { A: true }), { at: 2 });
  assert.equal(out.results.get('fr').state, 'first');
  await store.set({ [lists(store)[0]]: 'not a list' });
  assert.deepEqual((await readRuns(store, ORG, ['fr'])).entries, {});
});

test('a read that fails is an error, not a first run', async () => {
  const store = fakeStore();
  await run(store, items('fr', { A: true }));
  store.get = async () => { throw new Error('storage failed'); };
  await assert.rejects(readRuns(store, ORG, ['fr']), /storage failed/);
});

test('forget finds the languages and lists of one org only, with and without getKeys', async () => {
  for (const getKeys of [true, false]) {
    const store = fakeStore({ [runsKey('00D000000000002AAA', 'fr')]: {}, 'sftl:log': [] }, { getKeys });
    const { written } = await run(store, items('fr', { A: true }));
    const keys = await keptRunKeys(store, ORG);
    assert.deepEqual(keys.sort(), [...written].sort());
    assert.equal(keys.length, 2);
    await store.remove(keys);
    assert.deepEqual(store.keys(), ['sftl:log', runsKey('00D000000000002AAA', 'fr')].sort());
  }
});

test('30 languages of 15,000 items fit, all rows and scoped rows, in under 1 MB', async () => {
  const codes = Array.from({ length: 30 }, (_, i) => `l${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`);
  // Names like real ones, 60 characters or so; which are translated differs per language.
  const word = (n) => ['Account', 'Opportunity', 'Case', 'Contact', 'Order', 'Visit', 'Region', 'Status'][n % 8] + ((n * 7919) % 99991).toString(36);
  const rows = codes.flatMap((language, l) =>
    Array.from({ length: 15_000 }, (_, i) => ({ language, type: ITEM_TYPE.PICKLIST_VALUE, object: `${word(i >> 6)}__c`, name: `${word(i >> 6)}__c.${word(i >> 3)}__c: ${word(i)} ${i}`, translated: (i * 31 + l * 17) % 5 === 0 }))
  );
  const store = fakeStore();
  const { runs } = await run(store, rows);
  await run(store, rows.filter((_, i) => i % 3), { options: SCOPED, runs });
  assert.ok(store.size() < 1024 * 1024, `${Math.round(store.size() / 1024)} KB`);
  const again = await run(store, rows, { at: 2 });
  assert.ok([...again.results.values()].every((r) => r.state === 'compared' && !r.translated && !r.missing && !r.gone));
});

test('a run forgotten while it was being kept leaves nothing behind', async () => {
  const store = fakeStore();
  const rows = items('fr', { A: true });
  const kept = await readRuns(store, ORG, ['fr']);
  const out = compareRun({ entries: kept.entries, items: rows, languages: [{ code: 'fr' }], options: ALL, at: 1 });
  assert.equal(await keepRun(store, kept, out.snapshots, { forgotten: () => true }), null);
  assert.deepEqual(store.keys(), []);
});
