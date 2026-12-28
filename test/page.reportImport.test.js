// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Import CSV on the report page (src/reportPage.js): the preview, which saves nothing, then Save, a row Salesforce
// refused, a text changed in the org meanwhile, and files it cannot use. The org is made up (helpers/reportOrg.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openReport, reportOrg } from './helpers/reportOrg.js';

const HEADER = 'Language code,Type,Object,API name,Master text,Translation';
const label = (name, master, text, lang = 'fr') => `${lang},Custom label,,${name},${master},${text}`;
const csv = (...rows) => [HEADER, ...rows].join('\r\n');
const FILE = csv(
  label('Demo_Bye', 'Bye', 'Salut'),
  label('Demo_Hello', 'Hello', 'Bonjour'),
  label('Demo_Thanks', 'Thanks', 'Merci'),
  label('Demo_Gone', 'Gone', 'Parti'),
  label('Demo_Bye', 'Bye', '', 'de'),
  'fr,Field label,Gadget,Demo_Gadget__c.Demo_Color__c,Coat Color,Couleur'
);
const LABELS = () => ({ 'Demo_Bye|fr': 'Au revoir', 'Demo_Thanks|fr': 'Merci' });
const open = (org = reportOrg({ labels: LABELS() }), options) => openReport(org, { run: ['fr'], ...options });
const saved = (page) => page.until(() => /^Saved /.test(page.text('import-status')) && !page.$('import-close').disabled, 'the import to finish');

test('the preview: New, Changed, Same or Skipped with the reason, and nothing is saved', async () => {
  const page = await open();
  await page.importCsv(FILE);
  assert.equal(page.$('import').hidden, false);
  assert.equal(page.text('import-title'), 'Import filled-in.csv');
  assert.match(page.text('import-summary'), /^5 of 6 rows have a translation: 2 new, 1 changed, 1 same, 1 skipped\. 1 row has no translation and is left out\. Nothing is saved until you click Save\./);
  assert.deepEqual(page.imported(), [
    'Changed, French, Demo_Bye, ',
    'New, French, Demo_Hello, ',
    'Same, French, Demo_Thanks, ',
    'Skipped, French, Demo_Gone, No row of this report has this language, type, object and API name. Check the API name, or run the report again.',
    'New, French, Demo_Gadget__c.Demo_Color__c, ',
  ]);
  assert.equal(page.$('import-rows').children[0].children[5].textContent, 'Au revoirSalut', 'the text it replaces, then the new one');
  assert.deepEqual([page.text('import-save'), page.$('import-save').disabled], ['Save 3 translations', false]);
  assert.deepEqual(page.org.writes, []);

  page.set(page.$('import-show'), 'skipped');
  assert.equal(page.imported().length, 1);
  page.set(page.$('import-show'), 'failed');
  assert.equal(page.text('import-rows'), 'No rows to show.');
  page.$('import-close').click();
  assert.equal(page.$('import').hidden, true);
  assert.deepEqual(page.org.writes, []);
  page.close();
});

test('Save writes the new and changed rows, and the report shows them; the replaced text can be exported', async () => {
  const page = await open();
  await page.importCsv(FILE);
  page.$('import-save').click();
  await saved(page);
  assert.deepEqual([...page.org.writes].sort(), ['Demo_Bye fr: Salut', 'Demo_Color__c fr: Couleur', 'Demo_Hello fr: Bonjour']);
  assert.match(page.text('import-status'), /^Saved 3 of 3\. .*To undo, click Export previous values.* 2 saved rows had no text before/);
  assert.match(page.imported()[0], /Saved$/);
  assert.match(page.text('langs'), /^French \(fr\)1 missing/);
  assert.equal(page.$('import-save').hidden, true);

  // Closing now would lose the replaced text: the page asks, and No keeps the preview.
  page.answer = false;
  page.$('import-close').click();
  assert.equal(page.$('import').hidden, false);
  page.$('import-undo').click();
  assert.match(await page.downloads[0].text(), /Demo_Bye,Bye,Au revoir/);
  page.$('import-close').click();
  assert.equal(page.$('import').hidden, true);
  page.close();
});

