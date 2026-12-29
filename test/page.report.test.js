// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The report page (src/report.html, src/reportPage.js): choosing languages and running, its rows, filter and sort,
// a read that failed, Cancel, and a row's Save, also one Salesforce refused. The org is made up (helpers/reportOrg.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openExtensionPage } from './helpers/extensionPage.js';
import { openReport, reportOrg } from './helpers/reportOrg.js';
import { WORKBENCH_MESSAGES } from '../src/sfApi.js';

const COLOR = 'Demo_Gadget__c.Demo_Color__c';
const SIZE = 'Demo_Gadget__c.Demo_Size__c';
const TRANSLATED = () => ({ labels: { 'Demo_Bye|fr': 'Au revoir' }, fields: { 'Demo_Size__c|fr': 'Taille' } });
const names = (page) => page.rows().map((r) => r.split(' ')[1]);

// ---------- languages and running ----------

test('opened by hand, with no org in its address: says where to open it, and Run stays off', async () => {
  const page = await openExtensionPage('report.html');
  assert.deepEqual(page.texts('#notices .error'), ['Open this report from the extension button on a Salesforce tab.']);
  assert.equal(page.$('run').disabled, true);
  page.close();
});

test('the active languages to choose from; Run is on only while one is ticked', async () => {
  const page = await openReport(reportOrg());
  assert.deepEqual(page.texts('#pick-list label'), ['French (fr)', 'German (de)']);
  assert.match(page.text('org'), new RegExp(`^${page.host} · Running the report changes nothing in the org`));
  assert.deepEqual([page.text('pick-count'), page.$('run').disabled, page.$('run').title], ['0 of 2 selected', true, 'Choose a language first']);
  page.$('pick-all').click();
  assert.deepEqual([page.text('pick-count'), page.$('run').disabled], ['2 of 2 selected', false]);
  page.$('pick-none').click();
  assert.equal(page.$('run').disabled, true);
  page.close();

  const one = await openReport(reportOrg({ languages: ['fr'] }));
  assert.deepEqual([one.text('pick-count'), one.$('run').disabled], ['1 of 1 selected', false], 'the only language is ticked');
  one.close();
});

test('not signed in: says so and offers Try again, which reads the languages', async () => {
  const org = reportOrg();
  org.fail = [[/FROM Organization/, 401, 'Session expired or invalid', 'INVALID_SESSION_ID']];
  const page = await openReport(org);
  await page.idle();
  assert.match(page.notices('error')[0], /^Session expired or API access is off/);
  assert.equal(page.text('run'), 'Try again');
  assert.equal(page.$('pick').hidden, true);
  org.fail = [];
  page.$('run').click();
  await page.until(() => !page.$('pick').hidden);
  assert.deepEqual(page.notices(), []);
  assert.equal(page.text('run'), 'Run report');
  page.close();
});

test('an org with no other language says how to add one', async () => {
  const page = await openReport(reportOrg({ languages: [] }));
  assert.match(page.notices('warn')[0], /^No active languages besides the org default\./);
  page.close();
});

test('a run reads only the languages ticked: a card for each, and the missing rows with a box and Save', async () => {
  const page = await openReport(reportOrg(TRANSLATED()), { run: ['fr'] });
  assert.equal(page.document.querySelectorAll('.lang').length, 1);
  assert.match(page.text('langs'), /^French \(fr\)3 missing2 of 5 items translatedCustom label: 2Field label: 1/);
  assert.deepEqual(page.rows(), ['French Demo_Hello', 'French Demo_Thanks', `French ${COLOR}`]);
  assert.equal(page.text('shown'), '3 rows');
  const cells = page.row(COLOR).children;
  assert.deepEqual([...cells].slice(1, 5).map((c) => c.textContent), ['Field label', 'Gadget', COLOR, 'Coat Color']);
  const box = cells[5].querySelector('textarea');
  assert.deepEqual([box.lang, box.getAttribute('aria-label')], ['fr', `French translation of ${COLOR}`]);
  assert.ok(page.button('Save', cells[5]) && page.button('Go to translation', cells[7] || cells[6]));
  assert.equal(page.text('run'), 'Run again');
  assert.match(page.text('status'), /^Read in \d+ s/);
  assert.deepEqual(page.notices(), []);
  assert.deepEqual(page.org.writes, [], 'a run writes nothing');
  page.close();
});

