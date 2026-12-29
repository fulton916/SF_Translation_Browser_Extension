// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { getSession, sessionEndedError, connectionLost, askMetadataAgain, loadOrgData, loadUserLanguage, loadUserAccess, loadDescribe, loadDataTranslation, loadLabelTranslations, CHECK_LABEL_LIMITS, loadFlexiPageComponent, loadNearestFlexiPageComponent, loadFlowScreens, loadValueSet, loadRecordTypeId, loadCompactLayoutLabels, loadLayoutLabelsIn, loadActiveLanguageCodes, loadMasterDescribe, loadObjectTranslation, loadLookupFilters, loadUtilityApps, loadUtilityBar, loadPipelineMetrics, loadPipelineRollup, loadForecastColumns, loadTimelines, loadSpecTypes, loadVerificationFields, loadExplanationTemplates, loadPrompts, loadPipelineMetricTranslations, loadTranslationsTabIds, loadPathStepTranslations, withPathStepTranslations, forgetOrgCaches } from './sfApi.js';
import { loadReport, loadDashboard, loadReportTypes, loadReportTypeMaster, loadFolder } from './analyticsApi.js';
import { loadBot, loadBotPart, loadBotList, loadMessagingComponents, isUserName } from './chatApi.js';
import { HOME_PAGE_OBJECT, locate, withLayoutLabels, rowListName, contextObjects, objectFromTitle, buildGotoUrl, normalize, dropCount, pageText, matchType, matchingLabelIds, detectAreas, findUtilityItem, needsOrgWideSearch, isSpecTypeSetupPage, recordAlertPage, recordAlertHits, recordAlertLanguagesToRead, dataConnectorHits, dataConnectorNeedsFiles, isConnectorSetupPage, forecastTile, botIdsOf } from './locator.js';
import { loadRecordAlerts, loadRecordAlertFields, withRecordAlertFields } from './recordAlerts.js';
import { loadDataConnectors, loadDataConnectorFiles, withDataConnectorTranslations } from './dataConnectors.js';
import { loadOrgIndex, loadOrgSectionTranslations, loadOrgFieldSetTranslations, loadOrgSharingReasonTranslations, loadOrgWorkflowTaskTranslationsAll, loadFlowTranslations, loadHomeLinkTranslations, withFlowTranslations, forgetSectionTranslations } from './orgIndex.js';
import { plainReadError } from './readErrors.js';
import { addEntry, getEntries, formatEntries, pathDetails } from './logStore.js';
import { loadLabelEditor, saveLabelTranslation } from './labelEdit.js';
import { forgetTranslationFiles } from './translationRead.js';
import { workbenchTarget, loadWorkbenchEditor, saveWorkbenchEdit, workbenchRemoveLink, rereadAfterRemove, ORG_WIDE_KINDS } from './workbenchEdit.js';
import { loadMyLanguage, switchMyLanguage } from './myLanguage.js';
import { reportPath } from './report.js';
import { ORG_PAGES as SF_PAGES, SITE_PAGES, orgOrigin, siteOrgHost } from './hosts.js';
import { pageItems, valueObjects, runPool, textCache, pageScope, masterObjects, rowFor, orderRows, countRows, mergeCounted, checkWarnings, CHECK_CONCURRENCY } from './pageCheck.js';
import { checkPath, checkSnapshot, keepCheck } from './checkView.js';
import { siteLanguage, siteRecord, inSiteLanguage, markSiteFields } from './sitePage.js';

// ---------- test log (viewer: Test log in the toolbar popup, or the panel link) ----------
const pathOf = (url) => {
  try {
    const u = new URL(url);
    return u.host + u.pathname;
  } catch {
    return '';
  }
};
function log(level, where, message, extra = {}) {
  return addEntry({ level, where, message, ...extra });
}
self.addEventListener('error', (e) => log('error', 'background', e.message || 'Script error', { stack: e.error?.stack }));
self.addEventListener('unhandledrejection', (e) =>
  log('error', 'background', e.reason?.message || String(e.reason), { stack: e.reason?.stack })
);
// Next to the tab it was opened from, in that tab's window (not the last-focused window).
const openPage = (path, fromTab) =>
  chrome.tabs.create({
    url: chrome.runtime.getURL(path),
    ...(fromTab?.windowId != null ? { windowId: fromTab.windowId } : {}),
    ...(fromTab?.index != null ? { index: fromTab.index + 1 } : {}),
  });

const MENU_SELECTION = 'sftl-selection';
const MENU_ELEMENT = 'sftl-element';

// The content scripts: the same files as manifest.json content_scripts.
const CONTENT_FILES = ['src/pointerTarget.js', 'src/waitUntil.js', 'src/renameRow.js', 'src/pageTexts.js', 'src/panelText.js', 'src/gotoAccess.js', 'src/pageTools.js', 'src/targetCapture.js', 'src/autofill.js', 'src/content.js'];

// ---------- Experience Cloud site pages (issue #84) ----------
// *.my.site.com is an optional host: the toolbar popup asks for it. While Chrome grants it, the content scripts are
// registered there and the right-click menu shows there. Without it both are taken away.
const SITE_SCRIPT_ID = 'sftl-sites';
async function syncSites() {
  const on = await chrome.permissions.contains({ origins: SITE_PAGES });
  // Chrome shows a menu item on any page its pattern matches, with or without the permission.
  for (const id of [MENU_SELECTION, MENU_ELEMENT]) {
    // An item that is not made yet (lastError) is synced again by onInstalled.
    await new Promise((done) => chrome.contextMenus.update(id, { documentUrlPatterns: on ? [...SF_PAGES, ...SITE_PAGES] : SF_PAGES }, () => done(void chrome.runtime.lastError)));
  }
  const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [SITE_SCRIPT_ID] })).length > 0;
  const script = { id: SITE_SCRIPT_ID, matches: SITE_PAGES, js: CONTENT_FILES, allFrames: true, runAt: 'document_idle' };
  if (on && registered) await chrome.scripting.updateContentScripts([script]); // it outlives an extension update: keep this version's files
  else if (on) await chrome.scripting.registerContentScripts([script]);
  else if (registered) await chrome.scripting.unregisterContentScripts({ ids: [SITE_SCRIPT_ID] });
  if (on === registered) return;
  // A check of a site page that still runs: stop it, and show nothing.
  if (!on) for (const run of pageChecks.values()) if (run.site) Object.assign(run, { cancelled: true, replaced: true });
  // Site pages that are open now, without a reload. Turned off, their addresses cannot be read any more, so every tab
  // is told and only the scripts on site pages act on it.
  const tabs = await chrome.tabs.query(on ? { url: SITE_PAGES } : {});
  await Promise.all(
    tabs.map(async (t) => {
      if (on) await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: CONTENT_FILES }).catch(() => {});
      await chrome.tabs.sendMessage(t.id, { type: 'sftl:sites', on }).catch(() => {});
    })
  );
  await log('info', 'setup', `Experience Cloud sites turned ${on ? 'on' : 'off'}`);
}
// One at a time: two at once would both register the scripts.
let sitesSync = Promise.resolve();
const queueSitesSync = () => (sitesSync = sitesSync.then(syncSites).catch((e) => log('error', 'setup', `Experience Cloud sites: ${e.message}`)));
chrome.permissions.onAdded.addListener(queueSitesSync);
chrome.permissions.onRemoved.addListener(queueSitesSync);
chrome.runtime.onStartup.addListener(queueSitesSync);

// ---------- dev only: reload after a code change (`npm run dev`, see dev/reload-server.mjs) ----------
// Off unless the dev server wrote dev.json next to manifest.json: that file is gitignored and not in
// the zip, so a normal install never polls anything.
const DEV_ALARM = 'sftl-dev-reload';
/** The dev server's port from dev.json, or null when there is no dev.json (a normal install). */
async function devPort() {
  try {
    return (await (await fetch(chrome.runtime.getURL('dev.json'), { cache: 'no-store' })).json()).port || null;
  } catch {
    return null;
  }
}
async function devVersion() {
  const port = await devPort();
  if (!port) return null;
  try {
    return (await (await fetch(`http://127.0.0.1:${port}/__version`, { cache: 'no-store' })).json()).v || null;
  } catch {
    return null;
  }
}
async function devCheck() {
  const v = await devVersion();
  // Server down but dev.json still there (it was killed, not stopped with Ctrl+C): keep checking, so a
  // restarted server works again without a manual reload. Ctrl+C removes dev.json and ends the checks.
  if (!v) return (await devPort()) ? undefined : chrome.alarms.clear(DEV_ALARM);
  const { devV } = await chrome.storage.session.get('devV');
  if (!devV) return chrome.storage.session.set({ devV: v });
  if (devV !== v) {
    await log('info', 'dev', 'Code changed on disk: reloading the extension');
    chrome.runtime.reload();
  }
}
// Alarms survive the worker going idle (a timer would not). Minimum period is 30 s.
devPort().then(async (port) => {
  if (port && !(await chrome.alarms.get(DEV_ALARM))) chrome.alarms.create(DEV_ALARM, { periodInMinutes: 0.5 });
});
chrome.alarms.onAlarm.addListener((a) => a.name === DEV_ALARM && devCheck());
// After a reload: remember the loaded version.
async function devAfterReload() {
  const v = await devVersion();
  if (v) await chrome.storage.session.set({ devV: v });
}

