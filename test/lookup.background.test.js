// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The service worker's main lookup path (issue #120): the right-click menu and the shortcut run findTranslation →
// lookup, and the panel gets the answer. Then the messages no other test sends. background.js is loaded with a fake
// chrome and a fake org.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { addEntry, getEntries } from '../src/logStore.js';
import { forgetOrgCaches } from '../src/sfApi.js';

const PAGE = 'https://demo.my.salesforce.com/lightning/r/Demo_Gadget__c/a00000000000001AAA/view';
const NO_SESSION_PAGE = 'https://nosid.my.salesforce.com/lightning/page/home';
const LABEL_ID = '101000000000001AAA';
const messages = [];
const clicked = [];
const local = {};
const session = {};
const area = (data) => ({
  get: async (k) => Object.fromEntries((k == null ? Object.keys(data) : [k].flat()).filter((x) => x in data).map((x) => [x, data[x]])),
  set: async (o) => void Object.assign(data, o),
  remove: async (k) => void [k].flat().forEach((x) => delete data[x]),
});
const event = (list = []) => ({ addListener: (fn) => list.push(fn) });

// What the fake tab did: the messages sent to it (with their frame), the scripts run in it, the tabs opened.
let sent = [];
let asked = [];
let opened = [];
let ran = [];
let target = {};
let runScript = async () => [];

before(async () => {
  globalThis.self ??= { addEventListener: () => {} };
  globalThis.chrome = {
    runtime: { onMessage: event(messages), onInstalled: event(), onStartup: event(), getURL: (p) => `chrome-extension://test/${p}`, getManifest: () => ({ version: '9.8.7' }) },
    storage: { local: area(local), session: area(session) },
    cookies: {
      get: async ({ url, name }) => (name === 'sid' && new URL(url).hostname === 'demo.my.salesforce.com' ? { value: '00D000000000001!s' } : null),
      getAll: async () => [],
    },
    alarms: { onAlarm: event(), get: async () => null, create: () => {}, clear: async () => {} },
    contextMenus: { onClicked: event(clicked), removeAll: () => {}, create: () => {} },
    tabs: {
      onRemoved: event(),
      get: async (id) => ({ id, title: 'Demo page' }),
      create: async (o) => (opened.push(o), { id: 99 }),
      query: async () => [],
      sendMessage: async (tabId, msg, options) => {
        const to = { tabId, frameId: options.frameId };
        if (msg.type !== 'sftl:getTarget') return void sent.push({ ...to, ...msg });
        asked.push(to);
        return target;
      },
    },
    scripting: { executeScript: (o) => (ran.push(o), runScript(o)) },
    permissions: { onAdded: event(), onRemoved: event(), contains: async () => false },
  };
  globalThis.fetch = async () => {
    throw new Error('no dev server');
  };
  await import('../src/background.js');
});

beforeEach(() => {
  sent = [];
  asked = [];
  opened = [];
  ran = [];
  target = {};
  runScript = async () => [];
});