test('Cancel during a run: says nothing was changed, shows no rows, and the report can run again', async () => {
  const org = reportOrg();
  const page = await openReport(org);
  org.hold = { test: /FROM CustomField/, until: new Promise(() => {}) };
  page.$('pick-all').click();
  page.$('run').click();
  await page.until(() => /Reading custom labels/.test(page.text('status')));
  assert.equal(page.$('pick').disabled, true);
  page.$('cancel').click();
  await page.idle();
  assert.match(page.text('status'), /^Cancelled after \d+ s\. Nothing was changed in the org\.$/);
  assert.deepEqual([page.notices(), page.$('table-wrap').hidden, page.text('run')], [[], true, 'Run again']);
  org.hold = null;
  await page.run(['fr']);
  assert.equal(page.rows().length, 5);
  page.close();
});

// ---------- the first rows, while the retrieves go on (issue #201) ----------

/** A run held at a read of the retrieved part (the chat stage's describeMetadata), with its first rows on the page. */
async function firstRows(answer, { access, before } = {}) {
  const org = reportOrg({ ...TRANSLATED(), access });
  const page = await openReport(org);
  before?.(page);
  const { fetch } = globalThis;
  let go;
  const held = new Promise((r) => (go = r));
  globalThis.fetch = async (u, init) => {
    if (/<s:describeMetadata>/.test(init?.body || '')) {
      await Promise.race([held, new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason)))]);
      if (answer) return answer;
    }
    return fetch(u, init);
  };
  page.document.querySelector('#pick-list input').click();
  page.$('run').click();
  await page.until(() => page.$('first-rows'));
  return { page, go };
}

test('rows read before the retrieves end show at once, to look at only; the whole report then takes their place', async () => {
  const { page, go } = await firstRows();
  assert.deepEqual(page.rows(), ['French Demo_Hello', 'French Demo_Thanks', `French ${COLOR}`]);
  assert.match(page.text('langs'), /3 missing in the parts checked/);
  assert.equal(page.document.querySelector('#rows textarea'), null);
  assert.deepEqual(['csv', 'csv-import', 'f-scope', 'run'].map((id) => page.$(id).disabled), [true, true, true, true]);
  page.set(page.$('f-text'), 'Hello');
  await page.until(() => page.rows().length === 1);
  page.button('Go to translation', page.row('Demo_Hello')).focus();
  go();
  await page.idle();
  assert.equal(page.$('first-rows'), null);
  assert.deepEqual(page.rows(), ['French Demo_Hello'], 'the filter stays');
  assert.ok(page.row('Demo_Hello').contains(page.document.activeElement), 'the keyboard stays on its row');
  assert.ok(page.document.querySelector('#rows textarea'));
  assert.match(page.text('langs'), /3 missing2 of 5/);
  assert.deepEqual(['csv', 'csv-import', 'f-scope', 'run'].map((id) => page.$(id).disabled), [false, false, false, false]);
  page.close();
});

test('no access: said once, by the whole report', async () => {
  const { page, go } = await firstRows(null, { access: { user: { PermissionsCustomizeApplication: false, PermissionsManageTranslation: false }, languages: { fr: { CanManage: false } } } });
  assert.deepEqual(page.notices('warn'), []);
  assert.ok(page.texts('#rows td').includes('No accessCopy request'));
  go();
  await page.idle();
  assert.equal(page.notices('warn').length, 1);
  page.close();
});

test('run again with "Only what users can see" on: the first rows say it is not applied yet', async () => {
  const { page, go } = await firstRows(null, {
    before: (p) => p.set(p.$('f-scope'), true), // still ticked, as after an earlier run
  });
  assert.match(page.text('first-rows'), /"Only what .* users can see" is not applied yet: every row shows until then\.$/);
  go();
  await page.until(() => !page.$('scope-info').hidden);
  await page.idle();
  assert.equal(page.$('f-scope').checked, true);
  page.close();
});