// Salesforce tabs open since before an install, update or reload have no live content script (issue #133): give them
// this version's, without refreshing them (a refresh could lose what someone typed). content.js skips a live copy.
async function injectOpenTabs() {
  for (const t of await chrome.tabs.query({ url: [...SF_PAGES, ...SITE_PAGES] })) {
    // A tab that cannot be injected (discarded, an error page) gets the scripts when it loads.
    chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: CONTENT_FILES }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(() => {
  devAfterReload();
  injectOpenTabs().catch((e) => log('error', 'setup', `Open tabs: ${e.message}`));
  // Callbacks read lastError so a failure is logged, not listed as "Unchecked runtime.lastError".
  const checked = (what) => () => {
    const err = chrome.runtime.lastError;
    if (err) log('error', 'setup', `${what}: ${err.message}`);
  };
  chrome.contextMenus.removeAll(() => {
    checked('Clear menus')();
    chrome.contextMenus.create(
      { id: MENU_SELECTION, title: 'Find Salesforce translation for "%s"', contexts: ['selection'], documentUrlPatterns: SF_PAGES },
      checked('Create selection menu')
    );
    chrome.contextMenus.create(
      { id: MENU_ELEMENT, title: 'Find Salesforce translation for this text', contexts: ['page', 'link', 'image', 'editable'], documentUrlPatterns: SF_PAGES },
      () => {
        checked('Create element menu')();
        queueSitesSync();
      }
    );
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id || ![MENU_SELECTION, MENU_ELEMENT].includes(info.menuItemId)) return;
  findTranslation(tab, info.frameId ?? 0, info.selectionText, info.frameUrl);
});

// Alt+Shift+T in the page (targetCapture.js): same lookup as the right-click menu.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'sftl:shortcut' && sender.tab?.id) findTranslation(sender.tab, sender.frameId ?? 0, msg.selectionText, sender.url, true);
});

// focus: the panel takes the keyboard focus when it opens (the shortcut; issue #136). A right-click leaves it.
async function findTranslation(tab, frameId, selectionText, frameUrl, focus = false) {
  // A site page in a frame of another website (an embedded chat window): the panel cannot show on that website, and its
  // address (hidden for a right-click) names no org. Say so in the frame itself.
  if (!orgOrigin(tab.url)) {
    await sendToFrame(tab.id, frameId, { type: 'sftl:notice', text: 'This Salesforce page is inside another website. Open it in its own tab, then try again.' });
    return;
  }
  stopPageCheck(tab.id);
  await markFields(tab.url, { tabId: tab.id, frameIds: [frameId] });
  const target = (await sendToFrame(tab.id, frameId, { type: 'sftl:getTarget' })) || {};
  const text = (selectionText || target.text || '').trim();

  if (!text) {
    log('warn', 'lookup', 'No text found under the right-click', { page: pathOf(tab.url) });
    await showPanel(tab.id, { state: 'error', text: '', message: 'No text found. Highlight a word or phrase and try again.', ...(focus && { focus }) });
    return;
  }
  await showPanel(tab.id, { state: 'loading', text, ...(focus && { focus }) });
  // The frame's and the clicked element's addresses go to the panel with the answer: Refresh org data sends them back,
  // so it searches the same objects (issue #185).
  const urls = frameUrls([frameUrl, target.url]);
  try {
    const result = await lookup({ text, hints: target.hints || {}, urls: [tab.url, ...urls] });
    logLookup(text, tab.url, target.hints, result);
    await showPanel(tab.id, { state: 'results', text, ...result, urls });
  } catch (e) {
    log('error', 'lookup', e.message || String(e), { page: pathOf(tab.url), details: { text, hints: target.hints }, stack: e.stack });
    await showPanel(tab.id, { state: 'error', text, hints: target.hints, urls, message: e.message || String(e) });
  }
}

/** The addresses besides the tab's own that say where a text is (its frame, the clicked element): at most two https addresses. */
const frameUrls = (list) => (Array.isArray(list) ? list : []).filter((u) => typeof u === 'string' && /^https:\/\//.test(u) && u.length <= 2000).slice(0, 2);

// ---------- the panel's font ----------

/** The panel's two weights as base64: a Salesforce page cannot read the extension's files itself. */
const panelFonts = () =>
  Promise.all(['400', '600'].map(async (weight) => {
    const res = await fetch(chrome.runtime.getURL(`src/fonts/ibm-plex-sans-latin-${weight}-normal.woff2`));
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { weight, data: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) };
  }));

// ---------- "Go to translation": open the exact page, then autofill.js auto-fills it ----------

// Long enough to click "Go to translation", switch to another tab, and come back later.
const PENDING_TTL_MS = 30 * 60 * 1000;
const pendingKey = (tabId) => `pending:${tabId}`;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'sftl:goto' && sender.tab) {
    // The results tab of "Check this page" (issue #116) is no Salesforce page: it names the one it lists.
    const fromTab = sender.url?.startsWith(chrome.runtime.getURL('')) && orgOrigin(msg.page) ? { ...sender.tab, url: msg.page } : sender.tab;
    openTranslation(msg, fromTab).then(sendResponse, (e) => {
      log('error', 'go-to-translation', e.message, { page: pathOf(fromTab.url), details: { goto: msg.goto, lang: msg.lang }, stack: e.stack });
      sendResponse({ error: e.message });
    });
    return true;
  }
  // Go to translation of a report or dashboard (#138): many can share one name, so the row is found by the item's Id.
  // The Translate page's grid keeps each row's Id in its Ext JS store (record.data.id; dev org, checked live), which
  // only the page's own scripts can read: the index of that row among the grid's current rows, or null.
  if (msg?.type === 'sftl:gridRowIndex' && sender.tab && /^[a-zA-Z0-9]{15,18}$/.test(msg.rowId || '')) {
    chrome.scripting
      .executeScript({
        target: { tabId: sender.tab.id, frameIds: [sender.frameId] },
        world: 'MAIN',
        args: [msg.rowId.slice(0, 15)],
        func: (id) => {
          try {
            // The grid on the page: its view's body is in the document (a hidden or old grid's is not, #139).
            let grid = null;
            window.Ext?.ComponentMgr?.all?.each((c) => {
              if (!grid && typeof c.getStore === 'function' && c.getStore() && typeof c.getView === 'function' && document.contains(c.getView().mainBody?.dom)) grid = c;
            });
            if (!grid) return null;
            const range = grid.getStore().getRange();
            const idOf = (r) => String(r.data?.id || r.id || '');
            // No record holds a record Id: the row cannot be found by Id (null: autofill.js matches the text).
            if (!range.some((r) => /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(idOf(r)))) return null;
            return { index: range.findIndex((r) => idOf(r).slice(0, 15) === id), count: range.length };
          } catch {
            return null;
          }
        },
      })
      .then(([r]) => sendResponse(typeof r?.result?.index === 'number' ? r.result : { index: null }), () => sendResponse({ index: null }));
    return true;
  }
  // Guided Remove (issue #102): the Translate page at one Workbench translation, with the steps to clear it.
  if (msg?.type === 'sftl:workbenchRemove' && sender.tab) {
    const built = workbenchRemoveLink(msg.goto, msg.lang, msg.layout || null);
    (built ? openBuilt(built, sender.tab, { goto: msg.goto, lang: msg.lang, layout: msg.layout || null }) : Promise.reject(new Error('No Translate page for this translation.'))).then(sendResponse, (e) => {
      log('error', 'workbench-remove', e.message, { page: pathOf(sender.tab.url), details: { goto: msg.goto, lang: msg.lang }, stack: e.stack });
      sendResponse({ error: e.message });
    });
    return true;
  }
  // Auto-fill on a record page: the Translations tab's App Builder identifier, read from the page metadata.
  if (msg?.type === 'sftl:translationsTab' && sender.tab) {
    getSession(sender.tab.url)
      .then((session) => loadTranslationsTabIds(session, msg.flexipage, msg.object ? [msg.object] : []))
      .then((ids) => sendResponse({ ids }), (e) => sendResponse({ error: e.message || String(e) }));
    return true;
  }
  if (msg?.type === 'sftl:log') {
    log(msg.level, msg.where || 'page', msg.message, { page: pathOf(sender.url || sender.tab?.url), details: msg.details, stack: msg.stack });
    return;
  }
  if (msg?.type === 'sftl:getLog') {
    getEntries().then((all) => sendResponse({ text: formatEntries(all.slice(-(msg.limit || 15)), chrome.runtime.getManifest().version) }));
    return true;
  }
  if (msg?.type === 'sftl:fonts') {
    panelFonts().then((fonts) => sendResponse({ fonts }), () => sendResponse({ fonts: [] }));
    return true;
  }
  // The panel's "Translate into" pick (issue #124), kept until the browser closes: with `lang` it is stored, else read.
  if (msg?.type === 'sftl:translateInto') {
    const done = typeof msg.lang === 'string' ? chrome.storage.session.set({ translateInto: msg.lang }) : chrome.storage.session.get('translateInto');
    done.then((r) => sendResponse({ lang: r?.translateInto ?? msg.lang }), () => sendResponse({}));
    return true;
  }
  if (msg?.type === 'sftl:openLog') {
    openPage('src/log.html', sender.tab);
    sendResponse({ ok: true });
    return;
  }
  // "Check this page" results in their own tab (issue #116).
  if (msg?.type === 'sftl:openCheck') {
    openPage(checkPath(msg.id), sender.tab);
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === 'sftl:openReport') {
    // The tab's own address (a flow in a frame is on another host): the same org the toolbar popup reports on.
    const path = reportPath(sender.tab?.url);
    if (path) openPage(path, sender.tab);
    sendResponse({ ok: !!path });
    return;
  }
  if (msg?.type === 'sftl:pending' && sender.tab) {
    const key = pendingKey(sender.tab.id);
    chrome.storage.session.get(key).then((r) => {
      const p = r[key];
      sendResponse(p && Date.now() - p.created < PENDING_TTL_MS ? p : null);
    });
    return true;
  }
  if (msg?.type === 'sftl:pendingUpdate' && sender.tab) {
    const key = pendingKey(sender.tab.id);
    chrome.storage.session.get(key).then((r) => {
      const next = msg.done ? null : { ...(r[key] || {}), ...msg.patch };
      (next ? chrome.storage.session.set({ [key]: next }) : chrome.storage.session.remove(key)).then(() => sendResponse({ ok: true }));
    });
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(pendingKey(tabId)));

