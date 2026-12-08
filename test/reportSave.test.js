// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelItems, summarize, ITEM_TYPE } from '../src/report.js';
import { SAVE_KIND, saveTarget, checkValue, rowKey, withSaved, recount, saveQueue } from '../src/reportSave.js';

const LABEL = '101000000000001AAA';
const LABEL2 = '101000000000002AAA';
const labels = [
  { Id: LABEL, Name: 'Greeting', NamespacePrefix: null, Language: 'en_US', Value: 'Hello' },
  { Id: LABEL2, Name: 'Bye', NamespacePrefix: null, Language: 'en_US', Value: 'Goodbye' },
];
const locs = [{ Id: '0Hd000000000001AAA', ExternalStringId: LABEL2, Language: 'fr', Value: 'Au revoir' }];

test('a missing custom label row saves to its label and language', () => {
  const [missing] = labelItems(labels, locs, 'fr');
  assert.equal(missing.translated, false);
  assert.deepEqual(saveTarget(missing), { kind: SAVE_KIND.LABEL, labelId: LABEL, language: 'fr', max: 1000 });
});

test('a translated row, a package label and the org default master rows keep Go to translation only', () => {
  const [, translated] = labelItems(labels, locs, 'fr');
  assert.equal(translated.translated, true);
  assert.equal(saveTarget(translated), null);
  const [missing] = labelItems(labels, locs, 'fr');
  assert.equal(saveTarget({ ...missing, goto: { ...missing.goto, namespace: 'pkg' } }), null);
  assert.equal(saveTarget({ ...missing, translated: true, goto: null }), null); // masterItems rows
  assert.equal(saveTarget({ ...missing, goto: { ...missing.goto, labelId: 'not an id' } }), null);
});

test("a label is never saved into its own language: that is its master text", () => {
  const [missing] = labelItems(labels, locs, 'fr');
  assert.equal(saveTarget({ ...missing, goto: { ...missing.goto, masterLanguage: 'fr' } }), null);
});

test('rows of other types keep Go to translation only (Workbench rows come in the next part of #84)', () => {
  for (const type of Object.values(ITEM_TYPE).filter((t) => t !== ITEM_TYPE.CUSTOM_LABEL)) {
    assert.equal(saveTarget({ language: 'fr', type, name: 'X', translated: false, goto: { page: 'workbench' } }), null, type);
  }
  assert.equal(saveTarget({ language: 'fr', type: ITEM_TYPE.RENAMED, name: 'Account', translated: false, goto: { page: 'rename' } }), null);
});

test('the typed text is checked before it is sent', () => {
  const t = { kind: SAVE_KIND.LABEL, max: 5 };
  assert.equal(checkValue(t, ''), 'Type a translation before saving.');
  assert.equal(checkValue(t, '   '), 'Type a translation before saving.');
  assert.equal(checkValue(t, 'Salut'), null);
  assert.equal(checkValue(t, 'Bonjour'), 'A translation holds at most 5 characters.');
});

test('a saved row turns translated with the text read back, and Open translation opens the new record', () => {
  const items = labelItems(labels, locs, 'fr');
  const key = rowKey(items[0]);
  const out = withSaved(items, key, 'Bonjour', { fr: '0Hd000000000009AAA' });
  assert.equal(out[0].translated, true);
  assert.equal(out[0].translation, 'Bonjour');
  assert.equal(out[0].saved, true);
  assert.deepEqual(out[0].goto.existing, { fr: '0Hd000000000009AAA' });
  assert.equal(out[1], items[1], 'other rows stay the same objects');
  assert.equal(items[0].translated, false, 'the old list is not changed');
  assert.equal(saveTarget(out[0]), null, 'a saved row has nothing left to save');
});

test('the same row in another language is not touched by a save', () => {
  const items = [...labelItems(labels, [], 'fr'), ...labelItems(labels, [], 'de')];
  const out = withSaved(items, rowKey(items[0]), 'Bonjour');
  assert.deepEqual(out.map((i) => i.translated), [true, false, false, false]);
});

test('the language cards count again after a save', () => {
  const langs = [{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }];
  const items = [...labelItems(labels, locs, 'fr'), ...labelItems(labels, [], 'de')];
  const before = summarize(langs, items).languages;
  assert.deepEqual(before.map((l) => l.missing), [1, 2]);
  const after = recount(before, withSaved(items, rowKey(items[0]), 'Bonjour'));
  assert.deepEqual(after.map((l) => [l.missing, l.checked, l.byType[ITEM_TYPE.CUSTOM_LABEL]]), [[0, 2, 0], [2, 2, 2]]);
  assert.equal(after[0].name, 'French');
});

test('saves run one at a time, in order, and a failure does not stop the next', async () => {
  const q = saveQueue();
  const seen = [];
  let running = 0;
  const task = (name, fail) => async () => {
    running++;
    assert.equal(running, 1, 'only one save at a time');
    seen.push(`start ${name}`);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(`end ${name}`);
    running--;
    if (fail) throw new Error(`${name} failed`);
    return name;
  };
  const a = q.add(task('a'));
  const b = q.add(task('b', true));
  const c = q.add(task('c'));
  assert.equal(q.size, 3);
  assert.equal(await a, 'a');
  await assert.rejects(b, /b failed/);
  assert.equal(await c, 'c');
  assert.deepEqual(seen, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(q.size, 0);
});
