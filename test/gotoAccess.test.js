// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Who can open the screen "Go to translation" goes to (issue #181).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../src/panelText.js';
import '../src/gotoAccess.js';
import { loadUserAccess } from '../src/sfApi.js';

const { gotoBlock, linkBlock, canTranslate, requestText, refusedText } = globalThis.sftlGotoAccess;
// The dev org's French translator, as Salesforce answered for it.
const FRENCH = { viewSetup: true, customize: false, manage: false, languages: { fr: true, de: false, en_US: false } };
const ADMIN = { viewSetup: true, customize: true, manage: true, languages: { fr: true, de: true, en_US: true } };
const LABEL = { page: 'label', labelId: '101', masterLanguage: 'en_US' };
const PAGES = [{ page: 'rename' }, { page: 'workbench' }, LABEL];
const block = (goto, lang, access) => gotoBlock(goto, lang, 'en_US', access);

test('a French translator: every screen is open in French, none in German', () => {
  for (const g of PAGES) {
    assert.equal(block(g, 'fr', FRENCH), null, g.page);
    const b = block(g, 'de', FRENCH);
    assert.equal(b.kind, 'language', g.page);
    assert.match(b.text, /German.*Ask your Salesforce admin for translator access for German, or the .+ permission\.$/, g.page);
  }
  assert.match(block({ page: 'rename' }, 'de', FRENCH).text, /Customize Application/);
  assert.match(block({ page: 'workbench' }, 'de', FRENCH).text, /Manage Translation/);
  assert.deepEqual(canTranslate(FRENCH), ['French']);
});

test('an admin, Manage Translation or Customize Application: nothing is blocked in any language', () => {
  for (const access of [ADMIN, { ...FRENCH, manage: true }, { ...FRENCH, customize: true }]) {
    for (const g of [...PAGES, { page: 'override' }]) for (const l of ['fr', 'de', 'en_US', 'es', '']) assert.equal(block(g, l, access), null, `${g.page} ${l}`);
  }
});

test("not known: the button stays (nothing read, no Workbench languages, a language Salesforce does not list)", () => {
  for (const g of PAGES) {
    assert.equal(block(g, 'de', null), null);
    assert.equal(block(g, 'de', undefined), null);
    assert.equal(block(g, 'de', { ...FRENCH, languages: null }), null);
    assert.equal(block(g, 'cs', FRENCH), null);
    assert.equal(block(g, 'de', { ...FRENCH, customize: undefined }), null);
  }
  // Override, bots and record data are decided by something else.
  for (const page of ['override', 'botTranslations', 'dataTranslation']) assert.equal(block({ page }, 'de', FRENCH), null, page);
  assert.equal(block(null, 'de', FRENCH), null);
});

test('the original language: a label needs Customize Application, and so does Rename Tabs', () => {
  assert.equal(block(LABEL, 'en_US', FRENCH).kind, 'master');
  assert.match(block(LABEL, 'en_US', FRENCH).text, /Customize Application/);
  assert.equal(block({ page: 'rename' }, 'en_US', FRENCH).need, 'the Customize Application permission');
  assert.equal(block({ page: 'rename' }, '', FRENCH).text, block({ page: 'rename' }, 'en_US', FRENCH).text, 'no language picked opens the org default');
});

test('no language picked: blocked only when the user translates none', () => {
  assert.equal(block({ page: 'workbench' }, '', FRENCH), null);
  assert.match(block({ page: 'workbench' }, '', { ...FRENCH, languages: { fr: false, de: false } }).text, /any language/);
});

test('no View Setup: every Setup screen and Setup link is blocked, record pages are not', () => {
  const none = { ...FRENCH, viewSetup: false };
  for (const g of [...PAGES, { page: 'override' }]) assert.equal(block(g, 'fr', none).kind, 'setup', g.page);
  assert.equal(block({ page: 'dataTranslation' }, 'fr', none), null);
  assert.equal(linkBlock('/lightning/setup/Flows/home', none).kind, 'setup');
  assert.equal(linkBlock('/lightning/r/Account/001/view', none), null);
  assert.equal(linkBlock('/lightning/setup/Flows/home', FRENCH), null);
  assert.equal(linkBlock('/lightning/setup/Flows/home', null), null);
});

