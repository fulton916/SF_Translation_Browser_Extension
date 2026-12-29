// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The panel src/content.js draws from what background.js sends it: searching, error and results, and what happens
// when it is closed or the extension does not answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage, NO_REPLY } from './helpers/contentPage.js';

const HINTS = { selectionNames: ['sfdc:RecordField.Widget__c.Color__c'] };
const CARD = {
  source: 'Translation Workbench', confidence: 'confirmed', title: 'Field label: Paint Color', subtitle: 'Widget__c.Color__c', steps: ['Setup → Translation Workbench → Translate', 'Find the row: Paint Color'],
  notes: ['No French translation yet.'], goto: { page: 'workbench', component: 'CustomFieldDefinition', rows: ['Paint Color'] }, linkText: 'Open Translate', url: '/lightning/setup/LabelWorkbenchTranslate/home',
};
const RESULTS = { state: 'results', text: 'Paint Color', hints: HINTS, language: { user: 'fr', orgDefault: 'en_US' }, results: [CARD] };
const ERROR = { state: 'error', text: 'Paint Color', hints: HINTS, message: 'Your Salesforce session has ended. Sign in again.' };

const q = (page, sel) => page.panel().querySelector(sel);
const texts = (page, sel) => [...page.panel().querySelectorAll(sel)].map((e) => e.textContent);
const button = (page, name) => [...page.panel().querySelectorAll('button')].find((b) => b.textContent === name);

test('searching: the text looked up and nothing else to click but Close', async () => {
  const page = await openPage();
  assert.equal(page.panel(), null);
  page.showPanel({ state: 'loading', text: 'Paint Color' });
  assert.equal(q(page, '.query').textContent, '"Paint Color"');
  assert.equal(q(page, '.muted').textContent, 'Searching your org…');
  assert.deepEqual(texts(page, 'button'), ['×']);
  page.close();
});

test('error: the reason, and the ways on: try again, check the page, test log, report', async () => {
  const page = await openPage();
  page.showPanel({ state: 'loading', text: 'Paint Color' });
  page.showPanel(ERROR);
  assert.deepEqual(texts(page, '.error'), [ERROR.message]);
  assert.ok(!texts(page, '.muted').includes('Searching your org…'));
  for (const name of ['Check this page', 'Refresh org data', 'Test log', 'Missing translations', 'Report a problem']) assert.ok(button(page, name), name);
  assert.equal(page.document.querySelectorAll('#sftl-panel-host').length, 1);

  button(page, 'Refresh org data').click();
  assert.deepEqual(page.sentOf('sftl:refresh'), [{ type: 'sftl:refresh', text: 'Paint Color', hints: HINTS }]);
  page.close();
});

test('Refresh org data sends back the frame addresses of the lookup, from the results and the error panel (#185)', async () => {
  const urls = ['https://demo.my.salesforce.com/lightning/r/Demo_Gadget__c/a00000000000001AAA/view'];
  for (const shown of [{ ...RESULTS, urls }, { ...ERROR, urls }]) {
    const page = await openPage();
    page.showPanel(shown);
    button(page, 'Refresh org data').click();
    assert.deepEqual(page.sentOf('sftl:refresh'), [{ type: 'sftl:refresh', text: 'Paint Color', hints: HINTS, urls }], shown.state);
    page.close();
  }
});

test('error with no text ("No text found"): the reason, and no Refresh', async () => {
  const page = await openPage();
  page.showPanel({ state: 'error', text: '', message: 'No text found.' });
  assert.deepEqual(texts(page, '.error'), ['No text found.']);
  assert.equal(q(page, '.query'), null);
  assert.equal(button(page, 'Refresh org data'), undefined);
  page.close();
});

test('results: one card per place, with its steps, notes and buttons', async () => {
  const page = await openPage();
  page.showPanel({ ...RESULTS, results: [CARD, { ...CARD, title: 'Second', confidence: 'possible', goto: null }], warnings: ['Flows could not be read.'] });
  assert.deepEqual(texts(page, '.card-title'), ['Field label: Paint Color', 'Second']);
  const card = q(page, '.card');
  assert.equal(card.querySelector('.badge').textContent, 'Translation Workbench');
  assert.deepEqual([...card.querySelectorAll('.steps li')].map((e) => e.textContent), CARD.steps);
  assert.deepEqual([...card.querySelectorAll('.notes li')].map((e) => e.textContent), CARD.notes);
  assert.equal(card.querySelector('a').href, 'https://test.lightning.force.com/lightning/setup/LabelWorkbenchTranslate/home');
  assert.deepEqual(texts(page, '.warn'), ['Flows could not be read.']);
  assert.ok(texts(page, '.muted').some((t) => t.startsWith('Viewing in French · org default English (United States)')));
  page.close();
});

