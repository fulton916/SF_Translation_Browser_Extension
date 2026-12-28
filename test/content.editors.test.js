// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The editors of the panel (src/content.js): custom label, Translation Workbench with its guided Remove, "Switch my
// language", and "Report a problem". What each sends, what it shows after, and what it says when it failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage, NO_REPLY } from './helpers/contentPage.js';

const ID = '01j000000000001';
const LABEL_CARD = { source: 'Custom Labels', confidence: 'exact', title: 'Label: Paint_Color', steps: [], notes: [], goto: { page: 'label', labelId: '101000000000001', existing: {} } };
const label = (fr, de = null) => ({ label: { language: 'en_US', value: 'Paint Color' }, languages: [{ code: 'fr', name: 'French', id: fr == null ? null : ID, value: fr }, { code: 'de', name: 'German', id: null, value: de }] });

const TARGET = { kind: 'fieldLabel', object: 'Widget__c', field: 'Color__c' };
const WB_CARD = { source: 'Translation Workbench', confidence: 'confirmed', title: 'Field label: Paint Color', steps: [], notes: [], edit: TARGET, goto: { page: 'workbench', component: 'CustomFieldDefinition', rows: ['Paint Color'] } };
const item = (values, extra = {}) => ({ target: TARGET, max: 40, tooLong: 'A field label holds at most 40 characters.', values, ...extra });
const workbench = (values, ...more) => ({ languages: [{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }], items: [item(values), ...more] });

/** The panel with one card and its editor open. answer: (msg) => the background's reply to anything but 'load'. */
async function openEditor(card, editor, answer = () => NO_REPLY, more = {}) {
  const type = card.edit ? 'sftl:workbenchEdit' : 'sftl:labelEdit';
  const page = await openPage({ replies: { [type]: (m) => (m.op === 'load' ? (typeof editor === 'function' ? editor() : editor) : answer(m)), ...more } });
  page.showPanel({ state: 'results', text: 'Paint Color', hints: {}, language: { user: 'fr', orgDefault: 'en_US' }, results: [card] });
  button(page, 'Edit translations').click();
  await page.advance(10);
  return Object.assign(page, { type, writes: () => page.sentOf(type).filter((m) => m.op !== 'load') });
}
const q = (page, sel) => page.panel().querySelector(sel);
const button = (page, name, root = page.panel()) => [...root.querySelectorAll('button')].find((b) => b.textContent === name);
const row = (page, lang, group = null) => [...page.panel().querySelectorAll('.edit-row')].find((r) => r.dataset.lang === lang && (group == null || r.dataset.group === String(group)));
const status = (page, lang, group) => row(page, lang, group).querySelector('.edit-status');
const box = (page, lang, group) => row(page, lang, group).querySelector('textarea');
function type(page, lang, text, group) {
  box(page, lang, group).value = text;
  box(page, lang, group).dispatchEvent(new page.window.Event('input'));
}
async function save(page, lang, text, group) {
  type(page, lang, text, group);
  button(page, 'Save', row(page, lang, group)).click();
  await page.advance(200);
}

// ---------- custom label ----------

test('label editor: one row per language with its text; Save is on only for a changed text that fits', async () => {
  const page = await openEditor(LABEL_CARD, label('Couleur'));
  assert.deepEqual(page.sentOf('sftl:labelEdit'), [{ type: 'sftl:labelEdit', op: 'load', labelId: '101000000000001' }]);
  assert.equal(q(page, '.editor .edit-head .muted').textContent, 'English (United States) (the label\'s own language): "Paint Color"');
  assert.deepEqual(['fr', 'de'].map((l) => [box(page, l).value, !!button(page, 'Remove', row(page, l)), button(page, 'Save', row(page, l)).disabled]), [['Couleur', true, true], ['', false, true]]);
  type(page, 'de', 'Farbe');
  assert.equal(button(page, 'Save', row(page, 'de')).disabled, false);
  type(page, 'de', 'x'.repeat(1001));
  assert.deepEqual([button(page, 'Save', row(page, 'de')).disabled, status(page, 'de').textContent], [true, 'A translation holds at most 1000 characters.']);
  type(page, 'de', 'Farbe');
  assert.equal(status(page, 'de').textContent, '');
  button(page, 'Close editor').click();
  assert.equal(q(page, '.editor'), null);
  page.close();
});