test('the request for the admin names the text, the place, the language and the access', () => {
  const t = requestText({ text: 'Accounts', where: 'Rename Tabs and Labels: Account' }, 'de', block({ page: 'rename' }, 'de', FRENCH));
  for (const part of ['Text: Accounts', 'Rename Tabs and Labels: Account', 'Language: German (de)', 'What I need: translator access for German, or the Customize Application permission.']) assert.ok(t.includes(part), part);
  assert.ok(!/undefined|null/.test(requestText({ text: null, where: 'x' }, '', block({ page: 'workbench' }, '', { ...FRENCH, languages: {} }))));
});

test('a refused page says who to ask, with Salesforce\'s own words when it has some', () => {
  assert.match(refusedText('renameStage', 'de', 'en_US', 'Insufficient Privileges'), /says: "Insufficient Privileges"\. Ask your Salesforce admin for translator access for German, or the Customize Application permission\.$/);
  assert.doesNotMatch(refusedText('renameHome', 'de'), /says|undefined/);
  assert.match(refusedText('workbench', 'de'), /Manage Translation/);
  assert.match(refusedText('workbench', 'de', 'en_US', 'Contact your administrator.'), /says: "Contact your administrator"\. Ask/, 'one period');
});

test('a refused page names no permission it did not check, and only Customize Application for the original language', () => {
  for (const page of ['override', 'botTranslations', 'dataTranslation']) assert.match(refusedText(page, 'fr', 'en_US', 'No'), /admin for access to this screen\.$/, page);
  assert.match(refusedText('renameStage', 'en_US', 'en_US'), /admin for the Customize Application permission\.$/);
});

let n = 0;
/** A fake org: `answers` by object name, a list of rows or an error code. Counts the calls. */
function org(answers) {
  const o = { session: { host: `access-${++n}.my.salesforce.com`, sid: 's' }, calls: 0 };
  globalThis.fetch = async (u) => {
    o.calls++;
    const a = answers[/FROM[+ ]|FROM%20/.test(u) && /UserPermissionAccess/.test(u) ? 'UserPermissionAccess' : 'Translation'];
    const bad = typeof a === 'string';
    const body = bad ? [{ errorCode: a, message: a }] : { done: true, totalSize: a.length, records: a };
    return { ok: !bad, status: bad ? 400 : 200, text: async () => JSON.stringify(body), json: async () => body };
  };
  return o;
}
const PERMS = [{ PermissionsViewSetup: true, PermissionsCustomizeApplication: false, PermissionsManageTranslation: false }];

test('loadUserAccess reads the permissions and the languages once, and again on refresh', async () => {
  const o = org({ UserPermissionAccess: PERMS, Translation: [{ Language: 'fr', CanManage: true }, { Language: 'de', CanManage: false }] });
  assert.deepEqual(await loadUserAccess(o.session), { viewSetup: true, customize: false, manage: false, languages: { fr: true, de: false } });
  await loadUserAccess(o.session);
  assert.equal(o.calls, 2);
  await loadUserAccess(o.session, { refresh: true });
  assert.equal(o.calls, 4);
  await loadUserAccess({ ...o.session, sid: 'another user' });
  assert.equal(o.calls, 6, 'another user of the same org is asked anew');
});

test('loadUserAccess: a refused read is "not known", never a no', async () => {
  const a = org({ UserPermissionAccess: 'INVALID_TYPE', Translation: [{ Language: 'de', CanManage: false }] });
  assert.equal(await loadUserAccess(a.session), null);
  const b = org({ UserPermissionAccess: PERMS, Translation: 'INVALID_TYPE' });
  assert.equal((await loadUserAccess(b.session)).languages, null);
});

test('gotoAccess.js is loaded after panelText.js and before content.js, in the manifest and for a tab opened earlier', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const text of [read('manifest.json'), /const CONTENT_FILES = .*/.exec(read('src/background.js'))[0]]) {
    const at = ['src/panelText.js', 'src/gotoAccess.js', 'src/content.js'].map((f) => text.indexOf(f));
    assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
  }
});