const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
/** A fake org with one custom label, "Gadget Title", translated into German. Returns the URLs fetched. */
function org() {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(String(u));
    urls.push(url);
    if (url.endsWith('/services/oauth2/userinfo')) return json({ language: 'en_US' });
    if (/FROM ExternalStringLocalization\b/.test(url)) return json({ done: true, records: [{ Id: '9QS000000000001AAA', ExternalStringId: LABEL_ID, Language: 'de', Value: 'Gerätetitel' }] });
    if (/FROM ExternalString\b/.test(url)) return json({ done: true, records: [{ Id: LABEL_ID, Name: 'Gadget_Title', MasterLabel: 'Gadget Title', NamespacePrefix: null, Value: 'Gadget Title', Language: 'en_US' }] });
    if (/\/query\/\?q=/.test(url)) return json({ done: true, records: /FROM Organization\b/.test(url) ? [{ LanguageLocaleKey: 'en_US', NamespacePrefix: null }] : [] });
    if (/\/sobjects$/.test(url)) return json({ sobjects: [{ name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', custom: true, keyPrefix: 'a00' }] });
    if (/\/sobjects\/Demo_Gadget__c\/describe$/.test(url)) return json({ name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', fields: [], childRelationships: [], recordTypeInfos: [] });
    throw new Error(`unexpected fetch ${url}`);
  };
  return urls;
}
/** No request is expected; each one made is listed. */
function noOrg() {
  const urls = [];
  globalThis.fetch = async (u) => {
    urls.push(String(u));
    throw new Error(`unexpected fetch ${u}`);
  };
  return urls;
}

/** Waits until `done()` is true: the lookup is not awaited by the listener that starts it. */
async function until(done, what) {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(done(), `timed out waiting for ${what}`);
}
/** The panels shown, once one in `state` is there. */
async function panel(state) {
  await until(() => sent.some((m) => m.payload?.state === state), `a ${state} panel`);
  return sent.filter((m) => m.type === 'sftl:showPanel').map((m) => m.payload);
}
const rightClick = (info = {}, url = PAGE) => {
  for (const fn of clicked) fn({ menuItemId: 'sftl-element', frameId: 0, ...info }, { id: 7, url });
};
/** Sends `msg` from `sender`. Returns { handled, response }: handled = listeners that will answer later. */
function send(msg, sender = { tab: { id: 7, url: PAGE, index: 2, windowId: 4 }, frameId: 0, url: PAGE }) {
  let reply;
  let answered = false;
  const response = new Promise((resolve) => (reply = (r) => ((answered = true), resolve(r))));
  const handled = messages.map((fn) => fn(msg, sender, reply)).filter((r) => r === true).length;
  return { handled, response, answered: () => answered };
}
/** The log entries `where`, after the log's write queue is done, with their details read back. */
async function logged(where) {
  await addEntry({ level: 'info', where: 'test', message: 'flush' });
  return (await getEntries()).filter((e) => e.where === where).map((e) => ({ ...e, details: e.details && JSON.parse(e.details) }));
}
const clearLog = async () => {
  await addEntry({ level: 'info', where: 'test', message: 'flush' });
  delete local['sftl:log'];
};

// ---------- findTranslation ----------

test('no text under the right-click: the panel says so and nothing is read', async () => {
  await clearLog();
  const urls = noOrg();
  target = { text: '   ' };
  rightClick();
  const panels = await panel('error');
  assert.deepEqual(panels, [{ state: 'error', text: '', message: 'No text found. Highlight a word or phrase and try again.' }]);
  assert.deepEqual(urls, []);
  const [entry] = await logged('lookup');
  assert.deepEqual([entry.level, entry.message, entry.page], ['warn', 'No text found under the right-click', 'demo.my.salesforce.com/lightning/r/Demo_Gadget__c/a00000000000001AAA/view']);
});

test('the right-click menu sends the results to the tab\'s panel', async () => {
  await clearLog();
  org();
  target = { hints: { selectionNames: [] } };
  rightClick({ frameId: 5, selectionText: '  Gadget Title ' });
  const panels = await panel('results');
  assert.deepEqual(panels.map((p) => [p.state, p.text]), [['loading', 'Gadget Title'], ['results', 'Gadget Title']]);
  assert.deepEqual(asked, [{ tabId: 7, frameId: 5 }], 'the clicked frame is asked for its target');
  assert.deepEqual(sent.map((m) => [m.tabId, m.frameId]), [[7, 0], [7, 0]], 'the panel is in the top frame');
  const result = panels[1];
  const card = result.results.find((r) => r.title.includes('Gadget_Title'));
  assert.ok(card, `no card for the label: ${result.results.map((r) => r.title)}`);
  assert.equal(card.confidence, 'exact');
  assert.deepEqual(result.contextObjects, ['Demo_Gadget__c']);
  assert.deepEqual(result.language, { user: 'en_US', orgDefault: 'en_US', access: null }, 'this org does not say what the user may do: not known (issue #181)');
  const [entry] = await logged('lookup');
  assert.equal(entry.level, 'info');
  assert.match(entry.message, /^"Gadget Title": \d+ result\(s\)$/);
});

test('#25: the lookup reads the Decision Explainer templates only when nothing was confirmed', async () => {
  const lookUp = async (text, hints) => {
    forgetOrgCaches('demo.my.salesforce.com');
    const urls = org();
    sent = [];
    target = { hints };
    rightClick({ selectionText: text });
    const [, result] = await panel('results');
    return { result, read: urls.some((u) => /FROM ExplainabilityMsgTemplate\b/.test(u)) };
  };
  const confirmed = await lookUp('Edit', { selectionNames: ['sfdc:StandardButton.Demo_Gadget__c.Edit'] });
  assert.ok(confirmed.result.results.some((r) => r.confidence === 'confirmed'));
  assert.equal(confirmed.read, false);
  const unconfirmed = await lookUp('zzqx nothing here', { selectionNames: [] });
  assert.ok(!unconfirmed.result.results.some((r) => r.confidence === 'confirmed'));
  assert.equal(unconfirmed.read, true);
});

test('the shortcut runs the same lookup, with the target\'s own text', async () => {
  org();
  target = { text: 'Gadget Title' };
  send({ type: 'sftl:shortcut' });
  const panels = await panel('results');
  assert.deepEqual(panels.map((p) => [p.state, p.focus]), [['loading', true], ['results', undefined]], 'the panel takes the focus (issue #136)');
  assert.ok(panels[1].results.some((r) => r.title.includes('Gadget_Title')));
});

test('another menu item, or a click outside a tab, does nothing', async () => {
  const urls = noOrg();
  for (const fn of clicked) {
    fn({ menuItemId: 'someone-elses', selectionText: 'Gadget' }, { id: 7, url: PAGE });
    fn({ menuItemId: 'sftl-element', selectionText: 'Gadget' }, undefined);
  }
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([asked, sent, urls], [[], [], []]);
});

test('a lookup that fails puts the error in the panel, with the text and hints, and logs it', async () => {
  await clearLog();
  noOrg();
  target = { hints: { tags: ['span'] } };
  rightClick({ selectionText: 'Gadget' }, NO_SESSION_PAGE);
  const panels = await panel('error');
  assert.deepEqual(panels.map((p) => p.state), ['loading', 'error']);
  assert.equal(panels[1].text, 'Gadget');
  assert.deepEqual(panels[1].hints, { tags: ['span'] });
  assert.match(panels[1].message, /^Sign in to the org in this Chrome first: open https:\/\/nosid\.my\.salesforce\.com/);
  const [entry] = await logged('lookup');
  assert.deepEqual([entry.level, entry.message], ['error', panels[1].message]);
  assert.deepEqual(entry.details, { text: 'Gadget', hints: { tags: ['span'] } });
});

// ---------- gridRowIndex: the injected function reads the Translate page's Ext JS grid ----------

const ROW_ID = '00O000000000002AAA';
/** Runs the injected function as the page would, on a page whose grid holds `ids` (null: no grid on the page). */
function gridPage(ids) {
  runScript = async ({ func, args }) => {
    const body = {};
    const grid = { getView: () => ({ mainBody: { dom: body } }), getStore: () => ({ getRange: () => ids.map((id) => ({ data: { id } })) }) };
    const old = { getView: () => ({ mainBody: { dom: {} } }), getStore: () => ({ getRange: () => [] }) };
    const components = ids ? [old, grid] : [old];
    globalThis.window = { Ext: { ComponentMgr: { all: { each: (fn) => components.forEach(fn) } } } };
    globalThis.document = { contains: (el) => el === body };
    try {
      return [{ result: func(...args) }];
    } finally {
      delete globalThis.window;
      delete globalThis.document;
    }
  };
}

test('gridRowIndex: the row of the record Id in the grid on the page, read in the sender\'s frame', async () => {
  gridPage(['00O000000000001AAA', ROW_ID]);
  const { response } = send({ type: 'sftl:gridRowIndex', rowId: ROW_ID }, { tab: { id: 7, url: PAGE }, frameId: 3 });
  assert.deepEqual(await response, { index: 1, count: 2 });
  assert.deepEqual([ran[0].target, ran[0].world, ran[0].args], [{ tabId: 7, frameIds: [3] }, 'MAIN', [ROW_ID.slice(0, 15)]]);
});

test('gridRowIndex: no grid, no record Ids, or a script that cannot run gives no index', async () => {
  const ask = () => send({ type: 'sftl:gridRowIndex', rowId: ROW_ID }).response;
  gridPage(null);
  assert.deepEqual(await ask(), { index: null });
  gridPage(['ext-record-1', 'ext-record-2']);
  assert.deepEqual(await ask(), { index: null });
  runScript = async () => Promise.reject(new Error('Frame is gone'));
  assert.deepEqual(await ask(), { index: null });
});

test('gridRowIndex: a text that is no record Id runs nothing', () => {
  assert.equal(send({ type: 'sftl:gridRowIndex', rowId: "x'); alert(1" }).handled, 0);
  assert.deepEqual(ran, []);
});

// ---------- workbenchRemove, translationsTab ----------

test('workbenchRemove: the Translate page opens next to the tab, with the remove steps kept for it', async () => {
  const goto = { page: 'workbench', component: 'CustomFieldDefinition', componentLabel: 'Custom Field', object: 'Demo_Gadget__c', aspect: 'master', rows: ['Coat Color'] };
  const { response } = send({ type: 'sftl:workbenchRemove', goto, lang: 'fr' });
  assert.equal((await response).ok, true);
  assert.equal(new URL(opened[0].url).origin, 'https://demo.my.salesforce.com');
  assert.deepEqual([opened[0].index, opened[0].openerTabId], [3, 7]);
  const kept = session['pending:99'];
  assert.deepEqual([kept.page, kept.lang, kept.remove, kept.object], ['workbench', 'fr', true, 'Demo_Gadget__c']);
  delete session['pending:99'];
});

test('workbenchRemove: a text with no Translate page is an error, and opens nothing', async () => {
  await clearLog();
  const { response } = send({ type: 'sftl:workbenchRemove', goto: { page: 'label', labelId: LABEL_ID }, lang: 'fr' });
  assert.deepEqual(await response, { error: 'No Translate page for this translation.' });
  assert.deepEqual(opened, []);
  const [entry] = await logged('workbench-remove');
  assert.deepEqual([entry.level, entry.details.lang], ['error', 'fr']);
});

test('translationsTab: the identifiers of the record page\'s Translations tab, or the error', async () => {
  const tab = (identifier, title) => ({ componentInstance: { componentName: 'flexipage:tab', identifier, componentInstanceProperties: [{ name: 'title', value: title }] } });
  globalThis.fetch = async (u) =>
    /FROM FlexiPage\b/.test(decodeURIComponent(String(u)))
      ? json({ done: true, records: [{ DeveloperName: 'Demo_Record_Page', Metadata: { flexiPageRegions: [{ itemInstances: [tab('flexipage_tab', 'Standard.Tab.detail'), tab('flexipage_tab2', 'Standard.Tab.translations')] }] } }] })
      : Promise.reject(new Error(`unexpected fetch ${u}`));
  const msg = { type: 'sftl:translationsTab', flexipage: 'forcegenerated-flexipage_Demo_Record_Page_demo_gadget__c__view_js', object: 'Demo_Gadget__c' };
  assert.deepEqual(await send(msg).response, { ids: ['flexipage_tab2'] });
  const failed = await send(msg, { tab: { id: 7, url: NO_SESSION_PAGE } }).response;
  assert.match(failed.error, /^Sign in to the org in this Chrome first/);
});

// ---------- the test log ----------

test('log: an entry from the page is kept, with the page it came from', async () => {
  await clearLog();
  send({ type: 'sftl:log', level: 'warn', message: 'No row', details: { rows: 0 }, stack: 'Error: No row' });
  send({ type: 'sftl:log', level: 'info', where: 'autofill', message: 'Filled' }, { tab: { id: 7, url: PAGE } });
  const [page] = await logged('page');
  assert.deepEqual([page.level, page.message, page.details, page.stack], ['warn', 'No row', { rows: 0 }, 'Error: No row']);
  assert.equal(page.page, 'demo.my.salesforce.com/lightning/r/Demo_Gadget__c/a00000000000001AAA/view');
  const [filled] = await logged('autofill');
  assert.equal(filled.page, page.page, 'no sender address: the tab\'s own');
});

test('getLog: the newest entries as text, 15 unless a limit is named', async () => {
  await clearLog();
  for (let i = 1; i <= 20; i++) await addEntry({ level: 'info', where: 'page', message: `entry ${i}.` });
  const all = (await send({ type: 'sftl:getLog' }).response).text;
  assert.match(all, /^SF Translation Locator log v9\.8\.7 \(15 entries\)\n/);
  assert.ok(!all.includes('entry 5.') && all.includes('entry 6.') && all.includes('entry 20.'));
  const two = (await send({ type: 'sftl:getLog', limit: 2 }).response).text;
  assert.match(two, /\(2 entries\)/);
  assert.ok(!two.includes('entry 18.') && two.includes('entry 19.'));
});

test('openLog: the log page opens next to the tab, in its window', () => {
  const log = send({ type: 'sftl:openLog' });
  assert.ok(log.answered(), 'the panel waits for an answer and shows an error without one');
  assert.deepEqual(opened, [{ url: 'chrome-extension://test/src/log.html', windowId: 4, index: 3 }]);
});

test('openReport: the report of the tab\'s own org opens; a page of no org opens nothing', async () => {
  const report = send({ type: 'sftl:openReport' });
  assert.deepEqual(await report.response, { ok: true });
  assert.deepEqual(opened, [{ url: `chrome-extension://test/src/report.html?org=${encodeURIComponent('https://demo.my.salesforce.com')}`, windowId: 4, index: 3 }]);
  const other = send({ type: 'sftl:openReport' }, { tab: { id: 7, url: 'https://www.example.com/' } });
  assert.deepEqual(await other.response, { ok: false });
  assert.equal(opened.length, 1);
});

// ---------- the pending auto-fill ----------

test('pending: the tab\'s own auto-fill, for 30 minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000_000 });
  const ask = () => send({ type: 'sftl:pending' }).response;
  assert.equal(await ask(), null, 'none kept');
  session['pending:7'] = { page: 'labelNew', lang: 'fr', created: Date.now() - 29 * 60 * 1000 };
  session['pending:8'] = { page: 'labelEdit', lang: 'de', created: Date.now() };
  assert.deepEqual(await ask(), session['pending:7']);
  session['pending:7'].created = Date.now() - 30 * 60 * 1000;
  assert.equal(await ask(), null, 'too old');
  delete session['pending:7'];
  delete session['pending:8'];
});

test('pendingUpdate: a patch is merged into the tab\'s auto-fill, and done removes it', async () => {
  session['pending:7'] = { page: 'renameHome', lang: 'fr', created: 1 };
  session['pending:8'] = { page: 'labelEdit', created: 2 };
  assert.deepEqual(await send({ type: 'sftl:pendingUpdate', patch: { page: 'renameStage' } }).response, { ok: true });
  assert.deepEqual(session['pending:7'], { page: 'renameStage', lang: 'fr', created: 1 });
  assert.deepEqual(await send({ type: 'sftl:pendingUpdate', done: true }).response, { ok: true });
  assert.ok(!('pending:7' in session));
  assert.deepEqual(session['pending:8'], { page: 'labelEdit', created: 2 }, 'another tab keeps its own');
  delete session['pending:8'];
});

// ---------- checkPage: what was not read (issue #188) ----------

test('checkPage: a read that failed is named in the result, in the panel and in the kept list', async () => {
  await clearLog();
  org();
  const read = globalThis.fetch;
  globalThis.fetch = async (u) => {
    if (/FROM ExternalStringLocalization\b/.test(decodeURIComponent(String(u)))) return { ok: false, status: 500, json: async () => [{ message: 'boom', errorCode: 'UNKNOWN_EXCEPTION' }], text: async () => '[{"message":"boom","errorCode":"UNKNOWN_EXCEPTION"}]' };
    return read(u);
  };
  runScript = async () => [{ frameId: 0, result: { url: PAGE, texts: [{ text: 'Gadget Title', kind: 'label' }, { text: 'Gadgets (3)', kind: 'header' }, { text: 'Gadgets', kind: 'tab' }] } }];
  await send({ type: 'sftl:checkPage', fresh: true }).response;
  await until(() => sent.some((m) => m.payload?.phase === 'done' || m.payload?.phase === 'error'), 'the check to end');
  const done = sent.at(-1).payload;
  assert.equal(done.phase, 'done');
  assert.equal(new Set(done.warnings).size, done.warnings.length, 'the same warning of every lookup shows once');
  assert.match(done.warnings[0], /^Custom label translations not searched: /);
  // "Gadgets (3)" and "Gadgets" are one text: the count is a list's.
  assert.deepEqual([done.rows.map((r) => r.text).sort(), done.total], [['Gadget Title', 'Gadgets (3)'], 2]);
  const kept = session[`check:${done.checkId}`];
  assert.deepEqual(kept.warnings, done.warnings);
  const entry = (await logged('check-page')).at(-1);
  assert.deepEqual([entry.level, entry.details.warnings, entry.details.duplicates], ['warn', done.warnings, 1]);
});

// ---------- Refresh org data keeps the frame's address (issue #185) ----------

test('Refresh org data searches the same objects as the first lookup made inside a frame', async () => {
  const HOME = 'https://demo.my.salesforce.com/lightning/page/home';
  const FRAME = 'https://demo.my.salesforce.com/lightning/r/Demo_Gadget__c/a00000000000001AAA/view';
  org();
  target = { text: 'Gadget Title', hints: {}, url: null };
  for (const fn of clicked) fn({ menuItemId: 'sftl-element', frameId: 3, frameUrl: FRAME }, { id: 7, url: HOME });
  const first = (await panel('results')).at(-1);
  assert.deepEqual([first.contextObjects, first.urls], [['Demo_Gadget__c'], [FRAME]], 'the frame names the object, and the panel gets its address');
  // From the results panel: content.js sends the addresses back.
  const tab = { tab: { id: 7, url: HOME, index: 2, windowId: 4 }, frameId: 0, url: HOME };
  sent = [];
  const urls = org();
  await send({ type: 'sftl:refresh', text: 'Gadget Title', hints: {}, urls: first.urls }, tab).response;
  const again = (await panel('results')).at(-1);
  assert.deepEqual([again.contextObjects, again.urls], [['Demo_Gadget__c'], [FRAME]]);
  assert.ok(urls.some((u) => /\/sobjects\/Demo_Gadget__c\/describe$/.test(u)), 'the object is read again');
  // Without them (as before the fix) the home page names no object.
  sent = [];
  await send({ type: 'sftl:refresh', text: 'Gadget Title', hints: {} }, tab).response;
  assert.deepEqual((await panel('results')).at(-1).contextObjects, []);
  // From the error panel: a failed lookup keeps the addresses too, and only https addresses are taken.
  sent = [];
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '[{"message":"Session expired or invalid","errorCode":"INVALID_SESSION_ID"}]' });
  await send({ type: 'sftl:refresh', text: 'Gadget Title', hints: {}, urls: [FRAME, 'javascript:alert(1)', 7] }, tab).response;
  assert.deepEqual((await panel('error')).at(-1).urls, [FRAME]);
});

// ---------- an ended session with org data loaded (issue #190) ----------

test('a lookup made after the session ended, with org data already loaded, says the session ended', async () => {
  org();
  target = { text: 'Gadget Title', hints: {} };
  rightClick();
  assert.equal((await panel('results')).at(-1).results[0].key, `label:${LABEL_ID}`, 'the org data is loaded');
  // Signed out: Salesforce answers every read with 401. The org data read before is still kept.
  sent = [];
  const urls = [];
  globalThis.fetch = async (u) => (urls.push(String(u)), { ok: false, status: 401, text: async () => '[{"message":"Session expired or invalid","errorCode":"INVALID_SESSION_ID"}]' });
  target = { text: 'Gadget', hints: {} };
  rightClick();
  const shown = (await panel('error')).at(-1);
  assert.equal(shown.message, 'Session expired or API access is off for your user (needs "API Enabled"). Sign in to Salesforce again and retry.');
  assert.ok(!sent.some((m) => m.payload?.state === 'results'), 'no similar texts are shown as the answer');
  assert.ok(urls.length > 0, 'a read was tried');
});

// ---------- a short translation with a number (issue #189) ----------

test('looking up "FY (2024)" searches the label translations for the text with its number', async () => {
  const urls = org();
  const read = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(String(u));
    if (/FROM ExternalStringLocalization WHERE Value LIKE '%FY_\(2024\)%'/.test(url)) return urls.push(url), json({ done: true, records: [{ Id: '9QS000000000002AAA', ExternalStringId: LABEL_ID, Language: 'en_US', Value: 'FY (2024)' }] });
    return read(u);
  };
  target = { text: 'FY (2024)', hints: {} };
  rightClick();
  const shown = (await panel('results')).at(-1);
  assert.ok(urls.some((u) => /WHERE Value = 'FY'$/.test(u)) && urls.some((u) => /Value LIKE '%FY_\(2024\)%'$/.test(u)), 'both the short text and the text with its number are searched');
  assert.deepEqual(shown.results.filter((r) => r.confidence === 'exact').map((r) => r.key), [`label:${LABEL_ID}`]);
  // A list count is still dropped: "Gadgets (3)" finds the object Gadget by its plural name.
  sent = [];
  target = { text: 'Gadgets (3)', hints: {} };
  rightClick();
  assert.equal((await panel('results')).at(-1).results[0].key, 'object:Demo_Gadget__c');
});

// ---------- checkPageCancel ----------

test('checkPageCancel: the running check stops, and shows what it has as stopped', async () => {
  const urls = org();
  let finish;
  runScript = () => new Promise((r) => (finish = () => r([{ frameId: 0, result: { url: PAGE, texts: [{ text: 'Gadget Title' }] } }])));
  assert.deepEqual(await send({ type: 'sftl:checkPageCancel' }).response, { ok: false }, 'no check runs');
  await send({ type: 'sftl:checkPage' }).response;
  await until(() => finish, 'the page\'s texts to be asked for');
  assert.deepEqual(await send({ type: 'sftl:checkPageCancel' }).response, { ok: true });
  finish();
  await until(() => sent.some((m) => m.payload?.phase === 'done'), 'the check to end');
  const done = sent.at(-1).payload;
  assert.deepEqual([done.cancelled, done.rows, done.total], [true, [], 1]);
  assert.ok(!urls.some((u) => /ExternalString/.test(u)), 'no text is looked up after Cancel');
  assert.deepEqual(await send({ type: 'sftl:checkPageCancel' }).response, { ok: false }, 'the check is gone');
});
