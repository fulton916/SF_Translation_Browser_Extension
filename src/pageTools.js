// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// What the page scripts share: targetCapture.js, autofill.js and the panel (content.js). The test log, messages to the
// background, the extension's own message box on the page, and a search through shadow roots. Content script, loaded
// before those three (a classic script there, no import/export).
globalThis.sftlPageTools = (() => {
  // An Experience Cloud site page (issue #84).
  const ON_SITE = location.hostname.endsWith('.my.site.com');

  // ---------- test log (stored by the background; viewer: toolbar icon or panel link) ----------
  function logEvent(level, where, message, details, stack) {
    try {
      if (!window.__sftlAlive()) return;
      chrome.runtime.sendMessage({ type: 'sftl:log', level, where, message, details, stack }, () => void chrome.runtime.lastError);
    } catch {}
  }

  const RELOAD_MSG = 'The extension was reloaded. Refresh this Salesforce page (F5), then try again.';

  /** sendMessage that always settles: handles a disconnected extension, errors, and no reply. */
  function ask(msg, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      if (!window.__sftlAlive()) return reject(new Error(RELOAD_MSG));
      const timer = setTimeout(() => reject(new Error('No reply from the extension. Refresh this page (F5) and try again.')), timeoutMs);
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          clearTimeout(timer);
          const err = chrome.runtime.lastError;
          if (err) reject(new Error(/context invalidated|receiving end/i.test(err.message) ? RELOAD_MSG : err.message));
          else resolve(res);
        });
      } catch (e) {
        clearTimeout(timer);
        reject(new Error(/context invalidated/i.test(e.message) ? RELOAD_MSG : e.message));
      }
    });
  }

  const focusedDeep = () => {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };

  /** The first element pred accepts, inside shadow roots too (Lightning components). */
  function deepFind(pred, root = document) {
    for (const e of root.querySelectorAll('*')) {
      if (pred(e)) return e;
      if (e.shadowRoot) {
        const hit = deepFind(pred, e.shadowRoot);
        if (hit) return hit;
      }
    }
    return null;
  }

  // The panel's font, once per page. Chrome ignores @font-face inside a shadow root, so the page's font list gets it,
  // under a name of our own. Until it is there, and if it fails, the computer's font shows.
  let fontsAsked = false;
  function loadFonts() {
    if (fontsAsked) return;
    fontsAsked = true;
    ask({ type: 'sftl:fonts' })
      .then(({ fonts = [] }) => {
        for (const { weight, data } of fonts) {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          document.fonts.add(new FontFace('SFTL Plex Sans', bytes, { weight }));
        }
      })
      .catch(() => {});
  }

  // The message stays until it is closed or the next one replaces it (issue #135): it is often the only
  // instruction on the page. pageTexts.js skips it by its id.
  function toast(message, warn = false, logIt = true) {
    if (logIt) logEvent(warn ? 'warn' : 'info', 'auto-fill', message);
    loadFonts();
    let box = document.getElementById('sftl-toast');
    const fresh = !box;
    if (fresh) {
      box = document.createElement('div');
      box.id = 'sftl-toast';
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      status.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere';
      const close = document.createElement('button');
      close.type = 'button'; // some of these pages are one big form
      close.textContent = '×';
      close.setAttribute('aria-label', 'Close message');
      close.title = 'Close';
      // revert: the page's own button styles stay off it, and the browser's focus ring stays on.
      close.style.cssText = 'all:revert;flex:none;width:24px;height:24px;margin:-3px -6px 0 0;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;font:20px/1 Arial,sans-serif;cursor:pointer';
      close.addEventListener('click', () => box.remove());
      box.append(status, close);
      document.body.prepend(box); // first on the page: Tab reaches Close at once
    }
    box.style.cssText = `position:fixed;top:8px;left:0;right:0;margin:0 auto;z-index:2147483647;box-sizing:border-box;
      width:fit-content;max-width:min(560px,calc(100% - 16px));max-height:calc(100% - 16px);overflow:auto;display:flex;gap:8px;align-items:flex-start;
      padding:8px 12px;border-radius:6px;font:13px/1.4 "SFTL Plex Sans",system-ui,"Segoe UI",Arial,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.2);
      text-align:left;background:${warn ? '#fbece0' : '#e9efe1'};color:${warn ? '#a4461a' : '#3f6b3a'};border:1px solid ${warn ? '#a4461a' : '#3f6b3a'}`;
    const text = `SF Translation Locator: ${message}`;
    box.sftlText = text;
    // A screen reader reads a change in a status region that is already on the page, not one that arrives filled.
    if (fresh) setTimeout(() => (box.firstChild.textContent = box.sftlText), 100);
    else box.firstChild.textContent = text;
  }

  return { ON_SITE, logEvent, ask, focusedDeep, deepFind, loadFonts, toast };
})();