// Panel label editor (issue #25): op 'load' reads the label and its languages; 'save' and 'remove' write one
// language through the Tooling API, then read the label back. Errors come back in plain words.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'sftl:labelEdit' || !sender.tab) return;
  const page = pathOf(sender.tab.url);
  const { op, labelId, language, value } = msg;
  getSession(sender.tab.url)
    .then((session) => {
      if (op === 'load') return loadLabelEditor(session, labelId);
      if (op === 'save' || op === 'remove') return saveLabelTranslation(session, { labelId, language, value, remove: op === 'remove' });
      throw new Error(`Unknown label edit: ${op}`);
    })
    .then((res) => {
      if (op !== 'load') checkResults.clear(); // "Check this page" reads the saved text anew
      if (op !== 'load') log('info', 'label-edit', `${op === 'remove' ? 'Removed' : 'Saved'} ${language} translation of label ${res.editor.label.name}`, { page, details: { labelId, language, length: value?.length ?? null } });
      sendResponse(res);
    })
    .catch((e) => {
      log('error', 'label-edit', `${op} failed: ${e.message || e}`, { page, details: { labelId, language, code: e.code || null }, stack: e.stack });
      sendResponse({ error: e.message || String(e) });
    });
  return true;
});

// The report saved a translation (issue #84): "Check this page" reads the saved text anew, and a Workbench save
// drops what this worker read of the org's labels and section names, as a panel save does.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'sftl:translationSaved' || !sender.url?.startsWith(chrome.runtime.getURL(''))) return;
  checkResults.clear();
  if (msg.kind !== 'workbench' || typeof msg.host !== 'string') return;
  forgetOrgCaches(msg.host);
  if (ORG_WIDE_KINDS.has(msg.targetKind)) forgetSectionTranslations(msg.host, msg.language);
});

// Panel Translation Workbench editor (issue #29): op 'load' reads the item's translations in every active
// language; 'save' writes one language (Metadata API upsertMetadata), then reads them back. Plain-word errors.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'sftl:workbenchEdit' || !sender.tab) return;
  const page = pathOf(sender.tab.url);
  const { op, target, language, value } = msg;
  getSession(sender.tab.url)
    .then((session) => {
      if (op === 'load') {
        forgetTranslationFiles(session.host);
        return loadWorkbenchEditor(session, target);
      }
      if (op === 'save') return saveWorkbenchEdit(session, target, language, value);
      if (op === 'reread') return rereadAfterRemove(session, target, language);
      throw new Error(`Unknown Workbench edit: ${op}`);
    })
    .then((res) => {
      if (op !== 'load') checkResults.clear(); // "Check this page" reads the org's text anew
      if (op === 'reread') log('info', 'workbench-edit', `Read the ${language} translation again after Remove: ${res.items.some((it) => it.values[language] != null) ? 'still there' : 'gone'}`, { page, details: { target, language } });
      if (op === 'save') log('info', 'workbench-edit', `Saved ${language} translation of ${target?.kind} ${[target?.object, target?.field, target?.name, target?.layout, target?.section].filter(Boolean).join(' / ')}`, { page, details: { target, language, length: value?.length ?? null, readBack: res.readBack } });
      sendResponse(res);
    })
    .catch((e) => {
      log('error', 'workbench-edit', `${op} failed: ${e.message || e}`, { page, details: { target, language, code: e.code || null }, stack: e.stack });
      sendResponse({ error: e.message || String(e), ...(e.code === 'RENAME_FIRST' ? { code: e.code } : {}) });
    });
  return true;
});

// Panel language switch (issue #46): op 'load' reads the signed-in user's language; 'switch' saves `language`;
// 'back' saves the language before the first switch. The user is the session's own; `username` (the one
// the panel names) only stops the save when someone else is signed in by now.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'sftl:myLanguage' || !sender.tab) return;
  const page = pathOf(sender.tab.url);
  const { op, language, username } = msg;
  getSession(sender.tab.url)
    .then((session) => {
      const store = chrome.storage.local;
      if (op === 'load') return loadMyLanguage(session, store);
      if (op === 'switch' && language) return switchMyLanguage(session, store, language, username);
      if (op === 'back') return switchMyLanguage(session, store, null, username);
      throw new Error(`Unknown language change: ${op}`);
    })
    .then((res) => {
      if (op !== 'load') log('info', 'my-language', `Your Salesforce language is now ${res.language}`, { page, details: { op, changed: res.changed } });
      sendResponse(res);
    })
    .catch((e) => {
      log('error', 'my-language', `${op} failed: ${e.message || e}`, { page, details: { language: language || null, code: e.code || null }, stack: e.stack });
      sendResponse({ error: e.message || String(e) });
    });
  return true;
});

/**
 * A custom label's target with the translations it has now: a card or a Check this page row can be older than a
 * translation added since, and would open New for it. The org does not answer: the target as it is.
 */
async function currentGoto(goto, url) {
  if (goto?.page !== 'label') return goto;
  try {
    const rows = await loadLabelTranslations(await getSession(url), '', [goto.labelId]);
    return { ...goto, existing: Object.fromEntries(rows.map((r) => [r.Language, r.Id])) };
  } catch {
    return goto;
  }
}

async function openTranslation({ goto, lang, orgDefault, value }, fromTab) {
  const built = buildGotoUrl(await currentGoto(goto, fromTab.url), lang, orgDefault);
  if (!built) throw new Error('No direct page for this result.');
  // A Rename Tabs name the API could not save alone (issue #32): the page gets the text typed in the panel.
  if (goto?.page === 'rename' && built.autofill && typeof value === 'string' && value.trim()) built.autofill = { ...built.autofill, value: value.trim().slice(0, 80) };
  if (built.autofill) built.autofill = { ...built.autofill, orgDefault: orgDefault || null }; // for a refused page's message
  return openBuilt(built, fromTab, { goto, lang: lang || null });
}

/** Opens `built.path` next to `fromTab` and stores its auto-fill for the new tab. */
async function openBuilt(built, fromTab, details) {
  const origin = orgOrigin(fromTab.url) || new URL(fromTab.url).origin;
  const tab = await chrome.tabs.create({ url: origin + built.path, index: fromTab.index + 1, openerTabId: fromTab.id });
  if (built.autofill) {
    await chrome.storage.session.set({ [pendingKey(tab.id)]: { ...built.autofill, created: Date.now() } });
  }
  log('info', 'go-to-translation', `Opened ${built.path.split('?')[0]}${built.autofill ? ' (auto-fill: ' + built.autofill.page + ')' : ''}`, {
    page: pathOf(fromTab.url),
    details: { ...details, autofill: built.autofill },
  });
  return {
    ok: true,
    note: built.masterEdit ? 'This is the label\'s own language, so this opens the label itself. Click Edit to change its Value (the original text).' : null,
  };
}

// Panel "Refresh" button re-runs the lookup without the cache.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'sftl:refresh' || !sender.tab?.id) return;
  const tabId = sender.tab.id;
  stopPageCheck(tabId);
  showPanel(tabId, { state: 'loading', text: msg.text });
  // The first lookup's frame and element addresses (issue #185): the same objects are searched again.
  const urls = frameUrls(msg.urls);
  lookup({ text: msg.text, hints: msg.hints || {}, urls: [sender.tab.url, ...urls], refresh: true })
    .then((r) => {
      logLookup(msg.text, sender.tab.url, msg.hints, r);
      return showPanel(tabId, { state: 'results', text: msg.text, ...r, urls });
    })
    .catch((e) => {
      log('error', 'lookup', e.message, { page: pathOf(sender.tab.url), details: { text: msg.text, refresh: true }, stack: e.stack });
      return showPanel(tabId, { state: 'error', text: msg.text, hints: msg.hints, urls, message: e.message });
    });
  sendResponse({ ok: true });
});

// ---------- "Check this page" (issue #82): every text of the page, looked up a few at a time ----------

const pageChecks = new Map(); // tabId → the running check: { cancelled }
const checkResults = textCache();

