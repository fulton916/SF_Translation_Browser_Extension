// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Opens one of the extension's own pages (src/popup.html, log.html, check.html, report.html) in a simulated page
// (jsdom) and runs the script the page names. That script is a module, which jsdom does not run: Node runs it, with
// the page's window, document and timers and a stand-in `chrome` as its globals. One page at a time: close() puts
// Node's own globals back. The modules it imports are loaded once per test file, so their caches last between pages:
// give each page its own org host.
//
// jsdom draws nothing: cut-off text, overlaps and colors are not covered by these tests.
import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const src = new URL('../../src/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', src), 'utf8'));
const BASE = 'chrome-extension://test-extension/';
// What the pages use of the browser. The rest (URL, Blob, TextDecoder, AbortController) Node has itself.
const GLOBALS = ['window', 'document', 'location', 'navigator', 'chrome', 'Option', 'confirm', 'addEventListener', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'fetch'];
const node = { setTimeout, clearTimeout, setInterval, clearInterval }; // jsdom's timers call Node's globals, so the page gets Node's own
let opened = 0;

/** A stand-in for chrome.storage.local or .session. `data` is what it holds; fail(op, error) makes one call refuse from then on. */
function storageArea(data, changed) {
  const failing = {};
  const check = (op) => {
    if (failing[op]) throw failing[op];
  };
  const keysOf = (k) => (k == null ? Object.keys(data) : typeof k === 'object' && !Array.isArray(k) ? Object.keys(k) : [k].flat());
  return {
    data,
    fail: (op, error) => (failing[op] = error),
    async get(keys) {
      check('get');
      return structuredClone(Object.fromEntries(keysOf(keys).filter((k) => k in data).map((k) => [k, data[k]])));
    },
    async set(items) {
      check('set');
      Object.assign(data, structuredClone(items));
      changed(Object.fromEntries(Object.keys(items).map((k) => [k, { newValue: items[k] }])));
    },
    async remove(keys) {
      check('remove');
      for (const k of keysOf(keys)) delete data[k];
      changed(Object.fromEntries(keysOf(keys).map((k) => [k, {}])));
    },
  };
}

/**
 * Opens src/<file><search>, for example ('check.html', { search: '?id=1' }).
 * local, session: what chrome.storage holds. tab: the open tab chrome.tabs.query gives. granted: site pages are allowed.
 * replies: { 'sftl:goto': value | Error | (msg) => value }, the background's answers. cookies: { host: sid }.
 * fetch: the stand-in org (reportOrg.js). confirm: the answer to confirm(), changed later with page.answer.
 */
