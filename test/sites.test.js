// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Issue #84: the service worker turns Experience Cloud site pages on and off with the optional host permission.
// background.js is loaded with a fake chrome that keeps the registered scripts and the menu patterns.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ORG_PAGES, SITE_PAGES } from '../src/hosts.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const SITE_TAB = { id: 5, url: 'https://demo.my.site.com/s/', index: 2 };
const ORG_TAB = { id: 6, url: 'https://demo.my.salesforce.com/', index: 0 };
const on = { clicked: [], installed: [], startup: [], added: [], removed: [], message: [] };
const event = (list = []) => ({ addListener: (fn) => list.push(fn) });
const area = () => {
  const data = {};
  return {
    get: async (k) => (k == null ? { ...data } : Object.fromEntries([k].flat().filter((x) => x in data).map((x) => [x, data[x]]))),
    set: async (o) => void Object.assign(data, o),
    remove: async (k) => void [k].flat().forEach((x) => delete data[x]),
  };
};
let granted = false;
let scripts = [];
let menus = {};
let sent = [];
let injected = [];
let opened = [];
let collect = async () => [];

before(async () => {
  globalThis.self ??= { addEventListener: () => {} };
  globalThis.chrome = {
    runtime: { onMessage: event(on.message), onInstalled: event(on.installed), onStartup: event(on.startup), getURL: (p) => `chrome-extension://test/${p}`, getManifest: () => manifest },
    storage: { local: area(), session: area() },
    cookies: { get: async () => null, getAll: async () => [] },
    alarms: { onAlarm: event(), get: async () => null, create: () => {}, clear: async () => {} },
    permissions: { onAdded: event(on.added), onRemoved: event(on.removed), contains: async ({ origins }) => (assert.deepEqual(origins, SITE_PAGES), granted) },
    contextMenus: {
      onClicked: event(on.clicked),
      removeAll: (done) => ((menus = {}), done()),
      create: ({ id, documentUrlPatterns }, done) => ((menus[id] = documentUrlPatterns), done()),
      update: (id, { documentUrlPatterns }, done) => {
        if (id in menus) menus[id] = documentUrlPatterns;
        done();
      },
    },
    tabs: {
      onRemoved: event(),
      // Without the permission Chrome matches no site page by its address.
      query: async ({ url }) => (url ? [...(url.includes(ORG_PAGES[0]) ? [ORG_TAB] : []), ...(granted && url.includes(SITE_PAGES[0]) ? [SITE_TAB] : [])] : [SITE_TAB, ORG_TAB]),
      sendMessage: async (id, msg) => void sent.push([id, msg]),
      create: async (o) => (opened.push(o.url), { id: 9 }),
    },
    scripting: {
      getRegisteredContentScripts: async ({ ids }) => scripts.filter((s) => ids.includes(s.id)),
      registerContentScripts: async (list) => {
        for (const s of list) if (scripts.some((x) => x.id === s.id)) throw new Error(`Duplicate script ID '${s.id}'`);
        scripts.push(...list);
      },
      updateContentScripts: async ([s]) => (scripts = scripts.map((x) => (x.id === s.id ? s : x))),
      unregisterContentScripts: async ({ ids }) => (scripts = scripts.filter((s) => !ids.includes(s.id))),
      executeScript: async (o) => (injected.push(o.target.tabId), o.func ? collect() : undefined),
    },
  };
  globalThis.fetch = async () => {
    throw new Error('no dev server');
  };
  await import('../src/background.js');
});
beforeEach(() => {
  granted = false;
  scripts = [];
  menus = {};
  sent = [];
  injected = [];
  opened = [];
});
const settle = () => new Promise((r) => setTimeout(r, 30));
const fire = async (list) => {
  for (const fn of list) fn();
  await settle();
};
const menuPages = () => Object.values(menus);

test('sites: without the permission nothing runs on site pages and the menu does not show there', async () => {
  await fire(on.installed);
  assert.deepEqual(scripts, []);
  assert.deepEqual(menuPages(), [ORG_PAGES, ORG_PAGES]);
  assert.deepEqual([injected, sent], [[ORG_TAB.id], []]);
});

