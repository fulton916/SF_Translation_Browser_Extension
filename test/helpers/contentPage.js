// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Loads the extension's content scripts into a simulated page (jsdom), the way Chrome does: the files and their
// order come from manifest.json, `chrome` is a stand-in that records what was sent and gives the replies a test sets.
// Time stands still until a test moves it (advance, until), so the 0.7 s and 8 s waits of auto-fill cost nothing.
//
// jsdom draws nothing. What the scripts ask of the layout has a plain stand-in here: innerText (hidden elements left
// out, a line break around blocks), getClientRects and checkVisibility (hidden or not), scrollIntoView (recorded).
// Cut-off text, overlaps and colors are not covered by these tests.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = new URL('../../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'));
const scripts = manifest.content_scripts[0].js.map((file) => {
  const url = new URL(file, root);
  // In a function, so the script's `location` can be a stand-in. A file URL as its name: --experimental-test-coverage counts it.
  return { file, script: new vm.Script(`(function (location) {${readFileSync(url, 'utf8')}\n})`, { filename: url.href }) };
});

const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BODY|DD|DIV|DL|DT|FOOTER|FORM|H[1-6]|HEADER|LI|NAV|OL|P|SECTION|TABLE|TR|UL)$/;
const flush = () => new Promise((r) => setImmediate(r));

function addLayoutStandIns(window) {
  const proto = window.HTMLElement.prototype;
  const off = (el) => el.hidden || el.style?.display === 'none'; // own attributes only: the test pages have no stylesheet
  // Salesforce positions its screen-reader texts absolutely, so Chrome's innerText puts them on a line of their own.
  const ownLine = (el) => BLOCK.test(el.tagName) || el.classList.contains('slds-assistive-text');
  const shown = (el) => {
    for (let n = el; n; n = n.parentElement || n.getRootNode().host) if (off(n)) return false;
    return el.isConnected;
  };
  const textOf = (node) => {
    if (node.nodeType === 3) return node.nodeValue.replace(/[ \t\r\n]+/g, ' ');
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName) || off(node)) return '';
    if (node.tagName === 'BR') return '\n';
    const text = [...node.childNodes].map(textOf).join('');
    return ownLine(node) ? `\n${text}\n` : text;
  };
  Object.defineProperty(proto, 'innerText', {
    configurable: true,
    get() {
      return [...this.childNodes].map(textOf).join('').replace(/ *\n[ \n]*/g, '\n').replace(/ {2,}/g, ' ').trim();
    },
  });
  proto.getClientRects = function () {
    return shown(this) ? [this.getBoundingClientRect()] : [];
  };
  proto.checkVisibility = function () {
    return shown(this);
  };
  const scrolled = [];
  proto.scrollIntoView = function () {
    scrolled.push(this);
  };
  return scrolled;
}

/** The page's address as the scripts see it. jsdom does not leave the page: where they go, and 'reload', are kept in `went`. */
function standInLocation(window, went) {
  const { location } = window;
  return Object.freeze({
    get href() {
      return location.href;
    },
    set href(url) {
      went.push(new URL(url, location.href).href);
    },
    reload: () => void went.push('reload'),
    ...Object.fromEntries(['origin', 'host', 'hostname', 'pathname', 'search'].map((k) => [k, location[k]])),
    get hash() {
      return location.hash;
    },
  });
}

/** The page's own setTimeout and Date.now, moved by hand. Timers run in order of time, promises settle in between. */
function addClock(window) {
  let now = Date.now();
  let nextId = 1;
  const timers = new Map();
  window.setTimeout = (fn, ms = 0) => {
    timers.set(nextId, { at: now + Math.max(0, Number(ms) || 0), fn });
    return nextId++;
  };
  window.clearTimeout = (id) => void timers.delete(id);
  window.Date.now = () => now;
  async function step(end) {
    await flush();
    let first = null;
    for (const [id, t] of timers) if (t.at <= end && (!first || t.at < first[1].at)) first = [id, t];
    if (!first) return false;
    timers.delete(first[0]);
    now = Math.max(now, first[1].at);
    first[1].fn();
    return true;
  }
  return {
    /** Lets `ms` pass. */
    async advance(ms) {
      const end = now + ms;
      while (await step(end));
      now = end;
    },
    /** Lets time pass until fn() gives something, and returns it. Fails after `ms`. */
    async until(fn, what = 'the page', ms = 120000) {
      const end = now + ms;
      for (;;) {
        await flush();
        const v = fn();
        if (v) return v;
        if (!(await step(end))) throw new Error(`Waited ${ms / 1000} s (page time) for ${what}`);
      }
    },
  };
}

