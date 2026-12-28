// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The "Check this page" results tab (src/check.html, src/checkTab.js): its rows, filter, sort, details and buttons,
// what it says about a check that is incomplete, gone or empty, and a Go to translation that failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openExtensionPage } from './helpers/extensionPage.js';
import { CHECK_PREFIX, checkSnapshot } from '../src/checkView.js';

const PAGE = { url: 'https://demo.lightning.force.com/lightning/page/home', title: 'Home', tabId: 9 };
const GOTO = { page: 'workbench', component: 'CustomFieldDefinition', componentLabel: 'Custom Field', rows: ['Paint Color'] };
const FIELD = { source: 'Translation Workbench', title: 'Field label: Paint Color', subtitle: 'Widget__c.Color__c', steps: ['Open Translate'], notes: ['No French translation yet.'], goto: GOTO, copy: 'Widget__c.Color__c' };
const LABEL = { source: 'Custom Labels', title: 'Label: Hello', steps: [], notes: [], linkText: 'Open Custom Labels', url: '/lightning/setup/ExternalStrings/home' };
const ROWS = [
  { text: 'Paint Color', kind: 'label', status: 'missing', note: 'No French translation', card: FIELD },
  { text: 'Zebra', kind: 'button', status: 'nomatch', card: { ...LABEL, title: 'Label: Zebras' } },
  { text: 'Broken', kind: 'tab', status: 'error', note: 'Salesforce did not answer', card: null },
  { text: 'Hello <i>you</i>', kind: 'header', status: 'ok', card: LABEL },
];
const RESULT = { rows: ROWS, total: 4, found: 4, seconds: 3, language: { user: 'fr', orgDefault: 'en_US' } };

/** result: what differs from RESULT; kept: what else chrome.storage.session holds. */
async function openCheck(result = {}, { kept = {}, ...options } = {}) {
  const check = checkSnapshot(PAGE, { ...RESULT, ...result }, Date.UTC(2026, 11, 1, 12));
  return openExtensionPage('check.html', { search: `?id=${check.id}`, session: { [CHECK_PREFIX + check.id]: check, ...kept }, tab: { id: 9, windowId: 4 }, ...options });
}
const texts = (page) => page.texts('#rows td.text');
const row = (page, text) => [...page.$('rows').children].find((tr) => tr.querySelector('.text')?.textContent === text);

test('one row per text with its kind, status and place, and the page it was made from', async () => {
  const page = await openCheck();
  assert.equal(page.$('view').hidden, false);
  assert.match(page.text('page'), /^Home · 4 texts checked .* in 3 s$/);
  assert.equal(page.document.title, 'Texts: Home');
  assert.deepEqual(texts(page), ROWS.map((r) => r.text));
  assert.deepEqual(page.texts('#rows td.kind'), ['Label', 'Button', 'Tab', 'Header']);
  assert.deepEqual(page.texts('#rows .state'), ['No French translation', 'No match found', 'Not checked', 'Found']);
  assert.match(row(page, 'Zebra').textContent, /Closest text: Custom Labels/);
  assert.match(row(page, 'Broken').textContent, /Salesforce did not answer/, 'a text that was not checked says why');
  assert.equal(page.button('Details', row(page, 'Broken')), undefined);
  assert.equal(page.document.querySelector('#rows i'), null, 'a text of the page is never markup');
  assert.deepEqual(page.texts('#notices > *'), []);
  assert.equal(page.text('shown'), '4 texts');
  page.close();
});

test('the status buttons and the search box filter the rows; nothing left says so', async () => {
  const page = await openCheck();
  assert.deepEqual(page.texts('#counts button'), ['All 4', 'Not translated into French 1', 'No match found 1', 'Not checked 1', 'Found 1']);
  page.button('Not translated into French 1').click();
  assert.deepEqual(texts(page), ['Paint Color']);
  assert.equal(page.text('shown'), '1 of 4 texts');
  assert.deepEqual([...page.$('counts').children].map((b) => b.getAttribute('aria-pressed')), ['false', 'true', 'false', 'false', 'false']);
  page.set(page.$('search'), 'zebra');
  assert.deepEqual(texts(page), []);
  assert.equal(page.$('empty').hidden, false);
  page.button('All 4').click();
  assert.deepEqual(texts(page), ['Zebra']);
  assert.equal(page.$('empty').hidden, true);
  page.close();
});

test('a column header sorts A to Z, then Z to A, then back to the order of the check', async () => {
  const page = await openCheck();
  const head = page.button('Text');
  const order = [];
  for (let i = 0; i < 3; i++) {
    head.click();
    order.push([texts(page)[0], head.parentElement.getAttribute('aria-sort')]);
  }
  assert.deepEqual(order, [['Broken', 'ascending'], ['Zebra', 'descending'], ['Paint Color', 'none']]);
  page.close();
});

test('Details shows the steps, notes and API name under the row, and stays open through a filter', async () => {
  const page = await openCheck();
  const b = page.button('Details', row(page, 'Paint Color'));
  b.click();
  assert.equal(b.getAttribute('aria-expanded'), 'true');
  const more = () => row(page, 'Paint Color').nextElementSibling;
  assert.deepEqual(page.texts('li', more()), ['Open Translate', 'No French translation yet.']);
  page.button('Copy Widget__c.Color__c', more()).click();
  await page.until(() => page.button('Copied', more()));
  assert.deepEqual(page.copied, ['Widget__c.Color__c']);
  page.set(page.$('search'), 'paint');
  assert.equal(more().className, 'more');
  page.button('Hide details').click();
  assert.equal(more(), null);
  page.close();
});

