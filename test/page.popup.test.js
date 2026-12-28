// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The toolbar popup (src/popup.html, src/popup.js): what it offers on an org page and elsewhere, what each button
// opens, and what it says when Chrome or the background refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openExtensionPage } from './helpers/extensionPage.js';

const ORG_TAB = { id: 9, index: 3, windowId: 1, url: 'https://demo.lightning.force.com/lightning/page/home' };
const popup = (options) => openExtensionPage('popup.html', { tab: ORG_TAB, ...options });

test('on an org page: every choice is on, and the site button is hidden once sites are allowed', async () => {
  const page = await popup();
  for (const id of ['check', 'report', 'log']) assert.equal(page.$(id).disabled, false, id);
  assert.equal(page.text('check-note'), 'Every text on this page: where each one is translated.');
  assert.equal(page.$('sites').hidden, true);
  page.close();
});

test('Check this page asks the background for this tab, then the popup closes', async () => {
  const page = await popup();
  page.$('check').click();
  assert.equal(page.$('check').disabled, true, 'one click, one check');
  await page.until(() => page.closed);
  assert.deepEqual(page.sent, [{ type: 'sftl:checkPage', tab: { id: 9, url: ORG_TAB.url } }]);
  page.close();
});

test('the report and the log open next to the tab, in its window', async () => {
  for (const [id, path] of [['report', 'src/report.html?org=https%3A%2F%2Fdemo.lightning.force.com'], ['log', 'src/log.html']]) {
    const page = await popup();
    page.$(id).click();
    await page.until(() => page.closed);
    assert.deepEqual(page.opened, [{ url: `chrome-extension://test-extension/${path}`, windowId: 1, index: 4 }]);
    page.close();
  }
});

test('no org page open: only the test log can be used, and the notes say why', async () => {
  for (const tab of [{ ...ORG_TAB, url: 'https://example.com/' }, { ...ORG_TAB, url: undefined }, undefined]) {
    const page = await popup({ tab });
    for (const id of ['check', 'report']) {
      assert.equal(page.$(id).disabled, true, id);
      assert.equal(page.text(`${id}-note`), 'Open a Salesforce tab of the org first.');
    }
    assert.equal(page.$('log').disabled, false);
    page.close();
  }
});

test('the check cannot start: the reason shows, the popup stays open and the button works again', async () => {
  const page = await popup({ replies: { 'sftl:checkPage': new Error('Could not establish connection.') } });
  page.$('check').click();
  await page.until(() => !page.$('check').disabled);
  assert.equal(page.text('check-note'), 'Could not establish connection.');
  assert.equal(page.closed, 0);
  page.close();
});

test('sites: asks Chrome for site pages; a yes turns on the choices for the site tab, a no can be tried again', async () => {
  const page = await popup({ granted: false, tab: { ...ORG_TAB, url: undefined } });
  assert.equal(page.$('sites').hidden, false);
  page.$('sites').click();
  await page.until(() => /^Not turned on/.test(page.text('sites-note')));
  assert.equal(page.$('sites').disabled, false);

  page.grants = true;
  page.tab = { ...ORG_TAB, url: 'https://demo.my.site.com/help' }; // Chrome gives the address only now
  page.$('sites').click();
  await page.until(() => !page.$('report').disabled);
  assert.equal(page.text('sites-note'), 'Turned on. Right-click text on a site page.');
  assert.equal(page.$('sites').disabled, true);
  assert.equal(page.text('report-note'), 'Every active language: what has no translation yet.');
  assert.deepEqual(page.asked, Array(2).fill({ origins: ['https://*.my.site.com/*'] }));
  page.close();
});

test('sites: Chrome refuses to ask: its reason shows', async () => {
  const page = await popup({ granted: false });
  page.granted = new Error('This function must be called during a user gesture');
  page.$('sites').click();
  await page.until(() => page.text('sites-note') === 'This function must be called during a user gesture');
  page.close();
});
