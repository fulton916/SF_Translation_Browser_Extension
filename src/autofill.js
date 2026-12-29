// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Auto-fill after "Go to translation". background.js stores a pending target for the new tab. The Setup page loads in an
// iframe; when that frame's page matches, pick the dropdowns and highlight the row.
// Nothing is ever saved: the user types the translation and clicks Save.
// Content script, loaded before content.js, which starts it (a classic script there, no import/export).
globalThis.sftlAutofill = (() => {
  const { logEvent, ask, deepFind, toast } = globalThis.sftlPageTools; // src/pageTools.js
  const { refusedText } = globalThis.sftlGotoAccess; // src/gotoAccess.js

  // A standard object's rename page, and a custom object's (one page, no Step 2).
  const RENAME_EDIT_PAGES = /^\/(_ui\/common\/i18n\/RenameTabStageManager|_ui\/core\/i18n\/entity\/RenameEntityUi\/e)/;
  const AUTOFILL_PAGES = /^\/(chatbots\/botBuilder\.app|i18n\/(TranslationWorkbench|LabelWorkbenchOverride)\.apexp|_ui\/common\/i18n\/RenameTabStageManager|_ui\/core\/i18n\/entity\/RenameEntityUi\/e|ui\/setup\/RenameTabPage|01j\w*\/e|lightning\/r\/)/;

  /** Fills this page if it is one Go to translation opened. Once per page, as sftlTargetCapture.start. */
  function start() {
    if (!AUTOFILL_PAGES.test(location.pathname)) return;
    chrome.runtime.sendMessage({ type: 'sftl:pending' }, (p) => {
      if (chrome.runtime.lastError || !p) return;
      logEvent('info', 'auto-fill', `Started ${p.page}${p.componentLabel ? ' / ' + p.componentLabel : ''}${p.object ? ' / ' + p.object : ''}`, {
        lang: p.lang, rows: p.rows, package: p.package, hidden: document.hidden,
      });
      let hiddenDuringRun = document.hidden;
      const onVis = () => document.hidden && (hiddenDuringRun = true);
      document.addEventListener('visibilitychange', onVis);
      const attempt = () => runAutofill(p);
      attempt()
        .catch(async (e) => {
          // You switched tabs while it ran: wait until you are back, then try once more.
          if (!hiddenDuringRun) throw e;
          logEvent('warn', 'auto-fill', `Failed while the tab was in the background (${e.message}). Retrying when you return.`);
          await whenVisible();
          return attempt();
        })
        .catch((e) => {
          toast(`Auto-fill stopped: ${e.message}`, true, false);
          logEvent('error', 'auto-fill', `Stopped: ${e.message}`, { page: p.page, component: p.componentLabel, object: p.object, rows: p.rows, lang: p.lang }, e.stack);
          finish();
        })
        .finally(() => document.removeEventListener('visibilitychange', onVis));
    });
  }

  // Read lastError in every callback so Chrome does not list "Unchecked runtime.lastError" under Errors.
  const quietSend = (msg) =>
    new Promise((res) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => res(chrome.runtime.lastError ? null : r));
      } catch {
        res(null);
      }
    });
  const patch = (obj) => quietSend({ type: 'sftl:pendingUpdate', patch: obj });
  const finish = () => quietSend({ type: 'sftl:pendingUpdate', done: true });
  const norm = (s) => String(s ?? '').replace(/[\s ]+/g, ' ').trim().replace(/^\*\s*/, '').toLowerCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Salesforce let this user open the screen but not translate on it, or refused the page (issue #181). */
  function refused(p, said) {
    toast(refusedText(p.package ? 'override' : p.page, p.lang, p.orgDefault, said), true);
    return finish();
  }

  async function runAutofill(p) {
    const path = location.pathname;
    // "Insufficient Privileges" in any language: its help link names it (dev org, Dec 2026).
    if (document.querySelector('a[href*="insufficient_privileges"]')) return refused(p, document.getElementById('errorTitle')?.textContent.trim());
    if (p.page === 'workbench' && /^\/i18n\/(TranslationWorkbench|LabelWorkbenchOverride)/.test(path)) return fillWorkbench(p);
    if (p.page === 'botTranslations' && path === '/chatbots/botBuilder.app' && window.top === window) return fillBotTranslations(p);
    if (p.page === 'dataTranslation' && path.startsWith('/lightning/r/') && window.top === window) return fillDataTranslation(p);
    if (p.page === 'labelNew' && path.startsWith('/01j/e')) return fillLabelNew(p);
    if (p.page === 'labelEdit' && /^\/01j\w+\/e/.test(path)) return fillLabelEdit();
    if (p.page === 'renameHome' && path.startsWith('/ui/setup/RenameTabPage')) return fillRenameHome(p);
    if (RENAME_EDIT_PAGES.test(path)) return fillRenameStage(p);
  }

  /**
   * Go to translation of a bot's text (#140), or a bot template's or bot block's (#145, same builder): the dialog's Dialog Translations tab is open (its address). Pick the
   * language in the builder's language list, then mark the row. The list shows the bot's languages, named in the
   * language you view Salesforce in; its first option is the primary language. The rows are the dialog's name, then
   * its messages in order (scratch org, Dec 2026). The row is found by its translation when it has one in that
   * language, else by its place; when the tab has another number of rows than the saved dialog, the toast says so.
   * Nothing is saved.
   */
  async function fillBotTranslations(p) {
    const tagOf = (e) => String(e?.tagName || '').toLowerCase();
    const all = (sel, root = document) => deepAll(sel, root);
    const shown = (e) => e.getClientRects().length > 0;
    const options = () => all('[role="option"]').filter(shown);
    const inside = (host, el) => {
      for (let x = el; x; x = x.parentNode || x.host) if (x === host) return true;
      return false;
    };
    // The language's names in the languages the page may use: its full name ("Portuguese (Brazil)") and, for
    // a regional code, its base name ("Portuguese"), tried only when no option has the full name.
    const names = (code, base) => {
      const out = [];
      for (const ui of [document.documentElement.lang, navigator.language, 'en']) {
        try {
          // The builder says "Spanish (Mexico)" (standard); Chrome's default says "Mexican Spanish" (dialect, issue #2).
          const tag = base ? code.split('_')[0] : code.replace('_', '-');
          for (const languageDisplay of ['standard', 'dialect']) out.push(new Intl.DisplayNames([ui || 'en'], { type: 'language', languageDisplay }).of(tag));
        } catch {
          // An unknown language code: its name is not known.
        }
      }
      return [...new Set(out.filter(Boolean).map(norm))];
    };
    const want = p.lang ? names(p.lang, false) : [];
    let langLabel = p.lang;
    try {
      langLabel = new Intl.DisplayNames([document.documentElement.lang || navigator.language || 'en'], { type: 'language', languageDisplay: 'standard' }).of(String(p.lang).replace('_', '-')) || p.lang;
    } catch {
      // An unknown language code: shown as the code.
    }
    const wantBase = p.lang ? names(p.lang, true) : [];
    // A bot template or bot block opens in the same builder (#145); the toasts name what is open.
    const what = { template: 'bot template', block: 'bot block' }[p.kind] || 'bot';
    // The page menu (Dialogs) and the view mode (Detail) are comboboxes too; a one-language template has no other.
    await waitFor(() => all('lightning-combobox').length > 0, 30000).catch(() => null);
    await quiet(1000, 15000);
    // Not the exact language: "Spanish" for es_MX, or "Spanish (Mexico)" for es. Said in the toast (issue #2).
    let near = null;
    const pickOption = (opts) => {
      const exact = opts.find((o) => want.includes(norm(o.textContent)));
      if (exact) return exact;
      const hit = opts.find((o) => wantBase.some((n) => norm(o.textContent) === n || norm(o.textContent).startsWith(`${n} `)));
      near = hit ? String(hit.textContent).trim() : null;
      return hit;
    };
    let picked = false;
    let primaryOnly = false;
    if (want.length) {
      for (const box of all('lightning-combobox')) {
        const btn = all('[role="combobox"], button, input', box.shadowRoot || box)[0] || all('[role="combobox"], button, input', box)[0];
        if (!btn || norm(btn.textContent || btn.value).match(/^(detail|dialogs)$/)) continue;
        // Opened even when it shows the language already: its first option tells the primary language.
        btn.click();
        await sleep(600);
        const opts = options().filter((o) => inside(box, o));
        const hit = pickOption(opts);
        if (hit) {
          // The first option is the primary language: there is nothing to translate in it.
          if (opts[0] === hit) {
            primaryOnly = true;
            btn.click();
          } else {
            hit.click();
            picked = true;
          }
          break;
        }
        btn.click();
        await sleep(300);
      }
    }
    if (primaryOnly) {
      toast(`${langLabel} is the primary language of this ${what}: change the text itself on the Dialog Details tab.`, true);
      return finish();
    }
    // The tab is the address; a language change can move the builder back to Dialog Details.
    const translationsTab = () => all('a[role="tab"], [role="tab"]').filter(shown).find((t) => /translations/i.test(t.getAttribute('data-tab-value') || t.id || '') || /translation/i.test(t.textContent));
    if (!/\/dialogs\/translations/.test(location.hash)) translationsTab()?.click();
    // With one language there is no language list and no Dialog Translations tab (a new template or block, #145).
    // Its address still opens an empty grid (with a Compare to Language list), so the visible tab is the sign.
    if (p.kind && p.kind !== 'bot' && !picked && !translationsTab()) {
      toast(`This ${what} has one language, so it has no Dialog Translations tab yet. Add the language you translate into in the builder's Overview → Conversation Languages, then click Go to translation again.`, true);
      return finish();
    }
    // The grid's rows: cells named by their column (td[data-label]), outside the dialog list (table.slds-tree,
    // tr.row-is-dialog), whose rows carry column names too.
    const rows = () =>
      all('tbody tr').filter((r) => shown(r) && !r.closest('table.slds-tree') && !/\brow-is-dialog\b/.test(r.className) && [...r.cells].some((c) => c.getAttribute('data-label')));
    await waitFor(() => rows().length > 0, 15000).catch(() => null);
    await quiet(800, 8000);
    const list = rows();
    const textCells = (r) => [...r.cells].filter((c) => c.getAttribute('data-label'));
    const langCell = (r) => textCells(r).pop();
    // A cell's text is in the shadow root of its cell factory (textContent is empty, issue #2), followed by its
    // Edit button's hidden text ("Edit Spanish"), which is left out.
    const cellText = (c) => {
      if (!c) return '';
      const skip = new Set(all('.slds-assistive-text, button', c).map((e) => norm(e.textContent)).filter(Boolean));
      return norm(String(c.innerText || c.textContent || '').split('\n').filter((l) => !skip.has(norm(l))).join(' '));
    };
    // Its translation names the row for sure, else its text in the primary language when one row alone has it;
    // else its place, checked against the saved dialog's row count (a Question's retries and choices are rows
    // the saved dialog does not count).
    const byTranslation = p.translation ? list.find((r) => cellText(langCell(r)) === norm(p.translation)) : null;
    const sameMaster = p.text ? list.filter((r) => textCells(r).slice(0, -1).some((c) => cellText(c) === norm(p.text))) : [];
    const byText = byTranslation || (sameMaster.length === 1 ? sameMaster[0] : null);
    const row = byText || list[p.rowIndex] || null;
    const warnings = [];
    if (!byText && row && p.rowCount && list.length !== p.rowCount) {
      warnings.push(`This tab shows ${list.length} rows and the saved dialog has ${p.rowCount}: the row is marked by its place, so compare its Dialog Step Type and text before you type.`);
    }
    if (picked && near) warnings.push(`${langLabel} is not a language of this ${what}: "${near}" is picked, check that it is the one you want.`);
    if (!picked) warnings.push(p.lang ? `${langLabel} is not a language of this ${what}: add it in the builder's Overview → ${p.kind === 'bot' || !p.kind ? 'Languages' : 'Conversation Languages'}, or pick another in the language list.` : 'Pick the language you translate into in the language list.');
    if (row) {
      mark(row, false, true);
      const cell = langCell(row);
      if (cell) pointAt(cell);
      toast(`Found the ${p.rowType === 'Dialog' ? 'dialog name' : 'message'} "${String(p.text || '').slice(0, 60)}" (marked). Double-click its translation cell, type the translation, then Save.${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length > 0);
    } else {
      toast(`The Dialog Translations tab is open, but row ${p.rowIndex + 1} is not there. Find "${String(p.text || '').slice(0, 60)}" yourself. ${warnings.join(' ')}`, true);
    }
    finish();
  }

  async function fillLabelNew(p) {
    const sel = await waitFor(() => document.getElementById('Language'), 8000);
    const ok = !!p.lang && setSelect(sel, [p.lang]);
    if (ok) sel.dispatchEvent(new Event('change', { bubbles: true }));
    pointAtLabelText();
    if (!p.lang) toast('Pick the Language, type the translation, then Save.');
    else toast(ok ? `Language set to ${p.lang}. Type the translation, then Save.` : `${p.lang} is not an active language here. Pick one, then Save.`, !ok);
    finish();
  }

  /** An existing translation: its language is fixed, only the text can change. */
  async function fillLabelEdit() {
    const value = await waitFor(() => document.getElementById('Value'), 8000).catch(() => null);
    pointAtLabelText();
    // No box: Salesforce does not let this user edit this translation.
    toast(value ? 'Change the translation, then Save.' : 'This page has no Translation Text box, so the translation cannot be changed here.', !value);
    finish();
  }

  function pointAtLabelText() {
    const value = document.getElementById('Value');
    if (!value) return;
    pointAt(value);
    focusInput(value);
  }

  async function fillRenameHome(p) {
    const sel = document.getElementById('l');
    if (sel && p.lang && sel.value !== p.lang) {
      if (p.langTried || ![...sel.options].some((o) => o.value === p.lang)) {
        toast(`Language ${p.lang} is not available on this page. Pick it manually.`, true);
        return finish();
      }
      await patch({ langTried: true });
      sel.value = p.lang;
      sel.dispatchEvent(new Event('change', { bubbles: true })); // page reloads in the new language
      return;
    }
    const want = norm(p.tabLabel);
    // The Edit link by its address: its text is in the language viewed ("Modifier" in French, dev org, Dec 2026).
    const link = [...document.querySelectorAll('a[href*="RenameEntityUi/e"], a[href*="RenameEntityUi%2Fe"], a[href*="RenameTabStageManager"]')]
      .find((a) => [...(a.closest('tr')?.cells || [])].some((c) => norm(c.innerText) === want));
    const href = decodeURIComponent(link?.getAttribute('href') || '');
    // A custom object's row (dev org, Nov 2026): Edit opens /_ui/core/i18n/entity/RenameEntityUi/e?id=01I…&Language=…
    // Inside Lightning the href is javascript:srcUp('…'), so take the path out of it.
    const entityPath = /(\/_ui\/core\/i18n\/entity\/RenameEntityUi\/e\?[^'"\s)]+)/.exec(href)?.[1];
    if (entityPath) {
      await patch({ page: 'renameStage' });
      const url = new URL(entityPath, location.origin);
      url.searchParams.set('Language', p.lang);
      if (new URLSearchParams(location.search).has('isdtp')) url.searchParams.set('isdtp', 'p1');
      location.href = url.href;
      return;
    }
    const id = /RenameTabStageManager\?id=([^&']+)/.exec(href)?.[1];
    // A language this user cannot rename in: the list has no Edit link on any row (dev org, Dec 2026).
    if (!id && !document.querySelector('a[href*="RenameEntityUi"], a[href*="RenameTabStageManager"]')) return refused(p);
    if (!id) {
      toast(`Could not find the "${p.tabLabel}" row. Custom objects only show in a non-default language.`, true);
      return finish();
    }
    await patch({ page: 'renameStage' });
    location.href = `/_ui/common/i18n/RenameTabStageManager?id=${encodeURIComponent(id)}&l=${encodeURIComponent(p.lang)}&setupid=RenameTab&isdtp=p1`;
  }

  async function fillRenameStage(p) {
    const stage = document.querySelector('input[name=currentStage]')?.value;
    if (p.recordName) {
      // A custom object's Name field: "Record Name" on the object's own page, above the name cases. Found by
      // its row label, else by its current value (the label may be in the page's language).
      const rowLabel = (i) => i.closest('tr')?.cells[0]?.innerText || document.querySelector(`label[for="${i.id}"]`)?.innerText || '';
      const inputs = [...document.querySelectorAll('input[type=text]')];
      const input =
        document.getElementById('entity_namefield') ||
        inputs.find((i) => /record name/i.test(rowLabel(i))) ||
        (p.recordNameLabel ? inputs.find((i) => norm(i.value) === norm(p.recordNameLabel)) : null);
      if (input) {
        pointAt(input);
        focusInput(input);
      }
      toast(input ? 'Change the Record Name (marked), then Save.' : 'Change the Record Name field on this page, then Save.', !input);
      return finish();
    }
    if (!p.fieldLabel) {
      // Step 1 inputs (checked live, Nov 2026): val___0 Singular, val___1 Plural. The page header can have its
      // own text inputs (search), so never take "the first input".
      const byLabel = (re) => [...document.querySelectorAll('input[type=text]')].find((i) => re.test(document.querySelector(`label[for="${i.id}"]`)?.innerText || ''));
      // German (checked live, a3-13): one input per case, val___0-n / val___1-n (nominative) / -a / -g / -d.
      const byId = (i) => document.getElementById(`val___${i}`) || document.getElementById(`val___${i}-n`);
      const input = p.plural ? byId(1) || byLabel(/plural/i) : byId(0) || byLabel(/singular/i);
      if (input) {
        const typed = typeIn(input, p.value);
        pointAt(input);
        focusInput(input);
        if (typed) {
          toast(`Your text is in the ${p.plural ? 'Plural' : 'Singular'} name (marked). Fill in the other name, check the gender and other choices, then Save.`);
          return finish();
        }
      }
      toast(`Change the ${p.plural ? 'Plural' : 'Singular'} name${input ? ' (marked)' : ''}, then Save.`);
      return finish();
    }
    if (stage === '0') {
      if (p.nextClicked) {
        toast('Could not open Step 2. Click Next yourself.', true);
        return finish();
      }
      await patch({ nextClicked: true });
      document.querySelector('input[name=goNext]')?.click(); // moves to Step 2, saves nothing
      return;
    }
    const inputs = [...document.querySelectorAll('input[type=text]')];
    // Row = <th>Salesforce's own name</th><td><input value="current translation"></td>…gender options.
    const rowName = (i) => i.closest('tr')?.cells[0]?.innerText?.trim() || '';
    const rows = inputs.map((i) => ({ id: i.id, cell: rowName(i), value: i.value }));
    const input = inputs[globalThis.sftlRenameRow.find(rows, p.candidates?.length ? p.candidates : [p.fieldLabel, p.fieldName], p.fieldLabel)] || null;
    if (!input) {
      toast(`Could not find the "${p.fieldLabel}" field on Step 2. Look for it in the list.`, true);
      return finish();
    }
    const typed = typeIn(input, p.value);
    pointAt(input);
    focusInput(input);
    toast(typed ? `Your text is in "${rowName(input) || p.fieldLabel}" (marked). Check its gender and other choices, then Save.` : `Found "${rowName(input) || p.fieldLabel}" (marked). Change it, then Save.`);
    finish();
  }

  /** Types `value` (text from the panel or the report, issue #32) into a Rename Tabs box. Nothing is saved. */
  function typeIn(input, value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    input.value = value.trim().slice(0, input.maxLength > 0 ? input.maxLength : 80);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  /**
   * Focus and select an input, and again after the classic page's own onload focus (setFocusOnLoad
   * moves focus to the first input, e.g. "Action Visibility", after this script ran). Stops once the
   * user has moved focus somewhere else themselves.
   */
  function focusInput(input) {
    const go = () => {
      input.focus();
      input.select?.();
    };
    go();
    let userActed = false;
    const acted = () => (userActed = true);
    document.addEventListener('mousedown', acted, { once: true, capture: true });
    document.addEventListener('keydown', acted, { once: true, capture: true });
    const again = () => !userActed && document.activeElement !== input && go();
    for (const ms of [400, 1200, 2500]) setTimeout(again, ms);
    if (document.readyState !== 'complete') window.addEventListener('load', () => setTimeout(again, 100), { once: true });
  }

  // Translate page components shown as a tree (WB_COMPONENT values in locator.js).
  const TREE_COMPONENTS = new Set(['PicklistMaster', 'SharedPicklistDefinition', 'LayoutSection']);

  async function fillWorkbench(p) {
    const q = (sfx) => document.querySelector(`select[id$="${sfx}"]`);
    await waitFor(() => q('setupEntSelect'), 10000);
    // A list changed before the page has loaded and built its grid is lost: the page kept its first component
    // (Action) while the list showed Field Set (dev org, French, Dec 2026, issue #18). This script starts at
    // document_idle, which can be earlier. Both pages open on Action, whose grid shows within a second (dev org).
    await waitFor(() => document.readyState === 'complete' && document.querySelector('.x-grid3-hd-row'), 5000).catch(() => null);
    await quiet();
    const warnings = [];

    // Override page only: package options look like "acme:Acme App" (namespace:Package Name)
    if (p.package) {
      const pk = q('packageSelect');
      const matches = pk ? [...pk.options].filter((o) => o.value.split(':')[0].toLowerCase() === p.package.toLowerCase()) : [];
      const opt = matches[0];
      if (!opt) throw new Error(`Package "${p.package}" is not listed on the Override page.`);
      // Two packages can share one namespace (seen live).
      if (matches.length > 1) warnings.push(`${matches.length} packages use "${p.package}". Picked "${opt.text.trim()}"; if the row is missing, pick the other one.`);
      if (pk.value !== opt.value) {
        pk.value = opt.value;
        await sendChange(pk);
      }
    }

    const langSet = !!p.lang && (await choose(q, 'langSelect', [p.lang]));
    if (p.lang && !langSet) {
      warnings.push(`You are not a translator for ${p.lang}. Add it in Translation Language Settings, or pick another language.`);
    }
    // "Contact your administrator for privileges to translate in this language", or "… to modify overrides".
    const denied = document.querySelector('.message.errorM4 .messageText')?.innerText.trim();
    if (denied && (p.package || langSet)) return refused(p, denied);
    // No language was picked: the page opened on one this user cannot translate. The rest is still filled in.
    if (denied && !p.lang) warnings.push('Pick a language you can translate into.');
    const objectListBefore = q('assocEntSelect');
    const componentBefore = q('setupEntSelect')?.value;
    if (!(await choose(q, 'setupEntSelect', [p.component], [p.componentLabel]))) {
      throw new Error(`Setup Component "${p.componentLabel}" is not in this org's list.`);
    }
    // The new component's Object list replaces the old one about 0.6 s after the change (dev org, Dec 2026, issue
    // #18), sometimes after quiet() is done: the old list (Action: Global, Widget) was then picked from, and the page
    // said the object was not listed. Wait until the list is replaced.
    if (objectListBefore && q('setupEntSelect')?.value !== componentBefore) await waitFor(() => q('assocEntSelect') !== objectListBefore, 8000).catch(() => null);
    // Custom Report Type (#138): a second list picks the report type itself, a column or a layout section.
    if (p.crtEntity) {
      await waitFor(() => q('crtEntSelect'), 5000).catch(() => null);
      if (!(await choose(q, 'crtEntSelect', [p.crtEntity]))) warnings.push(`Pick "${p.crtEntityLabel || 'Custom Report Type'}" in the second list.`);
    }
    // Messaging Component (#140): a second list picks the component (option value: its 1md Id), a third its name
    // or its Constant Values.
    if (p.messageDefPart) {
      await waitFor(() => q('messageDefSelect'), 5000).catch(() => null);
      if (!(await choose(q, 'messageDefSelect', [p.messageDef].filter(Boolean), [p.messageDefLabel]))) warnings.push(`Pick "${p.messageDefLabel}" in the Messaging Component list.`);
      await waitFor(() => q('messageDefCompSelect'), 5000).catch(() => null);
      if (!(await choose(q, 'messageDefCompSelect', [p.messageDefPart]))) warnings.push('Pick the part in the list after the messaging component.');
    }
    // Flow lists that could not be set: the row search below has nothing to find, so the toast says so.
    let flowStop = null;
    if (p.flow) {
      const f = await fillFlowFilters(q, p.flow);
      if (f.left.length) {
        flowStop = f;
        warnings.push(`Pick ${f.left.join(', ')} yourself.`);
      }
    }
    let objectListed = false;
    if (p.object) {
      // Wait for the object itself: Apex Sharing Reason can list one object only, and waiting for a second option
      // took 8 s (issue #56).
      await waitFor(() => findOption(q('assocEntSelect'), [p.object], [p.objectLabel]), 8000).catch(() => null);
      objectListed = await choose(q, 'assocEntSelect', [p.object], [p.objectLabel]);
      if (!objectListed) {
        warnings.push(`Object "${p.objectLabel || p.object}" is not listed for ${p.componentLabel}.`);
      }
    }
    // Action: a "Quick Action Selection" list appears after the object (checked live, Nov 2026). Its option values
    // are 09D Ids that do not equal the Tooling QuickActionDefinition Ids, and labels can repeat
    // (the same label twice), so pick by label and say when there is more than one.
    // Right after the object changes the list can still hold the previous object's actions while the grid already
    // shows this object's (dev org, Nov 2026), so a missing action is said only when its row is not found either.
    let noAction = null;
    if (p.component === 'QuickActionDefinition' && p.rows?.[0]) {
      const qa = await waitFor(() => q('quickActionSelect'), 5000).catch(() => null);
      if (qa) {
        const want = norm(p.rows[0]);
        const opts = [...qa.options].filter((o) => norm(o.text) === want);
        if (!opts.length) noAction = `Action "${p.rows[0]}" is not in the Quick Action Selection list for ${p.objectLabel || 'this object'}.`;
        else {
          if (!opts.some((o) => o.value === qa.value)) {
            qa.value = opts[0].value;
            await sendChange(qa);
          }
          if (opts.length > 1) warnings.push(`${opts.length} actions are named "${p.rows[0]}". Picked the first in Quick Action Selection; the other is in the same list.`);
        }
      }
    }
    if (p.aspect) {
      await waitFor(() => q('aspectSelect') && !q('aspectSelect').disabled, 5000).catch(() => null);
      await choose(q, 'aspectSelect', [p.aspect]);
    }
    // The page can load the previous session's language and aspect after they were set (dev org, a new browser
    // profile: the grid showed another language's report descriptions, #138). Set them again if a list changed.
    // The Object list counts too: set again after the component list changed, it falls back to its first option
    // ("Activité" for a Widget field in French, issue #2).
    const objectSet = () => {
      if (!p.object || !objectListed) return true; // not in the list: already said, nothing to wait for
      const sel = q('assocEntSelect');
      const o = sel?.selectedOptions?.[0];
      return !sel || sel.value === p.object || (!!o && !!p.objectLabel && norm(o.text) === norm(p.objectLabel));
    };
    const filtersShown = () => (!langSet || q('langSelect')?.value === p.lang) && q('setupEntSelect')?.value === p.component && objectSet() && (!p.aspect || !q('aspectSelect') || q('aspectSelect').value === p.aspect);
    for (let i = 0; i < 2 && !filtersShown(); i++) {
      await quiet();
      if (langSet) await choose(q, 'langSelect', [p.lang]);
      await choose(q, 'setupEntSelect', [p.component], [p.componentLabel]);
      if (p.crtEntity) await choose(q, 'crtEntSelect', [p.crtEntity]);
      if (p.messageDefPart) {
        await choose(q, 'messageDefSelect', [p.messageDef].filter(Boolean), [p.messageDefLabel]);
        await choose(q, 'messageDefCompSelect', [p.messageDefPart]);
      }
      if (p.object && !objectSet()) {
        await waitFor(() => findOption(q('assocEntSelect'), [p.object], [p.objectLabel]), 5000).catch(() => null);
        await choose(q, 'assocEntSelect', [p.object], [p.objectLabel]);
      }
      if (p.aspect) await choose(q, 'aspectSelect', [p.aspect]);
    }

    // Most components show a grid; Picklist Value, Global Value Set and Layout Section show a tree. Known by
    // the component: the page can still show the previous session's grid or tree for a moment (B-15).
    const treeComponent = TREE_COMPONENTS.has(p.component);
    await waitFor(() => document.querySelector(treeComponent ? 'li.x-tree-node' : '.x-grid3-row, li.x-tree-node'), 10000).catch(() => null);
    const isTree = treeComponent || (!!document.querySelector('li.x-tree-node') && !document.querySelector('.x-grid3-row'));
    // A tree that is still loading, or about to be replaced by the target's tree, is searched again until
    // the row is found or 15 s have passed (B-04, B-05, B-14: "not found" while the node was loading).
    const busy = () => !!document.querySelector('.x-tree-node-loading, .x-mask-loading');
    // A tree hit counts only while the Object list shows the target object: a section like "System
    // Information" is in every object's layouts, so a hit in the previous object's tree is not the row.
    const objectShown = () => {
      if (!p.object) return true;
      const sel = q('assocEntSelect');
      const o = sel?.selectedOptions?.[0];
      return !!sel && (sel.value === p.object || (!!o && !!p.objectLabel && norm(o.text) === norm(p.objectLabel)));
    };
    const untilFound = (fn) => globalThis.sftlWait.untilFound(fn, { busy, ready: objectShown });
    let row = null;
    if (p.rows?.length && isTree && !p.parent) {
      // Layout Section (layout → sections): one section name can sit in several layouts.
      const hits = await untilFound((last) => findInEveryNode(p.rows, last));
      row = hits[0]?.row || null;
      if (hits.length > 1) warnings.push(`Also in: ${hits.slice(1).map((h) => h.place).join(', ')}. Each layout has its own copy, so translate each one.`);
    } else if (p.rows?.length && isTree) {
      // Remove of a layout section (issue #102): only the copy in that one layout, never another layout's.
      const onlyUnder = !!p.remove && p.component === 'LayoutSection';
      row = await untilFound((last) => findTreeRow(p.parents?.length ? p.parents : p.parent ? [p.parent] : [], p.rows, last, onlyUnder));
    } else if (p.rows?.length || p.rowId) {
      // By Id alone when the row text is not known (a report read failed in another language, #138).
      // By Id only while the lists show this row's filters: a stale grid holds the same Id under another aspect.
      const loaded = await waitFor(() => filtersShown() && !busy() && document.querySelector('.x-grid3-row'), 15000).then(() => quiet(), () => false);
      if (loaded === false && p.rowId) warnings.push('A list on this page changed on its own: check the language, object and aspect before you translate.');
      row = await findGridRow(p.rows, p.rowMatch === 'richText' ? richTextMatcher(p.rows) : null, p.rowWith || null, loaded === false ? null : p.rowId || null);
      // A one-page grid can still show the previous object's rows when it is searched: once more after it settles
      // (issue #2: 1 of 4 French runs missed "Account Widgets" with every list already right).
      const onePage = () => !document.querySelector('#nextBtn:not(.x-item-disabled), #prevBtn:not(.x-item-disabled)');
      if (!row && p.rows?.length && filtersShown() && onePage()) {
        await sleep(1500);
        await quiet();
        row = await findGridRow(p.rows, p.rowMatch === 'richText' ? richTextMatcher(p.rows) : null, p.rowWith || null, loaded === false ? null : p.rowId || null);
      }
      // A bucket field, formula or chart title has no Id to tell rows of the same text apart (#138).
      const sameText = row && !p.rowId && SAME_TEXT_COMPONENTS.has(p.component) ? sameTextRows(row) : 0;
      if (sameText > 1) warnings.push(`${sameText} rows on this page show this text: each belongs to another report, and other pages can have more. The first one is marked.`);
    }
    if (!row && noAction) warnings.push(noAction);
    const shown = (r) => {
      const t = (r.querySelector('.x-grid3-col-masterLabel, .x-tree-node-anchor')?.innerText || p.rows[0] || '').trim();
      return p.rowMatch === 'richText' ? p.rowLabel || t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : t;
    };
    if (row) {
      mark(row, false, true);
      // The edit box is not opened for you: one opened by a script closed on the next click, and the
      // text typed into it was lost with no warning (dev org B-07, B-09). A double-click opens a stable one.
      // Remove (issue #102): the steps to clear this one value; the panel tab reads it again when you go back.
      const todo = p.remove ? 'Double-click its translation cell, delete all the text, then click Save. Then go back to the panel tab.' : 'Double-click its translation cell, type the translation, then Save.';
      toast(`Found "${shown(row)}" (marked). ${todo}${warnings.length ? ' ' + warnings.join(' ') : ''}`, warnings.length > 0);
    } else if (flowStop) {
      // Not "Filters are set": some Flow lists are still to pick.
      const done = [langSet && 'Language', `Setup Component "${p.componentLabel}"`, ...flowStop.set].filter(Boolean);
      const rowName = p.rows?.length ? ` Then find the row "${p.rowLabel || p.rows[0]}".` : ' Then pick the row in the list.';
      toast(`Set: ${done.join(', ')}. ${warnings.join(' ')}${rowName}`, true);
    } else {
      const clear = p.remove ? ' To remove its translation: double-click the translation cell, delete all the text, then click Save.' : '';
      toast(`Filters are set. ${p.rows?.length ? `Row "${p.rowLabel || p.rows[0]}" was not found; scroll to it.` : 'Pick the row in the list.'}${clear} ${warnings.join(' ')}`, true);
    }
    finish();
  }

  /**
   * TW → Flow (dev org B-13, set by hand): Flow, then Flow Component "Screen Component", Screen (its label),
   * Screen Component (its API name), Aspect ("Description" for display text, "Label" for an input). A footer
   * button label: Flow Component "Screen Info", Flow Version, Aspect ("Next or Finish Button Label"…). Each
   * list reloads after the one before it. Their select ids were not seen, so each is found by an option
   * text that only that list has; a list set by an earlier step (or Language, Setup Component) is never
   * searched again, since a screen label can equal the flow label. Stops at the first list it cannot set.
   * Seen since (dev org, Dec 2026, issue #75): a Flow Type list comes first ("Screen Flow", "Autolaunched Flow"),
   * and the lists' ids end with flowTypeSelect, flowDefSelect, flowCompSelect, flowVersionSelect, flowScreenSelect
   * and flowScreenFieldSelect: each step looks in its own list first, else by option text as before.
   * Returns { set, left }: what each list is, set and left for the user.
   */
  async function fillFlowFilters(q, flow) {
    const steps = [
      flow.type && { what: `Flow Type "${flow.type}"`, texts: [flow.type], only: () => q('flowTypeSelect') },
      // Flow labels can repeat: its FlowDefinition Id (the option value, 15 characters) picks it first.
      { what: `Flow "${flow.label}"`, texts: [flow.label, flow.name], values: flow.id ? [flow.id, flow.id.slice(0, 15)] : [], only: () => q('flowDefSelect') },
      flow.component && { what: `Flow Component "${flow.component}"`, texts: [flow.component], only: () => q('flowCompSelect') },
      // Screen Info (a screen's footer button labels) has a Flow Version list that starts at version 1.
      flow.version != null && { what: `Flow Version "${flow.version}"`, texts: [String(flow.version)], only: () => q('flowVersionSelect') },
      // Version not read: the list stays at version 1, so it and the steps after it are left for the user.
      flow.component === 'Screen Info' && flow.version == null && { what: 'Flow Version (the newest one)', texts: [], left: true },
      flow.screen && { what: `Screen "${flow.screen}"`, texts: [flow.screen, flow.screenName], only: () => q('flowScreenSelect') },
      flow.screenComponent && { what: `Screen Component "${flow.screenComponent}"`, texts: [flow.screenComponent], only: () => q('flowScreenFieldSelect') },
      flow.aspect && { what: `Aspect "${flow.aspect}"`, texts: [flow.aspect], only: () => q('aspectSelect') },
    ].filter(Boolean);
    // Lists already used, by element and by id or name (a reload can replace the element with a new one).
    const used = new Set();
    const usedIds = new Set();
    const idOf = (sel) => sel.id || sel.name || '';
    const use = (sel) => {
      if (!sel) return;
      used.add(sel);
      if (idOf(sel)) usedIds.add(idOf(sel));
    };
    use(q('langSelect'));
    use(q('setupEntSelect'));
    const isUsed = (sel) => used.has(sel) || (!!idOf(sel) && usedIds.has(idOf(sel)));
    const set = [];
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (s.left) return { set, left: steps.slice(i).map((x) => x.what) };
      const want = s.texts.filter(Boolean).map(norm);
      const find = () => {
        const sels = s.only?.() ? [s.only()] : [...document.querySelectorAll('select')].filter((sel) => !isUsed(sel));
        for (const sel of sels) {
          const o = [...sel.options].find((x) => s.values?.includes(x.value)) || [...sel.options].find((x) => want.includes(norm(x.text)));
          if (o) return { sel, o };
        }
        return null;
      };
      const hit = await waitFor(find, 8000).catch(() => null);
      if (!hit) return { set, left: steps.slice(i).map((x) => x.what) };
      use(hit.sel);
      if (hit.sel.value !== hit.o.value) {
        hit.sel.value = hit.o.value;
        await sendChange(hit.sel);
      }
      set.push(s.what);
    }
    return { set, left: [] };
  }

  /**
   * Record page: click its Translations tab. The tab's title shows in the language you view ("Traductions"),
   * so it is found by its App Builder identifier (data-tab-value; dev org, checked live): background.js reads
   * the page metadata for the tab titled Standard.Tab.translations.
   */
  async function fillDataTranslation(p) {
    const page = await waitFor(() => deepFind((e) => e.tagName.toLowerCase().startsWith('forcegenerated-flexipage_')), 15000).catch(() => null);
    if (!page) {
      toast('This record page did not finish loading, so its Translations tab was not found. Reload the page, then click its Translations tab.', true);
      return finish();
    }
    const found = await ask({ type: 'sftl:translationsTab', flexipage: page.tagName.toLowerCase(), object: p?.object || null }, 20000).catch((e) => ({ error: e.message }));
    // Without View Setup Salesforce hides the page's setup, not its tab (issue #198).
    if (/'FlexiPage' is not supported/.test(found?.error || '')) {
      toast('Click the Translations tab on this page, then add or edit the row for your language and Save. Opening it for you needs the View Setup and Configuration permission.');
      return finish();
    }
    if (found?.error) {
      toast(`Could not read the tabs of this record page: ${found.error}`, true);
      return finish();
    }
    const ids = found?.ids || [];
    const isTab = (e) => e.getAttribute('role') === 'tab' || e.getAttribute('data-tab-value') !== null;
    const tab = ids.length
      ? await waitFor(() => deepFind((e) => isTab(e) && ids.includes(e.getAttribute('data-tab-value'))), 15000).catch(() => null)
      : null;
    if (!tab) {
      toast('No "Translations" tab on this record page. An admin adds it in Lightning App Builder. Or use Workbench Export/Import (Data).', true);
      return finish();
    }
    tab.click();
    toast('Opened the Translations tab. Add or edit the row for your language, then Save.');
    finish();
  }

  /** Every element matching `sel`, inside shadow roots too (the bot builder's lists and grid are in them, #140). */
  function deepAll(sel, root = document, out = []) {
    for (const e of root.querySelectorAll('*')) {
      if (e.matches(sel)) out.push(e);
      if (e.shadowRoot) deepAll(sel, e.shadowRoot, out);
    }
    return out;
  }

  /** Sets a <select> by option value, else by visible text. Waits for the page to update. */
  async function choose(q, suffix, values, labels = []) {
    const sel = q(suffix);
    if (!sel) return false;
    if (values.includes(sel.value)) return true;
    const opt = findOption(sel, values, labels);
    if (!opt) return false;
    // Already shown (picked by label: the Object list's values are key prefixes like "a00", not API names). A
    // change sent anyway reloaded the grid for nothing (issue #56).
    if (opt === sel.selectedOptions[0]) return true;
    sel.value = opt.value;
    await sendChange(sel);
    return true;
  }

  function findOption(sel, values, labels = []) {
    if (!sel) return null;
    const wantLabels = labels.filter(Boolean).map(norm);
    return [...sel.options].find((o) => values.includes(o.value)) || [...sel.options].find((o) => wantLabels.includes(norm(o.text))) || null;
  }

  function setSelect(sel, values, labels = []) {
    const opt = findOption(sel, values, labels);
    if (!opt) return false;
    sel.value = opt.value;
    return true;
  }

  /**
   * Tells the Translate page that a list changed, then waits until the page has applied its answer before the next
   * change (sftlWait.answered: each answer replaces the page's ViewState value). Two changes sent together were
   * handled out of order: the page stayed on Action under another Setup Component (dev org, French, issue #56).
   */
  async function sendChange(sel) {
    const read = () => document.getElementById('com.salesforce.visualforce.ViewState')?.value ?? null;
    // 8 s: answers came in 0.2 to 0.6 s for every list tried (dev org, Dec 2026); a list that gets none costs no more.
    const ok = await globalThis.sftlWait.answered(() => sel.dispatchEvent(new Event('change', { bubbles: true })), read, { timeout: 8000 });
    if (!ok) logEvent('warn', 'auto-fill', 'No page answer after a list change', { list: (sel.id || '').split(':').pop(), value: sel.value });
    await quiet();
  }

  /** Picklist Value tree: expand the field's node, then find the value under it. Verified live (Nov 2026). */
  async function findTreeRow(parents, candidates, log = true, onlyUnder = false) {
    const want = candidates.filter(Boolean).map(norm);
    const pw = parents.filter(Boolean).map(norm);
    const label = (li) => norm(li.querySelector(':scope > .x-tree-node-el .x-tree-node-anchor')?.innerText);
    const nodes = () => [...document.querySelectorAll('li.x-tree-node')];
    // Two fields can share a label (e.g. standard and custom "Account Type"): try each.
    const parentNodes = nodes().filter((li) => pw.includes(label(li)));
    for (const li of parentNodes) {
      const el = li.querySelector(':scope > .x-tree-node-el');
      if (el?.classList.contains('x-tree-node-collapsed')) {
        li.querySelector(':scope > .x-tree-node-el .x-tree-ec-icon')?.dispatchEvent(new MouseEvent('click', { bubbles: true, view: window }));
        await waitFor(() => li.querySelector('li.x-tree-node'), 5000).catch(() => null);
      }
      const hit = [...li.querySelectorAll('li.x-tree-node')].find((k) => want.includes(label(k)));
      if (hit) return hit.querySelector(':scope > .x-tree-node-el');
    }
    // No field given or not found under it: a value already visible anywhere. With a field given, only on
    // the last try: a tree about to be replaced can show another field's value with the same label.
    if (pw.length && (!log || onlyUnder)) {
      if (onlyUnder && log) logEvent('warn', 'auto-fill', 'Row not found under its parent', { parent: parents, looking_for: candidates, parentNodes: parentNodes.length });
      return null;
    }
    const any = nodes().find((li) => want.includes(label(li)) && !pw.includes(label(li)));
    if (!any && log) logEvent('warn', 'auto-fill', 'Picklist value not found in the tree', { field: parents, looking_for: candidates, fieldNodes: parentNodes.length });
    return any ? any.querySelector(':scope > .x-tree-node-el') : null;
  }

  /**
   * Layout Section tree (layout → sections), parent unknown: open each layout and collect every
   * match. A closed node's children are not on the page, so a search of what is visible stops at
   * whichever layout happens to be open (bug: a section under a closed layout missed).
   * Returns [{ row, place }], first match first.
   */
  async function findInEveryNode(candidates, log = true) {
    const want = candidates.filter(Boolean).map(norm);
    const anchor = (li) => (li.querySelector(':scope > .x-tree-node-el .x-tree-node-anchor')?.innerText || '').trim();
    const nodeEl = (li) => li.querySelector(':scope > .x-tree-node-el');
    const isClosed = (li) => nodeEl(li)?.classList.contains('x-tree-node-collapsed');
    const toggle = (li) => li.querySelector(':scope > .x-tree-node-el .x-tree-ec-icon')?.dispatchEvent(new MouseEvent('click', { bubbles: true, view: window }));
    const tops = [...document.querySelectorAll('li.x-tree-node')].filter((li) => !li.parentElement?.closest('li.x-tree-node'));
    const hits = [];
    const stopAt = Date.now() + 60000; // ponytail: 60 s budget; a layout list longer than that gets a partial search
    for (const li of tops) {
      if (Date.now() > stopAt) break;
      const opened = isClosed(li);
      if (opened) {
        toggle(li);
        // Done once it is no longer closed (an empty layout turns into a leaf, with no children).
        await waitFor(() => !isClosed(li) && !nodeEl(li).classList.contains('x-tree-node-loading'), 4000).catch(() => null);
      }
      const hit = [...li.querySelectorAll('li.x-tree-node')].find((k) => want.includes(norm(anchor(k))));
      if (hit) hits.push({ row: nodeEl(hit), place: anchor(li) });
      else if (opened) toggle(li); // close layouts opened for nothing, so the list stays short
    }
    if (!hits.length && log) logEvent('warn', 'auto-fill', 'Section not found in any layout', { looking_for: candidates, layouts: tops.length });
    else if (hits.length > 1) logEvent('info', 'auto-fill', `Section found in ${hits.length} layouts`, { looking_for: candidates, layouts: hits.map((h) => h.place) });
    return hits;
  }

  /**
   * Path Step Rich Text: the master cell shows the guidance as raw HTML (checked live: it equals Info exactly).
   * Fallback when the exact compare misses: compare the text without tags, entities and spaces, and
   * accept a prefix either way (a cut-off cell, or a shortened candidate). Returns a row scorer.
   */
  function richTextMatcher(candidates) {
    // Same entity rules as htmlLines() in locator.js (no innerHTML: Salesforce pages may enforce Trusted Types).
    const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const decode = (s) =>
      s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
        e[0] === '#' ? cp(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)), m) : ENT[e.toLowerCase()] ?? m
      );
    const cp = (n, m) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m);
    const key = (s) =>
      decode(String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/<[^>]*$/, ' '))
        .replace(/(\.\.\.|…)\s*$/, '')
        .replace(/[\s\u200B-\u200D\uFEFF]+/g, '')
        .toLowerCase();
    const want = candidates.filter(Boolean).map(key).filter(Boolean);
    return (row) => {
      const c = key(row.querySelector('.x-grid3-col-masterLabel')?.innerText);
      if (!c) return 0;
      if (want.includes(c)) return 3;
      if (c.length >= 12 && want.some((w) => w.startsWith(c))) return 2;
      if (want.some((w) => w.length >= 12 && c.startsWith(w))) return 1;
      return 0;
    };
  }

  // Workbench components whose rows can share a text with no Id the panel knows (#138).
  const SAME_TEXT_COMPONENTS = new Set(['ReportBucketField', 'ReportAggregate', 'ReportCustomDetailField', 'ReportChart']);
  function sameTextRows(row) {
    const t = norm(row.querySelector('.x-grid3-col-masterLabel')?.innerText);
    return [...document.querySelectorAll('.x-grid3-row')].filter((r) => norm(r.querySelector('.x-grid3-col-masterLabel')?.innerText) === t).length;
  }

  // rowId: the item's Salesforce Id (a report, dashboard or dashboard component, #138). The row is found by it on each
  // grid page (background.js reads the grid's store); its text is used only when the store cannot be read.
  async function findGridRow(candidates, scorer = null, withCell = null, rowId = null) {
    const want = candidates.filter(Boolean).map(norm);
    await waitFor(() => document.querySelector('.x-grid3-row'), 10000).catch(() => null);
    let byId = !!rowId;
    const bestBy = (rows) => {
      let top = null;
      let topScore = 0;
      for (const r of rows) {
        const s = scorer(r);
        if (s > topScore) [top, topScore] = [r, s];
      }
      return top;
    };
    for (let page = 0; page < 40; page++) {
      const rows = [...document.querySelectorAll('.x-grid3-row')];
      // `withCell`: another cell of the row (a flow grid's Screen, Choice or element column), for rows of the same text.
      const other = withCell && norm(withCell);
      if (byId) {
        const res = await ask({ type: 'sftl:gridRowIndex', rowId }).catch(() => null);
        const index = res?.index;
        // The store and the page's rows must be the same grid: else the index could mark another row (#139).
        if (typeof index !== 'number' || res.count !== rows.length) byId = false;
        else if (index >= 0 && rows[index]) return rows[index];
      }
      // No Id search and no text to look for: nothing to page through.
      if (!byId && !want.length && !scorer) return null;
      // Found by Id: another row of the same text on this page is never the one (it is another report's).
      const hit = byId
        ? null
        : (other && rows.find((r) => want.includes(norm(r.querySelector('.x-grid3-col-masterLabel')?.innerText)) && [...r.querySelectorAll('.x-grid3-cell-inner')].some((c) => norm(c.innerText) === other))) ||
          rows.find((r) => want.includes(norm(r.querySelector('.x-grid3-col-masterLabel')?.innerText))) ||
          rows.find((r) => [...r.querySelectorAll('.x-grid3-cell-inner')].some((c) => want.includes(norm(c.innerText)))) ||
          (scorer && bestBy(rows));
      if (hit) return hit;
      // Workbench pager: <table id="nextBtn" class="x-btn ..."><button>. Verified in a grid of several pages (Nov 2026).
      const nextWrap = document.querySelector('#nextBtn') || document.querySelector('.x-tbar-page-next')?.closest('table');
      const next = nextWrap?.querySelector('button') || nextWrap;
      if (!next || next.disabled || nextWrap.classList.contains('x-item-disabled')) {
        logEvent('warn', 'auto-fill', `Row not found after ${page + 1} grid page(s)`, { looking_for: candidates, pager: !!nextWrap });
        return null;
      }
      const firstLabel = () => document.querySelector('.x-grid3-col-masterLabel')?.innerText;
      const before = firstLabel();
      next.click();
      await waitFor(() => firstLabel() !== before, 8000).catch(() => null);
      await quiet();
    }
    return null;
  }

  // Chrome slows timers in background tabs and Salesforce may not render there.
  // Time spent hidden does not count toward a timeout, so switching tabs never aborts a step.
  function waitFor(fn, timeout = 8000) {
    return new Promise((resolve, reject) => {
      let elapsed = 0;
      let last = Date.now();
      (function tick() {
        let v = null;
        try {
          v = fn();
        } catch {}
        if (v) return resolve(v);
        const now = Date.now();
        if (!document.hidden) elapsed += Math.min(now - last, 1000);
        last = now;
        if (elapsed > timeout) return reject(new Error('page did not finish loading'));
        setTimeout(tick, 200);
      })();
    });
  }

  function whenVisible() {
    if (!document.hidden) return Promise.resolve();
    return new Promise((resolve) => {
      const on = () => {
        if (document.hidden) return;
        document.removeEventListener('visibilitychange', on);
        resolve();
      };
      document.addEventListener('visibilitychange', on);
    });
  }

  /** Resolves once the page has had no DOM changes for `idle` ms (Visualforce AJAX finished). */
  function quiet(idle = 700, max = 10000) {
    return new Promise((resolve) => {
      let timer = setTimeout(done, idle);
      const stop = setTimeout(done, max);
      const obs = new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(done, idle);
      });
      obs.observe(document.body, { subtree: true, childList: true, attributes: true });
      function done() {
        obs.disconnect();
        clearTimeout(timer);
        clearTimeout(stop);
        resolve();
      }
    });
  }

  /**
   * Rename Tabs and Labels (issue #126) and custom label translations (issue #131): a thin border on the one
   * field to change, and an arrow with "Update this" right after it. In the page's flow, so it pushes "Example: …" aside and covers nothing. No innerHTML (Trusted Types).
   */
  function pointAt(input) {
    document.getElementById('sftl-pointer')?.remove(); // auto-fill can run a second time
    const svgEl = (tag, attrs) => {
      const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    const arrow = svgEl('svg', { width: 34, height: 20, viewBox: '0 0 34 20' });
    arrow.append(svgEl('path', { d: 'M2 10 L13 2 V7 H32 V13 H13 V18 Z', fill: '#ff9a3c' }));
    const note = document.createElement('span');
    note.textContent = 'Update this';
    note.style.cssText = 'margin-left:4px;padding:3px 8px;border-radius:4px;background:#ff9a3c;color:#3a1d00;font:bold 12px/1.3 Arial,sans-serif';
    const pointer = document.createElement('span');
    pointer.id = 'sftl-pointer';
    pointer.setAttribute('aria-hidden', 'true'); // Check this page skips it; the toast says the same
    pointer.style.cssText = 'display:inline-flex;align-items:center;margin:0 8px;vertical-align:middle;white-space:nowrap';
    pointer.append(arrow, note);
    input.after(pointer);
    input.style.outline = '2px solid #ff9a3c';
    input.style.outlineOffset = '1px';
    if (input.tagName === 'TEXTAREA') input.style.verticalAlign = 'middle'; // else the arrow sits at its bottom edge
    input.scrollIntoView({ block: 'center' });
  }

  // inside: Workbench rows fill a table that hides its overflow, so a box drawn outside the row loses an edge.
  function mark(node, focus, inside = false) {
    node.style.outline = '3px solid #ff9a3c';
    node.style.outlineOffset = inside ? '-3px' : '1px';
    node.scrollIntoView({ block: 'center' });
    if (focus) node.focus?.();
  }

  return { start };
})();
