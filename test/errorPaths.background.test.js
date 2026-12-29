// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The service worker's panel edit and language-switch messages (issue #80): background.js is loaded with a
// fake chrome, and each message is sent to its listeners as Chrome would.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import './helpers/noNamespace.js';
import { WORKBENCH_MESSAGES } from '../src/sfApi.js';
import { MESSAGES } from '../src/myLanguage.js';
import { addEntry, getEntries } from '../src/logStore.js';

const PAGE = 'https://demo.my.salesforce.com/lightning/r/Demo_Gadget__c/a00000000000001AAA/view';
const NO_SESSION_PAGE = 'https://nosid.my.salesforce.com/lightning/page/home';
const ME = '005000000000001AAA';
const listeners = [];
const local = {};
const area = (data) => ({
  get: async (k) => Object.fromEntries((k == null ? Object.keys(data) : Array.isArray(k) ? k : [k]).filter((x) => x in data).map((x) => [x, data[x]])),
  set: async (o) => void Object.assign(data, o),
  remove: async (k) => void (Array.isArray(k) ? k : [k]).forEach((x) => delete data[x]),
});
const event = (list = []) => ({ addListener: (fn) => list.push(fn) });

before(async () => {
  globalThis.self ??= { addEventListener: () => {} };
  globalThis.chrome = {
    runtime: { onMessage: event(listeners), onInstalled: event(), onStartup: event(), getURL: (p) => `chrome-extension://test/${p}`, getManifest: () => ({ version: '0.0.0' }) },
    storage: { local: area(local), session: area({}) },
    cookies: {
      get: async ({ url, name }) => (name === 'sid' && new URL(url).hostname === 'demo.my.salesforce.com' ? { value: '00D000000000001!s' } : null),
      getAll: async () => [],
    },
    alarms: { onAlarm: event(), get: async () => null, create: () => {}, clear: async () => {} },
    contextMenus: { onClicked: event(), removeAll: () => {}, create: () => {} },
    tabs: { onRemoved: event(), get: async (id) => ({ id, title: 'Demo page' }), create: async () => ({}), query: async () => [], sendMessage: async () => null },
    scripting: { executeScript: async () => {} },
    permissions: { onAdded: event(), onRemoved: event(), contains: async () => false },
  };
  globalThis.fetch = async () => {
    throw new Error('no dev server');
  };
  await import('../src/background.js');
});

/** Sends `msg` from a tab on `url` (null: from no tab). Returns { handled, response }: handled = a listener answers. */
function send(msg, url = PAGE) {
  const sender = url ? { tab: { id: 7, url } } : {};
  let reply;
  const response = new Promise((resolve) => (reply = resolve));
  const handled = listeners.map((fn) => fn(msg, sender, reply)).filter((r) => r === true).length;
  return { handled, response };
}
/** How many log entries there are, once the log's write queue is done. */
async function logLength() {
  await addEntry({ level: 'info', where: 'test', message: 'flush' });
  return (await getEntries()).length;
}
/** The log entries written after the first `from` (from logLength), with their details read back. */
async function logSince(from) {
  await logLength();
  return (await getEntries()).slice(from).filter((e) => e.where !== 'test').map((e) => ({ ...e, details: e.details && JSON.parse(e.details) }));
}
/** Every fetch fails the test unless `handler` answers it. Returns the URLs fetched. */
function org(handler = () => null) {
  const urls = [];
  globalThis.fetch = async (u, init = {}) => {
    urls.push(decodeURIComponent(String(u)));
    const r = await handler(decodeURIComponent(String(u)), init);
    if (!r) throw new Error(`unexpected fetch ${u}`);
    return r;
  };
  return urls;
}
const json = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? '' : JSON.stringify(body)), json: async () => body });

test('edit and language messages from no tab get no answer', async () => {
  for (const type of ['sftl:labelEdit', 'sftl:workbenchEdit', 'sftl:myLanguage']) assert.equal(send({ type, op: 'load' }, null).handled, 0, type);
});

test('each message is answered by one listener only', async () => {
  org(() => json(401, null));
  for (const type of ['sftl:labelEdit', 'sftl:workbenchEdit', 'sftl:myLanguage']) {
    const { handled, response } = send({ type, op: 'load' });
    assert.equal(handled, 1, type);
    await response;
  }
});