/** The tab's running check stops and draws nothing more: a lookup or a new check takes over its panel. */
function stopPageCheck(tabId) {
  const run = pageChecks.get(tabId);
  if (run) Object.assign(run, { cancelled: true, replaced: true });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // The toolbar popup is in no tab: it names the one to check.
  const tab = sender.tab || msg?.tab;
  if (!tab?.id) return;
  if (msg?.type === 'sftl:checkPage') {
    // "Check again": read every text anew.
    if (msg.fresh) checkResults.clear();
    checkPage(tab, !!msg.fresh);
    sendResponse({ ok: true });
  } else if (msg?.type === 'sftl:checkPageCancel') {
    const run = pageChecks.get(tab.id);
    if (run) run.cancelled = true;
    sendResponse({ ok: !!run });
  }
});

const isSite = (url) => !!siteOrgHost(new URL(url || 'about:blank').hostname);

/** A site page's record forms: each field's name written on its element for targetCapture.js (sitePage.js). Nothing elsewhere. */
async function markFields(url, target) {
  if (isSite(url)) await chrome.scripting.executeScript({ target, world: 'MAIN', func: markSiteFields }).catch(() => {}); // the lookup goes on without them
}

/** Every frame's texts (targetCapture.js __sftlCollectPage): [{ frameId, url, texts, cut }]. Frames it cannot reach are left out. */
async function collectFrames({ id: tabId, url }) {
  await markFields(url, { tabId, allFrames: true });
  const run = () =>
    chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => (typeof window.__sftlCollectPage === 'function' ? window.__sftlCollectPage() : null) });
  let frames = await run();
  // Tab open from before the extension loaded: give it the content scripts, then ask again.
  if (!frames.some((f) => f.result)) {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: CONTENT_FILES }).catch(() => {});
    frames = await run();
  }
  return frames.filter((f) => f.result).map((f) => ({ frameId: f.frameId, url: f.result.url, texts: f.result.texts || [], cut: !!f.result.cut }));
}

async function checkPage(tab, fresh = false) {
  const tabId = tab.id;
  const run = { cancelled: false, replaced: false, site: isSite(tab.url) };
  // A second click while one runs: the first one stops and shows nothing.
  stopPageCheck(tabId);
  pageChecks.set(tabId, run);
  const started = Date.now();
  const show = (p) => (run.replaced ? undefined : showPanel(tabId, { state: 'pageCheck', ...p }));
  try {
    await show({ phase: 'collect' });
    // Read now: another page can be open in this tab when the check ends.
    const title = (await chrome.tabs.get(tabId).catch(() => null))?.title || null;
    const frames = await collectFrames(tab);
    const session = await getSession(tab.url);
    // Read here, not taken from the lookups: those can be kept from before the user's access changed (issue #181).
    const [language, access] = await Promise.all([loadUserLanguage(session), loadUserAccess(session, { refresh: fresh }).catch(() => null)]);
    // Field values are kept only for picklists: the describes say which fields are (cached, one call per object).
    const describes = await Promise.all(valueObjects(frames).slice(0, 10).map((o) => loadDescribe(session, o, { language }).catch(() => null)));
    const types = new Map(describes.filter(Boolean).flatMap((d) => (d.fields || []).map((f) => [`${d.name}.${f.name}`, f.type])));
    const page = pageItems(frames, (field) => types.get(field) || null);
    const { items } = page;
    const scope = pageScope(tab.url);
    let done = 0;
    let shownAt = 0;
    await show({ phase: 'running', done, total: items.length });
    const results = await runPool(
      items,
      async (item) => {
        const key = checkResults.key(scope, `${language}|${item.hints?.siteLang || ''}`, item);
        const hit = checkResults.get(key);
        if (hit) return hit;
        const r = await lookup({ text: item.text, hints: item.hints, urls: [tab.url, item.frameUrl], batch: true });
        checkResults.set(key, r);
        return r;
      },
      {
        concurrency: CHECK_CONCURRENCY,
        isCancelled: () => run.cancelled,
        onDone: () => {
          done++;
          if (Date.now() - shownAt > 300 && !run.cancelled) {
            shownAt = Date.now();
            show({ phase: 'running', done, total: items.length });
          }
        },
      }
    );
    const looked = items.map((item, i) => [item, results[i]]).filter(([, r]) => r);
    // A list's count is no text of its own: "Contacts (3)" and "Contacts" are one row (issue #188).
    const checked = mergeCounted(looked);
    const merged = looked.length - checked.length;
    // What a lookup could not read: a text found only there shows as "No match found", so the result names it.
    const warnings = checkWarnings(checked.map(([, r]) => r));
    // Viewing another language: master labels of the custom items found, to see which texts are not translated.
    const lang = checked.map(([, r]) => r.language).find((l) => l?.user && l?.orgDefault);
    let masters = {};
    if (lang && lang.user !== lang.orgDefault) {
      const names = masterObjects(checked.map(([, r]) => r.results?.[0])).slice(0, 10);
      const loaded = await Promise.all(names.map((n) => loadMasterDescribe(session, n, lang.orgDefault)));
      masters = Object.fromEntries(names.map((n, i) => [n, loaded[i]]).filter(([, d]) => d));
    }
    const rows = orderRows(checked.map(([item, r]) => rowFor(item, r, masters)));
    const counts = countRows(rows);
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    log(counts.error || warnings.length ? 'warn' : 'info', 'check-page', `Checked ${rows.length} of ${items.length - merged} texts in ${seconds} s${run.cancelled ? ' (stopped)' : ''}`, {
      page: pathOf(tab.url),
      details: { counts, found: page.found, overLimit: page.overLimit, duplicates: page.duplicates + merged, values: page.values, frames: frames.length, warnings },
    });
    if (!run.replaced) {
      const cut = frames.some((f) => f.cut);
      const result = { rows, counts, warnings, cut, total: items.length - merged, found: page.found - merged, overLimit: page.overLimit, cancelled: run.cancelled, seconds, language: lang ? { user: lang.user, orgDefault: lang.orgDefault, access } : null };
      // Kept for "Open in new tab" (issue #116). When that fails, the panel shows the list without the button.
      const checkId = await keepCheck(chrome.storage.session, checkSnapshot({ url: tab.url, title, tabId }, result)).catch((e) => {
        log('warn', 'check-page', `The list could not be kept for a new tab: ${e.message || e}`, { page: pathOf(tab.url) });
        return null;
      });
      await show({ phase: 'done', ...result, checkId });
    }
  } catch (e) {
    log('error', 'check-page', e.message || String(e), { page: pathOf(tab.url), stack: e.stack });
    await show({ phase: 'error', message: e.message || String(e) });
  } finally {
    if (pageChecks.get(tabId) === run) pageChecks.delete(tabId);
  }
}

function logLookup(text, url, hints, result) {
  const top = (result.results || []).slice(0, 5).map((r) => `${r.confidence} | ${r.source} | ${r.title}`);
  // All that was found: the panel holds some org-wide matches back until asked (issue #137).
  const found = (result.results?.length || 0) + (result.overflow || []).reduce((n, k) => n + k.cards.length, 0);
  log(found ? 'info' : 'warn', 'lookup', `"${text}": ${found} result(s)`, {
    page: pathOf(url),
    details: { objects: result.contextObjects, selectionNames: hints?.selectionNames, top, hidden: result.droppedPartial || 0, path: pathDetails(hints) },
  });
  for (const w of result.warnings || []) log('warn', 'lookup', w, { page: pathOf(url) });
}

// batch: one text of "Check this page", which skips record data, so Data Translation is not read.
// Orgs whose Decision Explainer templates could not be read (issue #25): host → when.
const explanationUnread = new Map();
// Orgs whose record alert Translations file could not be retrieved (issue #28): host → when.
const alertFieldsUnread = new Map();
// Orgs whose data connector files could not be retrieved (issue #24): host → when.
const connectorFilesUnread = new Map();
// A lost connection or an ended session says nothing about the org: the next lookup tries again.
const keepUnread = (unread, host, e) => {
  if (!connectionLost(e)) unread.set(host, Date.now());
  return null;
};

