// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The panel by keyboard and screen reader (issue #136): the dialog, where the focus goes, Escape, and what is read out.
// Tab order itself is the browser's: it was checked live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from './helpers/contentPage.js';

const CARD = { source: 'Custom Labels', confidence: 'exact', title: 'Label: Paint_Color', steps: ['Setup → Custom Labels'], notes: [], goto: { page: 'label', labelId: '101000000000001', existing: {} } };
const RESULTS = { state: 'results', text: 'Paint Color', hints: {}, language: { user: 'fr', orgDefault: 'en_US' }, results: [CARD] };
const LOADING = { state: 'loading', text: 'Paint Color', focus: true };
const PAGE = '<body><input id="field"><button id="other">Page button</button></body>';
const EDITOR = { label: { language: 'en_US', value: 'Paint Color' }, languages: [{ code: 'fr', name: 'French', value: null }] };

const button = (page, name) => [...page.panel().querySelectorAll('button')].find((b) => b.textContent === name);
const escape = (page, el = page.panel().activeElement) => {
  const e = new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const panel = (page) => page.panel().querySelector('.panel');
const said = (page) => page.panel().querySelector('[role="status"]').textContent;

test('the panel is a named dialog and its × has a name', async () => {
  const page = await openPage();
  page.showPanel(RESULTS);
  assert.equal(panel(page).getAttribute('role'), 'dialog');
  assert.equal(panel(page).getAttribute('aria-label'), 'Where to translate');
  assert.equal(button(page, '×').getAttribute('aria-label'), 'Close');
  page.showPanel({ state: 'pageCheck', phase: 'collect' });
  assert.equal(panel(page).getAttribute('aria-label'), 'Texts on this page');
  assert.equal(button(page, '×').getAttribute('aria-label'), 'Close');
  page.close();
});

test('opened by the shortcut: the focus goes to the panel, stays through the redraw, and Escape gives it back', async () => {
  const page = await openPage({ html: PAGE });
  const field = page.document.getElementById('field');
  field.focus();
  page.showPanel(LOADING);
  assert.equal(page.panel().activeElement, panel(page));
  page.showPanel(RESULTS);
  await page.advance(10);
  assert.equal(page.panel().activeElement, panel(page), 'the new panel has it');
  const e = escape(page);
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.panel(), null);
  assert.equal(page.document.activeElement, field);
  page.close();
});

test('opened by a right-click: the page keeps the focus, and Escape there leaves the panel open', async () => {
  const page = await openPage({ html: PAGE });
  const field = page.document.getElementById('field');
  field.focus();
  page.showPanel(RESULTS);
  assert.equal(page.document.activeElement, field);
  const e = escape(page, field);
  assert.equal(e.defaultPrevented, false);
  assert.ok(page.panel());
  page.close();
});

test('Escape during the search: the results do not open the panel again', async () => {
  const page = await openPage();
  page.showPanel(LOADING);
  escape(page);
  page.showPanel(RESULTS);
  assert.equal(page.panel(), null);
  page.close();
});

test('a redraw keeps the button that had the focus; one turned off leaves it in the panel', async () => {
  const page = await openPage();
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 1, total: 3 });
  button(page, 'Cancel').focus();
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 2, total: 3 });
  await page.advance(10);
  assert.equal(page.panel().activeElement, button(page, 'Cancel'));
  button(page, 'Cancel').click(); // turns itself off
  await page.advance(10);
  assert.equal(page.panel().activeElement, panel(page));
  page.close();
});

test('Check this page: progress keeps the Cancel button, so one click stops and "Stopping…" stays (issue #145)', async () => {
  const page = await openPage({ replies: { 'sftl:checkPageCancel': () => ({ ok: true }) } });
  page.showPanel({ state: 'pageCheck', phase: 'collect' });
  const cancel = button(page, 'Cancel');
  const first = panel(page);
  cancel.focus();
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 1, total: 4 });
  assert.equal(panel(page), first, 'the same panel');
  assert.equal(button(page, 'Cancel'), cancel, 'the same button');
  assert.equal(page.panel().activeElement, cancel);
  assert.equal(panel(page).querySelector('.progress').textContent, 'Checking 1 of 4 texts…');
  cancel.click();
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 2, total: 4 });
  assert.equal(cancel.textContent, 'Stopping…');
  assert.equal(cancel.disabled, true);
  assert.equal(panel(page).querySelector('.bar-fill').style.width, '50%');
  // The next check starts with a new panel.
  page.showPanel({ state: 'pageCheck', phase: 'collect' });
  assert.ok(button(page, 'Cancel'));
  assert.equal(button(page, 'Cancel').disabled, false);
  page.close();
});

test('Check this page: a Cancel that did not stop the check can be pressed again (issue #145)', async () => {
  const page = await openPage({ replies: { 'sftl:checkPageCancel': () => ({ ok: false }) } });
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 1, total: 4 });
  const cancel = button(page, 'Cancel');
  cancel.click();
  await page.advance(10);
  assert.deepEqual([cancel.textContent, cancel.disabled], ['Cancel', false]);
  page.close();
});

test('Check this page: a page too large to read to its end is named and read out (issue #145)', async () => {
  const page = await openPage();
  page.showPanel({ state: 'pageCheck', phase: 'done', rows: [], total: 0, seconds: 1, counts: {}, cut: true });
  await page.advance(200);
  assert.match(panel(page).querySelector('.warn').textContent, /too large to read to its end/);
  assert.match(said(page), /too large to read to its end/);
  page.close();
});