test('label editor: Save sends the text, shows what Salesforce has now, and keeps the text typed in the other box', async () => {
  const page = await openEditor(LABEL_CARD, label(null), () => ({ saved: 'Couleur', editor: label('Couleur') }));
  type(page, 'de', 'Farbe');
  await save(page, 'fr', 'Couleur');
  assert.deepEqual(page.writes(), [{ type: 'sftl:labelEdit', op: 'save', labelId: '101000000000001', language: 'fr', value: 'Couleur' }]);
  assert.match(status(page, 'fr').textContent, /^Saved\. Salesforce now has: "Couleur"\./);
  assert.ok(status(page, 'fr').classList.contains('ok'));
  assert.equal(box(page, 'de').value, 'Farbe');
  // The card opens the translation that is there now, not New.
  button(page, 'Go to translation').click();
  assert.deepEqual(page.sentOf('sftl:goto')[0].goto.existing, { fr: ID });
  page.close();
});

test('label editor: a save that failed shows the reason on its row, keeps the text, and Save works again', async () => {
  for (const reply of [{ error: 'Saving needs the Manage Translation permission.' }, new Error('Saving needs the Manage Translation permission.')]) {
    const page = await openEditor(LABEL_CARD, label('Rouge'), () => reply);
    await save(page, 'fr', 'Couleur');
    assert.equal(status(page, 'fr').textContent, 'Saving needs the Manage Translation permission.');
    assert.ok(status(page, 'fr').classList.contains('error'));
    assert.equal(box(page, 'fr').value, 'Couleur');
    for (const name of ['Save', 'Remove']) assert.equal(button(page, name, row(page, 'fr')).disabled, false, name);
    assert.equal(status(page, 'de').textContent, '');
    assert.ok(page.logs().includes('error: Label save failed: Saving needs the Manage Translation permission.'));
    page.close();
  }
});

test('label editor: no reply to a save ends in an error, not in "Saving…"', async () => {
  const page = await openEditor(LABEL_CARD, label(null));
  await save(page, 'fr', 'Couleur');
  assert.equal(status(page, 'fr').textContent, 'Saving…');
  await page.advance(31000);
  assert.equal(status(page, 'fr').textContent, 'No reply from the extension. Refresh this page (F5) and try again.');
  page.close();
});

test('label editor: saved, but the text did not come back yet: says to reload', async () => {
  const page = await openEditor(LABEL_CARD, label(null), () => ({ saved: null, editor: label(null) }));
  await save(page, 'fr', 'Couleur');
  assert.equal(status(page, 'fr').textContent, 'Saved, but the read-back did not return it yet. Click Reload.');
  page.close();
});

test('label editor: Remove takes a second click, then deletes; a refusal asks for both clicks again', async () => {
  let refuse = true;
  const page = await openEditor(LABEL_CARD, label('Couleur'), () => (refuse ? { error: 'Salesforce refused it.' } : { saved: null, editor: label(null) }));
  const click = async (name) => {
    button(page, name, row(page, 'fr')).click();
    await page.advance(200);
  };
  await click('Remove');
  assert.deepEqual(page.writes(), []);
  await click('Click again to remove');
  assert.equal(status(page, 'fr').textContent, 'Salesforce refused it.');
  refuse = false;
  await click('Remove');
  await click('Click again to remove');
  assert.deepEqual(page.writes().at(-1), { type: 'sftl:labelEdit', op: 'remove', labelId: '101000000000001', language: 'fr', value: null });
  assert.match(status(page, 'fr').textContent, /^Removed\. Salesforce has no French translation for this label now\./);
  assert.equal(button(page, 'Remove', row(page, 'fr')), undefined);
  page.close();
});

test('both editors: could not be read shows the reason, and Reload reads again; no other language says how to add one', async () => {
  for (const [card, ok] of [[LABEL_CARD, label('Couleur')], [WB_CARD, workbench({ fr: 'Couleur', de: null })]]) {
    let answer = { error: 'Salesforce did not answer.' };
    const page = await openEditor(card, () => answer);
    assert.equal(q(page, '.editor .error').textContent, 'Salesforce did not answer.');
    answer = ok;
    button(page, 'Reload').click();
    await page.advance(10);
    assert.equal(box(page, 'fr').value, 'Couleur');
    answer = { ...ok, languages: [] };
    button(page, 'Reload').click();
    await page.advance(10);
    assert.match(q(page, '.editor').textContent, /No active translation languages besides/);
    page.close();
  }
});

// ---------- Translation Workbench ----------