test('org texts are shown as text, never as markup', async () => {
  const page = await openPage();
  const markup = '<img src=x onerror=alert(1)>';
  page.showPanel({ ...RESULTS, text: markup, results: [{ ...CARD, title: markup, notes: [markup], steps: [markup] }] });
  assert.equal(q(page, '.card-title').textContent, markup);
  assert.equal(q(page, 'img'), null);
  page.close();
});

test('results: similar texts stay behind one button; no match shows its help', async () => {
  const page = await openPage();
  page.showPanel({ ...RESULTS, results: [], more: [{ ...CARD, title: 'Paint Colour' }], notFoundHelp: ['It can be record data.'] });
  assert.deepEqual(texts(page, '.card-title'), ['No match found']);
  button(page, 'Show 1 similar text in your org').click();
  assert.deepEqual(texts(page, '.card-title'), ['Paint Colour', 'No match found']);
  assert.equal(button(page, 'Show 1 similar text in your org'), undefined);
  page.close();
});

test('results: more matches of one kind than are shown: "5 of 9", and a button that lists the rest (#137)', async () => {
  const named = (i) => ({ ...CARD, title: `Field set ${i}`, confidence: 'exact' });
  const cards = Array.from({ length: 9 }, (_, i) => named(i + 1));
  const page = await openPage();
  page.showPanel({ ...RESULTS, results: cards.slice(0, 5), overflow: [{ kind: 'field sets', total: 9, cards: cards.slice(5) }] });
  const name = '5 of 9 field sets shown. Show the other 4';
  assert.equal(texts(page, '.card-title').length, 5);
  await page.advance(200);
  assert.equal(q(page, '[role="status"]').textContent, '5 results. First: Translation Workbench, Field set 1. 5 of 9 field sets shown.');
  button(page, name).focus();
  button(page, name).click();
  assert.deepEqual(texts(page, '.card-title'), cards.map((c) => c.title));
  assert.equal(button(page, name), undefined);
  assert.equal(q(page, '.rest'), null);
  assert.equal(page.panel().activeElement.querySelector('.card-title').textContent, 'Field set 6', 'the keyboard is on the first card added');
  page.close();
});

test('Go to translation sends the card and the language picked; a refusal shows on the card', async () => {
  const page = await openPage({ replies: { 'sftl:goto': { error: 'This tab was closed.' } } });
  page.showPanel(RESULTS);
  const pick = q(page, '.lang-select');
  assert.equal(pick.value, 'fr', 'starts on the language the user views');
  pick.value = 'de';
  pick.dispatchEvent(new page.window.Event('change'));
  button(page, 'Go to translation').click();
  await page.until(() => q(page, '.card-error'), 'the error on the card');
  assert.deepEqual(page.sentOf('sftl:goto'), [{ type: 'sftl:goto', goto: CARD.goto, lang: 'de', orgDefault: 'en_US' }]);
  assert.equal(q(page, '.card-error').textContent, 'This tab was closed.');
  assert.ok(button(page, 'Go to translation'), 'the button can be used again');
  page.close();
});