async function lookup({ text, hints, urls, refresh = false, batch = false }) {
  const session = await getSession(urls[0]);
  if (refresh) {
    askMetadataAgain(session);
    forgetOrgCaches(session.host);
    for (const unread of [explanationUnread, alertFieldsUnread, connectorFilesUnread]) unread.delete(session.host);
  }
  let objects = contextObjects(urls, hints);
  // The user's language now (one small call, cached 15 s): labels read in another language are read again.
  const language = await loadUserLanguage(session, { refresh });
  const orgLoad = loadOrgData(session, { refresh, language });
  const accessLoad = loadUserAccess(session, { refresh }).catch(() => null);
  // In a dialog (or a picklist popup of one), its title names the object being added or edited
  // ("Add Opportunity Team Members"): search that object first.
  if (hints?.dialogTitle) {
    const fromTitle = objectFromTitle(hints.dialogTitle, (await orgLoad).objects);
    if (fromTitle && !objects.includes(fromTitle)) objects = [fromTitle, ...objects].slice(0, 3);
  }
  // An Experience Cloud site page (issue #94): its address names the object by the record's Id, and it is shown in the
  // site's language, which can differ from the admin's own: the texts are then compared in the site's language.
  const site = isSite(urls[0]) ? siteRecord(urls[0], (await orgLoad).objects) : null;
  if (site && !objects.includes(site.object)) objects = [...objects, site.object].slice(0, 3);
  const siteLang = isSite(urls[0]) ? siteLanguage(hints?.siteLang, [language, (await orgLoad).defaultLanguage, ...(await loadActiveLanguageCodes(session, { refresh }))]) : null;
  const shownIn = siteLang && siteLang !== language ? siteLang : null;
  const describeShown = async (o) => {
    const [d, shown] = await Promise.all([loadDescribe(session, o, { refresh, language }), shownIn ? loadMasterDescribe(session, o, shownIn, { refresh }) : null]);
    return inSiteLanguage(d, shown);
  };
  const [orgRead, ...describes] = await Promise.all([orgLoad, ...objects.map(describeShown)]);
  const org = shownIn ? { ...orgRead, userLanguage: shownIn } : orgRead;
  // Record page (/lightning/r/Product2/01t.../view): check Data Translation for that record.
  const rec = urls.map((u) => /\/lightning\/r\/([A-Za-z0-9_]+)\/([a-zA-Z0-9]{15,18})\//.exec(u || '')).find(Boolean) || (site?.id ? [null, site.object, site.id] : null);
  const dataTranslations = batch
    ? []
    : (
        await Promise.all(
          objects.map((o) => loadDataTranslation(session, org, o, rec && rec[1] === o ? rec[2] : null))
        )
      ).filter(Boolean);
  // Label translations are searched per lookup (too many to cache in big orgs).
  // The text as compared with what is read so far; `needleWith` also looks at data read later (locator.js pageText).
  const needleWith = (source) => normalize(pageText(text, [org, describes, source]));
  const needle = needleWith();
  const labelIds = matchingLabelIds(needle, org.customLabels);
  let labelTranslations = null;
  let labelsRead; // set when not every translation was read: the labels whose translations are all there
  const warnings = [...(org.warnings || []), ...dataTranslations.map((d) => d.warning).filter(Boolean)];
  if (org.customLabels) {
    const onWarning = (w, read) => {
      warnings.push(w);
      labelsRead = read;
    };
    // Without a list count ("Accounts (3)" → "Accounts"); the text with its number is searched too when it is short (issue #189).
    const searched = pageText(text, [org, describes]);
    const options = { onWarning, ...(batch ? CHECK_LABEL_LIMITS : {}), ...(searched !== text ? { withCount: text } : {}) };
    labelTranslations = await loadLabelTranslations(session, searched, labelIds, options).catch((e) => {
      warnings.push(`Custom label translations not searched: ${plainReadError(e)}`);
      labelsRead = new Set();
      return null;
    });
  }
  const record = rec ? { object: rec[1], id: rec[2] } : null;
  // Paths belong to one record type: read the record's type only when it can matter (one REST call, cached).
  if (record && (org.paths || []).some((p) => p.IsActive !== false && p.SobjectType === record.object && p.RecordTypeId)) {
    record.recordTypeId = await loadRecordTypeId(session, record.object, record.id, { refresh });
  }
  // Lightning App Builder text read from the page metadata: a Dynamic Forms field section label, a
  // related list title (header only, not its rows), or a record page tab title. The nearest component
  // id is the clicked one (targetCapture.js lists them nearest first).
  let pageComponent = null;
  const areas = detectAreas(hints);
  // A flow on a Lightning page: the Flow component names the flow (flowruntime:interview, prop flowName).
  const wantsPage = areas.has('fieldSection') || areas.has('relatedList') || areas.has('lightningPageTab') || areas.has('flow');
  if (wantsPage && hints.flexipage && hints.componentIds?.length) {
    // A component of another kind (e.g. the tab set around a field section) says nothing about this text:
    // skip it and keep looking further out.
    const expect = areas.has('flow')
      ? /^flowruntime:interview$/
      : areas.has('fieldSection')
        ? /^flexipage:fieldSection$/
        : areas.has('relatedList')
          ? /^(lst:dynamicRelatedList|force:relatedListSingleContainer)$/
          : /^flexipage:tab$/;
    pageComponent = await loadNearestFlexiPageComponent(session, hints.flexipage, hints.componentIds, objects, expect).catch((e) => {
      warnings.push(`Lightning page not read: ${plainReadError(e)}`);
      return null;
    });
    // The flow's screens (active version), so the card can name the screen and component of this text.
    if (pageComponent?.props?.flowName) pageComponent = { ...pageComponent, flow: await loadFlowScreens(session, pageComponent.props.flowName) };
  }
  // Viewing another language: the flows' translated texts in it, so a translated flow text finds its card (#88).
  const otherLanguage = !!(org.userLanguage && org.defaultLanguage && org.userLanguage !== org.defaultLanguage);
  // Read once per lookup; null when it could not be read (the flows are then matched by their master text only).
  let flowTranslations;
  // Flow and home page link translations share one cached read of the Translations file: a refresh reads it again
  // once per lookup, for whichever asks first.
  let translationsRefresh = refresh;
  const takeTranslationsRefresh = () => {
    const r = translationsRefresh;
    translationsRefresh = false;
    return r;
  };
  const readFlowTranslations = async () => {
    if (flowTranslations === undefined) {
      const tr = await loadFlowTranslations(session, org.userLanguage, { refresh: takeTranslationsRefresh() });
      if (tr.warning) warnings.push(tr.warning);
      flowTranslations = tr.map;
    }
    return flowTranslations;
  };
  if (otherLanguage && pageComponent?.flow) pageComponent = { ...pageComponent, flow: withFlowTranslations(pageComponent.flow, org.userLanguage, await readFlowTranslations()) };
  // The standard Related Lists component (force:relatedListContainer, one card per page layout related list)
  // holds no list of its own in the page metadata: the title's link names the relationship (targetCapture.js).
  if (areas.has('relatedList') && !pageComponent && /^[A-Za-z0-9_]+$/.test(hints.relatedListApi || '')) {
    pageComponent = { page: null, id: null, component: 'force:relatedListSingleContainer', label: null, props: { relatedListApiName: hints.relatedListApi } };
  }
  const liveDescribes = describes.filter(Boolean);
  // Reports, dashboards and the report type picker (#138): the report or dashboard the page marker names.
  const analytics = hints?.analytics?.part ? await loadAnalytics(session, hints.analytics, text, org, refresh, warnings) : null;
  // A report column that is a field ("Amount"): the field's own label, in any language (the describe names it).
  if (analytics?.field) {
    const [o, f] = analytics.field.split('.');
    let d = liveDescribes.find((x) => x.name === o);
    if (!d) {
      d = await loadDescribe(session, o, { refresh, language }).catch(() => null);
      if (d) liveDescribes.push(d);
    }
    const field = analytics.relationship ? d?.fields?.find((x) => x.relationshipName === analytics.relationship) : d?.fields?.find((x) => x.name === f);
    if (field) hints = { ...hints, selectionNames: [...(hints.selectionNames || []), `sfdc:RecordField.${o}.${field.name}`], fieldPart: 'label' };
  }
  // Highlights panel: its labels are compact layout labels, which differ from the describe labels by language
  // (French: "Téléphone" for Account.Phone "N° de téléphone du compte", #89). One call per object, cached.
  const hlIndex = areas.has('highlightsField') ? liveDescribes.findIndex((d) => d.name === record?.object) : -1;
  if (hlIndex >= 0) {
    const shown = shownIn
      ? await loadLayoutLabelsIn(session, record.object, shownIn, await loadRecordTypeId(session, record.object, record.id, { refresh }), { refresh })
      : await loadCompactLayoutLabels(session, record.object, { refresh, language });
    liveDescribes[hlIndex] = withLayoutLabels(liveDescribes[hlIndex], shown);
  }
  const parentDescribe = liveDescribes.find((d) => d.name === record?.object) || liveDescribes[0];
  // Custom related list title (relatedListApiName …__r, no label of its own): its Related List Label is on
  // the child object's lookup field (e.g. Demo_Contracts__r → Contract.Demo_Opportunity__c).
  const api = pageComponent?.props?.relatedListApiName;
  // Also with a label typed in Lightning App Builder: the card then names the title the list falls back to.
  if (areas.has('relatedList') && /__r$/.test(api || '')) {
    const child = await relatedChild(session, parentDescribe, api, refresh, language);
    if (child) pageComponent = { ...pageComponent, child: { ...child.rel, fieldLabel: child.field?.label || null, objectLabel: child.describe?.label || null } };
  }
  // Inside related list rows ("Stage:" in Opportunities on an Account): the rows are the child
  // object's records, so its field labels are searched too.
  let listObject = null;
  const listComponentId = (hints.componentIds || []).find((c) => /^(lst_|force_relatedList)/.test(c));
  if (areas.has('relatedListRow')) {
    // The standard Related Lists component (force_relatedListContainer) names no list in the page metadata:
    // then the list's own title link names it (targetCapture.js, #98).
    const pc = hints.flexipage && listComponentId ? await loadFlexiPageComponent(session, hints.flexipage, listComponentId, objects).catch(() => null) : null;
    const name = rowListName(pc, hints);
    const child = name ? await relatedChild(session, parentDescribe, name, refresh, language) : null;
    if (child?.describe) {
      listObject = child.describe.name;
      if (!liveDescribes.some((d) => d.name === listObject)) liveDescribes.push(child.describe);
    }
  }
  // Global Value Sets: only for the custom picklists this text can be about (each costs 2-3 Tooling queries).
  // A standard picklist the user pointed at: its StandardValueSet (all values, inactive ones too), so a value
  // that is in no list is confirmed (R-07: Opportunity Lead Source "Example Referral").
  const valueSets = {};
  const hinted = new Set((hints.selectionNames || []).map((s) => /^sfdc:RecordField\.(.+)$/.exec(s)?.[1]).filter(Boolean));
  const picklistFields = [];
  for (const d of liveDescribes) {
    for (const f of d.fields || []) {
      if (!/picklist/.test(f.type || '') || f.name === 'CurrencyIsoCode') continue;
      const isHinted = hinted.has(`${d.name}.${f.name}`);
      if (!f.custom && !isHinted) continue;
      if (isHinted || (f.picklistValues || []).some((pv) => matchType(needle, pv.label) === 'exact')) picklistFields.push([d.name, f.name]);
    }
  }
  // Pointed-at fields first, so the 4-field cap never drops them.
  picklistFields.sort((a, b) => Number(!hinted.has(a.join('.'))) - Number(!hinted.has(b.join('.'))));
  await Promise.all(
    picklistFields.slice(0, 4).map(([o, f]) =>
      loadValueSet(session, o, f).then((vs) => {
        if (vs) valueSets[`${o}.${f}`] = vs;
      })
    )
  );
  // Viewing another language than the org default: describes hold translated labels, but Translation
  // Workbench lists its rows by the master label (dev org, French: "Find the row: Couleur de peinture" for the
  // row Paint Color). Read the master labels of the objects in play, and the page layout section names.
  let masterDescribes = null;
  let sectionTranslations = null;
  let validationTranslations = null;
  if (org.userLanguage && org.defaultLanguage && org.userLanguage !== org.defaultLanguage) {
    const names = [...new Set([...liveDescribes.map((d) => d.name), pageComponent?.child?.childSObject].filter(Boolean))].slice(0, 4);
    // An error message: under a field, the field's object; in the error popup of a failed save (top of the page,
    // issue #83), which names no object, every object in play.
    const errorObjects = hints.errorPopover === 'body' ? objects : hints.fieldPart === 'error' ? objects.slice(0, 1) : [];
    const [masters, sections, errorTranslations] = await Promise.all([
      Promise.all(names.map((n) => loadMasterDescribe(session, n, org.defaultLanguage))),
      areas.has('layoutSection') && objects[0] ? loadObjectTranslation(session, objects[0], org.userLanguage) : null,
      Promise.all(errorObjects.map((o) => loadObjectTranslation(session, o, org.userLanguage))),
    ]);
    masterDescribes = Object.fromEntries(names.map((n, i) => [n, masters[i]]).filter(([, m]) => m));
    sectionTranslations = sections?.sections || null;
    validationTranslations = errorObjects.flatMap((o, i) => errorTranslations[i].validationRules.map((v) => ({ ...v, object: o })));
  }
  // Lookup filter messages (issue #17): the filters of the lookup fields of the objects in play (describe marks
  // them), and viewing another language their translations (each object's CustomObjectTranslation, cached).
  let lookupFilters = null;
  let lookupFilterTranslations = null;
  const filtered = liveDescribes.flatMap((d) => (d.fields || []).filter((f) => f.lookupFilter).map((f) => ({ name: `${d.name}.${f.name}`, label: f.label })));
  if (filtered.length) {
    const labels = new Map(filtered.map((x) => [x.name, x.label]));
    lookupFilters = (await loadLookupFilters(session, [...labels.keys()], { refresh })).map((lf) => ({ ...lf, fieldLabel: labels.get(`${lf.object}.${lf.field}`) || null }));
    if (otherLanguage && lookupFilters.length) {
      const objs = [...new Set(lookupFilters.map((lf) => lf.object))];
      const trs = await Promise.all(objs.map((o) => loadObjectTranslation(session, o, org.userLanguage)));
      lookupFilterTranslations = objs.flatMap((o, i) => (trs[i]?.lookupFilters || []).map((t) => ({ ...t, object: o })));
    }
  }
  // Utility bar item: the app's utility bar (App Manager → Utility Items), current app first; the other apps'
  // bars only when the current one has no item for this text (UserAppInfo names the app opened last).
  let utilityBars = null;
  if (areas.has('utilityBar')) {
    utilityBars = await loadUtilityApps(session, { refresh })
      .then(async (apps) => {
        const bars = [];
        for (const app of apps.slice(0, 8)) {
          bars.push(await loadUtilityBar(session, app, { refresh }).catch(() => null));
          if (findUtilityItem(bars, needleWith(bars), hints.componentIds || [])) break;
        }
        return bars.filter(Boolean);
      })
      .catch((e) => {
        warnings.push(`Utility bar not read: ${plainReadError(e)}`);
        return null;
      });
  }
  // Pipeline Inspection metric tile: the metric names an admin set (Pipeline Inspection Setup → Define How Metrics Are Grouped).
  let pipelineMetrics = null;
  if (areas.has('pipelineMetric')) {
    pipelineMetrics = await loadPipelineMetrics(session, { refresh }).catch((e) => {
      warnings.push(`Pipeline Inspection metric names not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // A forecast category tile: the rollup decides where its name comes from (issue #137). Metadata API: not read
  // without it, and the panel then lists both places.
  let pipelineRollup = null;
  if (areas.has('pipelineMetric') && forecastTile(hints)?.metric) {
    pipelineRollup = await loadPipelineRollup(session, { refresh }).catch((e) => {
      warnings.push(`Pipeline Inspection rollup setting not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // Forecasts page column header: the custom columns and their translations (Forecasts Settings → Manage Custom Columns).
  let forecastColumns = null;
  if (areas.has('forecastColumn')) {
    forecastColumns = await loadForecastColumns(session, { refresh }).catch((e) => {
      warnings.push(`Forecast custom columns not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // Industries Timeline name (issue #31): the org's timeline setups and the translations of their names.
  let timelines = null;
  if (areas.has('timelineName')) {
    timelines = await loadTimelines(session, { refresh }).catch((e) => {
      warnings.push(`Timeline setups not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // Setup → Product Specification Type (issue #27): the types and the translations of their names.
  let specTypes = null;
  const readSpecTypes = () =>
    loadSpecTypes(session, { refresh }).catch((e) => {
      warnings.push(`Product specification types not read: ${plainReadError(e)}`);
      return null;
    });
  if (isSpecTypeSetupPage(urls)) specTypes = await readSpecTypes();
  // Setup → Explainability Message Template lists the Decision Explainer messages (a classic page, key prefix 8U8;
  // issue #25): the templates and the translations of their messages.
  const readExplanationTemplates = () =>
    loadExplanationTemplates(session, { refresh }).catch((e) => {
      warnings.push(`Explanation message templates not read: ${plainReadError(e)}`);
      return null;
    });
  let explanationTemplates = (urls || []).some((u) => /\/lightning\/setup\/ExplainabilityMsgTemplate\/|\/8U8(\/|\?|$)/.test(u || '')) ? await readExplanationTemplates() : null;
  // A record alert's page, a template's page or Setup → Record Alert Category (issue #28): the categories and templates
  // and their translations.
  let recordAlerts = recordAlertPage(urls)
    ? await loadRecordAlerts(session, { refresh }).catch((e) => {
        warnings.push(`Record alert categories and templates not read: ${plainReadError(e)}`);
        return null;
      })
    : null;
  // Identity verification screen (issue #26): the org's verification fields and the translations of their labels.
  let verificationFields = null;
  if (areas.has('identityVerification')) {
    verificationFields = await loadVerificationFields(session, { refresh }).catch((e) => {
      warnings.push(`Identity verification fields not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // In-App Guidance prompt (issue #139): the org's own prompts and their translations. Not read: the panel says
  // where an org's prompt is translated, as context, and does not call the text Salesforce's.
  let prompts = null;
  if (areas.has('inAppGuidance')) {
    prompts = await loadPrompts(session, { refresh }).catch((e) => {
      warnings.push(`In-App Guidance prompts not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // Chatbots and messaging (issue #140): the bot open in the builder (its address names it) and the org's messaging
  // components, with their translations. One Metadata API retrieve each, cached 5 minutes. A bot template or bot
  // block opens in the same builder (issue #145): its address names it the same way.
  let bot = null;
  let botUnread = null;
  let botKind = null;
  let messagingComponents = null;
  let messagingUnread = null;
  if (areas.has('chatbot') && hints?.chatPart !== 'builder') {
    const ids = botIdsOf(urls);
    botKind = ids?.kind || null;
    const what = { bot: 'bot', template: 'bot template', block: 'bot block' }[botKind] || 'bot';
    if (!ids) botUnread = 'the page address names no bot.';
    else {
      const load = ids.kind === 'bot' ? loadBot(session, ids.botId, ids.versionId, { refresh }) : loadBotPart(session, ids.kind, ids.kind === 'template' ? ids.templateId : ids.blockId, ids.versionId, { refresh });
      bot = await load.catch((e) => {
        botUnread = plainReadError(e);
        warnings.push(`${what[0].toUpperCase()}${what.slice(1)} not read: ${botUnread}`);
        return null;
      });
      if (!bot && !botUnread) botUnread = `this org has no ${what} with the Id in the page address.`;
    }
  }
  // The agent's conversation: the bot is the one named as the sender of the message (its label). What was not read is
  // passed on, so the card states nothing about it (issue #119).
  let chatBots = null;
  let botListUnread = null;
  let chatSenderIsUser = null; // null: not looked up, or the users were not read
  let usersUnread = null;
  if (areas.has('conversation') && hints?.chatSender === 'outbound') {
    chatBots = await loadBotList(session, { refresh }).catch((e) => {
      botListUnread = plainReadError(e);
      warnings.push(`Bots not read: ${botListUnread}`);
      return null;
    });
    const sender = (chatBots || []).find((b) => normalize(b.MasterLabel) === normalize(hints.chatSenderName || ''));
    if (sender) {
      bot = await loadBot(session, sender.Id, null, { refresh }).catch((e) => {
        botUnread = plainReadError(e);
        warnings.push(`Bot not read: ${botUnread}`);
        return null;
      });
      if (!bot && !botUnread) botUnread = 'Salesforce returned no saved dialogs for it.';
    } else if (hints.chatSenderName) {
      // An agent's message carries the user's name; an automatic message (a channel's auto-response) does not.
      chatSenderIsUser = await isUserName(session, hints.chatSenderName).catch((e) => {
        usersUnread = plainReadError(e);
        warnings.push(`Users not read: ${usersUnread}`);
        return null;
      });
    }
  }
  if (areas.has('messagingComponent') || areas.has('conversation')) {
    messagingComponents = await loadMessagingComponents(session, { refresh }).catch((e) => {
      messagingUnread = plainReadError(e);
      warnings.push(`Messaging components not read: ${messagingUnread}`);
      return null;
    });
  }
  // Viewing another language: a renamed metric's tile shows its translation (Translation Workbench), which
  // PipelineInspMetricConfig never holds. Read it only when the org has a renamed metric.
  let pipelineMetricTranslations = null;
  const metricNeedle = needleWith(pipelineMetrics);
  const isMasterLabel = (pipelineMetrics || []).some((m) => m.MasterLabel && normalize(m.MasterLabel) === metricNeedle);
  if (pipelineMetrics?.length && !isMasterLabel && org.userLanguage && org.defaultLanguage && org.userLanguage !== org.defaultLanguage) {
    pipelineMetricTranslations = await loadPipelineMetricTranslations(session, org.userLanguage, { refresh }).catch((e) => {
      warnings.push(`Pipeline Inspection metric translations not read: ${plainReadError(e)}`);
      return null;
    });
  }
  // Viewing another language: the path guidance shows its translation (LocalizedValue), so a translated line finds its
  // step (issue #82). One read per org and language; the master text is matched without it when it cannot be read.
  let pathSteps = org.pathSteps;
  if (otherLanguage && pathSteps?.length) {
    const tr = await loadPathStepTranslations(session, pathSteps, org.userLanguage, { refresh }).catch((e) => {
      warnings.push(`Path guidance translations not read: ${plainReadError(e)}`);
      return null;
    });
    pathSteps = withPathStepTranslations(pathSteps, tr);
  }
  const input = { text, hints, org: { ...org, pathSteps, labelTranslations, labelsRead, valueSets, masterDescribes, sectionTranslations, validationTranslations, lookupFilters, lookupFilterTranslations, utilityBars, pipelineMetrics, pipelineMetricTranslations, pipelineRollup, forecastColumns, timelines, specTypes, recordAlerts, verificationFields, explanationTemplates, prompts, bot, botUnread, botKind, chatBots, botListUnread, chatSenderIsUser, usersUnread, messagingComponents, messagingUnread, analytics }, describes: liveDescribes, dataTranslations, record, pageUrls: urls, pageComponent, listObject };
  let located = locate(input);
  // Nothing confirmed on this page's objects (or a layout section header): search every object's page layout
  // sections, buttons and screen flows too (read once per org, kept 24 hours; "Refresh org data" reads them again).
  let orgIndex = null;
  const orgWide = needsOrgWideSearch(located, text);
  // Nothing confirmed: a product specification type's name is searched too (issue #27). An org without Product
  // Catalog Management answers with an empty list, kept 5 minutes; a failed read is tried again on the next lookup.
  if (orgWide && !specTypes && needle) {
    // Not warned here: on an unrelated page a failed read only means no type card.
    specTypes = await loadSpecTypes(session, { refresh }).catch(() => null);
    if (specTypes?.length) {
      input.org = { ...input.org, specTypes };
      located = locate(input);
    }
  }
  // Nothing confirmed: a Decision Explainer message is searched too (issue #25). An explanation can show on any page
  // an Industries app builds, its tokens filled in. One cached read per org.
  // Not warned here: on an unrelated page a failed read only means no card. A failure is kept 5 minutes, so lookups
  // in an org whose templates cannot be read do not try again each time.
  if (orgWide && !explanationTemplates && needle && !(Date.now() - (explanationUnread.get(session.host) || 0) < 300000)) {
    explanationTemplates = await loadExplanationTemplates(session, { refresh }).catch((e) => keepUnread(explanationUnread, session.host, e));
    if (explanationTemplates?.length) {
      input.org = { ...input.org, explanationTemplates };
      located = locate(input);
    }
  }
  // Nothing confirmed: a record alert category's or template's text is searched too (issue #28): a record alert card
  // shows an alert's subject, which can be a template's. An org without Record Alerts answers with empty lists, kept
  // 5 minutes. Not warned here: on an unrelated page a failed read only means no card.
  if (orgWide && !recordAlerts && needle) {
    recordAlerts = await loadRecordAlerts(session, { refresh }).catch(() => null);
    if (recordAlerts && (recordAlerts.categories.length || recordAlerts.templates.length)) {
      input.org = { ...input.org, recordAlerts };
      located = locate(input);
    }
  }
  // A matched category or template: its translations' aspects (label, subject…) are named only in the Translations
  // file, read for the languages it has a translation in (one retrieve, kept 5 minutes).
  // A failed retrieve (no Metadata API access) is kept 5 minutes, so lookups do not wait on it each time.
  const alertLanguages = recordAlerts ? recordAlertLanguagesToRead(recordAlertHits(recordAlerts, needleWith(recordAlerts)), org.userLanguage) : [];
  if (alertLanguages.length && !(Date.now() - (alertFieldsUnread.get(session.host) || 0) < 300000)) {
    const byLanguage = await loadRecordAlertFields(session, recordAlerts, alertLanguages, { refresh }).catch((e) => {
      keepUnread(alertFieldsUnread, session.host, e);
      warnings.push(`Record alert translations not read: ${plainReadError(e)}`);
      return null;
    });
    if (byLanguage) {
      recordAlerts = withRecordAlertFields(recordAlerts, byLanguage);
      input.org = { ...input.org, recordAlerts };
      located = locate(input);
    }
  }
  // Nothing confirmed: a Data Cloud data connector's text is searched too (issue #24). An org without data connectors
  // answers with an empty list, kept 5 minutes. Warned only on the connector setup page: elsewhere a failed read only
  // means no card.
  if (orgWide && needle) {
    let dataConnectors = await loadDataConnectors(session, { refresh }).catch((e) => {
      if (isConnectorSetupPage(urls)) warnings.push(`Data connectors not read: ${plainReadError(e)}`);
      return null;
    });
    const hits = dataConnectors?.items.length ? dataConnectorHits(dataConnectors, needleWith(dataConnectors), { contains: isConnectorSetupPage(urls) }) : [];
    // A matched text: which text a translation is, and which languages translate it, are named only in the
    // connector's file (one retrieve of the org's own connectors, kept 5 minutes). A failed retrieve (no Metadata API
    // access) is kept 5 minutes, so lookups do not wait on it each time.
    if (dataConnectorNeedsFiles(hits) && !(Date.now() - (connectorFilesUnread.get(session.host) || 0) < 300000)) {
      const files = await loadDataConnectorFiles(session, dataConnectors, { refresh }).catch((e) => {
        keepUnread(connectorFilesUnread, session.host, e);
        warnings.push(`Data connector translations not read: ${plainReadError(e)}`);
        return null;
      });
      if (files) dataConnectors = withDataConnectorTranslations(dataConnectors, files);
    }
    if (hits.length) {
      input.org = { ...input.org, dataConnectors };
      located = locate(input);
    }
  }
  if (orgWide) {
    orgIndex = await loadOrgIndex(session, { refresh }).catch((e) => {
      warnings.push(`Org-wide search not run: ${plainReadError(e)}`);
      return null;
    });
    if (orgIndex) {
      warnings.push(...orgIndex.warnings, ...(orgIndex.notices || []));
      // Viewing another language, a section header shows its translation: match the section translations
      // too, when the text is no master section name (read once per org and language).
      // A field set's label in a custom page shows its translation too (issue #18): read when no master label matches.
      // So does an Apex sharing reason in a record's sharing details (issue #19). A task shows its workflow task's
      // subject in its assignee's language, whatever the viewer's (issue #20): every active language is searched,
      // whenever no master subject matches. The reads run at the same time.
      const viewingOther = !!org.userLanguage && !!org.defaultLanguage && org.userLanguage !== org.defaultLanguage;
      const master = needleWith(orgIndex);
      const isMasterSection = (orgIndex.layouts || []).some((l) => [...l.sections, ...(l.standardSections || [])].some((s) => normalize(s) === master));
      const isMasterFieldSet = (orgIndex.fieldSets || []).some((f) => normalize(f.label) === master);
      const isMasterReason = (orgIndex.sharingReasons || []).some((s) => normalize(s.label) === master);
      const isMasterTask = (orgIndex.workflowTasks || []).some((w) => normalize(w.subject) === master);
      // A Classic home page custom link shows its translation on the Home tab (issue #23): read from the language's
      // Translations file (shared with the flows' translations) when the org has one and no master label matches.
      // Only for the text of a link on a Classic page (the file is large in a big org): a Links component shows on
      // the Home tab, and in the sidebar of every Classic page when the org shows custom sidebar components there.
      const classicLink = (hints?.tags || []).includes('a') && (urls || []).some((u) => /^https:\/\/[^/]+\.my\.salesforce\.com\//.test(u || '') && !/\/lightning\//.test(u));
      const homeLinks = classicLink ? (orgIndex.buttons || []).filter((b) => b.object === HOME_PAGE_OBJECT && !b.namespace) : [];
      const isMasterButton = (orgIndex.buttons || []).some((b) => normalize(b.label) === master);
      const none = Promise.resolve({ list: null, warning: null });
      const [sectionTr, fieldSetTr, reasonTr, taskTr, homeTr] = await Promise.all([
        orgIndex.layouts && !isMasterSection && viewingOther
          ? loadOrgSectionTranslations(session, orgIndex, org.userLanguage).catch((e) => ({ list: null, warning: `Page layout section translations not searched org-wide: ${plainReadError(e)}` }))
          : none,
        orgIndex.fieldSets?.length && !isMasterFieldSet && viewingOther
          ? loadOrgFieldSetTranslations(session, orgIndex, org.userLanguage).catch((e) => ({ list: null, warning: `Field set translations not searched org-wide: ${plainReadError(e)}` }))
          : none,
        orgIndex.sharingReasons?.length && !isMasterReason && viewingOther
          ? loadOrgSharingReasonTranslations(session, orgIndex, org.userLanguage).catch((e) => ({ list: null, warning: `Apex sharing reason translations not searched org-wide: ${plainReadError(e)}` }))
          : none,
        orgIndex.workflowTasks?.length && !isMasterTask
          ? loadOrgWorkflowTaskTranslationsAll(session, orgIndex, org.defaultLanguage, org.userLanguage).catch((e) => ({ list: null, warning: `Workflow task subject translations not searched org-wide: ${plainReadError(e)}` }))
          : none,
        homeLinks.length && !isMasterButton && viewingOther
          ? loadHomeLinkTranslations(session, org.userLanguage, { refresh: takeTranslationsRefresh() }).catch((e) => ({ list: null, warning: `Home page custom link translations not searched: ${plainReadError(e)}` }))
          : none,
      ]);
      const sectionTranslations = sectionTr.list;
      const fieldSetTranslations = fieldSetTr.list;
      const sharingReasonTranslations = reasonTr.list;
      const workflowTaskTranslations = taskTr.list;
      const homeLinkTranslations = homeTr.list;
      for (const w of [sectionTr.warning, fieldSetTr.warning, reasonTr.warning, taskTr.warning, homeTr.warning]) if (w) warnings.push(w);
      // Viewing another language, a flow text shows its translation: match the flows' translations too. Only for
      // text in a flow: the Translations file is large in a big org.
      let flows = orgIndex.flows;
      if (flows?.length && otherLanguage && areas.has('flow')) {
        const map = await readFlowTranslations();
        flows = flows.map((f) => withFlowTranslations(f, org.userLanguage, map));
      }
      located = locate({ ...input, org: { ...input.org, orgIndex: { ...orgIndex, flows, sectionTranslations, fieldSetTranslations, sharingReasonTranslations, workflowTaskTranslations, homeLinkTranslations } } });
    }
  }
  // A read met an ended session (issue #190): the org data read before the sign-out still finds similar texts, which
  // would show as the whole answer. The session message shows in their place.
  const ended = sessionEndedError(warnings, session);
  if (ended) throw ended;
  // Translation Workbench cards the panel can save (issue #29): the item to save, for the edit box.
  const editable = (r) => {
    const edit = workbenchTarget(r, org.namespace);
    return edit ? { ...r, edit } : r;
  };
  return {
    ...located,
    results: (located.results || []).map(editable),
    overflow: (located.overflow || []).map((k) => ({ ...k, cards: k.cards.map(editable) })),
    orgIndex: orgIndex ? { at: orgIndex.at, layouts: !!orgIndex.layouts, buttons: !!orgIndex.buttons, flows: !!orgIndex.flows, fieldSets: !!orgIndex.fieldSets, sharingReasons: !!orgIndex.sharingReasons, workflowTasks: !!orgIndex.workflowTasks } : null,
    hints,
    contextObjects: listObject && !objects.includes(listObject) ? [...objects, listObject] : objects,
    warnings,
    // access: what this user may do on the translation screens (issue #181), for the language picked in the panel.
    language: { user: org.userLanguage, orgDefault: org.defaultLanguage, access: await accessLoad },
  };
}

/**
 * What a report, dashboard or report type part needs (#138): { report, dashboard, reportType, reportTypes, folder,
 * field, relationship, unread }. report/dashboard: the describe (master text). reportType: { type, label, custom,
 * master } of the report's own type. reportTypes: every report type whose label (in the user's language) is the
 * clicked picker row, with the master label of each custom one. field: "Object.Field" of a report column that is a
 * field; relationship: the lookup's relationship name when the column shows a related record's field. unread: why
 * the report or dashboard could not be read (the card then names the Workbench page without the row).
 */
async function loadAnalytics(session, a, text, org, refresh, warnings) {
  const out = { report: null, dashboard: null, reportType: null, reportTypes: null, folder: null, field: null, relationship: null, unread: null };
  const fail = (what) => (e) => {
    warnings.push(`${what} not read: ${plainReadError(e)}`);
    out.unread ||= plainReadError(e);
    return null;
  };
  const otherLanguage = !!(org.userLanguage && org.defaultLanguage && org.userLanguage !== org.defaultLanguage);
  // Translation Workbench lists a custom report type by its master label: read it when you view another language.
  const withMaster = async (t) => ({ ...t, master: t.custom && otherLanguage ? await loadReportTypeMaster(session, t.type, { refresh }).catch(() => null) : null });
  if (a.dashboardId) out.dashboard = await loadDashboard(session, a.dashboardId, { refresh }).catch(fail('Dashboard'));
  // A dashboard component that shows its report's own chart: the chart title is the report's.
  const component = out.dashboard?.components.find((c) => c.id === a.componentId);
  const reportId = a.reportId || (a.part === 'chart' && component?.useReportChart ? component.reportId : null);
  if (reportId) out.report = await loadReport(session, reportId, { refresh }).catch(fail('Report'));
  if (a.part === 'reportType' && out.report?.reportType) out.reportType = await withMaster(out.report.reportType);
  // The picker row is the label; the line above the report name ends with it ("Report: Opportunities") when the
  // report itself could not be read.
  const byLabel = a.part === 'reportTypeRow' ? (t, key) => normalize(t.label) === key : a.part === 'reportType' && !out.report ? (t, key) => key.endsWith(normalize(t.label)) : null;
  if (byLabel && normalize(text)) {
    const types = await loadReportTypes(session, org.userLanguage, { refresh }).catch(fail('Report types'));
    const found = (key) => (types || []).filter((t) => normalize(t.label) && byLabel(t, key));
    // A report type whose label ends in a number in brackets first, then the text without a count.
    let hits = found(normalize(text));
    if (!hits.length) hits = found(normalize(dropCount(text)));
    // The longest label that ends the line: "Opportunities with Products", not "Products".
    const top = Math.max(0, ...hits.map((t) => normalize(t.label).length));
    if (types) out.reportTypes = await Promise.all(hits.filter((t) => normalize(t.label).length === top).map(withMaster));
  }
  if (a.part === 'folderLink') out.folder = await loadFolder(session, a.folderId, { refresh }).catch(fail('Folder'));
  if (a.part === 'column' && out.report) {
    const col = out.report.columns?.[a.column] || '';
    const parts = col.split('.');
    if (parts.length === 2) out.field = col;
    else if (parts.length === 3) [out.field, out.relationship] = [`${parts[0]}.${parts[1]}`, parts[1]];
  }
  return out;
}

/** The child relationship a related list shows (relationshipName = relatedListApiName), with the child describe. */
async function relatedChild(session, parent, relationshipName, refresh, language) {
  const rel = (parent?.childRelationships || []).find((c) => c.relationshipName === relationshipName);
  if (!rel) return null;
  const describe = await loadDescribe(session, rel.childSObject, { refresh, language });
  return { rel, describe, field: describe?.fields?.find((f) => f.name === rel.field) || null };
}

async function sendToFrame(tabId, frameId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg, { frameId });
  } catch {
    // Tab was open before the extension loaded: inject the content script now.
    try {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, files: CONTENT_FILES });
      return await chrome.tabs.sendMessage(tabId, msg, { frameId });
    } catch {
      return null;
    }
  }
}

function showPanel(tabId, payload) {
  return sendToFrame(tabId, 0, { type: 'sftl:showPanel', payload });
}