export async function openExtensionPage(file, { search = '', local = {}, session = {}, tab, granted = true, replies = {}, cookies = {}, fetch = null, confirm = true } = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e));
  const html = readFileSync(new URL(file, src), 'utf8');
  const dom = new JSDOM(html, { url: `${BASE}src/${file}${search}`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const { window } = dom;
  if (window.document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));

  const page = { window, document: window.document, sent: [], opened: [], copied: [], downloads: [], asked: [], closed: 0, answer: confirm, granted, tab, errors };
  const listeners = [];
  const storage = Object.fromEntries(Object.entries({ local, session }).map(([area, data]) => [area, storageArea(data, (changes) => listeners.forEach((fn) => fn(changes, area)))]));
  page.storage = storage;
  const chrome = {
    runtime: {
      id: 'test-extension',
      getManifest: () => manifest,
      getURL: (path) => BASE + path,
      async sendMessage(msg) {
        page.sent.push(structuredClone(msg));
        const set = replies[msg.type];
        const reply = await (typeof set === 'function' ? set(msg) : set);
        if (reply instanceof Error) throw reply;
        return structuredClone(reply);
      },
    },
    storage: { ...storage, onChanged: { addListener: (fn) => listeners.push(fn) } },
    tabs: {
      query: async () => (page.tab ? [structuredClone(page.tab)] : []),
      getCurrent: async () => ({ id: 5, index: 2, windowId: 1 }),
      async create(props) {
        if (page.noTabs) throw new Error('Tabs cannot be opened now.');
        page.opened.push(props);
        return { id: 70 + page.opened.length };
      },
      async update(id) {
        if (id !== page.tab?.id) throw new Error(`No tab with id: ${id}.`);
        page.shownTab = id;
        return page.tab;
      },
    },
    windows: { update: async (id) => void (page.shownWindow = id) },
    permissions: {
      contains: async () => page.granted === true,
      async request(what) {
        page.asked.push(what);
        if (page.granted instanceof Error) throw page.granted;
        return page.grants ?? false;
      },
    },
    cookies: {
      async get({ url }) {
        const { hostname } = new URL(url);
        return cookies[hostname] ? { value: cookies[hostname], domain: hostname } : null;
      },
      getAll: async () => [],
    },
  };

  const closeWindow = window.close.bind(window);
  window.close = () => void page.closed++; // the page closes itself (popup); the simulated one stays until page.close()
  const clipboard = {
    async writeText(text) {
      if (page.noClipboard) throw new Error('Write permission denied.');
      page.copied.push(text);
    },
  };
  // A click on a download link saves a file in Chrome. Here its text is kept.
  const blobs = new Map();
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = (blob) => {
    const url = `blob:test/${blobs.size}`;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  const click = window.HTMLAnchorElement.prototype.click;
  window.HTMLAnchorElement.prototype.click = function () {
    if (this.download) page.downloads.push({ name: this.download, text: () => blobs.get(this.href).arrayBuffer().then((b) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b)) });
    else click.call(this);
  };
  window.HTMLElement.prototype.scrollIntoView = () => {};

  const timers = new Set(); // stopped when the page closes, as Chrome does
  const kept = (t) => (timers.add(t), t.unref()); // unref: a test that fails before close() still lets the run end
  const pageTimers = {
    setTimeout: (...a) => kept(node.setTimeout(...a)),
    setInterval: (...a) => kept(node.setInterval(...a)),
    clearTimeout: node.clearTimeout,
    clearInterval: node.clearInterval,
  };
  const values = {
    window, document: window.document, location: window.location, navigator: { clipboard, language: 'en-US' }, chrome, Option: window.Option,
    confirm: (text) => (page.asked.push(text), page.answer),
    fetch: fetch || (() => Promise.reject(new Error('This page read something from the web.'))),
    addEventListener: window.addEventListener.bind(window),
    ...pageTimers,
  };
  const before = GLOBALS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const k of GLOBALS) Object.defineProperty(globalThis, k, { value: values[k], configurable: true, writable: true });

  const $ = (id) => window.document.getElementById(id);
  Object.assign(page, {
    $,
    text: (id) => $(id).textContent,
    /** The texts of every element matching `sel`. */
    texts: (sel, root = window.document) => [...root.querySelectorAll(sel)].map((e) => e.textContent),
    /** The button with this text, inside `root`. */
    button: (name, root = window.document) => [...root.querySelectorAll('button')].find((b) => b.textContent === name),
    sentOf: (type) => page.sent.filter((m) => m.type === type),
    /** Sets a list, box or checkbox as the user does, and says so to the page. */
    set(node, value) {
      if (node.type === 'checkbox') node.checked = value;
      else node.value = value;
      node.dispatchEvent(new window.Event('input', { bubbles: true }));
      node.dispatchEvent(new window.Event('change', { bubbles: true }));
    },
    /** Waits until fn() gives something, and returns it. Fails after 5 s. */
    async until(fn, what) {
      for (const end = Date.now() + 5000; ; ) {
        const v = fn();
        if (v) return v;
        if (Date.now() > end) throw new Error(`Waited 5 s for ${what || fn}`);
        await new Promise((r) => node.setTimeout(r, 5));
      }
    },
    /** Closes the page. Fails when one of its scripts threw an error that no test looked at. */
    close() {
      for (const t of timers) node.clearTimeout(t); // clears an interval too
      closeWindow();
      for (const [k, d] of before) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k];
      Object.assign(URL, { createObjectURL, revokeObjectURL });
      if (errors.length) throw errors[0];
    },
  });

  const script = window.document.querySelector('script[type="module"]').getAttribute('src');
  await import(new URL(`${script}?page=${++opened}`, src));
  return page;
}