test('Cancel, or a session that ends, takes the first rows away', async () => {
  const { page } = await firstRows();
  page.$('cancel').click();
  await page.idle();
  assert.match(page.text('status'), /^Cancelled after/);
  assert.deepEqual([page.notices(), page.$('table-wrap').hidden, page.$('filters').hidden, page.$('langs').children.length], [[], true, true, 0]);
  page.close();

  const ended = await firstRows({ ok: false, status: 500, text: async () => '<faultcode>sf:INVALID_SESSION_ID</faultcode><faultstring>INVALID_SESSION_ID: Invalid Session ID</faultstring>' });
  ended.go();
  await ended.page.idle();
  assert.equal(ended.page.notices('error').length, 1);
  assert.deepEqual([ended.page.notices().length, ended.page.$('table-wrap').hidden], [1, true]);
  ended.page.close();
});

// ---------- a read that failed ----------

test('one read failed: a warning names what was not checked, and the other rows are there', async () => {
  const org = reportOrg();
  org.fail = [[/FROM ExternalStringLocalization/, 400, 'Something broke', 'X']];
  const page = await openReport(org, { run: ['fr'] });
  assert.deepEqual(page.notices('warn'), ['Custom labels not checked: Something broke']);
  assert.deepEqual(names(page), [COLOR, SIZE]);
  assert.match(page.logged()[0], /^warn Report: fr 2 of 2 missing/);
  page.close();
});

test('the session ended during a run: the error shows, no rows, and the next run clears it', async () => {
  const org = reportOrg();
  const page = await openReport(org, { run: ['fr'] });
  org.fail = [[/FROM QuickActionDefinition/, 401, 'Session expired or invalid', 'INVALID_SESSION_ID']];
  await page.run(['fr']);
  assert.match(page.notices('error')[0], /^Session expired or API access is off/);
  assert.deepEqual([page.$('table-wrap').hidden, page.$('filters').hidden, page.text('status'), page.$('langs').children.length], [true, true, '', 0]);
  assert.match(page.logged().at(-1), /^error Session expired/);
  org.fail = [];
  await page.run(['fr']);
  assert.deepEqual([page.notices(), page.rows().length], [[], 5]);
  page.close();
});

