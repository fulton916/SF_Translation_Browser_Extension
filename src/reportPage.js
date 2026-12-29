// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Missing-translations report page (issue #14), opened from the toolbar popup with ?org=<Salesforce origin>.
// Running the report only reads (reportApi.js). "Go to translation" opens the same screens as the panel button
// (buildGotoUrl), and autofill.js auto-fills them from the same pending entry background.js writes.
// Save on a missing row (issue #84, reportSave.js) writes that one translation with the panel's own save.
// Import CSV (issue #3, reportImport.js) reads a filled-in export in the browser, shows a preview, and saves on Save only.

import './panelText.js';
import './gotoAccess.js';
import { getSession, loadUserAccess } from './sfApi.js';
import { orgOrigin } from './hosts.js';
import { buildGotoUrl, languageName } from './locator.js';
import { loadActiveLanguages, loadMissingTranslations, loadReportScope } from './reportApi.js';
import { scopeItems } from './accessScope.js';
import { plainReadError } from './readErrors.js';
import { ITEM_TYPES, cardHeadline, masterItems, textLanguage, toCsv } from './report.js';
import { ReportRows, reportTexts } from './reportRows.js';
import { CHANGE, compareRun, notCheckedParts, optionsKey } from './reportCompare.js';
import { keepRun, keptRunKeys, readRuns } from './reportRuns.js';
import { bindSeparator } from './csvSeparator.js';
import { saveLabelTranslation } from './labelEdit.js';
import { WORKBENCH_MESSAGES, RENAME_KINDS, askMetadataAgain, saveWorkbenchTranslation, soapCall, forgetOrgCaches } from './sfApi.js';
import { readMetadataXml, translationItems } from './translationRead.js';
import { STATUS, countStatuses, decodeCsvBytes, matchImport, previousItems, readImportRows, saveImport, skipSavedRows, skipTypedRows } from './reportImport.js';
import { SAVE_KIND, checkValue, countSaved, hasTypedText, rowKey, saveQueue, saveTarget, savedNote, tooLongMessage, typedLength } from './reportSave.js';

const $ = (id) => document.getElementById(id);
const PAGE_SIZE = 500;
const TYPING_PAUSE_MS = 200; // the text filter runs when typing pauses this long (issue #118)
const PENDING_PREFIX = 'pending:'; // background.js pendingKey(tabId): `pending:${tabId}`

const origin = orgOrigin(new URLSearchParams(location.search).get('org'));

let report = null;
// The rows the table shows, each a ReportRows (issue #118): `all` (report.items), `scoped` (scoped.items, once read) and
// `masters` (the org default language's rows, masterItems). They share `texts`.
let tables = null;
let shownCount = PAGE_SIZE;
let sort = { key: null, dir: 'asc' }; // column header clicks: A to Z, Z to A, then the report order
let session = null;
let access = null; // "Only what … users can see": Map code → loadLanguageAccess entry, read when first turned on
let scoped = null; // scopeItems(report.items, access)
let choices = null; // the active languages to choose from (issue #119): [{ code, name }], null until read
let orgId = null; // the org's Id, read with the languages
let busy = false; // a run or an access read is going on
let stop = null; // AbortController of the read that is going on (issue #120)
let cancelled = false; // Cancel was clicked during it
let runId = 0; // a new run drops what an older run's access read returns
// What changed since the last run (issue #76). `kept`: { at, runs }: this run's time and the runs kept in
// chrome.storage.local before it (reportRuns.js readRuns); null: nothing to compare or keep.
let kept = null;
let compared = new Map(); // optionsKey -> compareRun result of this run
let forgotten = false; // "Forget earlier runs" was clicked after this run
const SCOPE_PART = 'What users can see'; // a scoped run's part that was not (fully) read for a language
// Save on a row (issue #84): one save at a time; the text typed and each row's save state stay when the table is drawn again.
const saves = saveQueue();
const drafts = new Map(); // rowKey → text typed and not saved yet
const rowStates = new Map(); // rowKey → { state: 'waiting' | 'saving' | 'error', text }

const ORG_NOTE = 'Running the report changes nothing in the org. Save on a row writes that one translation; Import CSV saves only when you click Save.';

const NO_LANGUAGES = 'No active languages besides the org default. Setup → Translation Language Settings adds and activates them.';

// One read from Salesforce may take this long. The slowest seen took 2.5 minutes (a whole Translations file of a large org).
const READ_LIMIT_MS = 5 * 60 * 1000;

const log = (level, message, details) => chrome.runtime.sendMessage({ type: 'sftl:log', level, where: 'report', message, details }).catch(() => {});

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** Sets `lang` and `dir` on an element that holds text in the language `code`, and returns it. */
function inLanguage(e, code) {
  if (code) Object.assign(e, textLanguage(code));
  return e;
}

/** Says `text` to screen readers. Each message is its own node, so one that follows at once does not replace it. */
function announce(text) {
  const d = el('div', null, text);
  $('announce').append(d);
  setTimeout(() => d.remove(), 10_000);
}