test('install and update: open org tabs get the content scripts, in every frame (issue #133)', async () => {
  const real = chrome.scripting.executeScript;
  const calls = [];
  chrome.scripting.executeScript = async (o) => void calls.push(o);
  try {
    await fire(on.installed);
  } finally {
    chrome.scripting.executeScript = real;
  }
  assert.deepEqual(calls, [{ target: { tabId: ORG_TAB.id, allFrames: true }, files: manifest.content_scripts[0].js }]);
});

test('sites: a grant registers the manifest\'s own scripts, shows the menu and starts open site pages', async () => {
  await fire(on.installed);
  injected = [];
  granted = true;
  await fire(on.added);
  assert.equal(scripts.length, 1);
  assert.deepEqual(scripts[0].matches, SITE_PAGES);
  assert.deepEqual([scripts[0].js, scripts[0].allFrames, scripts[0].runAt], [manifest.content_scripts[0].js, manifest.content_scripts[0].all_frames, manifest.content_scripts[0].run_at]);
  assert.deepEqual(menuPages(), [[...ORG_PAGES, ...SITE_PAGES], [...ORG_PAGES, ...SITE_PAGES]]);
  assert.deepEqual(injected, [SITE_TAB.id]);
  assert.deepEqual(sent, [[SITE_TAB.id, { type: 'sftl:sites', on: true }]]);
});

test('sites: taking the permission away removes the scripts and the menu, and tells open pages', async () => {
  granted = true;
  await fire(on.installed);
  granted = false;
  sent = [];
  await fire(on.removed);
  assert.deepEqual(scripts, []);
  assert.deepEqual(menuPages(), [ORG_PAGES, ORG_PAGES]);
  assert.deepEqual(sent, [SITE_TAB, ORG_TAB].map((t) => [t.id, { type: 'sftl:sites', on: false }]));
});

test('sites: an update of the extension keeps them on, with this version\'s files', async () => {
  granted = true;
  scripts = [{ id: 'sftl-sites', matches: SITE_PAGES, js: ['src/old.js'] }];
  await fire(on.installed);
  assert.deepEqual(scripts.map((s) => s.js), [manifest.content_scripts[0].js]);
  assert.deepEqual(menuPages()[0], [...ORG_PAGES, ...SITE_PAGES]);
  assert.deepEqual(injected, [ORG_TAB.id, SITE_TAB.id], 'open pages get the new scripts');
});

test('sites: two events at once register the scripts once', async () => {
  granted = true;
  await fire([...on.added, ...on.startup]);
  assert.equal(scripts.length, 1);
});

test('sites: Go to translation from a site page opens the org, not the site', async () => {
  const reply = await new Promise((resolve) => {
    for (const fn of on.message) fn({ type: 'sftl:goto', goto: { page: 'workbench' }, lang: 'fr' }, { tab: SITE_TAB, url: SITE_TAB.url }, resolve);
  });
  assert.equal(reply.ok, true);
  assert.equal(new URL(opened[0]).origin, 'https://demo.my.salesforce.com');
});

test('sites: a site page inside another website says so in its own frame, and looks nothing up', async () => {
  for (const fn of on.clicked) fn({ menuItemId: 'sftl-element', frameId: 3, frameUrl: SITE_TAB.url }, { id: 8 }); // Chrome hides tab.url here
  for (const fn of on.message) fn({ type: 'sftl:shortcut' }, { tab: { id: 9, url: 'https://www.example.com/' }, frameId: 3, url: SITE_TAB.url }, () => {}); // and not here
  await settle();
  assert.deepEqual(sent.map(([id, m]) => [id, m.type]), [[8, 'sftl:notice'], [9, 'sftl:notice']]);
  assert.match(sent[0][1].text, /inside another website/);
});

test('sites: taking the permission away stops a check of a site page that still runs', async () => {
  granted = true;
  await fire(on.installed);
  let finish;
  collect = () => new Promise((r) => (finish = () => r([{ frameId: 0, result: { url: SITE_TAB.url, texts: [] } }])));
  chrome.tabs.get = async (id) => ({ id, title: 'Site' });
  for (const fn of on.message) fn({ type: 'sftl:checkPage' }, { tab: SITE_TAB, url: SITE_TAB.url }, () => {});
  await settle();
  granted = false;
  await fire(on.removed);
  sent = [];
  finish();
  await settle();
  assert.deepEqual(sent, [], 'its result is not shown');
});