test('a language this user cannot translate: said once, and its rows have No access with a request to copy', async () => {
  const org = reportOrg({ access: { user: { PermissionsCustomizeApplication: false, PermissionsManageTranslation: false }, languages: { fr: { CanManage: false } } } });
  const page = await openReport(org, { run: ['fr', 'de'] });
  assert.equal(page.notices('warn').length, 1);
  assert.match(page.notices('warn')[0], /^Your user can't translate into French\./);
  assert.ok(page.button('Go to translation', page.row('Demo_Bye', 'German')));
  const tr = page.row('Demo_Bye');
  assert.equal(page.button('Go to translation', tr), undefined);
  page.button('Copy request', tr).click();
  await page.until(() => page.button('Copied', tr));
  assert.match(page.copied[0], /Text: Bye\nWhere it is translated: Custom label: Demo_Bye\nLanguage: French \(fr\)/);
  page.close();
});

// ---------- filter and sort ----------

test('the filters: language, translated or missing, type and text', async () => {
  const page = await openReport(reportOrg(TRANSLATED()), { run: ['fr', 'de'] });
  const { $, set } = page;
  assert.equal(page.text('shown'), '8 rows');
  set($('f-lang'), 'fr');
  assert.equal(page.text('shown'), '3 rows');
  set($('f-show'), 'all');
  assert.equal(page.text('shown'), '5 rows, 3 missing');
  set($('f-show'), 'translated');
  assert.deepEqual(names(page), ['Demo_Bye', SIZE]);
  assert.equal(page.row('Demo_Bye').children[5].textContent, 'Au revoir');
  assert.ok(page.button('Open translation', page.row('Demo_Bye')));
  set($('f-type'), 'Field label');
  assert.deepEqual(names(page), [SIZE]);
  set($('f-type'), '');
  set($('f-show'), 'missing');
  set($('f-lang'), '');

  // The text filter waits for a pause in typing; Enter filters at once. API name and master text both count.
  set($('f-text'), 'coat');
  assert.equal(page.rows().length, 8);
  await page.until(() => page.rows().length === 2);
  assert.deepEqual(page.rows(), [`French ${COLOR}`, `German ${COLOR}`]);
  set($('f-text'), 'nothing like it');
  $('f-text').dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Enter' }));
  assert.deepEqual([page.rows(), page.text('more-wrap'), page.text('shown')], [[], 'Nothing matches the filter.', '0 rows']);
  page.close();
});

test('the org default language shows the master texts, with nothing missing', async () => {
  const page = await openReport(reportOrg(), { run: ['fr'] });
  page.set(page.$('f-lang'), 'en_US');
  assert.equal(page.$('f-show').disabled, true);
  assert.equal(page.rows().length, 5);
  assert.equal(page.document.querySelector('#rows textarea'), null);
  page.close();
});

test('a column header sorts A to Z, then Z to A, then back to the order of the report', async () => {
  const page = await openReport(reportOrg(), { run: ['fr'] });
  const report = names(page);
  const head = page.button('Master text');
  const seen = [];
  for (let i = 0; i < 3; i++) {
    head.click();
    seen.push([names(page), head.parentElement.getAttribute('aria-sort')]);
  }
  const sorted = ['Demo_Bye', COLOR, 'Demo_Hello', SIZE, 'Demo_Thanks'];
  assert.deepEqual(seen, [[sorted, 'ascending'], [[...sorted].reverse(), 'descending'], [report, 'none']]);
  page.close();
});

test('Export CSV holds the rows the filter shows', async () => {
  const page = await openReport(reportOrg(TRANSLATED()), { run: ['fr'] });
  page.set(page.$('f-type'), 'Custom label');
  page.$('csv').click();
  assert.match(page.downloads[0].name, /^missing-translations-report\d+-[\d-]{10}\.csv$/);
  const lines = (await page.downloads[0].text()).trim().split('\r\n');
  assert.deepEqual(lines.slice(1).map((l) => l.split(',').slice(0, 6).join(',')), ['fr,French,Custom label,,Demo_Hello,Hello', 'fr,French,Custom label,,Demo_Thanks,Thanks']);
  page.close();
});

test('"Only what French users can see" hides the field they cannot see and says how many rows', async () => {
  const page = await openReport(reportOrg(), { run: ['fr'] });
  page.set(page.$('f-scope'), true);
  await page.idle();
  await page.until(() => !page.$('scope-info').hidden);
  assert.deepEqual(names(page), ['Demo_Bye', 'Demo_Hello', 'Demo_Thanks', COLOR]);
  assert.equal(page.text('scope-info'), 'French: 1 of its 5 rows hidden: the one active French user cannot see it.');
  assert.match(page.row('Demo_Bye').children[1].textContent, /not scoped$/);
  page.set(page.$('f-scope'), false);
  assert.equal(page.rows().length, 5);
  page.close();
});

test('"Only what users can see" could not be read: the reason shows, the box is off again and every row stays', async () => {
  const org = reportOrg();
  const page = await openReport(org, { run: ['fr'] });
  org.fail = [[/FROM User WHERE/, 401, 'Session expired or invalid', 'INVALID_SESSION_ID']];
  page.set(page.$('f-scope'), true);
  await page.until(() => page.notices('error').length);
  await page.idle();
  assert.match(page.notices('error')[0], /^Only what users can see: Session expired/);
  assert.deepEqual([page.$('f-scope').checked, page.rows().length], [false, 5]);
  page.close();
});

// ---------- Save on a row ----------

test('Save on a custom label: writes that one text, reads it back, and the row and its card count it', async () => {
  const page = await openReport(reportOrg(), { run: ['fr', 'de'] });
  page.save('Demo_Bye', 'Au revoir');
  assert.equal(page.message('Demo_Bye').textContent, 'Saving…');
  assert.equal(page.$('run').disabled, true, 'no run while a save is going on');
  await page.idle();
  assert.deepEqual(page.org.writes, ['Demo_Bye fr: Au revoir']);
  const cell = page.row('Demo_Bye').children[5];
  assert.equal(cell.textContent, 'Au revoirSaved');
  assert.equal(cell.firstChild.lang, 'fr');
  assert.match(page.text('langs'), /French \(fr\)4 missing.*German \(de\)5 missing/);
  assert.deepEqual(page.sentOf('sftl:translationSaved'), [{ type: 'sftl:translationSaved', kind: 'label', targetKind: null, host: page.host, language: 'fr' }]);
  assert.match(page.logged().at(-1), /^info Report: saved fr translation of Custom label Demo_Bye$/);
  page.close();
});

test('Salesforce refused a save: the row says why and keeps the text, the next save still runs, and Save works again', async () => {
  const org = reportOrg();
  org.fail = [[/^POST .*ExternalStringLocalization .*"Au revoir"/, 400, 'insufficient access rights', 'INSUFFICIENT_ACCESS_OR_READONLY']];
  const page = await openReport(org, { run: ['fr'] });
  page.save('Demo_Bye', 'Au revoir');
  page.save('Demo_Hello', 'Bonjour');
  assert.equal(page.message('Demo_Hello').textContent, 'Waiting for the saves before it…');
  await page.idle();
  const reason = 'Saving needs the Manage Translation permission, or your user set up as a translator for this language.';
  const msg = page.message('Demo_Bye');
  assert.deepEqual([msg.textContent, msg.classList.contains('error')], [reason, true]);
  const box = page.row('Demo_Bye').querySelector('textarea');
  assert.deepEqual([box.value, box.disabled, page.button('Save', page.row('Demo_Bye')).disabled], ['Au revoir', false, false]);
  assert.deepEqual(org.writes, ['Demo_Hello fr: Bonjour']);
  assert.ok(page.texts('#announce div').includes(`Not saved: French translation of Demo_Bye: ${reason}`), 'read out');
  assert.ok(page.logged().includes(`error Report: save failed: ${reason}`));
  assert.match(page.text('langs'), /^French \(fr\)4 missing/, 'only the saved one is counted');

  // The message and the text stay when the table is drawn again.
  page.button('API name').click();
  assert.equal(page.message('Demo_Bye').textContent, reason);
  org.fail = [];
  page.button('Save', page.row('Demo_Bye')).click();
  await page.idle();
  assert.equal(page.row('Demo_Bye').children[5].textContent, 'Au revoirSaved');
  page.close();
});

test('a field label is saved through the Metadata API; a refusal shows on its row', async () => {
  const org = reportOrg();
  org.fail = [[/upsertMetadata/, 500, 'use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions', 'INSUFFICIENT_ACCESS']];
  const page = await openReport(org, { run: ['fr'] });
  page.save(COLOR, 'Couleur');
  await page.idle();
  assert.match(page.message(COLOR).textContent, /Modify Metadata Through Metadata API Functions/);
  assert.ok(page.message(COLOR).classList.contains('error'));
  org.fail = [];
  page.button('Save', page.row(COLOR)).click();
  await page.idle();
  assert.deepEqual(org.writes, ['Demo_Color__c fr: Couleur']);
  assert.equal(page.row(COLOR).children[5].textContent, 'CouleurSaved');
  page.close();
});

test('Salesforce took the save but does not show the text: the row says so, keeps the text and is not counted as saved', async () => {
  const org = reportOrg();
  org.forgets = true;
  const page = await openReport(org, { run: ['fr'] });
  page.save('Demo_Bye', 'Au revoir');
  page.save(COLOR, 'Couleur');
  await page.idle();
  assert.deepEqual(org.writes, ['Demo_Bye fr: Au revoir', 'Demo_Color__c fr: Couleur']);
  assert.equal(page.message('Demo_Bye').textContent, 'Saved, but the read-back did not return it. Run again to see it.');
  assert.equal(page.message(COLOR).textContent, WORKBENCH_MESSAGES.notKept);
  for (const [name, text] of [['Demo_Bye', 'Au revoir'], [COLOR, 'Couleur']]) {
    assert.ok(page.message(name).classList.contains('error'), name);
    assert.equal(page.row(name).querySelector('textarea').value, text);
  }
  assert.match(page.text('langs'), /^French \(fr\)5 missing/);
  page.close();
});

test('nothing typed, or too long: the row says so and nothing is sent', async () => {
  const page = await openReport(reportOrg(), { run: ['fr'] });
  page.save('Demo_Bye', '  ');
  assert.equal(page.message('Demo_Bye').textContent, 'Type a translation before saving.');
  const box = page.row('Demo_Hello').querySelector('textarea');
  page.set(box, 'x'.repeat(1001));
  assert.equal(page.message('Demo_Hello').textContent, 'A translation holds at most 1000 characters.');
  assert.equal(page.button('Save', page.row('Demo_Hello')).disabled, true);
  page.set(box, 'Bonjour');
  assert.equal(page.message('Demo_Hello').textContent, '');
  assert.deepEqual(page.org.writes, []);
  page.close();
});

test('leaving with typed text not saved: Chrome is told to ask; after the save it is not', async () => {
  const page = await openReport(reportOrg(), { run: ['fr'] });
  const asks = () => !page.window.dispatchEvent(new page.window.Event('beforeunload', { cancelable: true }));
  assert.equal(asks(), false);
  page.set(page.row('Demo_Bye').querySelector('textarea'), 'Au revoir');
  assert.equal(asks(), true);
  page.button('Save', page.row('Demo_Bye')).click();
  await page.idle();
  assert.equal(asks(), false);
  page.close();
});

// ---------- Go to translation, and what changed ----------

test('Go to translation opens the screen next to the report and leaves the auto-fill entry; a failure shows', async () => {
  const page = await openReport(reportOrg(), { run: ['fr'] });
  page.button('Go to translation', page.row(COLOR)).click();
  await page.until(() => page.storage.session.data['pending:71']);
  assert.deepEqual([page.opened[0].url, page.opened[0].index], [`https://${page.host}/lightning/setup/LabelWorkbenchTranslate/home`, 3]);
  const { page: kind, lang, rows, orgDefault } = page.storage.session.data['pending:71'];
  assert.deepEqual([kind, lang, rows[0], orgDefault], ['workbench', 'fr', 'Coat Color', 'en_US']);
  page.noTabs = true;
  const b = page.button('Go to translation', page.row('Demo_Bye'));
  b.click();
  await page.until(() => page.notices('error').length);
  assert.deepEqual([page.notices('error'), b.disabled], [['Go to translation: Tabs cannot be opened now.'], false]);
  page.close();
});

test('the second run shows what changed since the first; Forget earlier runs asks, then removes them', async () => {
  const org = reportOrg();
  const page = await openReport(org, { run: ['fr'], confirm: false });
  assert.match(page.texts('.since')[0], /^First run kept on this computer/);
  org.labels['Demo_Bye|fr'] = 'Au revoir';
  await page.run(['fr']);
  assert.match(page.texts('.since')[0], /^Since .*: 1 newly translated\.$/);
  page.set(page.$('f-show'), 'changed');
  assert.deepEqual([page.rows(), page.row('Demo_Bye').children[6].textContent], [['French Demo_Bye'], 'Newly translated']);

  page.$('forget').click();
  assert.ok(Object.keys(page.storage.local.data).length, 'No keeps them');
  page.answer = true;
  page.$('forget').click();
  await page.until(() => !Object.keys(page.storage.local.data).length);
  assert.match(page.texts('.since')[0], /^Earlier runs forgotten/);
  page.close();
});

test('the browser refuses to keep the run: a warning, and the rows still show', async () => {
  const page = await openReport(reportOrg());
  page.storage.local.fail('set', new Error('Storage is full'));
  await page.run(['fr']);
  assert.deepEqual(page.notices('warn'), ['This run is not kept, so the next run cannot show what changed: Storage is full']);
  assert.equal(page.rows().length, 5);
  page.close();
});