test('Workbench editor: Save sends the target and the text, and shows what Salesforce has now', async () => {
  const page = await openEditor(WB_CARD, workbench({ fr: null, de: null }), () => ({ readBack: true, saved: 'Couleur', editor: workbench({ fr: 'Couleur', de: null }) }));
  type(page, 'de', 'Farbe');
  await save(page, 'fr', 'Couleur');
  assert.deepEqual(page.writes(), [{ type: 'sftl:workbenchEdit', op: 'save', target: TARGET, language: 'fr', value: 'Couleur' }]);
  assert.match(status(page, 'fr').textContent, /^Saved\. Salesforce now has: "Couleur"\. Salesforce pages in that language/);
  assert.equal(box(page, 'de').value, 'Farbe');
  type(page, 'de', 'x'.repeat(41));
  assert.equal(status(page, 'de').textContent, 'A field label holds at most 40 characters.');
  page.close();
});

test('Workbench editor: a save that failed shows the reason on its row, keeps the text, and Save works again', async () => {
  const page = await openEditor(WB_CARD, workbench({ fr: null, de: null }), () => ({ error: 'This needs the Modify Metadata permission.' }));
  await save(page, 'fr', 'Couleur');
  assert.equal(status(page, 'fr').textContent, 'This needs the Modify Metadata permission.');
  assert.ok(status(page, 'fr').classList.contains('error'));
  assert.deepEqual([box(page, 'fr').value, button(page, 'Save', row(page, 'fr')).disabled, status(page, 'de').textContent], ['Couleur', false, '']);
  assert.ok(page.logs().includes('error: Workbench save failed: This needs the Modify Metadata permission.'));
  assert.equal(button(page, 'Go to translation', status(page, 'fr')), undefined);
  page.close();
});

test('Workbench editor: saved, but not seen in the org: the row says what to do', async () => {
  const cases = [
    [{ readBack: true, saved: null, editor: workbench({ fr: null, de: null }) }, 'Saved, but Salesforce shows no translation yet. Click Reload.'],
    [{ readBack: false, saved: null, editor: null }, 'Saved, but the read-back failed. Click Reload.'],
  ];
  for (const [reply, says] of cases) {
    const page = await openEditor(WB_CARD, workbench({ fr: null, de: null }), () => reply);
    await save(page, 'fr', 'Couleur');
    assert.equal(status(page, 'fr').textContent, says);
    // With no editor in the reply it was read once more.
    assert.equal(page.sentOf('sftl:workbenchEdit').filter((m) => m.op === 'load').length, reply.editor ? 1 : 2);
    page.close();
  }
});

test('Workbench editor: a name Salesforce takes only with its gender offers the page, with the typed text', async () => {
  const card = { ...WB_CARD, edit: { kind: 'renamedObject', object: 'Account', form: 'singular' }, goto: { page: 'rename', object: 'Account' } };
  const editor = { ...workbench({}), items: [item({ fr: 'Compte', de: null }, { target: card.edit, grammar: { fr: { text: 'No gender saved', missing: ['gender'] } } })] };
  const page = await openEditor(card, editor, () => ({ error: 'Pick the gender first.', code: 'RENAME_FIRST' }), { 'sftl:goto': { error: 'The tab was closed.' } });
  assert.equal(button(page, 'Remove', row(page, 'fr')), undefined, 'only the Rename page clears a name');
  assert.match(row(page, 'fr').querySelector('.grammar').textContent, /^No gender saved\. Salesforce builds articles/);
  await save(page, 'fr', 'Client');
  const go = button(page, 'Go to translation', status(page, 'fr'));
  go.click();
  await page.advance(200);
  assert.deepEqual(page.sentOf('sftl:goto'), [{ type: 'sftl:goto', goto: card.goto, lang: 'fr', orgDefault: 'en_US', value: 'Client' }]);
  assert.equal(q(page, '.card-error').textContent, 'The tab was closed.');
  page.close();
});

// ---------- guided Remove ----------

const TWO_LAYOUTS = (first, second) => ({ languages: [{ code: 'fr', name: 'French' }], items: [item({ fr: first }, { layout: 'Widget Layout' }), item({ fr: second }, { layout: 'Other Layout' })] });
const comeBack = async (page) => {
  page.document.dispatchEvent(new page.window.Event('visibilitychange'));
  await page.advance(200);
};

