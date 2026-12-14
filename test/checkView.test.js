// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "Check this page" in a new tab (issue #116): what is kept of a check, and the tab's filter, sort and CSV.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECKS_KEPT, checkCsv, checkPath, checkSnapshot, filterRows, keepCheck, loadCheck, rowPage, sortRows } from '../src/checkView.js';

const { statusChoices, statusText, languageOptions } = globalThis.sftlPanelText;
const ORIGIN = 'https://demo.lightning.force.com';
const label = { key: 'label:1', source: 'Custom Labels', title: 'Demo_Greeting', confidence: 'exact', steps: ['Open it'], notes: [], goto: { page: 'label', labelId: '101000000000001AAA' }, linkText: 'Open custom label', url: '/lightning/setup/ExternalStrings/home', copy: '$Label.c.Demo_Greeting', flowText: { master: 'x' } };
const ROWS = [
  { text: 'Overview', kind: 'tab', status: 'admin', note: null, more: 0, card: { source: 'Admin work required to translate', title: 'Tab label', linkText: 'Open Custom Labels', url: '/labels' } },
  { text: 'Bonjour', kind: 'label', status: 'missing', note: 'No French translation', more: 0, card: label },
  { text: 'Item 10', kind: 'text', status: 'nomatch', note: null, more: 0, card: label },
  { text: '=Item 2', kind: 'button', status: 'nomatch', note: null, more: 0, card: null },
];
const RESULT = { rows: ROWS, counts: { admin: 1 }, total: 4, found: 4, overLimit: 0, cancelled: false, seconds: 1.5, language: { user: 'fr', orgDefault: 'en_US' } };
const snap = (at, tabId = 7) => checkSnapshot({ url: `${ORIGIN}/lightning/page/home`, title: 'Home', tabId }, RESULT, at);

/** chrome.storage.session with room for `room` entries. */
function store(room = Infinity, data = {}) {
  return {
    data,
    get: async (k) => (k == null ? { ...data } : k in data ? { [k]: data[k] } : {}),
    remove: async (ks) => void ks.forEach((k) => delete data[k]),
    set: async (o) => {
      if (new Set([...Object.keys(data), ...Object.keys(o)]).size > room) throw new Error('QUOTA_BYTES quota exceeded');
      Object.assign(data, o);
    },
  };
}

test('a kept check has every row in order, with what the tab shows of its card', async () => {
  const s = store();
  const id = await keepCheck(s, snap(1000));
  const kept = await loadCheck(s, id);
  assert.equal(checkPath(id), 'src/check.html?id=1000-7');
  assert.deepEqual(kept.rows.map((r) => r.text), ROWS.map((r) => r.text));
  assert.deepEqual(kept.rows[1].card.goto, label.goto);
  assert.equal('flowText' in kept.rows[1].card, false);
  assert.equal(kept.rows[3].card, null);
  assert.deepEqual([kept.page.title, kept.seconds, kept.language.user], ['Home', 1.5, 'fr']);
  assert.equal(await loadCheck(s, 'gone'), null);
  assert.equal(await loadCheck(s, null), null);
});

test('the newest checks are kept, and other stored entries are left alone', async () => {
  const s = store(Infinity, { 'pending:3': { page: 'workbench' } });
  for (let i = 1; i <= CHECKS_KEPT + 2; i++) await keepCheck(s, snap(i));
  assert.deepEqual(Object.keys(s.data).sort(), ['pending:3', ...[3, 4, 5, 6, 7].map((i) => `check:${i}-7`)].sort());
});

test('no room: older checks go, the new one is kept; still no room is an error', async () => {
  const s = store(2, { 'pending:3': {}, 'check:1-7': snap(1) });
  assert.equal(await keepCheck(s, snap(2)), '2-7');
  assert.deepEqual(Object.keys(s.data).sort(), ['check:2-7', 'pending:3']);
  await assert.rejects(keepCheck(store(0), snap(3)), /quota/);
});

test('filter by status and by any word shown', () => {
  const texts = (f) => filterRows(ROWS, f).map((r) => r.text);
  assert.equal(texts({}).length, 4);
  assert.deepEqual(texts({ status: 'nomatch' }), ['Item 10', '=Item 2']);
  assert.deepEqual(texts({ search: ' demo_GREETING ' }), ['Bonjour', 'Item 10']);
  assert.deepEqual(texts({ search: 'no french' }), ['Bonjour']);
  assert.deepEqual(texts({ status: 'admin', search: 'bonjour' }), []);
});

test('sort by a column, numbers in number order; no column is the check\'s own order', () => {
  const rows = ['Item 10', 'item 2', 'Élan', 'Zoo'].map((text) => ({ text, status: 'ok' }));
  assert.deepEqual(sortRows(rows, 'text').map((r) => r.text), ['Élan', 'item 2', 'Item 10', 'Zoo']);
  assert.deepEqual(sortRows(rows, 'text', 'desc').map((r) => r.text), ['Zoo', 'Item 10', 'item 2', 'Élan']);
  assert.equal(sortRows(rows, null), rows);
});

test('CSV: the rows given, their page, and no cell a spreadsheet runs as a formula', () => {
  const csv = checkCsv(ROWS, { pageOf: (r) => rowPage(r, ORIGIN, 'fr', 'en_US') });
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '\uFEFFText,Kind,Status,Where it is translated,Item,API name,Page');
  assert.equal(lines[1], `Overview,Tab,Admin work required,Admin work required to translate,Tab label,,${ORIGIN}/labels`);
  assert.match(lines[2], /^Bonjour,Label,No French translation,Custom Labels,Demo_Greeting,\$Label\.c\.Demo_Greeting,https:\/\/demo\.lightning\.force\.com\/.*101000000000001AAA/);
  assert.equal(lines[3], 'Item 10,Text,No match found,Closest text: Custom Labels,Demo_Greeting,$Label.c.Demo_Greeting,');
  assert.equal(lines[4], "'=Item 2,Button,No match found,,,,");
});

test('status choices: only the ones rows have, work first', () => {
  assert.deepEqual(statusChoices(ROWS, 'fr').map((s) => [s.status, s.name, s.count]), [['admin', 'Admin work required', 1], ['missing', 'Not translated into French', 1], ['nomatch', 'No match found', 2]]);
  assert.equal(statusText(ROWS[1]), 'No French translation');
});

test('language choices: org default first, the language viewed once, "(choose on the page)" last', () => {
  const codes = languageOptions('en_US', 'fr').map(([, code]) => code);
  assert.equal(codes[0], 'en_US');
  assert.equal(codes.at(-1), '');
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(languageOptions('en_US', 'eo').some(([, code]) => code === 'eo'));
  assert.equal(languageOptions('', null)[0][1], 'ar');
});

test('panelText.js is loaded before content.js, in the manifest and for a tab opened earlier', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const text of [read('manifest.json'), /const CONTENT_FILES = .*/.exec(read('src/background.js'))[0]]) {
    assert.ok(text.includes('src/panelText.js') && text.indexOf('src/panelText.js') < text.indexOf('src/content.js'));
  }
});
