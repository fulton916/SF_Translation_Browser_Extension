// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The results panel, shown in the top frame, and the messages from background.js. Runs in every Salesforce frame, after
// the other content scripts: it starts target capture (targetCapture.js) and auto-fill (autofill.js).
(() => {
  // Guard against double injection. After an extension reload the old copy is
  // disconnected (chrome.runtime.id is gone), so a fresh copy must take over.
  // The files before this one can run again on the same page: they do nothing until started from here.
  if (window.__sftlAlive?.()) return;
  // A site page opened while an update installs can get the old version's list of files (background.js syncSites).
  // Leave the page unmarked, so the next load, with every file, takes over.
  if (!globalThis.sftlPageTools || !globalThis.sftlTargetCapture || !globalThis.sftlAutofill) return;
  window.__sftlAlive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };

  const { ON_SITE, logEvent, ask, focusedDeep, loadFonts, toast } = globalThis.sftlPageTools; // src/pageTools.js
  window.addEventListener('error', (e) => {
    if (String(e.filename || '').startsWith('chrome-extension://')) logEvent('error', 'content-script', e.message, { file: e.filename, line: e.lineno }, e.error?.stack);
  });

  const { KIND_TEXT, NO_ENTRY, NOT_ALL_READ, PAGE_CUT, langName, statusText, statusChoices, languageOptions } = globalThis.sftlPanelText; // src/panelText.js
  const { gotoBlock, linkBlock, canTranslate, requestText } = globalThis.sftlGotoAccess; // src/gotoAccess.js
  let lastRequest = null;

  // Experience Cloud site pages (issue #84). The panel works there with the admin's session of the org, which the
  // site's own scripts do not have: they must not read the panel (closed shadow root) or start a lookup themselves.
  const ORG_ORIGIN = location.origin.replace(/\.my\.site\.com$/, '.my.salesforce.com'); // as orgOrigin in hosts.js
  let sitesOff = false; // the admin took the site permission away while this page was open

  const { start: startCapture, describeTarget } = globalThis.sftlTargetCapture; // src/targetCapture.js
  startCapture(() => sitesOff);

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'sftl:getTarget') {
      sendResponse(describeTarget());
    } else if (msg?.type === 'sftl:showPanel') {
      // A lookup can end after the sites were turned off, or after its panel was closed.
      if (window.top === window && !sitesOff && !isClosedLookup(msg.payload)) renderPanel(msg.payload);
      sendResponse({ ok: true });
    } else if (msg?.type === 'sftl:notice') {
      toast(msg.text, true, false);
      sendResponse({ ok: true });
    } else if (msg?.type === 'sftl:sites' && ON_SITE) {
      sitesOff = !msg.on;
      if (sitesOff && host) dropPanel();
    }
  });

  // ---------- panel ----------

  let host = null;
  let root = null;

  // Keyboard and screen reader use (issue #136).
  let live = null; // the status region screen readers listen to: it stays while the panel is redrawn
  let returnTo = null; // where the page's focus was last: it goes back there when the panel closes
  let held = null; // the panel's last focused element and the boxes around it, for keepFocus
  let lastSaid = ''; // what the last drawing of the panel read out

  document.addEventListener(
    'focusin',
    (e) => {
      if (!host || e.composedPath().includes(host)) return;
      returnTo = e.composedPath()[0];
      held = null;
    },
    true
  );
  // A click on the page leaves the panel too: a later redraw must not take the focus back.
  document.addEventListener('pointerdown', (e) => host && !e.composedPath().includes(host) && (held = null), true);

  // Escape closes the panel while the focus is in it. On window, before the page's own Escape handlers: a
  // Salesforce dialog behind the panel stays open. Text that is not saved, or still being saved, takes a second
  // Escape; a key held down is not a second one.
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || e.isComposing || !host || !e.composedPath().includes(host)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      const unsaved = [...root.querySelectorAll('textarea[data-dirty="1"], textarea[data-saving="1"]')].filter((ta) => !ta.dataset.warned);
      if (!unsaved.length) return void root.querySelector('.head .icon')?.click();
      for (const ta of unsaved) ta.dataset.warned = '1';
      const said = unsaved[0].dataset.saving
        ? 'Still saving. Press Escape again to close the panel without waiting for the answer.'
        : 'This text is not saved. Press Escape again to close the panel without saving it.';
      // A line of its own: the row's status can hold a save's error and its Go to translation button.
      const row = unsaved[0].parentElement;
      row.querySelector('.esc-warn')?.remove();
      const warning = el('div', 'error esc-warn', said);
      row.append(warning);
      warning.scrollIntoView({ block: 'nearest' }); // under Save, which a long panel can have scrolled out of view
      announce(said);
    },
    true
  );

  /**
   * A redraw, or a button turned off while it has the focus, drops the focus to the page: the next Tab would start
   * at the page's top. It goes to the same row or button, else to the nearest box still there.
   */
  function keepFocus() {
    if (!held || !host?.isConnected) return;
    // Somewhere else on the page (another field, a frame): leave it there.
    if (![null, document.body, document.documentElement, host].includes(document.activeElement)) return;
    const [was] = held;
    const now = root.activeElement;
    if (now ? !now.disabled : was.isConnected && !was.disabled) return;
    const box = held.find((n) => n !== was && n.isConnected && n.matches('.editor, .card, .row, .panel'));
    const panel = root.querySelector('.panel');
    const row = was.closest('.edit-row');
    let to = null;
    if (box && row) to = [...box.querySelectorAll('.edit-row')].find((x) => x.dataset.lang === row.dataset.lang && x.dataset.group === row.dataset.group)?.querySelector('textarea');
    else if (!box && /^(A|BUTTON)$/.test(was.tagName)) to = [...panel.querySelectorAll(was.tagName)].find((n) => !n.disabled && n.textContent === was.textContent);
    focusOn(to || box || panel);
  }

  function focusOn(node) {
    if (!node) return;
    if (!node.matches('a[href], button, select, textarea')) node.tabIndex = -1;
    node.focus({ preventScroll: true });
  }

  /**
   * Says `text` to a screen reader. A change in a region already on the page is read, not one that arrives filled;
   * it is emptied first, so the same message twice is read twice.
   */
  function announce(text) {
    const region = live;
    if (!region) return;
    clearTimeout(region.timer);
    region.textContent = '';
    region.timer = setTimeout(() => (region.textContent = text), 100);
  }

  /** An error line in the panel, read out. */
  function errorLine(text) {
    announce(text);
    return el('div', 'error', text);
  }

  /** What a screen reader hears when the panel is drawn. */
  function spoken(p, panel) {
    if (p.state === 'loading') return 'Searching your org…';
    if (p.state === 'error' || p.phase === 'error') return p.message;
    if (p.state === 'results') {
      const n = p.results?.length || 0;
      const first = p.results?.[0];
      const found = first ? `${n} result${n === 1 ? '' : 's'}. First: ${first.source}, ${first.title}.` : 'No match found.';
      const more = p.more?.length || 0;
      const similar = more ? ` ${more} similar text${more === 1 ? '' : 's'}.` : '';
      const rest = (p.overflow || []).map((k) => ` ${k.total - k.cards.length} of ${k.total} ${k.kind} shown.`).join('');
      return `${found}${rest}${similar}${p.warnings?.length ? ` ${NOT_ALL_READ}` : ''}`;
    }
    // Check this page: the count is left out while it runs, so it is not read again at every step.
    if (p.phase === 'collect') return 'Reading the texts on this page…';
    if (p.phase === 'running') return `Checking ${p.total} texts…`;
    const count = panel.querySelector(':scope > .muted');
    const gaps = panel.querySelector(':scope > .summary, :scope > .ok');
    return [count?.textContent, gaps?.textContent, p.cut && PAGE_CUT, p.warnings?.length && NOT_ALL_READ].filter(Boolean).join(' ');
  }

  /** Takes the panel off the page. The focus goes back to the page if the panel had it. */
  function dropPanel() {
    const back = document.activeElement === host && returnTo?.isConnected ? returnTo : null;
    host.remove();
    host = returnTo = held = live = null;
    back?.focus?.({ preventScroll: true });
  }

  /** "just now", "5 min ago", "3 h ago", "2 days ago". */
  function ageText(at) {
    const min = Math.floor((Date.now() - at) / 60000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.floor(min / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.floor(h / 24);
    return `${d} day${d === 1 ? '' : 's'} ago`;
  }

  // The panel was closed during "Check this page": its progress and result stay hidden.
  let checkClosed = false;
  // The panel was closed: a lookup that still searched does not open it again. The next lookup does ('loading').
  // An error with no text ("No text found") has no search before it, so it always shows.
  let lookupClosed = false;
  const isClosedLookup = (p) => lookupClosed && (p.state === 'results' || (p.state === 'error' && !!p.text));

  function renderPanel(p) {
    // A new check (this panel's button or the toolbar popup) opens the panel again.
    if (p.state === 'pageCheck' && p.phase === 'collect') checkClosed = false;
    if (p.state === 'pageCheck' && checkClosed) return;
    if (p.state !== 'pageCheck') checkClosed = false;
    if (p.state === 'loading') lookupClosed = false;
    // A host taken out of the page by something else (a page script, another extension, a test) is made again:
    // drawn into a detached host, the panel never showed (issue #2: "did not open within 60 s").
    if (!host || !host.isConnected) {
      // Remove a panel left by a disconnected (pre-reload) copy: its buttons no longer work.
      document.querySelectorAll('#sftl-panel-host').forEach((h) => h.remove());
      host = document.createElement('div');
      host.id = 'sftl-panel-host';
      host.style.cssText = 'position:fixed;top:64px;right:16px;z-index:2147483647;';
      root = host.attachShadow({ mode: ON_SITE ? 'closed' : 'open' });
      live = el('div', 'sr-only');
      live.setAttribute('role', 'status');
      root.append(style(), live);
      root.addEventListener('focusin', (e) => {
        held = [];
        for (let n = e.target; n && n !== root; n = n.parentNode) held.push(n);
      });
      // A click moves the focus after this: what has it now is where closing goes back to (a frame sends no focusin).
      host.addEventListener('mousedown', () => document.activeElement !== host && (returnTo = focusedDeep()), true);
      new window.MutationObserver(keepFocus).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
      document.documentElement.appendChild(host);
    }
    loadFonts();
    // A running check reports its progress often: the panel stays, so the focus, the scroll and a click on Cancel do
    // too, and "Stopping…" stays (issue #145). 'collect' starts a new check, with a new panel.
    let panel = p.state === 'pageCheck' && p.phase === 'running' ? root.querySelector('.panel[data-progress]') : null;
    if (panel) showProgress(panel, p);
    else {
      panel = p.state === 'pageCheck' ? buildCheck(p) : build(p);
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', panel.querySelector('.title').textContent);
      panel.tabIndex = -1;
      root.querySelector('.panel')?.remove();
      root.append(panel);
    }
    // A running check reports again and again: its line is read once.
    const said = spoken(p, panel);
    if (p.phase !== 'running' || said !== lastSaid) announce(said);
    lastSaid = said;
    // Opened by Alt+Shift+T: a keyboard user starts in the panel, not at the top of the page.
    if (p.focus) {
      if (document.activeElement !== host) returnTo = focusedDeep();
      focusOn(panel);
    }
    if (p.state === 'results' || p.state === 'error') lastRequest = { text: p.text, hints: p.hints, urls: p.urls };
    if (p.state !== 'loading' && p.state !== 'pageCheck') lastPayload = p;
  }

  function build(p) {
    const panel = el('div', 'panel');
    const head = el('div', 'head');
    head.append(el('div', 'title', 'Where to translate'), closeButton(() => {
      lookupClosed = true;
      // A check started while this lookup searched (toolbar popup) is closed with it.
      checkClosed = true;
      ask({ type: 'sftl:checkPageCancel' }, 3000).catch(() => {});
      dropPanel();
    }));
    panel.append(head);
    if (p.text) panel.append(el('div', 'query', `"${p.text.length > 120 ? p.text.slice(0, 119) + '…' : p.text}"`));

    if (p.state === 'loading') {
      panel.append(el('div', 'muted', 'Searching your org…'));
      return panel;
    }
    if (p.state === 'error') {
      panel.append(el('div', 'error', p.message), myLanguage(), checkPageRow(), panelFoot(p));
      return panel;
    }

    panel.append(checkPageRow(), languagePicker(p.language));

    const meta = [];
    if (p.language?.user) meta.push(`Viewing in ${langName(p.language.user)}`);
    if (p.language?.orgDefault) meta.push(`org default ${langName(p.language.orgDefault)}`);
    if (p.contextObjects?.length) meta.push(`objects searched: ${p.contextObjects.join(', ')}`);
    if (meta.length) panel.append(el('div', 'muted', meta.join(' · ')));
    panel.append(myLanguage());

    const list = el('div', 'list');
    for (const r of p.results || []) list.append(card(r));
    panel.append(list);

    // Org-wide matches of one kind past the first few (issue #137): say how many there are, and list them on request.
    for (const { kind, total, cards } of p.overflow || []) {
      panel.append(showRest(`${total - cards.length} of ${total} ${kind} shown. Show the other ${cards.length}`, `List all ${total} ${kind} with this text`, cards, list));
    }
    if (p.more?.length) {
      const n = p.more.length;
      panel.append(showRest(`Show ${n} similar text${n === 1 ? '' : 's'} in your org`, 'Org text that shares words with what you pointed at', p.more, list));
    }
    if (p.notFoundHelp) {
      const nf = el('div', 'card');
      nf.append(el('div', 'card-title', 'No match found'));
      const ul = el('ul', 'notes');
      p.notFoundHelp.forEach((n) => ul.append(el('li', '', n)));
      nf.append(ul);
      panel.append(nf);
    }
    // How old the org-wide data is (page layouts, buttons and screen flows, read once per org).
    const parts = [p.orgIndex?.layouts && 'page layouts', p.orgIndex?.buttons && 'buttons', p.orgIndex?.flows && 'screen flows', p.orgIndex?.fieldSets && 'field sets', p.orgIndex?.sharingReasons && 'Apex sharing reasons', p.orgIndex?.workflowTasks && 'workflow task subjects'].filter(Boolean);
    const searched = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    if (p.orgIndex?.at && searched) panel.append(el('div', 'muted', `Searched the ${searched} of the whole org (org data read ${ageText(p.orgIndex.at)}).`));
    for (const w of p.warnings || []) panel.append(el('div', 'warn', w));

    panel.append(panelFoot(p));
    return panel;
  }

  /** A line with a link that adds `results`' cards to `list`; the line then goes away. */
  function showRest(text, title, results, list) {
    const line = el('div', 'rest');
    line.append(
      button(text, 'link', title, (ev) => {
        const had = root.activeElement === ev.currentTarget;
        const cards = results.map((r) => card(r));
        list.append(...cards);
        line.remove();
        if (had) focusOn(cards[0]);
      })
    );
    return line;
  }

  // Under the results and under an error: a lookup that failed is the one to try again or report.
  function panelFoot(p) {
    const foot = el('div', 'foot');
    if (p.text) {
      foot.append(
        button('Refresh org data', 'link', 'Reload metadata from Salesforce', (ev) => {
          const b = ev.currentTarget;
          ask({ type: 'sftl:refresh', text: p.text, hints: lastRequest?.hints, ...(lastRequest?.urls?.length ? { urls: lastRequest.urls } : {}) }).catch((e) => b.after(errorLine(e.message)));
        }),
        document.createTextNode(' · ')
      );
    }
    foot.append(
      button('Test log', 'link', 'Open the log of lookups and errors', (ev) => openFromPanel(ev.currentTarget, 'sftl:openLog')),
      document.createTextNode(' · '),
      button('Missing translations', 'link', 'Open the report of texts with no translation in this org', (ev) => openFromPanel(ev.currentTarget, 'sftl:openReport')),
      document.createTextNode(' · '),
      button('Report a problem', 'link', 'Copy a report of this lookup to send to the person who gave you the extension', (ev) => reportProblem(ev.currentTarget)),
      // Version shows whether the extension was reloaded after an update.
      el('span', 'muted version', ` · v${chrome.runtime.getManifest?.().version || '?'}`)
    );
    return foot;
  }

  /** `text`: the text the card is for, on a Check this page row; else it is the text looked up. */
  function card(r, text) {
    // A confirmed "not translatable" result is the right answer but has no translation location.
    const conf = r.confidence === 'confirmed' && (r.source === 'Admin work required to translate' || r.source === 'Owned by Salesforce') ? 'confirmed-none' : r.confidence;
    const c = el('div', `card card-${conf}`);
    const top = el('div', 'card-top');
    top.append(el('span', `badge ${badgeClass(r.source)}`, r.source), el('span', `conf ${conf}`, confidenceText(conf)));
    c.append(top, el('div', 'card-title', r.title));
    if (r.subtitle) c.append(el('div', 'muted', r.subtitle));
    const ol = el('ol', 'steps');
    (r.steps || []).forEach((s) => ol.append(el('li', '', s)));
    c.append(ol);
    if (r.notes?.length) {
      const ul = el('ul', 'notes');
      r.notes.forEach((n) => ul.append(el('li', '', n)));
      c.append(ul);
    }
    const actions = el('div', 'actions');
    actions.append(...placeActions(r, text));
    if (r.copy) {
      actions.append(
        button(`Copy ${r.copy.length > 28 ? r.copyLabel || 'API name' : r.copy}`, 'btn secondary', `Copy ${r.copy}`, (ev) => {
          const b = ev.currentTarget;
          navigator.clipboard.writeText(r.copy).then(() => (b.textContent = 'Copied'), () => (b.textContent = 'Could not copy'));
        })
      );
    }
    if (r.edit) {
      actions.append(
        button('Edit translations', 'btn secondary', 'Type and save the translations of this item here', (ev) => toggleWorkbenchEditor(c, r, ev.currentTarget))
      );
    }
    if (r.goto?.page === 'label' && r.goto.labelId) {
      actions.append(
        button('Edit translations', 'btn secondary', "Type and save this label's translations here", (ev) => toggleLabelEditor(c, r, ev.currentTarget))
      );
    }
    c.append(actions);
    return c;
  }

  /** A card's "Go to translation" button and its page link ("Open label", …): on its card and on its "Check this page" row. */
  function placeActions(r, text) {
    const slot = el('div', 'place');
    // Drawn again when another "Translate into" language is picked: the user may translate only some (issue #181).
    slot.drawPlace = () => slot.replaceChildren(...placeButtons(r, text));
    slot.drawPlace();
    return [slot];
  }

  const drawPlaces = () => root?.querySelectorAll('.place').forEach((slot) => slot.drawPlace?.());

  /** In place of a button to a screen this user cannot use: why, and the text to send an admin. */
  function noAccess(r, block, text = lastRequest?.text) {
    const box = el('div', 'no-access');
    const others = block.kind === 'language' ? canTranslate(lastLanguage?.access) : [];
    box.append(el('div', 'warn', `${block.text}${others.length ? ` You can translate into ${others.join(', ')}: pick it under Translate into.` : ''}`));
    box.append(
      button('Copy request for admin', 'btn secondary', 'Copy a message with the text, the place, the language and the access you need', (ev) => {
        const b = ev.currentTarget;
        navigator.clipboard
          .writeText(requestText({ text, where: `${r.source}: ${r.title}` }, targetLang, block))
          .then(() => (b.textContent = 'Copied'))
          .catch(() => (b.textContent = 'Could not copy'));
      })
    );
    return box;
  }

  function placeButtons(r, text) {
    const out = [];
    const access = lastLanguage?.access;
    const block = gotoBlock(r.goto, targetLang, lastLanguage?.orgDefault, access);
    const noLink = r.linkText ? linkBlock(r.url, access) : null;
    if (block || (noLink && !r.goto)) out.push(noAccess(r, block || noLink, text));
    if (r.goto && !block) {
      out.push(
        button('Go to translation', 'btn', 'Open the exact translation screen and fill in the choices', (ev) => {
          const b = ev.currentTarget;
          b.textContent = 'Opening…';
          ask({ type: 'sftl:goto', goto: r.goto, lang: targetLang, orgDefault: lastLanguage?.orgDefault })
            .then((res) => {
              if (res?.error) throw new Error(res.error);
              b.textContent = 'Go to translation';
              if (res?.note) showCardNote(b, res.note);
            })
            .catch((e) => {
              b.textContent = 'Go to translation';
              showCardError(b, e.message);
              logEvent('error', 'panel', `Go to translation failed: ${e.message}`, { title: r.title, goto: r.goto, lang: targetLang });
            });
        })
      );
    }
    if (r.linkText && !noLink) {
      const a = el('a', r.goto ? 'btn secondary' : 'btn', r.linkText);
      a.href = new URL(r.url, ORG_ORIGIN).href;
      a.target = '_blank';
      a.rel = 'noopener';
      out.push(a);
    }
    return out;
  }

  // ---------- "Check this page" (issue #82): every text on the page, gaps first ----------

  function checkPageRow(fresh = false) {
    const row = el('div', 'actions check-start');
    row.append(
      button(fresh ? 'Check again' : 'Check this page', 'btn secondary', 'Look up every text on this page and list where each one is translated', (ev) => {
        const b = ev.currentTarget;
        b.disabled = true;
        ask({ type: 'sftl:checkPage', fresh }).catch((e) => {
          b.disabled = false;
          b.after(errorLine(e.message));
        });
      })
    );
    return row;
  }

  /** The progress line and bar of a running check. */
  function showProgress(panel, p) {
    panel.querySelector('.progress').textContent = p.phase === 'collect' ? 'Reading the texts on this page…' : `Checking ${p.done} of ${p.total} texts…`;
    panel.querySelector('.bar-fill').style.width = `${p.total ? Math.round((100 * p.done) / p.total) : 0}%`;
  }

  function buildCheck(p) {
    const panel = el('div', 'panel');
    const head = el('div', 'head');
    // Closing stops a running check, and its later messages do not open the panel again.
    head.append(
      el('div', 'title', 'Texts on this page'),
      closeButton(() => {
        checkClosed = true;
        lookupClosed = true;
        if (p.phase === 'collect' || p.phase === 'running') ask({ type: 'sftl:checkPageCancel' }, 3000).catch(() => {});
        dropPanel();
      })
    );
    panel.append(head);
    if (p.phase === 'collect' || p.phase === 'running') {
      panel.dataset.progress = '1';
      const bar = el('div', 'bar');
      bar.append(el('div', 'bar-fill'));
      const actions = el('div', 'actions');
      actions.append(
        button('Cancel', 'btn secondary', 'Stop checking. The texts checked so far are listed.', (ev) => {
          const b = ev.currentTarget;
          b.disabled = true;
          b.textContent = 'Stopping…';
          // Not stopped: the panel stays, so Cancel has to come back for another try.
          const again = () => {
            b.disabled = false;
            b.textContent = 'Cancel';
          };
          ask({ type: 'sftl:checkPageCancel' }, 3000).then((r) => r?.ok === false && again(), again);
        })
      );
      panel.append(el('div', 'muted progress'), bar, actions);
      showProgress(panel, p);
      return panel;
    }
    if (p.phase === 'error') {
      panel.append(el('div', 'error', p.message), checkPageRow(true), checkFoot());
      return panel;
    }

    const rows = p.rows || [];
    const c = p.counts || {};
    const viewing = p.language?.user;
    const other = viewing && p.language.orgDefault && viewing !== p.language.orgDefault;
    panel.append(
      el('div', 'muted', p.cancelled ? `Stopped: ${rows.length} of ${p.total} texts checked in ${p.seconds} s.` : `${rows.length} text${rows.length === 1 ? '' : 's'} checked in ${p.seconds} s.`)
    );
    if (p.overLimit) panel.append(el('div', 'muted', `The page shows ${p.found} texts: the first ${p.total} were checked.`));
    if (p.cut) panel.append(el('div', 'warn', PAGE_CUT));
    // What the lookups could not read (issue #188): a text that is only there shows as "No match found".
    if (p.warnings?.length) panel.append(el('div', 'warn', NOT_ALL_READ), ...p.warnings.map((w) => el('div', 'warn', w)));
    const gaps = [
      c.admin && `${c.admin} Admin work required`,
      c.missing && `${c.missing} not translated into ${langName(viewing)}`,
      c.nomatch && `${c.nomatch} with no match`,
      c.error && `${c.error} not checked`,
    ].filter(Boolean);
    if (gaps.length) panel.append(el('div', 'summary', `${gaps.join(' · ')}. These come first.`));
    else if (rows.length) panel.append(el('div', 'ok', 'Every text was found.'));
    if (viewing && !other) panel.append(el('div', 'muted', `You view the org default language (${langName(viewing)}). Switch to the language you test to see which texts have no translation in it.`));
    if (p.checkId && rows.length) {
      const actions = el('div', 'actions');
      actions.append(
        button('Open in new tab', 'btn', 'Show this list in a full-width tab, with filters, sorting and CSV export', (ev) => {
          const b = ev.currentTarget;
          ask({ type: 'sftl:openCheck', id: p.checkId }, 3000).catch((e) => showCardError(b, e.message));
        })
      );
      panel.append(actions);
    }
    panel.append(myLanguage(), languagePicker(p.language));

    const list = el('div', 'list');
    for (const r of rows) list.append(checkRow(r));
    if (!rows.length) list.append(el('div', 'muted', 'No texts to check on this page.'));
    panel.append(checkFilter(rows, list, viewing), list, checkPageRow(true), checkFoot());
    return panel;
  }

  /** "Show": all rows or those of one status. Rows are hidden, not drawn again, so open details and typed text stay. */
  function checkFilter(rows, list, viewing) {
    const statuses = statusChoices(rows, viewing);
    if (statuses.length < 2) return ''; // nothing to choose between
    const wrap = el('label', 'lang', 'Show ');
    const sel = el('select', 'lang-select');
    sel.append(new Option(`All (${rows.length})`, ''));
    for (const s of statuses) sel.append(new Option(`${s.name} (${s.count})`, s.status));
    sel.addEventListener('change', () => {
      rows.forEach((r, i) => (list.children[i].hidden = !!sel.value && r.status !== sel.value));
    });
    wrap.append(sel);
    return wrap;
  }

  function checkRow(r) {
    const row = el('div', `row row-${r.status}`);
    const top = el('div', 'row-top');
    top.append(el('span', 'row-text', r.text), el('span', `status s-${r.status}`, statusText(r)));
    row.append(top);
    const kind = KIND_TEXT[r.kind];
    if (r.card) {
      // No match: the top card is another text that shares words, so its buttons stay in Details.
      const nomatch = r.status === 'nomatch';
      row.append(el('div', 'muted', `${kind ? `${kind} · ` : ''}${nomatch ? 'Closest text: ' : ''}${r.card.source}: ${r.card.title}`));
      const actions = el('div', 'actions');
      actions.append(
        ...(nomatch ? [] : placeActions(r.card, r.text)),
        button('Details', 'link', 'Show the full card for this text', (ev) => {
          const b = ev.currentTarget;
          const open = row.querySelector('.card');
          if (open) {
            open.remove();
            b.textContent = 'Details';
          } else {
            row.append(card(r.card, r.text));
            b.textContent = 'Hide details';
          }
        })
      );
      row.append(actions);
    } else {
      row.append(el('div', 'muted', r.status === 'error' ? r.note : `${kind ? `${kind}. ` : ''}${NO_ENTRY}`));
    }
    return row;
  }

  function checkFoot() {
    const foot = el('div', 'foot');
    if (lastPayload?.state === 'results') {
      foot.append(
        button(`Back to "${lastPayload.text.length > 30 ? lastPayload.text.slice(0, 29) + '…' : lastPayload.text}"`, 'link', 'Show the last lookup again', () => renderPanel(lastPayload)),
        document.createTextNode(' · ')
      );
    }
    foot.append(
      button('Test log', 'link', 'Open the log of lookups and errors', (ev) => openFromPanel(ev.currentTarget, 'sftl:openLog')),
      el('span', 'muted version', ` · v${chrome.runtime.getManifest?.().version || '?'}`)
    );
    return foot;
  }

  // ---------- custom label editor (issue #25): save a translation through the Tooling API ----------

  const MAX_LABEL_VALUE = 1000;
  const CACHE_NOTE = 'Salesforce pages show the new text after Lightning refreshes its label cache, which takes a few minutes.';

  function toggleLabelEditor(c, r, b) {
    const open = c.querySelector('.editor');
    if (open) {
      open.remove();
      b.textContent = 'Edit translations';
      return;
    }
    b.textContent = 'Close editor';
    const box = el('div', 'editor');
    c.append(box);
    loadLabelEditor(box, r);
  }

  function loadLabelEditor(box, r) {
    box.replaceChildren(el('div', 'muted', 'Reading the label…'));
    ask({ type: 'sftl:labelEdit', op: 'load', labelId: r.goto.labelId }, 20000)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        renderLabelEditor(box, r, res);
      })
      .catch((e) => {
        box.replaceChildren(errorLine(e.message), button('Reload', 'link', 'Read the label again', () => loadLabelEditor(box, r)));
      });
  }

  function renderLabelEditor(box, r, ed) {
    // The card's "Go to translation" opens Edit or New by these Ids: keep them in step with the org.
    r.goto.existing = Object.fromEntries(ed.languages.filter((l) => l.id).map((l) => [l.code, l.id]));
    const head = el('div', 'edit-head');
    head.append(
      el('span', 'muted', `${langName(ed.label.language)} (the label's own language): "${ed.label.value}"`),
      button('Reload', 'link', 'Read the label again from Salesforce', () => loadLabelEditor(box, r))
    );
    box.replaceChildren(head);
    if (!ed.languages.length) {
      box.append(el('div', 'muted', "No active translation languages besides the label's own language. Setup → Translation Language Settings adds and activates them."));
      return;
    }
    for (const lang of ed.languages) box.append(languageRow(box, r, lang));
  }

  function languageRow(box, r, lang) {
    return translationRow({
      lang,
      current: lang.value,
      max: MAX_LABEL_VALUE,
      removable: !!lang.id,
      send: (op, text) =>
        ask({ type: 'sftl:labelEdit', op, labelId: r.goto.labelId, language: lang.code, value: op === 'remove' ? null : text }, 30000).then((res) => {
          if (res?.error) throw new Error(res.error);
          // Show the org's values, read back after the write; text typed in the other boxes stays.
          keepTyped(box, () => renderLabelEditor(box, r, res.editor));
          showRowStatus(
            box,
            lang.code,
            op === 'remove'
              ? `Removed. Salesforce has no ${lang.name} translation for this label now. ${CACHE_NOTE}`
              : res.saved == null
                ? 'Saved, but the read-back did not return it yet. Click Reload.'
                : `Saved. Salesforce now has: "${res.saved}". ${CACHE_NOTE}`
          );
        }),
      onError: (op, e) => logEvent('error', 'panel', `Label ${op} failed: ${e.message}`, { title: r.title, lang: lang.code }),
    });
  }

  /** Draws the editor again with `draw`, then puts back text typed but not saved in the other boxes. */
  function keepTyped(box, draw) {
    const key = (row) => `${row.dataset.group ?? ''}|${row.dataset.lang}`;
    const typed = new Map([...box.querySelectorAll('.edit-row')].filter((row) => row.querySelector('textarea')?.dataset.dirty === '1').map((row) => [key(row), row.querySelector('textarea').value]));
    draw();
    for (const row of box.querySelectorAll('.edit-row')) {
      const ta = row.querySelector('textarea');
      if (!ta || !typed.has(key(row))) continue;
      ta.value = typed.get(key(row));
      ta.dispatchEvent(new Event('input'));
    }
  }

  /** The saved message on the row of `code` (in group `group`) after the editor was drawn again. */
  function showRowStatus(box, code, text, group = null) {
    const fresh = [...box.querySelectorAll('.edit-row')].find((x) => x.dataset.lang === code && (group == null || x.dataset.group === String(group)));
    const msg = fresh?.querySelector('.edit-status');
    if (!msg) return;
    msg.className = 'ok edit-status';
    msg.textContent = text;
    announce(text);
  }

  /**
   * One language's text box with Save (and Remove when `removable`): the editor row of #25, shared by the custom
   * label and Translation Workbench editors. `send(op, text)` writes and draws the editor again; when it
   * fails, the row shows the error and can be used again.
   */
  /**
   * One language's edit box. `max`: the longest translation Salesforce takes; `tooLong`: the message when the typed
   * text is longer (it names the limit). No maxLength on the box: it would cut pasted text without a word.
   * `onRemove(status, button)`: Remove does that instead of writing (Workbench, issue #102: one click, as it only
   * opens the Translate page).
   */
  function translationRow({ lang, current, max, tooLong, removable, send, onError, onRemove, grammar }) {
    const row = el('div', 'edit-row');
    const head = el('div', 'edit-head');
    head.append(el('span', 'edit-lang', `${lang.name} (${lang.code})`), el('span', 'muted', current != null ? 'Translated' : 'No translation yet'));
    // A Rename Tabs name (issue #21): the gender and starts-with saved with it in this language (grammarLine).
    const grammarRow = grammar?.text
      ? el('div', grammar.missing.length ? 'warn grammar' : 'muted grammar', grammar.missing.length ? `${grammar.text}. Salesforce builds articles (le/la, der/die/das) from the ${grammar.missing.join(' and ')}: pick it on Rename Tabs and Labels (Go to translation).` : grammar.text)
      : null;
    const ta = el('textarea', 'edit-text');
    ta.rows = 2;
    ta.value = current ?? '';
    ta.setAttribute('aria-label', `${lang.name} translation`);
    const count = el('span', 'muted edit-count');
    const status = el('div', 'muted edit-status');
    const save = button('Save', 'btn', `Save the ${lang.name} translation in Salesforce`, () => run('save'));
    const acts = el('div', 'actions');
    acts.append(save);
    let remove = null;
    if (removable && onRemove) {
      remove = button('Remove', 'btn secondary', `Open the Translate page with the steps to clear the ${lang.name} translation`, () => onRemove(status, remove));
      acts.append(remove);
    } else if (removable) {
      remove = button('Remove', 'btn secondary', `Delete the ${lang.name} translation in Salesforce`, () => {
        // Two clicks: a removed translation can only be typed again.
        if (remove.dataset.armed !== '1') {
          remove.dataset.armed = '1';
          remove.textContent = 'Click again to remove';
          status.textContent = '';
          return;
        }
        run('remove');
      });
      acts.append(remove);
    }
    acts.append(count);
    let overShown = false;
    const update = () => {
      const n = ta.value.length;
      const over = n > max;
      count.textContent = `${n} / ${max}`;
      count.classList.toggle('over', over);
      save.disabled = over || !ta.value.trim() || ta.value === (current ?? '');
      ta.dataset.dirty = ta.value === (current ?? '') ? '' : '1';
      if (over) {
        status.className = 'error edit-status';
        status.textContent = tooLong || `A translation holds at most ${max} characters.`;
      } else if (overShown) {
        status.className = 'muted edit-status';
        status.textContent = '';
      }
      overShown = over;
    };
    ta.addEventListener('input', () => {
      delete ta.dataset.warned; // new typing: Escape warns again
      row.querySelector('.esc-warn')?.remove();
      update();
    });
    update();

    function run(op) {
      save.disabled = true;
      if (remove) remove.disabled = true;
      status.className = 'muted edit-status';
      status.textContent = op === 'remove' ? 'Removing…' : 'Saving…';
      // The row being saved is drawn fresh from the org: it is not typed text to keep.
      ta.dataset.dirty = '';
      if (op === 'save') ta.dataset.saving = '1';
      delete ta.dataset.warned;
      row.querySelector('.esc-warn')?.remove();
      send(op, ta.value).catch((e) => {
        delete ta.dataset.saving;
        delete ta.dataset.warned;
        row.querySelector('.esc-warn')?.remove();
        status.className = 'error edit-status';
        status.textContent = e.message;
        announce(e.message);
        update();
        if (remove) {
          remove.disabled = false;
          remove.dataset.armed = '';
          remove.textContent = 'Remove';
        }
        onError?.(op, e, status, ta.value);
      });
    }

    row.dataset.lang = lang.code;
    row.append(head, ...(grammarRow ? [grammarRow] : []), ta, acts, status);
    return row;
  }

  // ---------- Translation Workbench editor (issue #29): save through the Metadata API ----------

  const RENAME_EDIT_KINDS = new Set(['renamedObject', 'renamedField']);
  // Kinds whose rows offer no Remove: Rename Tabs names (only the page's Reset clears one) and bot texts (issue #16:
  // no Translate page holds them; the card's Go to translation opens the bot builder's row).
  const NO_REMOVE_KINDS = new Set([...RENAME_EDIT_KINDS, 'botText']);

  /** Go to translation for a Rename Tabs name Salesforce takes only with more picked (issue #32): the page opens with `typed` filled in. */
  function renameFillButton(r, lang, typed) {
    const b = button('Go to translation', 'btn secondary', `Open Rename Tabs and Labels in ${lang.name} with your text filled in`, () => {
      b.disabled = true;
      ask({ type: 'sftl:goto', goto: r.goto, lang: lang.code, orgDefault: lastLanguage?.orgDefault, value: typed })
        .then((res) => {
          if (res?.error) throw new Error(res.error);
        })
        .catch((e) => {
          showCardError(b, e.message);
          logEvent('error', 'panel', `Go to translation failed: ${e.message}`, { title: r.title, goto: r.goto, lang: lang.code });
        })
        .finally(() => (b.disabled = false));
    });
    const wrap = el('div', 'actions');
    wrap.append(b);
    return wrap;
  }

  const WORKBENCH_CACHE_NOTE = 'Salesforce pages in that language show the new text after a reload; Lightning can take a few minutes to refresh its label cache.';

  function toggleWorkbenchEditor(c, r, b) {
    const open = c.querySelector('.editor');
    if (open) {
      open.remove();
      b.textContent = 'Edit translations';
      return;
    }
    b.textContent = 'Close editor';
    const box = el('div', 'editor');
    c.append(box);
    loadWorkbenchEditor(box, r);
  }

  // An org with its own namespace: a read can be a retrieve of up to 2 minutes, and a save has two (translationRead.js).
  const WORKBENCH_LOAD_MS = 150 * 1000;
  const WORKBENCH_SAVE_MS = 290 * 1000;
  function loadWorkbenchEditor(box, r, after = null) {
    box.replaceChildren(el('div', 'muted', 'Reading the translations…'));
    ask({ type: 'sftl:workbenchEdit', op: 'load', target: r.edit }, WORKBENCH_LOAD_MS)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        renderWorkbenchEditor(box, r, res);
        after?.();
      })
      .catch((e) => {
        box.replaceChildren(errorLine(e.message), button('Reload', 'link', 'Read the translations again', () => loadWorkbenchEditor(box, r)));
      });
  }

  function renderWorkbenchEditor(box, r, ed) {
    const head = el('div', 'edit-head');
    head.append(
      el('span', 'muted', 'Saved in Salesforce through the Metadata API, one translation at a time.'),
      button('Reload', 'link', 'Read the translations again from Salesforce', () => loadWorkbenchEditor(box, r))
    );
    box.replaceChildren(head);
    if (!ed.languages.length) {
      box.append(el('div', 'muted', 'No active translation languages besides the org default language. Setup → Translation Language Settings adds and activates them.'));
      return;
    }
    ed.items.forEach((item, i) => {
      // A section name is in each page layout that has it, with its own translation there.
      if (item.layout) box.append(el('div', 'edit-lang', `Page layout: ${item.layout}`));
      for (const lang of ed.languages) {
        const row = translationRow({
          lang,
          current: item.values[lang.code],
          max: item.max,
          tooLong: item.tooLong,
          // Rename Tabs names (issue #32): only the page's Reset clears one, and it clears the object's every name.
          removable: item.values[lang.code] != null && !NO_REMOVE_KINDS.has(item.target.kind),
          grammar: item.grammar?.[lang.code] || null,
          onRemove: (status, b) => guidedRemove(box, r, item, i, lang, status, b),
          send: (op, text) =>
            ask({ type: 'sftl:workbenchEdit', op: 'save', target: item.target, language: lang.code, value: text }, WORKBENCH_SAVE_MS).then((res) => {
              if (res?.error) throw Object.assign(new Error(res.error), { code: res.code || null });
              dropPendingRemove(box, i, lang.code); // a new value replaces a Remove not done yet
              const message = !res.readBack
                ? 'Saved, but the read-back failed. Click Reload.'
                : res.saved == null
                  ? 'Saved, but Salesforce shows no translation yet. Click Reload.'
                  : `Saved. Salesforce now has: "${res.saved}". ${res.note || WORKBENCH_CACHE_NOTE}`;
              const show = () => showRowStatus(box, lang.code, message, i);
              // The editor read again after the save; when that read failed, read it once more.
              if (res.editor) {
                keepTyped(box, () => renderWorkbenchEditor(box, r, res.editor));
                show();
              } else loadWorkbenchEditor(box, r, show);
            }),
          onError: (op, e, status, typed) => {
            if (e.code === 'RENAME_FIRST') status.append(renameFillButton(r, lang, typed));
            logEvent('error', 'panel', `Workbench save failed: ${e.message}`, { title: r.title, lang: lang.code, edit: item.target });
          },
        });
        row.dataset.group = String(i);
        box.append(row);
      }
    });
  }

  // ---------- guided Remove (issue #102): the Metadata API cannot clear a Workbench translation ----------
  // Remove opens the Translate page at that one value; back on this tab, the editor reads it again.

  // One entry per editor row with a Remove not yet seen done: { box, r, code, name, group, reading, again }.
  const pendingRemoves = new Set();
  const findPending = (box, group, code) => [...pendingRemoves].find((p) => p.box === box && p.group === group && p.code === code);
  const dropPendingRemove = (box, group, code) => pendingRemoves.delete(findPending(box, group, code));
  const rowStatus = (box, group, code) => [...box.querySelectorAll('.edit-row')].find((x) => x.dataset.lang === code && x.dataset.group === String(group))?.querySelector('.edit-status');

  const removeSteps = (name) => [
    'On the Translate page that opened, double-click the translation cell of the marked row.',
    'Delete all the text, then click Save.',
    `Come back to this tab: the panel reads the ${name} translation again.`,
  ];

  /** Remove's steps, with Check again, in a row's status. */
  function showRemoveSteps(p, status, intro) {
    const ol = el('ol', 'steps');
    removeSteps(p.name).forEach((t) => ol.append(el('li', '', t)));
    status.className = 'muted edit-status';
    announce([intro, ...removeSteps(p.name)].join(' '));
    status.replaceChildren(el('div', '', intro), ol, button('Check again', 'link', `Read the ${p.name} translation again from Salesforce`, () => rereadRemoved(p)));
  }

  function guidedRemove(box, r, item, group, lang, status, b) {
    b.disabled = true;
    b.textContent = 'Opening…';
    ask({ type: 'sftl:workbenchRemove', goto: r.goto, lang: lang.code, layout: item.layout })
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        dropPendingRemove(box, group, lang.code);
        const p = { box, r, code: lang.code, name: lang.name, group };
        pendingRemoves.add(p);
        showRemoveSteps(p, status, `Salesforce clears a Workbench translation only on its Translate page. To remove the ${lang.name} translation:`);
      })
      .catch((e) => {
        status.className = 'error edit-status';
        status.textContent = e.message;
        announce(e.message);
        logEvent('error', 'panel', `Workbench Remove failed: ${e.message}`, { title: r.title, lang: lang.code, edit: item.target });
      })
      .finally(() => {
        b.disabled = false;
        b.textContent = 'Remove';
      });
  }

  /**
   * Draws the editor again and puts back each other row's message (a save's, another Remove's steps): the
   * nodes themselves, so their buttons keep working.
   */
  function redrawKeepingStatus(box, draw) {
    const kept = [...box.querySelectorAll('.edit-row')]
      .map((row) => ({ group: row.dataset.group, code: row.dataset.lang, status: row.querySelector('.edit-status') }))
      .filter((k) => k.status?.childNodes.length);
    keepTyped(box, draw);
    for (const k of kept) {
      const fresh = rowStatus(box, k.group, k.code);
      if (fresh && !fresh.childNodes.length) {
        fresh.className = k.status.className;
        fresh.replaceChildren(...k.status.childNodes);
      }
    }
  }

  /** Reads the translation of a pending Remove again and says whether Salesforce still has it. */
  function rereadRemoved(p) {
    if (!pendingRemoves.has(p)) return;
    if (!p.box.isConnected) return void pendingRemoves.delete(p);
    // A return while a read is under way: read once more after it, as the value can have changed since.
    if (p.reading) return void (p.again = true);
    p.reading = true;
    p.again = false;
    ask({ type: 'sftl:workbenchEdit', op: 'reread', target: p.r.edit, language: p.code }, WORKBENCH_LOAD_MS)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        if (!pendingRemoves.has(p)) return; // saved over or removed meanwhile
        redrawKeepingStatus(p.box, () => renderWorkbenchEditor(p.box, p.r, res));
        const status = rowStatus(p.box, p.group, p.code);
        const left = res.items[p.group]?.values[p.code];
        if (left == null) {
          pendingRemoves.delete(p);
          showRowStatus(p.box, p.code, `Removed. Salesforce has no ${p.name} translation now. ${WORKBENCH_CACHE_NOTE}`, p.group);
        } else if (status) showRemoveSteps(p, status, `Salesforce still has "${left}" for ${p.name}. To remove it:`);
      })
      .catch((e) => {
        const status = rowStatus(p.box, p.group, p.code);
        if (status) {
          status.className = 'error edit-status';
          announce(e.message);
          status.replaceChildren(el('div', '', e.message), button('Check again', 'link', 'Read the translation again from Salesforce', () => rereadRemoved(p)));
        }
      })
      .finally(() => {
        p.reading = false;
        if (p.again) rereadRemoved(p);
      });
  }

  // Back on this tab after the Translate page: read each pending Remove again.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) for (const p of [...pendingRemoves]) rereadRemoved(p);
  });

  // ---------- the user's own Salesforce language (issue #46) ----------

  /** "Switch my language": a picker and Switch back. Saves the signed-in user's own language, then reloads the page. Not on a site page: that shows the site user's language. */
  function myLanguage() {
    if (ON_SITE) return '';
    const wrap = el('div', 'my-lang');
    const b = button('Switch my language', 'link', 'View Salesforce in another language, then switch back', () => {
      const open = wrap.querySelector('.editor');
      if (open) {
        open.remove();
        b.textContent = 'Switch my language';
        return;
      }
      b.textContent = 'Close language switch';
      const box = el('div', 'editor');
      wrap.append(box);
      loadMyLanguage(box);
    });
    wrap.append(b);
    return wrap;
  }

  function loadMyLanguage(box) {
    box.replaceChildren(el('div', 'muted', 'Reading your language…'));
    ask({ type: 'sftl:myLanguage', op: 'load' }, 20000)
      .then((res) => {
        if (res?.error) throw new Error(res.error);
        renderMyLanguage(box, res);
      })
      .catch((e) => {
        box.replaceChildren(errorLine(e.message), button('Reload', 'link', 'Read your language again', () => loadMyLanguage(box)));
      });
  }

  function renderMyLanguage(box, me) {
    // The user name says whose language changes (an admin can be logged in as someone else).
    box.replaceChildren(el('div', 'muted', `${me.username}: ${langName(me.current)}`));
    if (me.blocked) {
      box.append(el('div', 'error', me.blocked));
      return;
    }
    const sel = el('select', 'lang-select');
    sel.setAttribute('aria-label', 'My Salesforce language');
    const others = me.languages.filter((c) => c !== me.current).sort((a, b) => langName(a).localeCompare(langName(b)));
    sel.append(new Option('Pick a language', ''));
    others.forEach((code) => sel.append(new Option(`${langName(code)} (${code})`, code)));
    const go = button('Switch', 'btn', 'Save this language on your Salesforce user, then reload the page', () => send({ op: 'switch', language: sel.value }));
    const back = me.before ? button(`Switch back to ${langName(me.before)}`, 'btn secondary', 'Save the language you had before, then reload the page', () => send({ op: 'back' })) : null;
    const status = el('div', 'muted', 'Changes the language of all your Salesforce pages and reloads this one. Save your work on this page first.');
    const update = (busy = false) => {
      sel.disabled = busy;
      go.disabled = busy || !sel.value;
      if (back) back.disabled = busy;
    };
    sel.addEventListener('change', () => update());
    update();
    const acts = el('div', 'actions');
    acts.append(sel, go);
    if (back) acts.append(back);
    box.append(acts, status);

    function send(change) {
      update(true);
      status.className = 'muted';
      status.textContent = 'Saving…';
      ask({ type: 'sftl:myLanguage', username: me.username, ...change }, 30000)
        .then((res) => {
          if (res?.error) throw new Error(res.error);
          status.className = 'ok';
          status.textContent = `Saved: ${langName(res.language)}. Reload this page to see it.`;
          location.reload();
        })
        .catch((e) => {
          status.className = 'error';
          status.textContent = e.message;
          announce(e.message);
          update();
        });
    }
  }

  // ---------- target language ----------

  let targetLang = '';
  let lastLanguage = null;
  // The language picked in "Translate into" (issue #124): null until one is picked, '' is "(choose on the page)".
  // background.js keeps it until the browser closes, so every redraw, page and tab starts on it.
  let chosenLang = null;
  let picks = 0;

  /**
   * Starts on the language picked before. Until one is picked: the language the user views the page in, as the cards say ("Language: French (the language you
   * are viewing now)"), else the org's default language; every other language can be picked. Issue #2: it was the
   * org default, so a French user's Go to translation opened the English rows.
   */
  function languagePicker(language) {
    lastLanguage = language || null;
    const orgDefault = language?.orgDefault || '';
    const wrap = el('label', 'lang', 'Translate into ');
    const sel = el('select', 'lang-select');
    for (const [text, code] of languageOptions(orgDefault, language?.user || null)) sel.append(new Option(text, code));
    const show = () => {
      // A pick from another org may name a language this list does not have.
      const offered = [...sel.options].some((o) => o.value === chosenLang);
      targetLang = offered ? chosenLang : language?.user || orgDefault;
      sel.value = targetLang;
      drawPlaces();
    };
    show();
    sel.addEventListener('change', () => {
      picks += 1;
      chosenLang = targetLang = sel.value;
      const reasons = () => [...root.querySelectorAll('.no-access .warn')].map((e) => e.textContent);
      const before = reasons();
      drawPlaces();
      // The focus stays on this list: a screen reader is told the reasons this language brought (issue #198).
      const added = new Set(reasons().filter((t) => !before.includes(t)));
      if (added.size) announce([...added].join(' '));
      ask({ type: 'sftl:translateInto', lang: chosenLang }, 3000).catch(() => {});
    });
    // Another tab, or the page before this one, may have picked. A pick made while this asks wins.
    const asked = picks;
    ask({ type: 'sftl:translateInto' }, 3000)
      .then((res) => {
        if (picks !== asked || typeof res?.lang !== 'string') return;
        chosenLang = res.lang;
        show();
      })
      .catch(() => {});
    wrap.append(sel);
    return wrap;
  }

  function badgeClass(source) {
    return (
      {
        'Custom Labels': 'b-label',
        'Rename Tabs and Labels': 'b-rename',
        'Translation Workbench': 'b-workbench',
        'Einstein Bot Builder': 'b-workbench',
        'Workbench Override (package)': 'b-override',
        'Data Translation (record data)': 'b-data',
        'Custom translation object': 'b-data',
        'Admin work required to translate': 'b-none',
        'Owned by Salesforce': 'b-none',
      }[source] || 'b-context'
    );
  }

  function confidenceText(c) {
    // "Same text" (not "Exact match"): equal words do not prove this is where the text comes from.
    return { confirmed: 'Confirmed Location', 'confirmed-none': 'Not Translatable', exact: 'Same text', partial: 'Similar text', context: 'From page area' }[c] || c;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text; // never innerHTML: org data may contain markup
    return e;
  }

  function showCardNote(fromEl, message) {
    const actions = fromEl.closest('.actions');
    actions?.parentElement.querySelector('.card-note')?.remove();
    actions?.after(el('div', 'muted card-note', message));
    announce(message);
  }

  /** A footer link that opens a page of the extension: says why when it did not open. */
  function openFromPanel(b, type) {
    const drop = () => b.parentElement.querySelector('.foot-error')?.remove();
    drop(); // an earlier link's failure no longer says anything
    ask({ type }, 3000)
      .then((r) => {
        if (!r?.ok) throw new Error('This page did not give the address of its org, so the report did not open. Open it from the extension icon on a Salesforce page.');
      })
      .catch((e) => {
        const line = errorLine(e.message);
        line.classList.add('foot-error');
        drop(); // one line, however often it was clicked
        b.parentElement.append(line); // below the links, not between them
      });
  }

  // ---------- "Report a problem": copy a report to send to whoever shared the extension ----------
  let lastPayload = null;

  async function reportProblem(b) {
    const p = lastPayload || {};
    const h = p.hints || {};
    let recent = '';
    try {
      recent = (await ask({ type: 'sftl:getLog', limit: 15 }, 3000))?.text || '';
    } catch {}
    const lines = [
      `Looked up: "${p.text || ''}"`,
      `Page: ${location.host}${location.pathname}`,
      p.state === 'error' ? null : `Translate into: ${targetLang || '(choose on the page)'} · viewing ${p.language?.user || '?'} · org default ${p.language?.orgDefault || '?'}`,
      p.state === 'error' ? null : `Objects searched: ${(p.contextObjects || []).join(', ') || 'none'}${p.orgIndex?.at ? ` · org-wide data read ${new Date(p.orgIndex.at).toISOString()}` : ''}`,
      `Clicked element: ${(h.tags || []).filter((t) => t.includes('-')).slice(0, 6).join(' > ') || '(none)'}`,
      h.selectionNames?.length ? `Page metadata: ${h.selectionNames.join(', ')}` : null,
      h.componentIds?.length ? `Lightning components: ${h.componentIds.slice(0, 3).join(', ')}` : null,
      p.areas?.length ? `Areas: ${p.areas.join(', ')}` : null,
      p.state === 'error' ? `Error shown: ${p.message}` : null,
      '',
      'Results shown:',
      ...(p.results || []).map((r, i) => `  ${i + 1}. ${r.confidence} | ${r.source} | ${r.title}`),
      ...(p.overflow || []).map((k) => `  (${k.total - k.cards.length} of ${k.total} ${k.kind} shown; the other ${k.cards.length} behind "Show the other ${k.cards.length}")`),
      p.more?.length ? `  (+${p.more.length} similar texts behind the "Show similar" button)` : null,
      ...(p.warnings || []).map((w) => `Warning: ${w}`),
      '',
      `Extension version: ${chrome.runtime.getManifest?.().version || '?'}`,
      '',
      recent,
    ].filter((x) => x !== null);
    const report = lines.join('\n');
    let copied = false;
    try {
      await navigator.clipboard.writeText(report);
      copied = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = report;
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand('copy');
      ta.remove();
    }
    // No web page is opened: the person who got the extension as a zip has no access to the repository,
    // and the looked-up text can be record data, so it never goes into a URL.
    logEvent('info', 'panel', 'Copied a problem report', { text: p.text, copied });
    const note = copied
      ? 'Report copied. Paste it (Ctrl+V) into an email or chat to the person who sent you the extension, and add a sentence about what was wrong. Screenshots: Win+Shift+S, then Ctrl+V.'
      : 'Could not copy the report. Open Test log → Copy all, then paste it into an email or chat to the person who sent you the extension.';
    b.parentElement.querySelector('.report-note')?.remove();
    b.parentElement.append(el('div', 'muted report-note', note));
    announce(note);
  }

  function showCardError(fromEl, message) {
    const actions = fromEl.closest('.actions');
    actions?.parentElement.querySelector('.card-error')?.remove();
    actions?.after(el('div', 'error card-error', message));
    announce(message);
  }

  function closeButton(onClick) {
    const b = button('×', 'icon', 'Close', onClick);
    b.setAttribute('aria-label', 'Close');
    return b;
  }

  function button(text, cls, title, onClick) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  }

  function style() {
    const s = document.createElement('style');
    s.textContent = `
      :host { all: initial; }
      /* Salesforce Capability Pack's light colors and our orange --accent (theme.css), the orange of the "Update this" arrow: the panel stays light, as Salesforce pages are. */
      .panel { --bg: #f6f3ec; --panel: #fffdf8; --raised: #efeadf; --text: #1f1b16; --muted: #5f574b; --line: rgba(31,27,22,.14); --edge: rgba(31,27,22,.35); --field-edge: #857c6e;
        --accent: #ff9a3c; --accent-text: #3a1d00; --link: #2f4a74; --risk: #9b2c2c; --good: #3f6b3a; --good-bg: #e9efe1; --warn: #a4461a; --warn-bg: #fbece0; }
      /* 400px wide, less in a window narrower than 432px (or zoomed in), so the left edge stays on screen (issue #187). */
      .panel { width: 400px; max-width: calc(100vw - 32px); max-height: calc(100vh - 96px); overflow: auto; background: var(--bg); color: var(--text); color-scheme: light;
        border: 1px solid var(--edge); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.18);
        font: 13px/1.4 "SFTL Plex Sans", system-ui, "Segoe UI", Arial, sans-serif; padding: 12px; box-sizing: border-box; }
      .panel :focus-visible { outline: 2px solid var(--text); outline-offset: 1px; }
      .panel:focus-visible { outline: 2px solid var(--text); outline-offset: -3px; }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .head { display: flex; justify-content: space-between; align-items: center; }
      .title { font-weight: 700; font-size: 15px; }
      .query { margin: 6px 0; font-style: italic; word-break: break-word; }
      .muted { color: var(--muted); font-size: 12px; margin: 2px 0; word-break: break-word; }
      .error { color: var(--risk); margin-top: 8px; word-break: break-word; }
      .warn { color: var(--warn); background: var(--warn-bg); border-radius: 4px; padding: 4px 6px; font-size: 12px; margin-top: 6px; overflow-wrap: anywhere; }
      .list { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
      .card { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; }
      .card-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
      .card-title { font-weight: 600; margin-top: 4px; word-break: break-word; }
      .badge { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 10px; color: var(--panel); }
      .b-label { background: #3b5b8c; } .b-rename { background: var(--good); } .b-workbench { background: #6a4a80; }
      .b-none { background: #6f6659; } .b-override { background: #8c3f6a; } .b-data { background: #2c686b; } .b-context { background: #8f5a00; }
      .conf { font-size: 11px; color: var(--muted); } .conf.exact { color: var(--good); font-weight: 600; }
      .card-confirmed { border: 2px solid var(--good); background: var(--good-bg); box-shadow: 0 0 0 3px rgba(63,107,58,.15); }
      .conf.confirmed { font-size: 12px; font-weight: 700; color: var(--panel); background: var(--good); padding: 2px 8px; border-radius: 10px; }
      .conf.confirmed::before { content: '\\2713  '; }
      .card-confirmed-none { border: 2px solid var(--warn); background: var(--warn-bg); box-shadow: 0 0 0 3px rgba(164,70,26,.15); }
      .conf.confirmed-none { font-size: 12px; font-weight: 700; color: var(--panel); background: #6f6659; padding: 2px 8px; border-radius: 10px; }
      .steps { margin: 6px 0 4px 18px; padding: 0; overflow-wrap: anywhere; } .steps li { margin: 1px 0; }
      .notes { margin: 4px 0 0 16px; padding: 0; color: var(--muted); font-size: 12px; word-break: break-word; }
      .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
      .btn { background: var(--accent); color: var(--accent-text); border: 0; border-radius: 4px; padding: 4px 10px; font: inherit; font-size: 12px;
        cursor: pointer; text-decoration: none; max-width: 100%; overflow-wrap: anywhere; text-align: left; }
      .place { display: contents; }
      .no-access { flex-basis: 100%; }
      .no-access .warn { margin: 0 0 6px; }
      .btn.secondary { background: var(--panel); color: var(--text); border: 1px solid var(--edge); }
      .icon { background: none; border: 0; font-size: 20px; cursor: pointer; color: var(--muted); line-height: 1; }
      .lang { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; margin: 4px 0; }
      .lang-select { background: var(--panel); color: var(--text); border: 1px solid var(--field-edge); border-radius: 4px; font: inherit; font-size: 12px; padding: 2px; max-width: min(240px, 100%); min-width: 0; }
      .foot { margin-top: 8px; text-align: right; }
      .link { background: none; border: 0; color: var(--link); cursor: pointer; font: inherit; font-size: 12px; padding: 0; }
      .rest { margin-top: 4px; } .rest .link { padding: 4px 0; text-align: left; }
      .editor { margin-top: 8px; border-top: 1px solid var(--line); padding-top: 6px; display: flex; flex-direction: column; gap: 8px; }
      .edit-head { display: flex; justify-content: space-between; gap: 6px; }
      .edit-lang { font-weight: 600; }
      .edit-text { width: 100%; box-sizing: border-box; font: inherit; font-size: 12px; padding: 4px; background: var(--panel); color: var(--text); border: 1px solid var(--field-edge); border-radius: 4px; resize: vertical; margin-top: 2px; }
      .edit-count { margin-left: auto; align-self: center; }
      .edit-count.over { color: var(--risk); font-weight: 600; }
      .my-lang { margin: 2px 0 4px; }
      .my-lang .actions { margin-top: 0; }
      .btn:disabled { opacity: .45; cursor: default; }
      .ok { color: var(--good); font-size: 12px; margin: 2px 0; word-break: break-word; }
      .check-start { margin: 4px 0; }
      .summary { font-size: 12px; font-weight: 600; color: var(--warn); margin: 4px 0; }
      .bar { height: 6px; background: var(--line); border-radius: 3px; overflow: hidden; margin: 6px 0; }
      .bar-fill { height: 100%; background: var(--accent); }
      .row { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; }
      .row-admin, .row-missing { border-left: 4px solid var(--warn); }
      .row-nomatch, .row-error { border-left: 4px solid var(--edge); }
      .row-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; }
      .row-text { font-weight: 600; word-break: break-word; }
      .row .card { margin-top: 6px; }
      .status { font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 10px; white-space: nowrap; }
      .s-admin, .s-missing { background: var(--warn-bg); color: var(--warn); }
      .s-nomatch, .s-error, .s-salesforce { background: var(--raised); color: var(--muted); }
      .s-ok { background: var(--good-bg); color: var(--good); }
    `;
    return s;
  }

  globalThis.sftlAutofill.start(); // src/autofill.js
})();
