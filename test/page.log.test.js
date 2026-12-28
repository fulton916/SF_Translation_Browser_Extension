// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The test log page (src/log.html, src/log.js): the entries it draws, its buttons, the empty log and broken entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openExtensionPage } from './helpers/extensionPage.js';
import { LOG_KEY, LOG_MAX } from '../src/logStore.js';

const ENTRIES = [
  { at: '2026-12-01T10:00:00.000Z', level: 'info', where: 'lookup', message: 'Looked up "Paint Color"', page: 'demo.lightning.force.com/lightning/page/home' },
  { at: '2026-12-01T10:01:00.000Z', level: 'warn', where: 'auto-fill', message: 'Row not found', details: '{"rows":["Size"]}' },
  { at: '2026-12-01T10:02:00.000Z', level: 'error', where: 'panel', message: 'Save <b>failed</b>', details: '{"cut off', stack: 'Error: failed\n    at send' },
];
const openLog = async (entries = ENTRIES, options = {}) => {
  const page = await openExtensionPage('log.html', { local: entries ? { [LOG_KEY]: entries } : {}, ...options });
  await page.until(() => page.$('list').children.length);
  return page;
};
const messages = (page) => page.texts('#list .msg');

test('entries: newest first, with level, place, page, details and stack; the counts', async () => {
  const page = await openLog();
  assert.deepEqual(messages(page), ['Save <b>failed</b>', 'Row not found', 'Looked up "Paint Color"']);
  assert.deepEqual(page.texts('#list .lvl'), ['error', 'warn', 'info']);
  assert.deepEqual(page.texts('#list .where'), ['panel', 'auto-fill', 'lookup']);
  assert.deepEqual(page.texts('#list .page'), [ENTRIES[0].page]);
  assert.equal(page.text('counts'), '1 errors · 1 warnings · 1 info');
  assert.equal(page.document.querySelector('#list b'), null, 'a logged text is never markup');
  // Details that were cut off are no JSON any more: shown as they are.
  assert.deepEqual(page.texts('#list pre'), ['{"cut off', 'Error: failed\n    at send', '{\n  "rows": [\n    "Size"\n  ]\n}']);
  page.close();
});

test('errors and warnings only: hides the info entries, and says so when nothing is left', async () => {
  const page = await openLog();
  page.set(page.$('only-problems'), true);
  assert.deepEqual(messages(page), ['Save <b>failed</b>', 'Row not found']);
  page.close();

  const quiet = await openLog([ENTRIES[0]]);
  quiet.set(quiet.$('only-problems'), true);
  assert.deepEqual(quiet.texts('#list > div'), ['No errors or warnings.']);
  quiet.close();
});

test('nothing logged yet, or something else stored: says how to start', async () => {
  for (const entries of [null, [], 'broken']) {
    const page = await openLog(entries);
    assert.deepEqual(page.texts('#list > .empty'), ['Nothing logged yet. Right-click text in Salesforce to start.']);
    assert.equal(page.text('counts'), '0 errors · 0 warnings · 0 info');
    page.close();
  }
});

test('an entry logged in another tab shows at once', async () => {
  const page = await openLog([ENTRIES[0]]);
  await page.storage.local.set({ [LOG_KEY]: ENTRIES });
  await page.until(() => messages(page).length === 3);
  page.close();
});

test('Copy all holds every entry, also the hidden ones; the public copy leaves the looked-up text out', async () => {
  const page = await openLog();
  page.set(page.$('only-problems'), true);
  page.$('copy').click();
  await page.until(() => page.text('status') === 'Copied 3 entries.');
  assert.match(page.copied[0], /Looked up "Paint Color"/);
  page.$('copy-public').click();
  await page.until(() => page.text('status') === 'Copied 3 entries without org data.');
  assert.match(page.copied[1], /\(public copy\)/);
  assert.doesNotMatch(page.copied[1], /Paint Color|demo\.lightning/);
  page.close();
});

test('the public copy of a long log says how many entries it holds', async () => {
  const frame = '\n    at fillWorkbench (chrome-extension://abcdefghijklmnop/src/content.js:2222:10)';
  const long = Array.from({ length: LOG_MAX }, () => ({ ...ENTRIES[2], stack: `Error: failed${frame.repeat(4)}` }));
  const page = await openLog(long);
  page.$('copy-public').click();
  await page.until(() => /^Copied the newest \d+ of 500 entries without org data: all 500 are too long/.test(page.text('status')));
  page.close();
});

test('Download saves every entry with the version', async () => {
  const page = await openLog();
  page.$('download').click();
  assert.match(page.downloads[0].name, /^sf-translation-log-[\d-]+T?[\d-]*\.json$/);
  const saved = JSON.parse(await page.downloads[0].text());
  assert.deepEqual(saved.entries, ENTRIES);
  assert.match(saved.version, /^\d+\.\d+\.\d+$/);
  page.close();
});

test('Clear asks first: No keeps the log, Yes empties it', async () => {
  const page = await openLog(ENTRIES, { confirm: false });
  page.$('clear').click();
  assert.deepEqual(page.asked, ['Delete all log entries?']);
  assert.equal(page.storage.local.data[LOG_KEY].length, 3);
  page.answer = true;
  page.$('clear').click();
  await page.until(() => page.text('status') === 'Cleared.');
  assert.deepEqual(page.texts('#list > .empty'), ['Nothing logged yet. Right-click text in Salesforce to start.']);
  assert.equal(LOG_KEY in page.storage.local.data, false);
  page.close();
});