test('no Salesforce session in the tab: each panel editor answers with the error and logs it', async () => {
  const from = await logLength();
  const urls = org();
  for (const [type, where] of [['sftl:labelEdit', 'label-edit'], ['sftl:workbenchEdit', 'workbench-edit'], ['sftl:myLanguage', 'my-language']]) {
    const { response } = send({ type, op: 'load' }, NO_SESSION_PAGE);
    const res = await response;
    assert.match(res.error, /^Sign in to the org in this Chrome first: open https:\/\/nosid\.my\.salesforce\.com/, type);
    const entry = (await logSince(from)).find((e) => e.where === where);
    assert.equal(entry?.level, 'error', where);
    assert.match(entry.message, /^load failed: Sign in to the org in this Chrome first/, where);
  }
  assert.deepEqual(urls, [], 'nothing is read without a session');
});

test('an unknown operation is refused without any read or write', async () => {
  const urls = org();
  const cases = [
    [{ type: 'sftl:labelEdit', op: 'delete' }, 'Unknown label edit: delete'],
    [{ type: 'sftl:workbenchEdit', op: 'remove' }, 'Unknown Workbench edit: remove'],
    [{ type: 'sftl:myLanguage', op: 'reset' }, 'Unknown language change: reset'],
    [{ type: 'sftl:myLanguage', op: 'switch' }, 'Unknown language change: switch'],
  ];
  for (const [msg, error] of cases) assert.deepEqual(await send(msg).response, { error }, error);
  assert.deepEqual(urls, []);
});

test('label editor: a bad label Id comes back as an error and is logged with the label Id', async () => {
  const from = await logLength();
  org();
  assert.deepEqual(await send({ type: 'sftl:labelEdit', op: 'load', labelId: '../x' }).response, { error: 'Unexpected custom label Id.' });
  const entry = (await logSince(from)).find((e) => e.where === 'label-edit');
  assert.equal(entry.message, 'load failed: Unexpected custom label Id.');
  assert.equal(entry.details.labelId, '../x');
});