/**
 * Opens `html` at `url` with the content scripts running.
 * replies: { 'sftl:pending': value | (msg) => value }, the background's answers; NO_REPLY never answers, an Error
 * becomes chrome.runtime.lastError. A message with no entry gets undefined, as from a listener that ignores it.
 * before(window): changes the page before the scripts load. missing: files the first load leaves out.
 */
export async function openPage({ url = 'https://test.lightning.force.com/lightning/page/home', html = '<body></body>', replies = {}, before, missing = [] } = {}) {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e));
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole });
  const { window } = dom;
  if (window.document.readyState !== 'complete') await new Promise((r) => window.addEventListener('load', r, { once: true }));
  const scrolled = addLayoutStandIns(window);
  const went = [];
  const location = standInLocation(window, went);
  const clock = addClock(window);
  const sent = [];
  const listeners = [];
  const runtime = {
    id: 'test-extension',
    lastError: undefined,
    getManifest: () => manifest,
    onMessage: { addListener: (fn) => listeners.push(fn) },
    sendMessage(msg, callback) {
      sent.push(structuredClone(msg));
      const set = replies[msg.type];
      const reply = typeof set === 'function' ? set(msg) : set;
      if (reply === NO_REPLY) return;
      Promise.resolve(reply).then((value) => {
        runtime.lastError = value instanceof Error ? { message: value.message } : undefined;
        callback?.(value instanceof Error ? undefined : structuredClone(value));
        runtime.lastError = undefined;
      });
    },
  };
  window.chrome = { runtime };
  before?.(window);
  const context = dom.getInternalVMContext();
  const inject = (left = []) => scripts.forEach((s) => left.includes(s.file) || s.script.runInContext(context)(location));
  inject(missing);

  return {
    window,
    document: window.document,
    ...clock,
    sent,
    scrolled,
    went,
    errors,
    /** Loads the scripts again into the same page, as background.js does for a tab it cannot reach. */
    inject: () => inject(),
    /** What the scripts wrote to the test log: "level: message". */
    logs: () => sent.filter((m) => m.type === 'sftl:log').map((m) => `${m.level}: ${m.message}`),
    /** Auto-fill's message on the page, or null. */
    toast: () => window.document.querySelector('#sftl-toast [role="status"]')?.textContent.replace(/^SF Translation Locator: /, '') || null,
    /** Waits until auto-fill says it is done and returns its message on the page. */
    async finished() {
      await clock.until(() => sent.some((m) => m.type === 'sftl:pendingUpdate' && m.done), 'auto-fill to finish');
      await clock.advance(200); // the message is filled in a moment after its box, for screen readers
      return this.toast();
    },
    /** Messages of one type the scripts sent, oldest first. */
    sentOf: (type) => sent.filter((m) => m.type === type),
    /** A message from the background. Returns the scripts' reply. */
    receive(msg) {
      let reply;
      for (const fn of listeners) fn(structuredClone(msg), {}, (r) => (reply = structuredClone(r))); // copies, as Chrome sends them
      return reply;
    },
    showPanel(payload) {
      return this.receive({ type: 'sftl:showPanel', payload });
    },
    /** The open panel's root, or null. */
    panel: () => window.document.getElementById('sftl-panel-host')?.shadowRoot || null,
    /** Right-clicks an element and returns what the lookup gets: { text, hints, url }. */
    rightClick(el) {
      el.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, composed: true }));
      return this.receive({ type: 'sftl:getTarget' });
    },
    close: () => window.close(),
  };
}

export const NO_REPLY = Symbol('no reply');