/** Sets a live region's text only when it changes, so a screen reader does not read the same line again. */
function setLive(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

function notice(level, text) {
  $('notices').append(el('div', `notice ${level}`, text));
}

/** "45 s", "2 min 5 s". */
const duration = (ms) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/**
 * Runs `work(reading, say)` with Cancel on and the time passed next to the status. `reading`: the session with Cancel's
 * signal and the time limit of one read; saves use `session` without the signal, so Cancel never stops a save.
 * Returns work's value, or rejects with what work threw; `cancelled` then says whether Cancel was clicked.
 */
async function reading(work) {
  const mine = (stop = new AbortController());
  cancelled = false;
  let over = false;
  const started = Date.now();
  let text = '';
  // The time passed is outside the status's live region: a screen reader would read it every second.
  const show = () => {
    if (over) return;
    setLive('status', text);
    $('elapsed').textContent = text ? `(${duration(Date.now() - started)})` : '';
  };
  const clock = setInterval(show, 1000);
  $('cancel').disabled = false;
  $('cancel').hidden = false;
  try {
    const out = await work({ ...session, signal: mine.signal, limitMs: READ_LIMIT_MS }, (t) => ((text = t), show()));
    mine.signal.throwIfAborted();
    return out;
  } finally {
    over = true;
    clearInterval(clock);
    $('elapsed').textContent = '';
    mine.abort(); // after an error, the reads still going on stop too
    $('cancel').hidden = true;
  }
}

/** Reads the active languages and shows them to choose from; the report runs on "Run report" only (issue #119). */
async function loadChoices() {
  setBusy(true);
  $('notices').replaceChildren();
  $('status').textContent = 'Reading the active languages…';
  try {
    session = await getSession(origin + '/');
    $('org').textContent = `${session.host} · ${ORG_NOTE}`;
    const { orgId: id, languages } = await loadActiveLanguages({ ...session, limitMs: READ_LIMIT_MS });
    orgId = id;
    if (!languages.length) notice('warn', NO_LANGUAGES);
    else showChoices(languages, languages.length === 1 ? [languages[0].code] : []);
    // Runs kept earlier can be forgotten without running the report first.
    $('forget').disabled = !(orgId && (await keptRunKeys(chrome.storage.local, orgId).catch(() => [])).length);
  } catch (e) {
    notice('error', e.message || String(e));
    log('error', e.message || String(e));
  } finally {
    $('status').textContent = '';
    $('run').textContent = choices ? 'Run report' : 'Try again';
    setBusy(false);
  }
}

/** Lists the languages as checkboxes, with `ticked` (codes) on. */
function showChoices(languages, ticked) {
  choices = languages;
  $('pick-list').replaceChildren(
    ...languages.map((l) => {
      const label = el('label');
      const box = el('input');
      box.type = 'checkbox';
      box.value = l.code;
      box.checked = ticked.includes(l.code);
      label.append(box, el('span', null, `${l.name} (${l.code})`));
      return label;
    })
  );
  $('pick').hidden = false;
}

const pickBoxes = () => [...$('pick-list').querySelectorAll('input')];
const chosen = () => pickBoxes().filter((b) => b.checked).map((b) => b.value);

async function run() {
  if (!choices) return loadChoices();
  const only = chosen();
  if (!only.length || !mayDrop()) return;
  setBusy(true);
  $('notices').replaceChildren();
  $('langs').replaceChildren();
  $('filters').hidden = true;
  $('table-wrap').hidden = true;
  report = null;
  tables = null;
  runId++;
  access = null;
  scoped = null;
  kept = null;
  compared = new Map();
  forgotten = false;
  cancelled = false;
  for (const [k, st] of rowStates) if (st.state === 'error') rowStates.delete(k); // a save in progress keeps its state
  $('forget').disabled = true;
  $('scope-info').hidden = true;
  closeImport();
  const started = Date.now();
  let over = false; // the run ended: no first rows any more
  try {
    session = await getSession(origin + '/');
    const read = await reading(async (s, say) => {
      // access: what this user may do on the translation screens (issue #181).
      const reads = loadUserAccess(s, { refresh: true }).catch(() => null);
      const onPartial = (first) => reads.then((access) => over || s.signal.aborted || showFirstRows(first, access));
      const [r, access] = await Promise.all([loadMissingTranslations(s, { only, onProgress: say, onPartial }), reads]);
      over = true;
      r.access = access;
      delete r.missing; // a save changes the rows only: this list would go stale
      say('Preparing the table…');
      await new Promise((done) => setTimeout(done)); // shows that line first
      return { report: r, tables: prepareTables(r) };
    });
    const firstShown = !!report;
    $('first-rows')?.remove();
    ({ report, tables } = read);
    const took = Date.now() - started;
    $('status').textContent = `Read in ${duration(took)}, ${new Date().toLocaleTimeString()}.`;
    log(report.warnings.length ? 'warn' : 'info', `Report: ${report.languages.map((l) => `${l.code} ${l.missing} of ${l.checked} missing`).join(', ') || 'no active languages'}`, {
      seconds: Math.round(took / 1000),
      warnings: report.warnings,
      ...(report.notes.length ? { notes: report.notes } : {}),
    });
    showChoices(report.active, only); // a language activated or deactivated since the page opened
    render(firstShown ? shownCount : PAGE_SIZE);
    await readKept(report, started);
    await compareAndKeep(report, false);
    if ($('f-scope').checked) await loadScope();
  } catch (e) {
    over = true;
    dropFirstRows();
    $('status').textContent = '';
    if (cancelled && !report) {
      $('status').textContent = `Cancelled after ${duration(Date.now() - started)}. Nothing was changed in the org.`;
      log('info', 'Report cancelled', { seconds: Math.round((Date.now() - started) / 1000) });
    } else {
      notice('error', e.message || String(e));
      log('error', e.message || String(e));
    }
  } finally {
    $('run').textContent = 'Run again';
    setBusy(false);
  }
}

/**
 * The rows read so far, while the retrieves go on (issue #201). To look at only: no text box or Save, as the table is
 * drawn again when the rest is read, and no export, import or "Only what users can see" of half a report.
 */
function showFirstRows(first, access) {
  if (!first.items.length) return;
  report = { ...first, warnings: [], access, partial: true }; // its warnings show with the whole report
  tables = prepareTables(report);
  const scope = $('f-scope').checked ? ` "${$('f-scope-text').textContent}" is not applied yet: every row shows until then.` : '';
  const line = el('div', 'notice info', `These are the first rows. The rest is still being read. You can filter, sort and use Go to translation now. Saving, Export CSV and Import CSV work when the report is finished.${scope}`);
  line.id = 'first-rows';
  $('notices').append(line);
  render();
}

/** Takes the first rows away: the run was cancelled or failed, and half a report could pass for a whole one. */
function dropFirstRows() {
  if (!report?.partial) return;
  report = null;
  tables = null;
  $('notices').replaceChildren();
  $('langs').replaceChildren();
  $('filters').hidden = true;
  $('table-wrap').hidden = true;
}

/** The table's rows of a report just read. Every text is ranked here once, so no filter or sort waits for it. */
function prepareTables(r) {
  const texts = reportTexts(languageNames(r));
  return { texts, all: new ReportRows(r.items, texts), masters: new ReportRows(masterItems(r.items, r.orgDefault), texts).prepare(), scoped: null };
}

function setBusy(on) {
  busy = on;
  showRun();
}

/**
 * Run is on when a language is ticked, unless a read is going on or a save is queued: a new run while a save runs
 * could read the org before the save writes. The languages cannot change while a read is going on.
 */
function showRun() {
  const n = chosen().length;
  $('pick').disabled = busy;
  $('pick-count').textContent = choices ? `${n} of ${choices.length} selected` : '';
  $('run').disabled = busy || saves.size > 0 || (!!choices && !n);
  $('run').title = saves.size ? 'Waits for the saves to finish' : choices && !n ? 'Choose a language first' : '';
}

function render(count = PAGE_SIZE) {
  for (const w of report.warnings) notice('warn', w);
  // Once for the whole table: its rows only say "No access" (issue #181).
  // Not with the first rows: the whole report says it.
  if (!report.partial) for (const t of new Set(report.items.map((i) => rowBlock(i)?.text).filter(Boolean))) notice('warn', t);
  if (!report.languages.length) {
    if (!report.active.length) notice('warn', NO_LANGUAGES);
    return;
  }
  renderCards();
  if (!report.items.length) return;
  const langSel = $('f-lang');
  const keep = langSel.value;
  langSel.replaceChildren(
    new Option('All languages', ''),
    new Option(`${languageName(report.orgDefault) || report.orgDefault} (org default)`, report.orgDefault),
    ...report.languages.map((l) => new Option(l.name, l.code))
  );
  if ([...langSel.options].some((o) => o.value === keep)) langSel.value = keep;
  fillTypes();
  $('csv').disabled = $('csv-import').disabled = !!report.partial;
  $('filters').hidden = false;
  $('table-wrap').hidden = false;
  shownCount = count;
  renderRows();
}

/** One card per language: how many items are missing, by type. Its change line is filled by showChanges. */
function renderCards() {
  const partial = report.partial || notCheckedParts(report.warnings).length > 0;
  $('langs').replaceChildren(
    ...report.languages.map((l) => {
      const card = el('div', 'lang');
      card.append(el('h2', null, `${l.name} (${l.code})`));
      const { text, done } = cardHeadline(l, partial);
      const big = el('div', `big${done ? ' done' : ''}`, text);
      card.append(big, el('div', 'status', `${l.checked - l.missing} of ${l.checked} items translated`));
      const ul = el('ul');
      for (const t of ITEM_TYPES) if (l.byType[t]) ul.append(el('li', null, `${t}: ${l.byType[t]}`));
      card.append(ul);
      const since = el('div', 'since status');
      since.dataset.lang = l.code;
      card.append(since);
      return card;
    })
  );
}

/** The Type choices: the types of this run's rows and of rows gone since the last run; the choice stays. */
function fillTypes() {
  const sel = $('f-type');
  const keep = sel.value;
  const have = new Set();
  for (const list of [report.items, ...[...compared.values()].map((c) => c.gone)]) for (const i of list) have.add(i.type);
  if (report.partial && keep) have.add(keep); // its rows may still be coming: the choice stays
  const types = [...ITEM_TYPES.filter((t) => have.has(t)), ...[...have].filter((t) => !ITEM_TYPES.includes(t)).sort()];
  sel.replaceChildren(new Option('All types', ''), ...types.map((t) => new Option(t, t)));
  if (types.includes(keep)) sel.value = keep;
}

/** Reads what the users of each language can see (once per report), then shows the rows again. */
async function loadScope() {
  if (!report?.items.length || access) return;
  const box = $('f-scope');
  box.disabled = true;
  setBusy(true);
  const before = $('status').textContent;
  const mine = ++runId;
  const forReport = report;
  try {
    const read = await reading((s, say) => loadReportScope(s, forReport, { onProgress: say }));
    if (mine !== runId) return;
    access = read;
    scoped = scopeItems(forReport.items, access);
    tables.scoped = new ReportRows(scoped.items, tables.texts);
    await compareAndKeep(forReport, true);
    $('status').textContent = before;
    log('info', `Report scope: ${[...access].map(([c, a]) => `${c} ${a.users} users, ${scoped.hidden.get(c) || 0} hidden${a.unchecked.length ? ', not checked' : ''}`).join('; ')}`, {
      unchecked: Object.fromEntries([...access].filter(([, a]) => a.unchecked.length).map(([c, a]) => [c, a.unchecked])),
    });
  } catch (e) {
    if (mine !== runId) return;
    $('status').textContent = before;
    box.checked = false;
    if (cancelled) return;
    notice('error', `Only what users can see: ${plainReadError(e)}`);
    log('error', `Report scope: ${e.message || e}`);
  } finally {
    if (mine === runId) {
      box.disabled = masterChosen();
      setBusy(false);
      shownCount = PAGE_SIZE;
      renderRows();
    }
  }
}

// ---------- what changed since the last run (issue #76): kept in chrome.storage.local, never sent anywhere ----------

/** Reads the runs this computer kept for the report's org and languages, before this run keeps its own. */
async function readKept(forReport, at) {
  if (!forReport.orgId || !forReport.languages.length) return;
  try {
    kept = { at, runs: await readRuns(chrome.storage.local, forReport.orgId, forReport.languages.map((l) => l.code)) };
  } catch (e) {
    notice('warn', `Earlier runs not read, so this run shows no changes: ${e.message || e}`);
    log('warn', `Report compare: earlier runs not read: ${e.message || e}`);
  }
}

/** Compares this run's rows of one set of options (`forScope`: "Only what … users can see" on) with the kept run, then keeps this one. */
async function compareAndKeep(forReport, forScope) {
  if (!kept || forgotten || forReport !== report) return;
  const options = { scoped: forScope, orgDefault: forReport.orgDefault };
  const key = optionsKey(options);
  if (compared.has(key)) return;
  const rows = forScope ? scoped?.items : forReport.items;
  if (!rows) return;
  // A language whose users' access was not (fully) read keeps rows the option would hide: its run is not like a fully scoped one.
  const notCheckedByLanguage = forScope
    ? Object.fromEntries(forReport.languages.map((l) => {
        const a = access?.get(l.code);
        return [l.code, !a || (a.users && (!a.access || a.unchecked.length)) ? [SCOPE_PART] : []];
      }))
    : {};
  const out = compareRun({ entries: kept.runs.entries, items: rows, languages: forReport.languages, options, notChecked: notCheckedParts(forReport.warnings), notCheckedByLanguage, at: kept.at });
  compared.set(key, out);
  (forScope ? tables.scoped : tables.all).compareWith(out);
  fillTypes();
  const store = chrome.storage.local;
  try {
    const written = await keepRun(store, kept.runs, out.snapshots, {
      forgotten: () => forgotten,
      dropFailed: (e) => log('warn', `Report compare: unused lists not removed: ${e.message || e}`),
    });
    if (written && !forgotten) $('forget').disabled = false; // not when forgotten while the unused lists were removed
  } catch (e) {
    notice('warn', `This run is not kept, so the next run cannot show what changed: ${e.message || e}`);
    log('warn', `Report compare: run not kept: ${e.message || e}`);
  }
  const counts = [...out.results].map(([c, r]) => `${c} ${r.state === 'compared' ? `+${r.translated} -${r.missing} gone ${r.gone}` : r.state}`);
  log('info', `Report compare (${forScope ? 'scoped' : 'all rows'}): ${counts.join(', ')}`);
  if (forReport !== report) return;
  if (report.items.length) renderRows();
  else showChanges();
}

/** "Forget earlier runs": removes this org's kept runs from this computer. */
async function forgetRuns() {
  if (!orgId) return;
  $('forget').disabled = true;
  try {
    const keys = await keptRunKeys(chrome.storage.local, orgId);
    await chrome.storage.local.remove(keys);
    kept = null;
    compared = new Map();
    for (const t of [tables?.all, tables?.scoped]) t?.compareWith(null);
    forgotten = true;
    if ($('f-show').value === 'changed') $('f-show').value = 'missing';
    log('info', `Report compare: forgot the kept runs of this org (${keys.length} storage ${keys.length === 1 ? 'key' : 'keys'})`);
    if (report?.items.length) renderRows();
    else showChanges();
  } catch (e) {
    $('forget').disabled = false;
    notice('error', `Forget earlier runs: ${e.message || e}`);
  }
}

/** This run's comparison for the options the table shows, or null. */
const currentCompare = () => (report && !masterChosen() ? compared.get(optionsKey({ scoped: scopeOn(), orgDefault: report.orgDefault })) || null : null);

const when = (at) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** One language card's line on what changed since the last run. */
function changeLine(r, langName) {
  if (!r) return '';
  if (r.state === 'first') return 'First run kept on this computer: the next run shows what changed.';
  if (r.state === 'options') {
    const why = [];
    if (!!r.options.scoped !== scopeOn()) why.push(`it had "Only what ${langName} users can see" ${r.options.scoped ? 'on' : 'off'}`);
    if (r.options.orgDefault && r.options.orgDefault !== report.orgDefault) why.push(`the org default language was ${languageName(r.options.orgDefault) || r.options.orgDefault}`);
    return `Not compared with the run of ${when(r.at)}: ${why.join(', and ') || 'it used other options'}.`;
  }
  if (r.state === 'partial') {
    const parts = [...new Set([...r.before, ...r.now])].filter((p) => !(r.before.includes(p) && r.now.includes(p)));
    return `Not compared with the run of ${when(r.at)}: ${parts.join(', ')} not checked in one of the two runs.`;
  }
  const bits = [r.translated && `${r.translated} newly translated`, r.missing && `${r.missing} newly missing`, r.gone && `${r.gone} gone`].filter(Boolean);
  return `Since ${when(r.at)}: ${bits.join(', ') || 'no changes'}.`;
}

/** The language cards' change lines, the Change column and the "Changed since the last run" choice. */
function showChanges() {
  const cmp = currentCompare();
  const names = new Map((report?.languages || []).map((l) => [l.code, l.name]));
  for (const d of document.querySelectorAll('.lang .since')) {
    d.textContent = forgotten ? 'Earlier runs forgotten: the next run is kept to compare with later runs.' : changeLine(cmp?.results.get(d.dataset.lang), names.get(d.dataset.lang) || d.dataset.lang);
    d.title = d.textContent; // the card shows 5 lines; the parts not checked can name many items
  }
  const any = !!cmp && [...cmp.results.values()].some((r) => r.state === 'compared');
  const opt = $('f-show').querySelector('option[value="changed"]');
  opt.disabled = !any;
  opt.title = any ? '' : 'No earlier run to compare with: see each language above.';
  $('th-change').hidden = !any;
  return any ? cmp : null;
}

const scopeOn = () => !!report && !masterChosen() && $('f-scope').checked && !!scoped;

/** The option's text and, while it is on, what it hid per language. */
function showScope() {
  const lang = $('f-lang').value;
  const box = $('f-scope');
  const chosen = report?.languages.find((l) => l.code === lang);
  $('f-scope-text').textContent = chosen ? `Only what ${chosen.name} users can see` : "Only what each language's users can see";
  box.disabled = !!report?.partial || masterChosen() || (box.checked && !access);
  box.parentElement.title = masterChosen()
    ? 'The org default language holds the master texts: choose another language.'
    : 'Hides rows that no active user with this language can see, from their profiles, permission sets, permission set groups and page layouts';
  const info = $('scope-info');
  if (!scopeOn()) {
    info.hidden = true;
    return;
  }
  const lines = report.languages
    .filter((l) => !lang || l.code === lang)
    .map((l) => {
      const a = access.get(l.code);
      const hidden = scoped.hidden.get(l.code) || 0;
      if (!a) return `${l.name}: not checked. Nothing hidden.`;
      if (!a.users) return `${l.name}: no active users have ${l.name} as their language. Nothing hidden.`;
      if (!a.access) return `${l.name}: nothing hidden. Could not check: ${a.unchecked.join('; ')}.`;
      const partly = a.unchecked.length ? ` Could not check: ${a.unchecked.join('; ')}. The rows that depend on it stay.` : '';
      const rows = `${hidden} of its ${l.checked} rows hidden`;
      const them = hidden === 1 ? 'it' : 'them';
      if (!hidden) return `${l.name}: nothing hidden: the ${a.users === 1 ? 'one active user' : `${a.users} active users`} with this language can see every row.${partly}`;
      return (a.users === 1 ? `${l.name}: ${rows}: the one active ${l.name} user cannot see ${them}.` : `${l.name}: ${rows}: none of the ${a.users} active ${l.name} users can see ${them}.`) + partly;
    });
  info.replaceChildren(...lines.map((t) => el('div', null, t)));
  info.hidden = false;
}

/** The org default language is chosen: its rows are the master texts, so the Show filter does not apply. */
const masterChosen = () => !!report && $('f-lang').value === report.orgDefault;

/** The rows the table draws from: the org default's, those the users can see, or every row. */
const shownTable = () => (masterChosen() ? tables.masters : scopeOn() ? tables.scoped : tables.all);

/** The rows that match the filter, sorted (ReportRows view). */
const filtered = () =>
  shownTable().view({ language: $('f-lang').value, type: $('f-type').value, show: masterChosen() ? 'all' : $('f-show').value, text: $('f-text').value, sort });

const languageNames = (r = report) => Object.fromEntries([[r.orgDefault, languageName(r.orgDefault) || r.orgDefault], ...r.languages.map((l) => [l.code, l.name])]);

/** Header buttons: show the sorted column and its direction. */
function showSort() {
  for (const b of document.querySelectorAll('th button.sort')) {
    const on = b.dataset.key === sort.key;
    b.parentElement.setAttribute('aria-sort', on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    b.dataset.arrow = on ? (sort.dir === 'asc' ? '▲' : '▼') : '';
    const col = b.textContent;
    b.title = on && sort.dir === 'asc' ? `${col}: sorted A to Z. Click for Z to A` : on ? `${col}: sorted Z to A. Click for the report order` : `Sort by ${col}, A to Z`;
  }
}

function renderRows() {
  showScope();
  const withChange = !!showChanges();
  const view = filtered();
  const names = new Map(report.languages.map((l) => [l.code, l.name]));
  names.set(report.orgDefault, languageName(report.orgDefault) || report.orgDefault);
  const page = view.rows(0, shownCount);
  const show = $('f-show');
  show.disabled = masterChosen();
  show.title = show.disabled ? 'The org default language holds the master texts: nothing is missing there.' : '';
  showCount(view);
  // The keyboard stays on its row when the table is drawn again, for example when the rest of the rows arrive (issue #201).
  const held = $('rows').contains(document.activeElement) && document.activeElement;
  const heldKey = held && held.closest('tr').dataset.key;
  $('rows').replaceChildren(
    ...page.map((i) => {
      const tr = el('tr');
      tr.dataset.key = rowKey(i);
      tr.append(
        el('td', null, names.get(i.language) || i.language),
        typeCell(i),
        el('td', null, i.objectLabel || ''),
        el('td', 'api', i.name),
        inLanguage(el('td', 'master', i.master), i.goto?.masterLanguage || report.orgDefault),
        translationCell(i, names)
      );
      if (withChange) tr.append(el('td', CHANGE_CLASS[i.change] || null, i.change || ''));
      tr.append(goCell(i));
      return tr;
    })
  );
  if (held) {
    const tr = [...$('rows').children].find((r) => r.dataset.key === heldKey);
    (tr && ((held.matches('textarea') && openBox(tr)) || tr.lastElementChild.querySelector('button')))?.focus({ preventScroll: true });
  }
  const more = $('more-wrap');
  more.replaceChildren();
  if (!view.count) more.append(el('div', 'empty', report.partial ? 'No row read so far matches the filter.' : $('f-show').value === 'changed' && !masterChosen() && !withChange ? 'No earlier run to compare with: see each language above.' : 'Nothing matches the filter.'));
  else if (view.count > page.length) {
    const b = el('button', 'more', `Show ${Math.min(PAGE_SIZE, view.count - page.length)} more (${view.count - page.length} not shown)`);
    b.addEventListener('click', (e) => {
      shownCount += PAGE_SIZE;
      renderRows();
      // From the keyboard (detail 0) go on in the first new box; a mouse click leaves the page where it is.
      const box = !e.detail && [...$('rows').children].slice(page.length).map(openBox).find(Boolean);
      if (box) focusBox(box);
    });
    more.append(b);
  }
}

/** How many rows match the filter, and how many of them are missing. */
function showCount({ count, missing }) {
  setLive('shown', `${count} ${count === 1 ? 'row' : 'rows'}${missing && missing < count ? `, ${missing} missing` : ''}`);
}

/** Why this user cannot use the row's screen (gotoAccess.js), or null. */
const rowBlock = (i) => globalThis.sftlGotoAccess.gotoBlock(i.goto, i.language, report.orgDefault, report.access);

/** The Go to translation cell (Open translation once the row is translated). */
function goCell(i) {
  const td = el('td', 'go');
  if (!i.goto) return td;
  const block = rowBlock(i);
  if (block) {
    const label = el('div', 'muted', 'No access');
    const copy = el('button', null, 'Copy request');
    copy.title = `${block.text} Copies a message to send to your admin.`;
    copy.addEventListener('click', () =>
      navigator.clipboard.writeText(globalThis.sftlGotoAccess.requestText({ text: i.master, where: `${i.type}: ${i.name}` }, i.language, block)).then(() => (copy.textContent = 'Copied'), () => (copy.textContent = 'Could not copy'))
    );
    td.append(label, copy);
    return td;
  }
  const go = el('button', null, i.translated ? 'Open translation' : 'Go to translation');
  go.title = buildGotoUrl(i.goto, i.language, report.orgDefault) ? 'Opens the translation screen and fills in what it can' : '';
  go.addEventListener('click', () => goTo(i, go));
  td.append(go);
  return td;
}

/**
 * The Translation cell: the translation; for a missing row the report can save (reportSave.js saveTarget), a text
 * box with Save and the row's save state; "Missing" for the others.
 */
function translationCell(i, names) {
  if (i.translated) {
    const td = el('td', 'master');
    td.append(inLanguage(el('div', null, i.translation), i.language));
    if (i.saved) {
      const b = el('span', 'badge ok', 'Saved');
      b.title = 'Saved from this report and read back from Salesforce';
      td.append(b);
      const note = savedNote(i);
      if (note) td.append(el('div', 'save-note', note));
    }
    if (i.grammar?.text) td.append(el('div', 'grammar', i.grammar.text));
    td.append(...grammarBadge(i));
    return td;
  }
  if (i.translated !== false) return el('td');
  const target = report.partial ? null : saveTarget(i, report.namespace);
  if (!target) {
    const td = el('td', 'missing', 'Missing');
    td.append(...grammarBadge(i));
    // Why this row has no Save (issue #8).
    if (i.noSave) td.append(el('div', 'save-note', i.noSave));
    return td;
  }
  const key = rowKey(i);
  const td = el('td', 'edit');
  const box = inLanguage(el('textarea'), i.language);
  box.rows = 1;
  // No maxLength: it would cut pasted text without a word. Over the limit, Save turns off and the row says why.
  box.placeholder = 'Missing: type the translation';
  box.setAttribute('aria-label', `${names.get(i.language) || i.language} translation of ${i.name}`);
  box.value = drafts.get(key) ?? '';
  const save = el('button', null, 'Save');
  save.title = `Saves this ${names.get(i.language) || i.language} translation in Salesforce, then reads it back`;
  const count = el('span', 'row-count');
  const msg = el('div', 'row-msg');
  const st = rowStates.get(key);
  if (st) {
    msg.textContent = st.text;
    if (st.state === 'error') msg.classList.add('error');
    else box.disabled = save.disabled = true;
  }
  const busy = st && st.state !== 'error';
  const update = (typed) => {
    const { count: n, over } = typedLength(target, box.value);
    count.textContent = `${n} / ${target.max}`;
    count.classList.toggle('over', over);
    if (!busy) save.disabled = over;
    if (over) {
      if (typed && msg.textContent !== tooLongMessage(target)) announce(tooLongMessage(target));
      msg.textContent = tooLongMessage(target);
      msg.classList.add('error');
    } else if (typed && msg.textContent === tooLongMessage(target)) {
      msg.textContent = '';
      msg.classList.remove('error');
      // Ctrl+Enter over the limit kept the message as the row's state: it is gone with the extra characters.
      if (rowStates.get(key)?.text === tooLongMessage(target)) rowStates.delete(key);
    }
  };
  box.addEventListener('input', () => {
    drafts.set(key, box.value);
    update(true);
  });
  update(false);
  save.addEventListener('click', () => saveRow(i, target, box.value));
  box.addEventListener('keydown', (e) => {
    // Enter still held on Save repeats into the box the focus moved to: no blank lines in an empty box.
    if (e.key === 'Enter' && e.repeat && !box.value) return e.preventDefault();
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    // Held keys repeat into the box the focus moved to: one press saves one row.
    if (!e.repeat) saveRow(i, target, box.value);
  });
  const line = el('div', 'edit-line');
  line.append(box, save);
  td.append(line, count, ...grammarBadge(i), msg);
  return td;
}

/**
 * Rename Tabs and Labels names (issue #21): a badge when the language asks for a gender or starts-with and none is
 * saved. Salesforce builds articles (le/la, der/die/das) from them.
 */
function grammarBadge(i) {
  const missing = i.grammar?.missing || [];
  if (!missing.length) return [];
  const b = el('span', 'badge warn', `No ${missing.join(' or ')} saved`);
  b.title = i.translated
    ? `Salesforce builds articles (le/la, der/die/das) from the ${missing.join(' and ')}. Go to translation opens Rename Tabs and Labels: pick it there, then Save.`
    : `Without a name in this language, Salesforce shows its own name with its own ${missing.join(' and ')}, and builds articles (le/la, der/die/das) from them. Save the name on Rename Tabs and Labels with its ${missing.join(' and ')}.`;
  return [b];
}

/** Draws one row's Translation and Go cells again, when the row is on the page. */
function redrawRow(key) {
  const tr = [...$('rows').children].find((r) => r.dataset.key === key);
  if (!tr) return;
  const item = filteredRow(key);
  if (!item) return;
  const names = new Map([[report.orgDefault, languageName(report.orgDefault) || report.orgDefault], ...report.languages.map((l) => [l.code, l.name])]);
  // The keyboard may be on this row, for example on its Go button after Shift+Tab while it saves: it stays here (issue #193).
  const held = tr.contains(document.activeElement) && document.activeElement;
  const inGo = held && tr.lastElementChild.contains(held);
  tr.children[5].replaceWith(translationCell(item, names));
  tr.lastElementChild.replaceWith(goCell(item));
  if (!held) return;
  const go = tr.lastElementChild.querySelector('button');
  const next = (inGo ? go : openBox(tr)) || openBox(tr) || go;
  if (next?.matches('textarea')) focusBox(next);
  else if (next) next.focus({ preventScroll: true });
  else focusNextBox(tr);
}

/** Focuses a row's text box, scrolling only as far as needed to show the whole row, so the rows above stay. */
function focusBox(box) {
  box.focus({ preventScroll: true });
  box.closest('tr').scrollIntoView({ block: 'nearest' });
}

const openBox = (tr) => tr.querySelector('textarea:not(:disabled)');

/**
 * Focuses the first open text box below the row `tr`. After the last one: the "Show more" button, or with every row
 * on the page the nearest open box above.
 */
function focusNextBox(tr) {
  if (!tr) return;
  for (let r = tr.nextElementSibling; r; r = r.nextElementSibling) if (openBox(r)) return focusBox(openBox(r));
  const more = $('more-wrap').querySelector('button');
  if (more) return more.focus();
  for (let r = tr.previousElementSibling; r; r = r.previousElementSibling) if (openBox(r)) return focusBox(openBox(r));
}

/** The row of `key` as the table shows it (scoped copy, change mark), or null. */
const filteredRow = (key) => (scopeOn() ? tables.scoped : tables.all).get(key);

/**
 * Save on a row: checks the text, then queues the save (one at a time). A failure shows on its own row and the
 * next save still runs. The saved text is read back from Salesforce and the row turns translated.
 */
function saveRow(item, target, value) {
  const key = rowKey(item);
  if (rowStates.get(key) && rowStates.get(key).state !== 'error') return;
  const bad = checkValue(target, value);
  // The row is drawn again on each step, so its message is read out from the page's own live region.
  const what = `${languageName(target.language) || target.language} translation of ${item.name}`;
  const setState = (state, text) => {
    if (state) rowStates.set(key, { state, text });
    else rowStates.delete(key);
    redrawRow(key);
    if (state) announce(`${what}: ${text}`);
  };
  const rowOnPage = () => [...$('rows').children].find((r) => r.dataset.key === key);
  if (bad) {
    setState('error', bad);
    // The redraw replaced the box: the keyboard stays on this row.
    const box = rowOnPage()?.querySelector('textarea');
    if (box) focusBox(box);
    return;
  }
  drafts.set(key, value);
  $('run').disabled = true;
  setState('waiting', saves.size ? 'Waiting for the saves before it…' : 'Saving…');
  focusNextBox(rowOnPage());
  const forReport = report;
  saves
    .add(async () => {
      setState('saving', 'Saving…');
      session = await getSession(origin + '/'); // signed in again since the last run: save with the new session (issue #184)
      return saveOne(target, value);
    })
    .then(({ saved, existing }) => {
      drafts.delete(key);
      rowStates.delete(key);
      announce(`Saved: ${what}`);
      if (forReport === report) applySaved(new Map([[key, { value: saved, existing }]]));
      imported?.rowSaved.add(key); // an import saved after this keeps the row's text
      log('info', `Report: saved ${target.language} translation of ${item.type} ${item.name}`, { type: item.type, name: item.name, lang: target.language, length: value.length });
      chrome.runtime.sendMessage({ type: 'sftl:translationSaved', kind: target.kind, targetKind: target.target?.kind || null, host: session.host, language: target.language }).catch(() => {});
    })
    .catch((e) => {
      rowStates.set(key, { state: 'error', text: e.message || String(e) });
      announce(`Not saved: ${what}: ${e.message || e}`);
      log('error', `Report: save failed: ${e.message || e}`, { type: item.type, name: item.name, lang: target.language, code: e.code || null });
    })
    .finally(() => {
      redrawRow(key);
      showRun();
    });
}

/** Writes one row's translation with the panel's own save. Returns { saved, existing }: the text read back, and ReportRows save's `existing`. */
async function saveOne(target, value) {
  if (target.kind === SAVE_KIND.LABEL) {
    const res = await saveLabelTranslation(session, { labelId: target.labelId, language: target.language, value });
    if (res.saved == null) throw new Error('Saved, but the read-back did not return it. Run again to see it.');
    const id = res.editor.languages.find((l) => l.code === target.language)?.id;
    return { saved: res.saved, existing: id ? { [target.language]: id } : null };
  }
  if (target.kind === SAVE_KIND.WORKBENCH) {
    const res = await saveWorkbenchTranslation(session, target.target, target.language, value);
    if (!res.readBack) throw new Error('Saved, but the read-back did not return it. Run again to see it.');
    // A Rename Tabs name is in its object's record: no text read back means not shown yet, not saved elsewhere (#32).
    if (res.saved == null) throw new Error(RENAME_KINDS.has(target.target?.kind) ? 'Saved, but Salesforce shows no name yet. Run again to see it.' : WORKBENCH_MESSAGES.notKept);
    return { saved: res.saved, existing: null };
  }
  throw new Error('This row cannot be saved from the report.');
}

/** The saved rows (ReportRows save) turn translated in every list the table draws from, and the language cards count them. */
function applySaved(saved) {
  report.languages = countSaved(report.languages, tables.all.save(saved));
  tables.scoped?.save(saved);
  renderCards();
  showChanges();
  // The row count stays as drawn: a row saved from its box stays on the page (marked Saved) until the table is drawn again.
}

const CHANGE_CLASS = { [CHANGE.TRANSLATED]: 'chg-translated', [CHANGE.NEW_MISSING]: 'chg-missing', [CHANGE.LOST]: 'chg-missing', [CHANGE.GONE]: 'chg-gone' };

/** The Type cell; with the option on, a row the access rules do not decide says "not scoped" and why. */
function typeCell(i) {
  const td = el('td', null, i.type);
  if (scopeOn() && i.scope && !i.scope.scoped) {
    const b = el('span', 'badge', 'not scoped');
    b.title = `${i.scope.why}: shown whatever the users can see.`;
    td.append(b);
  }
  return td;
}

/** Same as background.js openTranslation, from this page: open the screen next to this tab and leave the auto-fill entry. */
async function goTo(item, button) {
  const built = buildGotoUrl(item.goto, item.language, report.orgDefault);
  if (!built) return;
  button.disabled = true;
  try {
    const me = await chrome.tabs.getCurrent();
    const tab = await chrome.tabs.create({ url: origin + built.path, ...(me ? { index: me.index + 1, openerTabId: me.id } : {}) });
    // A Rename Tabs row (issue #32): the text typed in the row goes into the page's box, for the gender and the rest.
    const typed = item.goto.page === 'rename' && !item.translated ? String(drafts.get(rowKey(item)) || '').trim().slice(0, 80) : '';
    if (built.autofill) await chrome.storage.session.set({ [PENDING_PREFIX + tab.id]: { ...built.autofill, orgDefault: report.orgDefault, ...(typed ? { value: typed } : {}), created: Date.now() } });
    log('info', `Report: opened ${built.path.split('?')[0]}${built.autofill ? ` (auto-fill: ${built.autofill.page})` : ''}`, { type: item.type, name: item.name, lang: item.language });
  } catch (e) {
    notice('error', `Go to translation: ${e.message || e}`);
    log('error', `Go to translation: ${e.message || e}`, { type: item.type, name: item.name });
  } finally {
    button.disabled = false;
  }
}

/** Saves `items` as a CSV file named "<prefix>-<org>-<date>.csv" (saved by the browser; nothing is sent anywhere). */
function downloadCsv(items, prefix) {
  const names = languageNames();
  const pageOf = (i) => {
    const built = i.goto && buildGotoUrl(i.goto, i.language, report.orgDefault);
    return built ? origin + built.path : '';
  };
  const url = URL.createObjectURL(new Blob([toCsv(items, { languageNames: names, pageOf, separator: $('csv-sep').value })], { type: 'text/csv;charset=utf-8' }));
  const a = el('a');
  a.href = url;
  a.download = `${prefix}-${new URL(origin).hostname.split('.')[0]}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The rows that match the filter, as a CSV file. */
function exportCsv() {
  const items = filtered().rows();
  const show = masterChosen() ? 'all' : $('f-show').value;
  downloadCsv(items, show === 'missing' ? 'missing-translations' : show === 'changed' ? 'translation-changes' : 'translations');
  log('info', `Report: exported ${items.length} rows as CSV`);
}

/** The texts the import replaced, as a CSV that Import CSV reads: it puts them back (issue #142). */
function exportPrevious() {
  if (!imported?.results) return;
  const items = previousItems(imported.rows, imported.results);
  downloadCsv(items, 'previous-translations');
  imported.unexported = false;
  log('info', `Report import: exported ${items.length} previous values as CSV`);
}

// ---------- Import CSV (issue #3): read in the browser, preview, save on Save only ----------

// The import shown: { file, encoding, records, empty, total, rows (matchImport), results (Map row → saveImport result),
// unexported (its replaced texts are not in a file yet) }.
let imported = null;
let importing = false; // its saves are going on
let importStop = false; // Cancel was clicked during them
let importShown = PAGE_SIZE; // preview rows drawn (issue #112)

const STATUS_WORDS = { [STATUS.NEW]: 'New', [STATUS.CHANGED]: 'Changed', [STATUS.SAME]: 'Same', [STATUS.SKIPPED]: 'Skipped' };

/** False to keep the preview: it holds the only copy of the texts its import replaced, and the user wants them. */
const mayDrop = () => !imported?.unexported || confirm('The texts this import replaced are not exported yet, and are lost if you go on. To keep them, click Cancel, then Export previous values. Go on?');

function closeImport() {
  if (importing) return;
  imported = null;
  $('import').hidden = true;
  $('import-rows').replaceChildren();
}

/** Reads the chosen file and shows what it would save. Nothing is sent anywhere. */
async function readImport(file) {
  if (!file || !report || importing || !mayDrop()) return;
  try {
    const { text, encoding } = decodeCsvBytes(new Uint8Array(await file.arrayBuffer()));
    const read = readImportRows(text);
    if (read.missing.length) {
      closeImport();
      notice('error', `Import CSV: ${file.name} has no ${read.missing.join(', ')} column. Use a file from Export CSV, with its first row kept.`);
      return;
    }
    imported = { file: file.name, encoding, ...read, rows: skipTypedRows(matchImport(read.records, report, { encoding }), drafts), results: null, rowSaved: new Set() };
    $('import-show').value = '';
    importShown = PAGE_SIZE;
    $('import-status').textContent = '';
    showImport();
    $('import').hidden = false;
    announce($('import-summary').textContent);
    $('import').scrollIntoView({ block: 'nearest' });
    const c = countStatuses(imported.rows);
    log('info', `Report import: ${imported.records.length} rows with a translation (${c.new} new, ${c.changed} changed, ${c.same} same, ${c.skipped} skipped), ${read.empty} empty`, { encoding });
  } catch (e) {
    notice('error', `Import CSV: ${e.message || e}`);
    log('error', `Report import: ${e.message || e}`);
  }
}

const toSave = () => (imported?.rows || []).filter((r) => r.status === STATUS.NEW || r.status === STATUS.CHANGED);

/** The import's summary, buttons and rows. */
function showImport() {
  const c = countStatuses(imported.rows);
  const n = c.new + c.changed;
  const left = imported.empty ? ` ${imported.empty} ${imported.empty === 1 ? 'row has' : 'rows have'} no translation and ${imported.empty === 1 ? 'is' : 'are'} left out.` : '';
  const plain = imported.encoding === 'utf-8' ? '' : ' The file is not saved as UTF-8, so rows in languages with other letters (Polish, Russian, Japanese…) are skipped. In Excel, save as "CSV UTF-8" to import them.';
  $('import-title').textContent = `Import ${imported.file}`;
  $('import-summary').textContent = imported.records.length
    ? `${imported.records.length} of ${imported.total} rows have a translation: ${c.new} new, ${c.changed} changed, ${c.same} same, ${c.skipped} skipped.${left}${plain} Nothing is saved until you click Save. Save first reads each text in the org again: one changed after the run is not overwritten.`
    : `No row of the ${imported.total} in the file has a translation.${left}`;
  const save = $('import-save');
  const done = !!imported.results;
  save.textContent = done ? 'Saved' : `Save ${n} ${n === 1 ? 'translation' : 'translations'}`;
  save.disabled = importing || done || !n;
  save.hidden = done;
  $('import-stop').hidden = !importing;
  $('import-undo').hidden = !previousItems(imported.rows, imported.results).length;
  $('import-close').disabled = importing;
  $('csv-import').disabled = importing;
  const names = languageNames();
  const show = $('import-show').value;
  const rows = imported.rows.filter((r) => {
    const res = imported.results?.get(r.row);
    return !show || (show === 'failed' ? res && !res.ok : r.status === show);
  });
  const page = rows.slice(0, importShown);
  // A save redraws the list: keyboard focus on a row or on Show more stays in the preview.
  const heldRow = [...$('import-rows').children].indexOf(document.activeElement);
  const held = heldRow >= 0 || $('import-more').contains(document.activeElement);
  $('import-rows').replaceChildren(
    ...page.map((r) => {
      const tr = el('tr');
      const res = imported.results?.get(r.row);
      const tl = inLanguage(el('td', 'master'), r.language);
      if (r.status === STATUS.CHANGED) tl.append(el('span', 'was', r.old));
      tl.append(document.createTextNode(r.translation));
      const savedText = res?.signedOut ? 'Saved, not checked: the session ended' : res?.unchanged ? 'Not written: the org already has this text' : 'Saved';
      const resClass = res?.changed || res?.unchanged ? 'res-skip' : res?.ok ? 'res-ok' : 'res-fail';
      const result = res ? el('td', resClass) : el('td', r.reason ? 'res-skip' : null, r.reason || '');
      if (res) result.append(res.ok && !res.unchanged ? savedText : el('div', 'why', res.ok ? savedText : `Not saved: ${res.reason}`));
      tr.append(el('td', null, String(r.row)), el('td', `st-${r.status}`, STATUS_WORDS[r.status]), el('td', null, names[r.language] || r.language), el('td', null, r.type), el('td', 'api', r.name), tl, result);
      return tr;
    })
  );
  if (!rows.length) {
    const td = el('td', 'empty', 'No rows to show.');
    td.colSpan = 7;
    $('import-rows').append(el('tr'));
    $('import-rows').lastElementChild.append(td);
  }
  const more = $('import-more');
  more.replaceChildren();
  if (rows.length > page.length) {
    const b = el('button', 'more', `Show ${Math.min(PAGE_SIZE, rows.length - page.length)} more (${rows.length - page.length} not shown)`);
    b.addEventListener('click', (e) => {
      importShown += PAGE_SIZE;
      showImport();
      // From the keyboard (detail 0) go on at the first new row; a mouse click leaves the list where it is.
      const tr = !e.detail && $('import-rows').children[page.length];
      if (tr) {
        tr.tabIndex = -1;
        tr.focus();
      }
    });
    more.append(b);
  }
  if (held) {
    const tr = $('import-rows').children[heldRow];
    if (tr) tr.tabIndex = -1;
    (tr || more.firstElementChild || $('import-close')).focus({ preventScroll: true });
  }
}

/**
 * Save N translations: queued after the row saves before it, then matched again against the report as it is then
 * (a row saved since the preview is Same, or keeps its own row's text; so does a row with other text typed in its box,
 * issue #183), then saved in groups.
 */
function saveImported() {
  if (!imported || importing || imported.results || !toSave().length) return;
  importing = true;
  importStop = false;
  const forReport = report;
  const mine = imported;
  const started = Date.now();
  let rows = [];
  $('import-stop').disabled = false;
  $('import-status').textContent = saves.size ? 'Waiting for the saves before it…' : 'Saving…';
  const api = {
    namespace: forReport.namespace ?? null,
    read: (type, names, targets) => readMetadataXml(session, type, names, { items: translationItems(targets), maxWaitMs: 10 * 60 * 1000 }),
    soap: (kind, body) => soapCall(session, kind, '', body),
    saveWorkbench: (t, l, v, options) => saveWorkbenchTranslation(session, t, l, v, options),
    saveLabel: (x) => saveLabelTranslation(session, x),
    forget: () => forgetOrgCaches(session.host),
  };
  const task = saves.add(async () => {
    session = await getSession(origin + '/'); // signed in again since the last run: save with the new session
    mine.rows = skipTypedRows(skipSavedRows(matchImport(mine.records, forReport, { encoding: mine.encoding }), mine.rowSaved), drafts);
    rows = mine.rows.filter((r) => r.status === STATUS.NEW || r.status === STATUS.CHANGED);
    $('import-status').textContent = `Saving 0 of ${rows.length}…`;
    showImport();
    askMetadataAgain(session);
    return saveImport(rows, api, { stopped: () => importStop, onProgress: (d, t) => ($('import-status').textContent = `Saving ${d} of ${t}…`) });
  });
  showImport();
  showRun(); // after add: the queued import turns Run off
  task
    .then((results) => {
      mine.results = results;
      mine.unexported = previousItems(rows, results).length > 0;
      const ok = rows.filter((r) => results.get(r.row)?.ok);
      const written = ok.filter((r) => !results.get(r.row).unchanged);
      const unchanged = ok.length - written.length;
      const changed = rows.filter((r) => results.get(r.row)?.changed).length;
      const cancelledCount = rows.filter((r) => results.get(r.row)?.cancelled).length;
      const failed = rows.length - ok.length - changed - cancelledCount;
      const signedOut = rows.some((r) => results.get(r.row)?.signedOut);
      const signIn = signedOut ? ' The session ended: sign in to the org again, then import the file again.' : '';
      const replaced = previousItems(rows, results).length;
      const added = written.filter((r) => !results.get(r.row).previous).length;
      // A row not read back still shows its old text in the report, so the previous values would read as Same.
      const stale = rows.some((r) => results.get(r.row)?.previous && (!results.get(r.row).ok || results.get(r.row).signedOut));
      const undo = replaced
        ? ` To undo, click Export previous values before you close this or run again.${added ? ` ${added} saved ${added === 1 ? 'row had' : 'rows had'} no text before, so the file does not hold ${added === 1 ? 'it' : 'them'}.` : ''}${stale ? ' Run the report again before you import that file.' : ''}`
        : '';
      const counts = [
        `Saved ${written.length} of ${rows.length}`,
        unchanged && `${unchanged} not written, the org already has the text`,
        changed && `${changed} not overwritten, changed in the org after the run (see Result)`,
        failed && `${failed} not saved (see Result)`,
        cancelledCount && `${cancelledCount} not saved because Cancel was clicked`,
      ].filter(Boolean);
      $('import-status').textContent = `${counts.join('; ')}. ${duration(Date.now() - started)}.${signIn}${undo}`;
      // An ended session keeps every row in view, so the saved ones show too.
      if (failed || changed) {
        $('import-show').value = signedOut ? '' : 'failed';
        importShown = PAGE_SIZE;
      }
      // A row not read back stays as it was in the report, so importing the file again sends and checks it.
      const checked = ok.filter((r) => !results.get(r.row).signedOut);
      if (checked.length && forReport === report && report) {
        const saved = new Map(checked.map((r) => [rowKey(r.item), { value: results.get(r.row).saved, existing: results.get(r.row).existing }]));
        for (const k of saved.keys()) {
          drafts.delete(k);
          rowStates.delete(k);
        }
        applySaved(saved);
        renderRows();
      }
      const kinds = new Map(written.map((r) => [`${r.target.kind}|${r.target.target?.kind || ''}|${r.target.language}`, r.target]));
      for (const t of kinds.values()) chrome.runtime.sendMessage({ type: 'sftl:translationSaved', kind: t.kind, targetKind: t.target?.kind || null, host: session.host, language: t.language }).catch(() => {});
      log(failed || changed ? 'warn' : 'info', `Report import: saved ${written.length} of ${rows.length}, ${unchanged} already there, ${changed} changed in the org, ${failed} not saved, ${cancelledCount} cancelled`, {
        seconds: Math.round((Date.now() - started) / 1000),
        failed: rows.filter((r) => results.get(r.row) && !results.get(r.row).ok && !results.get(r.row).cancelled).slice(0, 50).map((r) => ({ row: r.row, type: r.type, name: r.name, lang: r.language, reason: results.get(r.row).reason })),
      });
    })
    .catch((e) => {
      $('import-status').textContent = '';
      notice('error', `Import CSV: ${e.message || e}`);
      log('error', `Report import: ${e.message || e}`, { code: e.code || null });
    })
    .finally(() => {
      importing = false;
      if (imported && report) showImport();
      showRun();
    });
}

// Closing or reloading the tab loses typed text and stops saves part-way (issue #110): Chrome asks first.
addEventListener('beforeunload', (e) => {
  // Only the rows with typed text count, so leaving a large report does not wait either.
  const typed = tables ? [...drafts.keys()].map((k) => tables.all.get(k)).filter(Boolean) : [];
  if (!importing && !imported?.unexported && !saves.size && !hasTypedText(drafts, typed)) return;
  e.preventDefault();
  e.returnValue = true; // Chrome before 119 asks only with this
});
// The tables scroll sideways in a narrow window (issue #186). Chrome does not scroll a control that the keyboard reaches
// fully into view there, so the page does. A mouse click scrolls nothing: the control would move from under the pointer.
for (const id of ['table-wrap', 'import-wrap']) {
  $(id).addEventListener('focusin', (e) => {
    if (e.target !== e.currentTarget && e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}
$('run').addEventListener('click', run);
$('cancel').addEventListener('click', () => {
  $('cancel').disabled = true;
  cancelled = true;
  stop?.abort();
});
$('pick-list').addEventListener('change', showRun);
for (const [id, on] of [['pick-all', true], ['pick-none', false]]) {
  $(id).addEventListener('click', () => {
    for (const b of pickBoxes()) b.checked = on;
    showRun();
  });
}
$('csv').addEventListener('click', exportCsv);
bindSeparator($('csv-sep'));
$('csv-import').addEventListener('click', () => {
  $('csv-file').value = ''; // the same file again reads again
  $('csv-file').click();
});
$('csv-file').addEventListener('change', () => readImport($('csv-file').files[0]));
$('import-save').addEventListener('click', saveImported);
$('import-stop').addEventListener('click', () => {
  importStop = true;
  $('import-stop').disabled = true;
  $('import-status').textContent += ' Cancel: stops before the next group.';
});
$('import-undo').addEventListener('click', exportPrevious);
$('import-close').addEventListener('click', () => mayDrop() && closeImport());
$('import-show').addEventListener('change', () => imported && ((importShown = PAGE_SIZE), showImport()));
$('forget').addEventListener('click', () => {
  if (confirm('Forget the runs of this org kept on this computer? The next run then has nothing to compare with.')) forgetRuns();
});
$('f-scope').addEventListener('change', async () => {
  if ($('f-scope').checked && !access) {
    showScope();
    await loadScope();
  }
  shownCount = PAGE_SIZE;
  if (report?.items.length) renderRows();
});
for (const id of ['f-lang', 'f-show', 'f-type']) $(id).addEventListener('change', () => ((shownCount = PAGE_SIZE), renderRows()));
for (const b of document.querySelectorAll('th button.sort')) {
  b.addEventListener('click', () => {
    const key = b.dataset.key;
    sort = sort.key !== key ? { key, dir: 'asc' } : sort.dir === 'asc' ? { key, dir: 'desc' } : { key: null, dir: 'asc' };
    showSort();
    if (report) ((shownCount = PAGE_SIZE), renderRows());
  });
}
showSort();
let typing = 0; // the timer of the text filter's pause, 0 when none runs
/** Filters by the text typed, unless that is done already or a new run has started. */
function filterText() {
  if (!typing) return;
  clearTimeout(typing);
  typing = 0;
  if (!report?.items.length) return;
  shownCount = PAGE_SIZE;
  renderRows();
}
$('f-text').addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(filterText, TYPING_PAUSE_MS);
});
// Enter, or leaving the box: at once. The table is then never drawn again under a row's box that has the keyboard.
$('f-text').addEventListener('blur', filterText);
$('f-text').addEventListener('keydown', (e) => e.key === 'Enter' && filterText());

if (origin) loadChoices();
else notice('error', 'Open this report from the extension button on a Salesforce tab.');