test('Go to translation runs for the page and language of the list; a note shows on the row', async () => {
  const page = await openCheck({}, { kept: { translateInto: 'de' }, replies: { 'sftl:goto': { note: 'Opened the label itself.' } } });
  assert.equal(page.$('lang').value, 'de', 'starts on the language picked in the panel');
  const b = page.button('Go to translation');
  b.click();
  assert.equal(b.disabled, true);
  await page.until(() => page.texts('#rows .msg').length);
  assert.deepEqual(page.sentOf('sftl:goto'), [{ type: 'sftl:goto', page: PAGE.url, goto: GOTO, lang: 'de', orgDefault: 'en_US' }]);
  assert.deepEqual(page.texts('#rows .msg'), ['Opened the label itself.']);
  page.set(page.$('lang'), 'fr');
  assert.equal(page.storage.session.data.translateInto, 'fr', 'a pick here is the next one in the panel');
  page.close();
});

test('Go to translation failed: the row says why, once, the log gets it and the button works again', async () => {
  for (const reply of [{ error: 'Sign in to the org first.' }, new Error('Sign in to the org first.')]) {
    const page = await openCheck({}, { replies: { 'sftl:goto': reply } });
    for (let i = 1; i <= 2; i++) {
      page.button('Go to translation').click();
      await page.until(() => page.sentOf('sftl:log').length === i && !page.button('Go to translation').disabled);
    }
    assert.deepEqual(page.texts('#rows .msg.error'), ['Sign in to the org first.']);
    assert.deepEqual(page.sentOf('sftl:log').map((m) => `${m.level} ${m.message}`), Array(2).fill('error Go to translation failed: Sign in to the org first.'));
    page.close();
  }
});

test('a check that is gone, or no check: says how to make one, and shows no list', async () => {
  for (const search of ['?id=1-9', '']) {
    const page = await openExtensionPage('check.html', { search });
    assert.deepEqual(page.texts('#notices .error'), ['This list is no longer kept. Click Check this page on the Salesforce page, then Open in new tab.']);
    assert.equal(page.$('view').hidden, true);
    page.close();
  }
});

test('a page with no texts: an empty list that says so', async () => {
  const page = await openCheck({ rows: [], total: 0, found: 0 });
  assert.equal(page.text('shown'), '0 texts');
  assert.equal(page.$('empty').hidden, false);
  assert.deepEqual(page.texts('#counts button'), ['All 0']);
  page.close();
});

test('an incomplete check says what is missing from it', async () => {
  const page = await openCheck({ cancelled: true, total: 9, overLimit: true, found: 20, cut: true, warnings: ['Flows: no access.'], language: { user: 'en_US', orgDefault: 'en_US' } });
  const notices = page.texts('#notices > *');
  assert.equal(notices[0], 'Stopped: 4 of 9 texts were checked.');
  assert.equal(notices[1], 'The page shows 20 texts: the first 9 were checked.');
  assert.match(notices[2], /^This page is too large to read to its end/);
  assert.match(notices[3], /^Not everything was read from the org\..*Flows: no access\.$/);
  assert.match(notices[4], /^You viewed the org default language/);
  assert.equal(notices.length, 5);
  page.close();
});

test('a language this user cannot translate: No access in place of the button, and a request to copy', async () => {
  const access = { viewSetup: true, customize: false, manage: false, languages: { fr: false, de: true } };
  const page = await openCheck({ language: { user: 'fr', orgDefault: 'en_US', access } });
  assert.match(page.text('access'), /^Your user can't translate into French\./);
  assert.equal(page.button('Go to translation'), undefined);
  page.button('Copy request').click();
  await page.until(() => page.button('Copied'));
  assert.match(page.copied[0], /Text: Paint Color\nWhere it is translated: Translation Workbench: Field label: Paint Color/);
  page.noClipboard = true;
  page.button('Copied').click();
  await page.until(() => page.button('Could not copy'));
  page.set(page.$('lang'), 'de');
  assert.equal(page.text('access'), '');
  assert.ok(page.button('Go to translation'));
  page.close();
});

test('Export CSV holds the rows shown, with the separator picked', async () => {
  const page = await openCheck();
  page.set(page.$('search'), 'paint');
  page.set(page.$('csv-sep'), ';');
  page.$('csv').click();
  assert.match(page.downloads[0].name, /^page-texts-demo-2026-12-0[12]\.csv$/);
  const lines = (await page.downloads[0].text()).trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^Paint Color;Label;No French translation;Translation Workbench;Field label: Paint Color;Widget__c\.Color__c;https:\/\/demo\.lightning\.force\.com\/lightning\/setup\//);
  page.close();
});

test('Back to Salesforce shows the tab of the check, or opens its page again when that tab is closed', async () => {
  const page = await openCheck();
  page.$('back').click();
  await page.until(() => page.shownWindow === 4);
  assert.equal(page.shownTab, 9);
  page.tab = undefined;
  page.$('back').click();
  await page.until(() => page.opened.length);
  assert.deepEqual(page.opened, [{ url: PAGE.url }]);
  page.close();
});