test('a row Salesforce refused: Not saved with the reason, the others are saved, and the list shows the failed one', async () => {
  const org = reportOrg({ labels: LABELS() });
  org.fail = [[/^POST .*ExternalStringLocalization .*Bonjour/, 400, 'insufficient access rights', 'INSUFFICIENT_ACCESS_OR_READONLY']];
  const page = await open(org);
  await page.importCsv(FILE);
  page.$('import-save').click();
  await saved(page);
  assert.match(page.text('import-status'), /^Saved 2 of 3; 1 not saved \(see Result\)\./);
  assert.deepEqual(page.imported(), ['New, French, Demo_Hello, Not saved: Saving needs the Manage Translation permission, or your user set up as a translator for this language.']);
  assert.match(page.logged().at(-1), /^warn Report import: saved 2 of 3, .* 1 not saved/);
  assert.ok(page.row('Demo_Hello').querySelector('textarea'), 'still missing in the report');
  page.close();
});

test('a text changed in the org after the run is not overwritten', async () => {
  const page = await open();
  await page.importCsv(FILE);
  page.org.labels['Demo_Bye|fr'] = 'À bientôt';
  page.$('import-save').click();
  await saved(page);
  assert.match(page.text('import-status'), /^Saved 2 of 3; 1 not overwritten, changed in the org after the run/);
  assert.match(page.imported()[0], /The org now has: "À bientôt"/);
  assert.equal(page.org.labels['Demo_Bye|fr'], 'À bientôt');
  page.close();
});

test('the import could not start: the error shows, nothing is written, and Save can be clicked again', async () => {
  const org = reportOrg({ labels: LABELS() });
  const page = await open(org);
  await page.importCsv(FILE);
  const { get } = globalThis.chrome.cookies;
  globalThis.chrome.cookies.get = async () => null; // signed out since the run
  page.$('import-save').click();
  await page.until(() => page.notices('error').length && !page.$('import-close').disabled);
  assert.match(page.notices('error')[0], /^Import CSV: Sign in to the org in this Chrome first/);
  assert.deepEqual([org.writes, page.text('import-status'), page.$('import-save').disabled], [[], '', false]);
  globalThis.chrome.cookies.get = get;
  page.$('import-save').click();
  await saved(page);
  assert.equal(org.writes.length, 3);
  page.close();
});

test('text typed in a row and not saved wins over the file', async () => {
  const page = await open();
  page.set(page.row('Demo_Hello').querySelector('textarea'), 'Salut à tous');
  await page.importCsv(FILE);
  assert.match(page.imported()[1], /^Skipped, French, Demo_Hello, The row's box in the report holds other text/);
  assert.equal(page.text('import-save'), 'Save 2 translations');
  page.close();
});

test('files it cannot use: a column is missing, no translation in it, or not saved as UTF-8', async () => {
  const page = await open();
  await page.importCsv('Language code,Type,Object\r\nfr,Custom label,', 'other.csv');
  assert.deepEqual(page.notices('error'), ['Import CSV: other.csv has no API name, Translation column. Use a file from Export CSV, with its first row kept.']);
  assert.equal(page.$('import').hidden, true);

  await page.importCsv(csv(label('Demo_Bye', 'Bye', '')));
  assert.match(page.text('import-summary'), /^No row of the 1 in the file has a translation\./);
  assert.equal(page.$('import-save').disabled, true);

  await page.importCsv(Uint8Array.from(Buffer.from(csv(label('Demo_Hello', 'Hello', 'Enchanté')), 'latin1')));
  assert.match(page.text('import-summary'), /The file is not saved as UTF-8/);
  assert.equal(page.$('import-rows').children[0].children[5].textContent, 'Enchanté');
  page.close();
});