test('Workbench editor: a refused save answers in plain words and logs the target and error code', async () => {
  const from = await logLength();
  const target = { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Color__c' };
  org((u, init) => (init.method === 'POST' && /upsertMetadata/.test(init.body) ? { ok: false, status: 500, text: async () => '<faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>no</faultstring>' } : null));
  assert.deepEqual(await send({ type: 'sftl:workbenchEdit', op: 'save', target, language: 'fr', value: 'Couleur' }).response, { error: WORKBENCH_MESSAGES.noPermission });
  assert.deepEqual(await send({ type: 'sftl:workbenchEdit', op: 'save', target, language: 'fr', value: '  ' }).response, { error: WORKBENCH_MESSAGES.empty });
  const entries = (await logSince(from)).filter((e) => e.where === 'workbench-edit');
  assert.deepEqual(entries.map((e) => [e.level, e.message]), [
    ['error', `save failed: ${WORKBENCH_MESSAGES.noPermission}`],
    ['error', `save failed: ${WORKBENCH_MESSAGES.empty}`],
  ]);
  assert.equal(entries[0].details.code, 'INSUFFICIENT_ACCESS');
  assert.deepEqual(entries[0].details.target, target);
});

test('Workbench editor: a Rename Tabs name Salesforce needs more for answers with its code, for Go to translation (issue #32)', async () => {
  const target = { kind: 'renamedField', object: 'Account', renameKey: 'account_number' };
  org((u, init) => {
    if (init.method !== 'POST') return null;
    const xml = /upsertMetadata/.test(init.body)
      ? '<upsertMetadataResponse><result><errors><message>Gender is required for language GERMAN</message><statusCode>FIELD_INTEGRITY_EXCEPTION</statusCode></errors><success>false</success></result></upsertMetadataResponse>'
      : '<readMetadataResponse><result><records><fullName>Account-de</fullName></records></result></readMetadataResponse>';
    return { ok: true, status: 200, text: async () => xml };
  });
  assert.deepEqual(await send({ type: 'sftl:workbenchEdit', op: 'save', target, language: 'de', value: 'Kundennummer' }).response, { error: WORKBENCH_MESSAGES.renameFirst, code: 'RENAME_FIRST' });
});

test('language switch: a save on the session\'s own user is answered and logged; Switch back with nothing to go back to is an error', async () => {
  const from = await logLength();
  let language = 'en_US';
  org((u, init) => {
    if (init.method === 'PATCH') return (language = JSON.parse(init.body).LanguageLocaleKey), json(204, null);
    if (/userinfo$/.test(u)) return json(200, { user_id: ME, language });
    if (/describe$/.test(u)) return json(200, { fields: [{ name: 'LanguageLocaleKey', updateable: true, picklistValues: ['en_US', 'fr'].map((value) => ({ value, active: true })) }] });
    if (/sobjects\/User\//.test(u)) return json(200, { Username: 'me@example.com', LanguageLocaleKey: language });
    return null;
  });
  assert.deepEqual(await send({ type: 'sftl:myLanguage', op: 'switch', language: 'fr', username: 'me@example.com' }).response, { language: 'fr', changed: true });
  assert.deepEqual(await send({ type: 'sftl:myLanguage', op: 'back', username: 'me@example.com' }).response, { language: 'en_US', changed: true });
  assert.deepEqual(await send({ type: 'sftl:myLanguage', op: 'back', username: 'me@example.com' }).response, { error: MESSAGES.nothingToSwitchBack });
  assert.deepEqual(await send({ type: 'sftl:myLanguage', op: 'switch', language: 'fr', username: 'other@example.com' }).response, { error: MESSAGES.otherUser });
  const entries = (await logSince(from)).filter((e) => e.where === 'my-language');
  assert.deepEqual(entries.map((e) => [e.level, e.message]), [
    ['info', 'Your Salesforce language is now fr'],
    ['info', 'Your Salesforce language is now en_US'],
    ['error', `back failed: ${MESSAGES.nothingToSwitchBack}`],
    ['error', `switch failed: ${MESSAGES.otherUser}`],
  ]);
  assert.deepEqual(entries[0].details, { op: 'switch', changed: true });
});

test('Check this page from the toolbar popup (no sender tab) runs in the tab it names, in that page\'s panel', async () => {
  const sent = [];
  const { tabs, scripting } = globalThis.chrome;
  const before = [tabs.sendMessage, scripting.executeScript];
  tabs.sendMessage = async (tabId, msg) => void sent.push({ tabId, ...msg.payload });
  scripting.executeScript = async () => [{ frameId: 0, result: { url: NO_SESSION_PAGE, texts: [] } }];
  try {
    const { response } = send({ type: 'sftl:checkPage', tab: { id: 42, url: NO_SESSION_PAGE } }, null);
    assert.deepEqual(await response, { ok: true });
    for (let i = 0; i < 50 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(sent.map((p) => [p.tabId, p.state, p.phase]), [[42, 'pageCheck', 'collect'], [42, 'pageCheck', 'error']]);
    assert.match(sent[1].message, /^Sign in to the org in this Chrome first: open https:\/\/nosid\.my\.salesforce\.com/);
  } finally {
    [tabs.sendMessage, scripting.executeScript] = before;
  }
});

test('Check this page in a new tab: the list is kept, opened by its id, and Go to translation uses the page it lists', async () => {
  const { tabs, scripting } = globalThis.chrome;
  const before = [tabs.sendMessage, scripting.executeScript, tabs.create];
  const sent = [];
  const opened = [];
  tabs.sendMessage = async (tabId, msg) => void sent.push(msg.payload);
  tabs.create = async (o) => (opened.push(o), { id: 99 });
  scripting.executeScript = async () => [{ frameId: 0, result: { url: PAGE, texts: [] } }];
  org((u) => (/userinfo$/.test(u) ? json(200, { user_id: ME, language: 'en_US' }) : null));
  try {
    await send({ type: 'sftl:checkPage' }).response;
    for (let i = 0; i < 50 && !sent.some((p) => p.phase === 'done' || p.phase === 'error'); i++) await new Promise((r) => setTimeout(r, 10));
    const done = sent.find((p) => p.phase === 'done');
    const kept = (await chrome.storage.session.get(`check:${done.checkId}`))[`check:${done.checkId}`];
    assert.deepEqual([kept.page.url, kept.page.title, kept.rows], [PAGE, 'Demo page', []]);
    assert.deepEqual(await send({ type: 'sftl:openCheck', id: done.checkId }).response, { ok: true });
    assert.equal(opened[0].url, `chrome-extension://test/src/check.html?id=${done.checkId}`);

    // From the tab: an extension page that names the Salesforce page. A web page cannot name another one.
    const goto = { page: 'label', labelId: '101000000000001AAA' };
    const ask = (sender, page) => new Promise((resolve) => listeners.forEach((fn) => fn({ type: 'sftl:goto', goto, lang: 'fr', page }, sender, resolve)));
    const ext = { url: opened[0].url, tab: { id: 8, index: 3, url: opened[0].url } };
    assert.equal((await ask(ext, PAGE)).ok, true);
    assert.equal(new URL(opened[1].url).origin, 'https://demo.my.salesforce.com');
    assert.deepEqual([opened[1].index, opened[1].openerTabId], [4, 8]);
    await ask({ url: PAGE, tab: { id: 7, index: 0, url: PAGE } }, 'https://other.my.salesforce.com/');
    assert.equal(new URL(opened[2].url).origin, 'https://demo.my.salesforce.com');
  } finally {
    [tabs.sendMessage, scripting.executeScript, tabs.create] = before;
  }
});

test('Go to translation of a custom label opens the translation it has now, not the one it had when its card was made', async () => {
  const { tabs } = globalThis.chrome;
  const create = tabs.create;
  const opened = [];
  tabs.create = async (o) => (opened.push(decodeURIComponent(o.url)), { id: 98 });
  const LABEL = '101000000000001AAA';
  const saved = (rows) => org((u) => (u.includes('ExternalStringLocalization') && u.includes(LABEL) ? json(200, { done: true, records: rows }) : null));
  const go = (existing) => send({ type: 'sftl:goto', goto: { page: 'label', labelId: LABEL, masterLanguage: 'en_US', existing }, lang: 'de', orgDefault: 'en_US' }).response;
  try {
    saved([{ Id: '9QS000000000001AAA', ExternalStringId: LABEL, Language: 'de', Value: 'Hallo' }]);
    await go({}); // added since
    saved([]);
    await go({ de: '9QS000000000001AAA' }); // removed since
    org(() => json(500, null));
    await go({ de: '9QS000000000001AAA' }); // the org does not answer
    assert.deepEqual(opened.map((u) => u.includes('9QS000000000001AAA')), [true, false, true]);
  } finally {
    tabs.create = create;
  }
});

test('the panel gets its two font weights byte for byte; an unreadable font is an empty list', async () => {
  const file = (url) => new URL(`../${url.replace('chrome-extension://test/', '')}`, import.meta.url);
  const before = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => ({ arrayBuffer: async () => new Uint8Array(await readFile(file(url))).buffer });
    const { fonts } = await send({ type: 'sftl:fonts' }).response;
    assert.deepEqual(fonts.map((f) => f.weight), ['400', '600']);
    for (const { weight, data } of fonts) {
      const bytes = await readFile(file(`src/fonts/ibm-plex-sans-latin-${weight}-normal.woff2`));
      assert.ok(Buffer.from(data, 'base64').equals(bytes));
    }
    globalThis.fetch = async () => { throw new Error('no file'); };
    assert.deepEqual(await send({ type: 'sftl:fonts' }).response, { fonts: [] });
  } finally {
    globalThis.fetch = before;
  }
});

// Issue #107: a lookup takes over the panel, so a check that still runs draws nothing more over it.
for (const [name, start] of [
  ['a right-click lookup', () => send({ type: 'sftl:shortcut', selectionText: 'Gadget' })],
  ['Refresh org data', () => send({ type: 'sftl:refresh', text: 'Gadget' })],
]) {
  test(`${name} during Check this page: the check draws nothing more`, async () => {
    const { tabs, scripting } = globalThis.chrome;
    const before = [tabs.sendMessage, scripting.executeScript];
    const sent = [];
    let finish;
    tabs.sendMessage = async (tabId, msg) => (msg.type === 'sftl:showPanel' ? void sent.push(msg.payload) : null);
    scripting.executeScript = () => new Promise((r) => (finish = () => r([{ frameId: 0, result: { url: NO_SESSION_PAGE, texts: [] } }])));
    org();
    try {
      await send({ type: 'sftl:checkPage' }, NO_SESSION_PAGE).response;
      for (let i = 0; i < 50 && !finish; i++) await new Promise((r) => setTimeout(r, 10));
      start();
      finish();
      await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(sent.filter((p) => p.state === 'pageCheck').map((p) => p.phase), ['collect']);
      assert.notEqual(sent.at(-1).state, 'pageCheck');
    } finally {
      [tabs.sendMessage, scripting.executeScript] = before;
    }
  });
}