test('the user went back to the page: a redraw does not take the focus', async () => {
  const page = await openPage({ html: PAGE });
  page.showPanel(LOADING);
  const other = page.document.getElementById('other');
  other.focus();
  page.showPanel(RESULTS);
  await page.advance(10);
  assert.equal(page.document.activeElement, other);
  page.close();
});

test('similar texts: the focus goes to the first one shown', async () => {
  const page = await openPage();
  page.showPanel({ ...RESULTS, more: [{ ...CARD, title: 'Paint Colour' }] });
  const more = button(page, 'Show 1 similar text in your org');
  more.focus();
  more.click();
  assert.equal(page.panel().activeElement.querySelector('.card-title').textContent, 'Paint Colour');
  page.close();
});

test('a screen reader hears the search, the result and an error', async () => {
  const page = await openPage();
  page.showPanel(LOADING);
  await page.advance(200);
  assert.equal(said(page), 'Searching your org…');
  page.showPanel({ ...RESULTS, more: [CARD, CARD] });
  await page.advance(200);
  assert.equal(said(page), '1 result. First: Custom Labels, Label: Paint_Color. 2 similar texts.');
  page.showPanel({ ...RESULTS, results: [], notFoundHelp: ['It can be record data.'] });
  await page.advance(200);
  assert.equal(said(page), 'No match found.');
  page.showPanel({ state: 'error', text: '', message: 'No text found.' });
  await page.advance(200);
  assert.equal(said(page), 'No text found.');
  page.showPanel({ state: 'pageCheck', phase: 'running', done: 1, total: 3 });
  await page.advance(200);
  assert.equal(said(page), 'Checking 3 texts…');
  page.close();
});

test('Edit translations: Save keeps the focus on the language\'s box, and unsaved text takes a second Escape', async () => {
  const saved = { saved: 'Couleur', editor: { ...EDITOR, languages: [{ ...EDITOR.languages[0], id: 'x', value: 'Couleur' }] } };
  const page = await openPage({ replies: { 'sftl:labelEdit': (m) => (m.op === 'load' ? EDITOR : saved) } });
  page.showPanel(RESULTS);
  button(page, 'Edit translations').click();
  await page.advance(10);
  const box = () => page.panel().querySelector('textarea');
  box().focus();
  box().value = 'Couleur';
  box().dispatchEvent(new page.window.Event('input'));
  const save = button(page, 'Save');
  save.focus();
  save.click();
  await page.advance(200);
  assert.equal(page.panel().activeElement, box());
  assert.match(said(page), /^Saved\. Salesforce now has: "Couleur"/);

  box().value = 'Peinture';
  box().dispatchEvent(new page.window.Event('input'));
  escape(page);
  assert.ok(page.panel(), 'still open');
  await page.advance(200);
  assert.equal(said(page), 'This text is not saved. Press Escape again to close the panel without saving it.');
  escape(page);
  assert.equal(page.panel(), null);
  page.close();
});

test('after a save that failed: Escape warns on a line of its own, and a key held down does not close', async () => {
  const page = await openPage({ replies: { 'sftl:labelEdit': (m) => (m.op === 'load' ? EDITOR : { error: 'Salesforce refused it.' }) } });
  page.showPanel(RESULTS);
  button(page, 'Edit translations').click();
  await page.advance(10);
  const box = page.panel().querySelector('textarea');
  box.focus();
  box.value = 'Couleur';
  box.dispatchEvent(new page.window.Event('input'));
  button(page, 'Save').click();
  escape(page, box); // while it saves
  assert.match(page.panel().querySelector('.esc-warn').textContent, /^Still saving/);
  await page.advance(200);
  escape(page, box);
  assert.equal(page.panel().querySelector('.edit-status').textContent, 'Salesforce refused it.', 'the error stays');
  assert.match(page.panel().querySelector('.esc-warn').textContent, /^This text is not saved/);
  box.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true, composed: true }));
  assert.ok(page.panel());
  escape(page, box);
  assert.equal(page.panel(), null);
  page.close();
});

test('opened by a right-click, then clicked in: Escape goes back to the field', async () => {
  const page = await openPage({ html: PAGE });
  const field = page.document.getElementById('field');
  field.focus();
  page.showPanel(RESULTS);
  const b = button(page, 'Check this page');
  b.dispatchEvent(new page.window.MouseEvent('mousedown', { bubbles: true, composed: true }));
  b.focus();
  escape(page);
  assert.equal(page.document.activeElement, field);
  page.close();
});

test('read out: the same message again, a check\'s gaps with its limit line, and what could not be read', async () => {
  const page = await openPage();
  const error = { state: 'error', text: '', message: 'No text found.' };
  page.showPanel(error);
  await page.advance(200);
  page.showPanel(error);
  assert.equal(said(page), '', 'emptied, so it is read again');
  await page.advance(200);
  assert.equal(said(page), 'No text found.');
  page.showPanel({ state: 'pageCheck', phase: 'done', rows: [], total: 300, found: 500, overLimit: true, seconds: 9, counts: { admin: 3 }, warnings: ['Flows.'], language: {} });
  await page.advance(200);
  assert.match(said(page), /3 Admin work required\. These come first\. /);
  page.showPanel({ ...RESULTS, warnings: ['Flows.'] });
  await page.advance(200);
  assert.ok(said(page).startsWith('1 result.') && said(page).length > '1 result. First: Custom Labels, Label: Paint_Color.'.length);
  page.close();
});