test('a language this user cannot translate: the reason takes the button\'s place and is read out; App Manager says its own (#198)', async () => {
  const access = { viewSetup: true, customize: false, manage: false, modifyAll: false, languages: { fr: true, de: false } };
  const app = { ...CARD, title: 'Utility item label', goto: undefined, linkText: 'Open App Manager', url: '/lightning/setup/NavigationMenus/home' };
  const page = await openPage();
  page.showPanel({ ...RESULTS, language: { ...RESULTS.language, access }, results: [CARD, app] });
  await page.advance(200);
  assert.ok(button(page, 'Go to translation'));
  assert.equal(texts(page, '.no-access .warn').length, 1);
  assert.match(texts(page, '.no-access .warn')[0], /^Your user can't open App Manager\./);
  const pick = q(page, '.lang-select');
  pick.value = 'de';
  pick.dispatchEvent(new page.window.Event('change'));
  await page.advance(200);
  assert.equal(button(page, 'Go to translation'), undefined);
  assert.match(q(page, '[role="status"]').textContent, /^Your user can't translate into German\. .*You can translate into French: pick it under Translate into\.$/, 'not the App Manager reason again');
  page.close();
});

test('the extension does not answer, or was reloaded: the panel says to refresh the page', async () => {
  const silent = await openPage({ replies: { 'sftl:refresh': NO_REPLY } });
  silent.showPanel(ERROR);
  button(silent, 'Refresh org data').click();
  await silent.advance(9000);
  assert.deepEqual(texts(silent, '.foot .error'), []);
  await silent.advance(2000);
  assert.deepEqual(texts(silent, '.foot .error'), ['No reply from the extension. Refresh this page (F5) and try again.']);
  silent.close();

  const reloaded = await openPage({ replies: { 'sftl:refresh': new Error('Could not establish connection. Receiving end does not exist.') } });
  reloaded.showPanel(ERROR);
  button(reloaded, 'Refresh org data').click();
  await reloaded.advance(100);
  assert.deepEqual(texts(reloaded, '.foot .error'), ['The extension was reloaded. Refresh this Salesforce page (F5), then try again.']);
  reloaded.close();
});

test('closed while searching: the result does not open it again, the next lookup does', async () => {
  const page = await openPage();
  page.showPanel({ state: 'loading', text: 'Paint Color' });
  button(page, '×').click();
  assert.equal(page.panel(), null);
  page.showPanel(RESULTS);
  page.showPanel(ERROR);
  assert.equal(page.panel(), null);
  page.showPanel({ state: 'loading', text: 'Size' });
  page.showPanel({ ...RESULTS, text: 'Size' });
  assert.equal(q(page, '.query').textContent, '"Size"');
  page.close();
});

test('Check this page: progress, the list with gaps first in words, and its error', async () => {
  const page = await openPage();
  page.showPanel({ state: 'pageCheck', phase: 'collect' });
  assert.equal(q(page, '.muted').textContent, 'Reading the texts on this page…');
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 5, total: 20 });
  assert.equal(q(page, '.muted').textContent, 'Checking 5 of 20 texts…');
  assert.equal(q(page, '.bar-fill').style.width, '25%');

  const rows = [{ status: 'nomatch', text: 'Pant Color', kind: 'label' }, { status: 'ok', text: 'Paint Color', kind: 'label', card: CARD }];
  page.showPanel({ state: 'pageCheck', phase: 'done', rows, total: 2, seconds: 3, counts: { nomatch: 1 }, language: RESULTS.language });
  assert.deepEqual(texts(page, '.row-text'), ['Pant Color', 'Paint Color']);
  assert.equal(q(page, '.summary').textContent, '1 with no match. These come first.');
  const filter = [...page.panel().querySelectorAll('label')].find((l) => l.textContent.startsWith('Show ')).querySelector('select');
  filter.value = 'ok';
  filter.dispatchEvent(new page.window.Event('change'));
  assert.deepEqual([...page.panel().querySelectorAll('.row')].map((r) => r.hidden), [true, false]);

  page.showPanel({ state: 'pageCheck', phase: 'error', message: 'This page could not be read.' });
  assert.deepEqual(texts(page, '.error'), ['This page could not be read.']);
  assert.ok(button(page, 'Check again'));
  page.close();
});

test('on an Experience Cloud site the page cannot reach into the panel', async () => {
  const page = await openPage({ url: 'https://test.my.site.com/help/s/' });
  page.showPanel(ERROR);
  assert.ok(page.document.getElementById('sftl-panel-host'));
  assert.equal(page.panel(), null, 'closed shadow root');
  page.receive({ type: 'sftl:sites', on: false });
  assert.equal(page.document.getElementById('sftl-panel-host'), null, 'sites turned off: the panel goes away');
  page.close();
});

test('footer links say why when their page did not open (#147)', async () => {
  const page = await openPage({ replies: { 'sftl:openLog': new Error('Extension context invalidated.'), 'sftl:openReport': { ok: false } } });
  page.showPanel(RESULTS);
  for (const [name, message] of [['Test log', /Refresh this Salesforce page/], ['Missing translations', /the report did not open/]]) {
    button(page, name).click();
    button(page, name).click();
    await page.until(() => q(page, '.foot-error'), name);
    await page.advance(100);
    assert.equal(texts(page, '.foot-error').length, 1, name);
    assert.match(q(page, '.foot-error').textContent, message);
    q(page, '.foot-error').remove();
  }
  page.close();
});

test('a footer link that works takes the earlier error line away (#147)', async () => {
  const page = await openPage({ replies: { 'sftl:openLog': { ok: true }, 'sftl:openReport': { ok: false } } });
  page.showPanel(RESULTS);
  button(page, 'Missing translations').click();
  await page.until(() => q(page, '.foot-error'), 'the error line');
  button(page, 'Test log').click();
  await page.advance(100);
  assert.equal(q(page, '.foot-error'), null);
  page.close();
});

test('footer links show nothing more when their page opened', async () => {
  const page = await openPage({ replies: { 'sftl:openLog': { ok: true }, 'sftl:openReport': { ok: true } } });
  page.showPanel(RESULTS);
  button(page, 'Test log').click();
  button(page, 'Missing translations').click();
  await page.advance(5000);
  assert.deepEqual(texts(page, '.error'), []);
  page.close();
});

test('Copy says when the clipboard refused (#147)', async () => {
  const page = await openPage({ before: (window) => Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } }) });
  page.showPanel({ ...RESULTS, results: [{ ...CARD, copy: 'Widget__c.Color__c' }] });
  button(page, 'Copy Widget__c.Color__c').click();
  await page.advance(100);
  assert.ok(button(page, 'Could not copy'));
  page.close();
});