test('Remove opens the Translate page for that layout and shows the steps; back on the tab, the row says it is gone', async () => {
  let now = TWO_LAYOUTS('Détails', 'Autres');
  const page = await openEditor(WB_CARD, now, () => now, { 'sftl:workbenchRemove': { ok: true } });
  assert.deepEqual([...page.panel().querySelectorAll('.editor > .edit-lang')].map((e) => e.textContent), ['Page layout: Widget Layout', 'Page layout: Other Layout']);
  type(page, 'fr', 'Détails du widget', 0);
  button(page, 'Remove', row(page, 'fr', 1)).click();
  await page.advance(200);
  assert.deepEqual(page.sentOf('sftl:workbenchRemove'), [{ type: 'sftl:workbenchRemove', goto: WB_CARD.goto, lang: 'fr', layout: 'Other Layout' }]);
  assert.match(status(page, 'fr', 1).textContent, /^Salesforce clears a Workbench translation only on its Translate page\. To remove the French translation:/);
  assert.equal(status(page, 'fr', 1).querySelectorAll('li').length, 3);

  await comeBack(page);
  assert.match(status(page, 'fr', 1).textContent, /^Salesforce still has "Autres" for French\. To remove it:/);
  now = TWO_LAYOUTS('Détails', null);
  button(page, 'Check again').click();
  await page.advance(200);
  assert.deepEqual(page.writes().at(-1), { type: 'sftl:workbenchEdit', op: 'reread', target: TARGET, language: 'fr' });
  assert.match(status(page, 'fr', 1).textContent, /^Removed\. Salesforce has no French translation now\./);
  assert.equal(box(page, 'fr', 0).value, 'Détails du widget', 'text typed in another row stays');
  const asked = page.writes().length;
  await comeBack(page);
  assert.equal(page.writes().length, asked, 'done: not read again');
  page.close();
});

test('Remove: the page did not open, or the read after it failed: the row says why', async () => {
  let opens = { error: 'No Translate page for this translation.' };
  const page = await openEditor(WB_CARD, workbench({ fr: 'Couleur', de: null }), () => ({ error: 'Salesforce did not answer.' }), { 'sftl:workbenchRemove': () => opens });
  const remove = button(page, 'Remove', row(page, 'fr'));
  remove.click();
  assert.deepEqual([remove.textContent, remove.disabled], ['Opening…', true]);
  await page.advance(200);
  assert.deepEqual([status(page, 'fr').textContent, status(page, 'fr').classList.contains('error'), remove.textContent, remove.disabled], [opens.error, true, 'Remove', false]);
  await comeBack(page);
  assert.deepEqual(page.writes(), [], 'nothing to read again');

  opens = { ok: true };
  remove.click();
  await page.advance(200);
  await comeBack(page);
  assert.equal(status(page, 'fr').firstChild.textContent, 'Salesforce did not answer.');
  assert.ok(button(page, 'Check again', status(page, 'fr')));
  page.close();
});

// ---------- Switch my language ----------

const ME = { username: 'admin@demo.example', current: 'en_US', languages: ['en_US', 'fr', 'de'], before: null, blocked: null };
async function openLanguage(me, answer = () => NO_REPLY) {
  const page = await openPage({ replies: { 'sftl:myLanguage': (m) => (m.op === 'load' ? (typeof me === 'function' ? me() : me) : answer(m)) } });
  page.showPanel({ state: 'results', text: 'Paint Color', hints: {}, language: { user: 'en_US', orgDefault: 'en_US' }, results: [WB_CARD] });
  button(page, 'Switch my language').click();
  await page.advance(10);
  return page;
}
const pick = (page, code) => {
  const list = q(page, '.my-lang select');
  list.value = code;
  list.dispatchEvent(new page.window.Event('change'));
};

test('Switch my language: names the user, offers the other languages, saves the pick and reloads the page', async () => {
  const page = await openLanguage(ME, () => ({ language: 'fr' }));
  assert.equal(q(page, '.my-lang .editor .muted').textContent, 'admin@demo.example: English (United States)');
  assert.deepEqual([...q(page, '.my-lang select').options].map((o) => o.text), ['Pick a language', 'French (fr)', 'German (de)']);
  const go = button(page, 'Switch');
  assert.equal(go.disabled, true);
  pick(page, 'fr');
  go.click();
  await page.advance(10);
  assert.deepEqual(page.sentOf('sftl:myLanguage').at(-1), { type: 'sftl:myLanguage', username: ME.username, op: 'switch', language: 'fr' });
  assert.deepEqual(page.went, ['reload']);
  page.close();
});

test('Switch my language failed: the reason shows, the page is not reloaded, and the button works again', async () => {
  const page = await openLanguage(ME, () => ({ error: 'You are signed in as another user now.' }));
  pick(page, 'fr');
  button(page, 'Switch').click();
  await page.advance(200);
  assert.equal(q(page, '.my-lang .error').textContent, 'You are signed in as another user now.');
  assert.deepEqual([page.went, button(page, 'Switch').disabled, q(page, '.my-lang select').disabled], [[], false, false]);
  page.close();
});

test('Switch back is offered after a switch; a user who cannot save gets the reason; a read that failed can be tried again', async () => {
  const back = await openLanguage({ ...ME, current: 'fr', before: 'en_US' }, () => ({ language: 'en_US' }));
  button(back, 'Switch back to English (United States)').click();
  await back.advance(10);
  assert.deepEqual(back.sentOf('sftl:myLanguage').at(-1), { type: 'sftl:myLanguage', username: ME.username, op: 'back' });
  assert.deepEqual(back.went, ['reload']);
  back.close();

  const blocked = await openLanguage({ ...ME, blocked: 'Your admin can change it for you.' });
  assert.equal(q(blocked, '.my-lang .error').textContent, 'Your admin can change it for you.');
  assert.equal(q(blocked, '.my-lang select'), null);
  blocked.close();

  let me = { error: 'Salesforce did not return your user.' };
  const page = await openLanguage(() => me);
  assert.equal(q(page, '.my-lang .error').textContent, 'Salesforce did not return your user.');
  me = ME;
  button(page, 'Reload').click();
  await page.advance(10);
  assert.ok(q(page, '.my-lang select'));
  button(page, 'Close language switch').click();
  assert.equal(q(page, '.my-lang .editor'), null);
  page.close();
});

// ---------- Report a problem ----------

/** clipboard: what navigator.clipboard.writeText does; copyCommand: what document.execCommand('copy') does. */
async function openProblem(clipboard, payload = {}, copyCommand = null) {
  const page = await openPage({
    url: 'https://test.lightning.force.com/lightning/r/Widget__c/a00000000000001/view?secret=1',
    replies: { 'sftl:getLog': { text: 'the last log lines' } },
    before(window) {
      Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: clipboard } });
      window.document.execCommand = () => copyCommand(window.document);
    },
  });
  page.showPanel({ state: 'results', text: 'Paint Color', hints: { tags: ['span', 'records-record-layout-item'] }, language: { user: 'fr', orgDefault: 'en_US' }, contextObjects: ['Widget__c'], results: [WB_CARD], warnings: ['Flows not read.'], ...payload });
  button(page, 'Report a problem').click();
  await page.advance(200);
  return page;
}

test('Report a problem copies the lookup, its results and the last log lines, and says where to paste them', async () => {
  const copied = [];
  const page = await openProblem(async (text) => void copied.push(text));
  for (const line of [
    'Looked up: "Paint Color"', 'Page: test.lightning.force.com/lightning/r/Widget__c/a00000000000001/view', 'Translate into: fr · viewing fr · org default en_US', 'Objects searched: Widget__c',
    'Clicked element: records-record-layout-item', '  1. confirmed | Translation Workbench | Field label: Paint Color', 'Warning: Flows not read.', 'the last log lines',
  ]) assert.ok(copied[0].split('\n').includes(line), line);
  assert.doesNotMatch(copied[0], /secret/);
  assert.match(q(page, '.report-note').textContent, /^Report copied\. Paste it/);
  assert.deepEqual(page.went, []);
  page.close();
});

test('Report a problem from an error names the error; a refused clipboard uses the old way to copy, and says when that failed too', async () => {
  const refused = async () => {
    throw new Error('not allowed');
  };
  for (const [works, note] of [[true, /^Report copied\./], [false, /^Could not copy the report\. Open Test log → Copy all/]]) {
    const copied = [];
    const page = await openProblem(refused, { state: 'error', message: 'Your session has ended.' }, (document) => {
      copied.push(document.querySelector('body > textarea').value);
      return works;
    });
    button(page, 'Report a problem').click();
    await page.advance(200);
    assert.match(copied[0], /\nError shown: Your session has ended\.\n/);
    assert.match(q(page, '.report-note').textContent, note);
    assert.equal(page.document.querySelector('body > textarea'), null);
    assert.equal(page.panel().querySelectorAll('.report-note').length, 1);
    page.close();
  }
});
