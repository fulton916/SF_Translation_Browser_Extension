// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Local activity/error log for testing. Stored in chrome.storage.local only; never sent anywhere.
// All writes go through the background service worker so entries are never lost to races.

import { MESSAGES as LABEL_MESSAGES } from './labelEdit.js';
import { MESSAGES as LANGUAGE_MESSAGES } from './myLanguage.js';
import { READ_MESSAGES } from './readErrors.js';
import { WORKBENCH_MESSAGES } from './sfApi.js';

export const LOG_KEY = 'sftl:log';
export const LOG_MAX = 500;
const LEVELS = new Set(['error', 'warn', 'info']);

/** Removes things that must never be stored: session ids, query strings, long blobs. */
export function sanitize(value, max = 1000) {
  let s = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  s = s
    .replace(/00D[A-Za-z0-9]{12,15}![A-Za-z0-9._\-]+/g, '[session]')
    .replace(/(Bearer\s+)\S+/gi, '$1[session]')
    .replace(/(https?:\/\/[^\s"'?#]+)\?[^\s"'#]*/g, '$1?…');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Builds a stored entry from a raw one. */
export function makeEntry(raw = {}, now = Date.now()) {
  const level = LEVELS.has(raw.level) ? raw.level : 'info';
  const entry = {
    at: new Date(now).toISOString(),
    level,
    where: sanitize(raw.where || 'unknown', 80),
    message: sanitize(raw.message || '', 1000),
  };
  if (raw.page) entry.page = sanitize(raw.page, 300);
  if (raw.details !== undefined) entry.details = sanitize(raw.details, 6000);
  if (raw.stack) entry.stack = sanitize(raw.stack, 2000);
  return entry;
}

/**
 * The element path behind a lookup, kept short: tags and aura classes from the clicked element outward,
 * plus the page markers locator.js reads. With it, one log entry is enough to rebuild the case as a test.
 */
export function pathDetails(hints = {}) {
  const out = {};
  if (hints.tags?.length) out.tags = hints.tags.join(' < ');
  if (hints.auraClasses?.length) out.aura = hints.auraClasses.join(' < ');
  for (const k of ['componentIds', 'sfComponents', 'objectApiNames']) if (hints[k]?.length) out[k] = hints[k];
  for (const k of ['dialogTitle', 'flexipage', 'fieldPart', 'listHeader', 'tabRole', 'relatedListApi', 'errorPopover', 'highlightsLabel', 'helpIcon', 'helpLabel', 'recordTitle']) {
    if (hints[k] !== undefined && hints[k] !== null && hints[k] !== false) out[k] = hints[k];
  }
  return out;
}

let chain = Promise.resolve();

/** Appends one entry (serialized, newest last, capped at LOG_MAX). */
export function addEntry(raw, storage = chrome.storage.local) {
  const entry = makeEntry(raw);
  chain = chain
    .then(async () => {
      const r = await storage.get(LOG_KEY);
      const list = Array.isArray(r[LOG_KEY]) ? r[LOG_KEY] : [];
      list.push(entry);
      await storage.set({ [LOG_KEY]: list.slice(-LOG_MAX) });
    })
    .catch(() => {});
  return chain.then(() => entry);
}

export async function getEntries(storage = chrome.storage.local) {
  const r = await storage.get(LOG_KEY);
  return Array.isArray(r[LOG_KEY]) ? r[LOG_KEY] : [];
}

export function clearEntries(storage = chrome.storage.local) {
  chain = chain.then(() => storage.remove(LOG_KEY)).catch(() => {});
  return chain;
}

// ---------- "Copy for a public issue" (#140) ----------
// The issue templates ask for the log in a public repository. Looked-up text, record titles, record Ids, names, email
// addresses and web addresses must not go there, and they can be anywhere in free text (a Salesforce error message
// can name a record). So this is an allowlist: only words this extension writes itself, numbers and page markers are
// kept. Anything it does not know is left out, a new log message included.

const OUT = '[left out]';
const LANG = '[a-z]{2,3}(?:_[A-Za-z0-9]+)*';

/** Messages with no org data: kept as they are. */
const KEPT_MESSAGES = [
  'Experience Cloud sites turned (?:on|off)',
  'Code changed on disk: reloading the extension',
  'No text found under the right-click',
  `Read the ${LANG} translation again after Remove: (?:still there|gone)`,
  `Your Salesforce language is now ${LANG}`,
  'Checked \\d+ of \\d+ texts in [\\d.]+ s(?: \\(stopped\\))?',
  'Could not read the element under the pointer',
  'Could not read where \\d+ text\\(s\\) are on the page',
  'Copied a problem report',
  'No page answer after a list change',
  'Row not found under its parent',
  'Picklist value not found in the tree',
  'Section not found in any layout',
  'Section found in \\d+ layouts',
  'Row not found after \\d+ grid page\\(s\\)',
  'Exported \\d+ rows as CSV',
  `Report: (?:no active languages|${LANG} \\d+ of \\d+ missing(?:, ${LANG} \\d+ of \\d+ missing)*)`,
  'Report cancelled',
  `Report scope: ${LANG} \\d+ users, \\d+ hidden(?:, not checked)?(?:; ${LANG} \\d+ users, \\d+ hidden(?:, not checked)?)*`,
  `Report compare \\((?:scoped|all rows)\\): (?:${LANG} (?:\\+\\d+ -\\d+ gone \\d+|[A-Za-z-]+)(?:, )?)*`,
  'Report compare: forgot the kept runs of this org \\(\\d+ storage keys?\\)',
  'Report: exported \\d+ rows as CSV',
  'Report import: \\d+ rows with a translation \\(\\d+ new, \\d+ changed, \\d+ same, \\d+ skipped\\), \\d+ empty',
  'Report import: saved \\d+ of \\d+, \\d+ not saved, \\d+ cancelled',
  'Pick the Language, type the translation, then Save\\.',
  'Change the translation, then Save\\.',
  'This page has no Translation Text box, so the translation cannot be changed here\\.',
  'Change the Record Name(?: \\(marked\\)| field on this page), then Save\\.',
  'Change the (?:Plural|Singular) name(?: \\(marked\\))?, then Save\\.',
  'Could not open Step 2\\. Click Next yourself\\.',
  `Language set to ${LANG}\\. Type the translation, then Save\\.`,
  `${LANG} is not an active language here\\. Pick one, then Save\\.`,
  `Language ${LANG} is not available on this page\\. Pick it manually\\.`,
  'Opened the Translations tab\\. Add or edit the row for your language, then Save\\.',
  'Your text is in the (?:Plural|Singular) name \\(marked\\)\\. Fill in the other name, check the gender and other choices, then Save\\.',
  'No "Translations" tab on this record page\\. An admin adds it in Lightning App Builder\\. Or use Workbench Export/Import \\(Data\\)\\.',
  'This record page did not finish loading, so its Translations tab was not found\\. Reload the page, then click its Translations tab\\.',
].map((s) => new RegExp(`^${s}$`));

/** Messages with a name or a text in them: rebuilt without it. [pattern, what is kept] */
const REBUILT_MESSAGES = [
  [/^"[\s\S]*": (\d+) result\(s\)$/, (m) => `"${OUT}": ${m[1]} result(s)`],
  [new RegExp(`^(Saved|Removed) (${LANG}) translation of label `), (m) => `${m[1]} ${m[2]} translation of label ${OUT}`],
  [new RegExp(`^Saved (${LANG}) translation of ([A-Za-z]+) `), (m) => `Saved ${m[1]} translation of ${m[2]} ${OUT}`],
  [new RegExp(`^Report: saved (${LANG}) translation of `), (m) => `Report: saved ${m[1]} translation of ${OUT}`],
  [/^(Opened|Report: opened) [\s\S]*?( \(auto-fill: [A-Za-z]+\))?$/, (m) => `${m[1]} ${OUT}${m[2] || ''}`],
  [/^Started ([A-Za-z]+)(?: \/ |$)/, (m) => `Started ${m[1]}`],
  [/^Failed while the tab was in the background /, () => 'Failed while the tab was in the background. Retrying when you return.'],
  [/^Found [\s\S]*\(marked\)/, () => `Found the row ${OUT} (marked).`],
  [/^Filters are set\. /, (m) => (/ was not found; scroll to it\./.test(m.input) ? 'Filters are set. The row was not found.' : 'Filters are set. Pick the row in the list.')],
  [/^Could not find the "[\s\S]*" (row|field)/, (m) => `Could not find the ${OUT} ${m[1]}.`],
  [/^Your text is in "[\s\S]*" \(marked\)/, () => `Your text is in ${OUT} (marked).`],
  [/^This (bot|bot template|bot block) has one language, so it has no Dialog Translations tab yet\./, (m) => `This ${m[1]} has one language, so it has no Dialog Translations tab yet.`],
  [/ is the primary language of this (bot|bot template|bot block): /, (m) => `The picked language is the primary language of this ${m[1]}.`],
  [/^The Dialog Translations tab is open, but row (\d+) is not there\./, (m) => `The Dialog Translations tab is open, but row ${m[1]} is not there.`],
  [
    /^(Stopped|Auto-fill stopped|Go to translation failed|Go to translation|Workbench save failed|Workbench Remove failed|Report: save failed|Could not read the tabs of this record page|Report import|Report scope|Report compare: (?:earlier runs not read|unused lists not removed|run not kept)|The list could not be kept for a new tab|Experience Cloud sites|Clear menus|Create selection menu|Create element menu|Label (?:load|save|remove) failed|(?:load|save|remove|reread|switch|back) failed): ([\s\S]*)$/,
    (m) => `${m[1]}: ${publicError(m[2])}`,
  ],
];

// The extension's own error sentences: fixed words, kept whole.
const FIXED_ERRORS = [LABEL_MESSAGES, LANGUAGE_MESSAGES, READ_MESSAGES, WORKBENCH_MESSAGES].flatMap((m) => Object.values(m));

// Error words that are the browser's or this extension's own, and Salesforce's error codes.
const SAFE_ERRORS = new RegExp(
  [
    'Failed to fetch',
    'Session expired',
    'Cannot read properties of (?:undefined|null)',
    'Extension context invalidated',
    'The extension was reloaded',
    'No reply from the extension',
    'page did not finish loading',
    'No direct page for this result',
    'No Translate page for this translation',
    'No Salesforce session found in this tab',
    'Could not find an API session',
    'This site belongs to another org',
    'Sign in to the org in this Chrome first',
    'Salesforce did not answer within \\d+(?:\\.\\d+)? (?:seconds|minutes)',
    'Salesforce did not answer the save',
    'Salesforce refused the save',
    'This (?:kind of translation|row) cannot be saved from the (?:panel|report)',
    'This (?:prompt|bot|messaging component|report type|flow) text cannot be saved',
    'There is no translation to remove',
    'Pick a language',
    'Unexpected (?:custom label Id|translation Id|object|field|description|version|step|steps|label|name|text|constant|lookup filter message|name form|flow)\\b',
    'Saved, but the read-back did not return it',
    'Saved, but Salesforce shows no name yet',
    'The retrieved (?:file is not a zip file|zip file is damaged)',
    'Salesforce left (?:it|them|that language|those languages) out of the (?:translation )?files it sent',
    'each has a version newer than its active one',
    'the active version was not read',
    'is not listed on the Override page',
    "is not in this org's list",
    'this needs the (?:Modify Metadata Through Metadata API Functions|View Setup and Configuration|View All Data|Customize Application) permission',
    'your Salesforce user has no access to it',
    'your Salesforce user cannot see it',
    'Salesforce could not be reached',
    '\\b(?:INSUFFICIENT_ACCESS(?:_[A-Z_]+)?|INVALID_SESSION_ID|INVALID_TYPE|INVALID_FIELD|MALFORMED_QUERY|REQUEST_LIMIT_EXCEEDED|API_DISABLED_FOR_ORG|API_CURRENTLY_DISABLED|FIELD_CUSTOM_VALIDATION_EXCEPTION|FIELD_INTEGRITY_EXCEPTION|STRING_TOO_LONG|DUPLICATE_VALUE|NOT_FOUND|UNKNOWN_EXCEPTION)\\b',
  ].join('|'),
  'g'
);

function publicError(text) {
  const s = String(text);
  if (FIXED_ERRORS.includes(s)) return s;
  const kept = [...new Set([...FIXED_ERRORS.filter((f) => s.includes(f)), ...(s.match(SAFE_ERRORS) || [])])];
  return kept.length ? `${kept.join(', ')} ${OUT}` : OUT;
}

// What the report's warnings start with (reportApi.js). The rest of that part can name the org's own items.
const REPORT_PARTS = [
  'Custom labels', 'Object names', 'Tabs', 'Validation messages', "Items with your org's own namespace", 'Field labels', 'Record types',
  'Global value set values', 'Global value sets', 'Quick actions', 'Buttons and links', 'Layout sections', 'Flow text',
  'Renamed standard objects and fields', 'App names', 'Timeline names', 'Identity verification fields', 'Product specification types',
  'Explanation message templates', 'Field set labels', 'Record alert categories and templates', 'Workflow task subjects',
  'Data connector texts', 'Pipeline Inspection metric names', 'Report type texts', 'Report types', 'In-App Guidance texts',
  'In-App Guidance prompts', 'Home page custom links', 'Global quick actions', 'Web tabs', 'Values of global value sets',
  'Values of standard value sets', 'Standard picklist values', 'Bot and messaging component text', 'Bot text', 'Master texts',
  'Languages no longer active',
];

/** "Flow text of My_Flow not checked: <reason>" → "Flow text not checked: <reason, without names>". */
function publicWarning(warning) {
  const s = String(warning);
  const part = REPORT_PARTS.find((p) => s.startsWith(p));
  if (!part) return OUT;
  const m = / not (checked|read)\b[^:]*: ([\s\S]*)$/.exec(s);
  return m ? `${part} not ${m[1]}: ${publicError(m[2])}` : `${part} ${OUT}`;
}

function publicMessage({ message = '', where, level }) {
  if (KEPT_MESSAGES.some((re) => re.test(message))) return message;
  for (const [re, keep] of REBUILT_MESSAGES) {
    const m = re.exec(message);
    if (m) return keep(m);
  }
  // A lookup's warnings (background.js) start with what was not read, in the extension's own words.
  const unread = where === 'lookup' && level === 'warn' && /^([A-Z][A-Za-z' -]{2,70} (?:not read|not searched(?: org-wide)?|partly searched org-wide|not run)): ([\s\S]*)$/.exec(message);
  return unread ? `${unread[1]}: ${publicError(unread[2])}` : publicError(message);
}

/** Salesforce's own object names have no "__"; a custom or package object's name is an org detail. */
const publicObject = (name) => (typeof name === 'string' && /^[A-Za-z]+$/.test(name) ? name : '…');

const PATH_WORDS = new Set([
  'lightning', 'r', 'o', 'n', 'page', 'home', 'setup', 'view', 'edit', 'new', 'list', 'related', 's', 'apex', 'e',
  // Salesforce's own Setup and builder pages, where auto-fill runs.
  '_ui', 'ui', 'common', 'core', 'i18n', 'entity', 'RenameTabStageManager', 'RenameEntityUi', 'RenameTabPage',
  'TranslationWorkbench.apexp', 'LabelWorkbenchOverride.apexp', 'chatbots', 'botBuilder.app',
  // The extension's own pages, where the report logs from.
  'src', 'report.html', 'check.html',
]);

/** A page address without the org's host, record Ids and names: "/lightning/r/Account/…/view". */
function publicPage(page) {
  const [, ...parts] = String(page).replace(/[?#].*$/, '').split('/'); // the first part is the host
  const lightning = parts[0] === 'lightning';
  return '/' + parts
    .map((p, i) => {
      if (!p || PATH_WORDS.has(p)) return p;
      const before = lightning ? parts[i - 1] : null;
      return before === 'r' || before === 'o' || before === 'setup' ? publicObject(p) : '…';
    })
    .join('/');
}

// Salesforce's namespaces, each up to its boundary: "onespan-card" and "uiacmeCard" are not "one" and "ui".
const STANDARD_TAG = /^(?:(?:lightning|records|record_flexipage|force|forcegenerated|one|lst|flexipage|flowruntime|laf|slds|emailui)-|(?:runtime|builder)_[a-z0-9_]+-)[a-z0-9-]+$/;
const STANDARD_AURA = /^(?:(?:force(?:Chatter)?|flexipage|flowruntime|lst|one|ui|slds|emailui|records|lightning)[A-Z]|runtime_[a-z]+_)[A-Za-z0-9_]*$/;

/**
 * Plain HTML and Salesforce's own components are kept; a custom component's tag names the org's own code. A tag
 * Salesforce generates for a page goes on with the object, the page's name and a record type Id after "_": cut there.
 */
function publicTag(tag) {
  const generated = /^(forcegenerated-[a-z]+)_/.exec(tag)?.[1];
  if (generated) return generated;
  const standard = tag.includes('-') ? STANDARD_TAG.test(tag) : /^[a-z][a-z0-9]*$/.test(tag);
  return standard ? tag : 'custom-element';
}

/** The element path (pathDetails): standard page markers only, no titles or labels. */
function publicPath(path) {
  const out = {};
  const word = (v) => typeof v === 'string' && /^[A-Za-z]+$/.test(v);
  if (typeof path.tags === 'string') out.tags = path.tags.split(' < ').map(publicTag).join(' < ');
  if (typeof path.aura === 'string') out.aura = path.aura.split(' < ').filter((a) => STANDARD_AURA.test(a) && !a.includes('__')).join(' < ');
  if (path.sfComponents) out.sfComponents = path.sfComponents.filter((c) => /^(?:runtime_|forceChatter_)\w+$/.test(c));
  if (path.componentIds) out.componentIds = path.componentIds.filter((c) => /^(?:flexipage|lst|force)_[A-Za-z]+\d*$/.test(c));
  if (path.objectApiNames) out.objectApiNames = path.objectApiNames.map(publicObject);
  for (const k of ['fieldPart', 'tabRole', 'errorPopover']) if (word(path[k])) out[k] = path[k];
  for (const k of ['listHeader', 'helpIcon', 'recordTitle']) if (typeof path[k] === 'boolean') out[k] = path[k];
  return out;
}

/** Stored details (a JSON string): numbers, yes/no, codes and page markers. A cut-off string cannot be read: it says so. */
function publicDetails(details) {
  let d;
  try {
    d = JSON.parse(details);
  } catch {
    return `${OUT}: too long to read`;
  }
  if (!d || typeof d !== 'object') return null;
  const out = {};
  const keep = (k, ok) => {
    if (d[k] !== undefined && d[k] !== null && ok(d[k])) out[k] = d[k];
  };
  const number = (v) => typeof v === 'number';
  const code = (v) => typeof v === 'string' && /^[A-Za-z]+$/.test(v);
  for (const k of ['hidden', 'length', 'seconds', 'frames', 'found', 'overLimit', 'duplicates', 'values', 'line', 'parentNodes', 'fieldNodes', 'layouts']) keep(k, number);
  for (const k of ['changed', 'refresh', 'copied', 'pager', 'readBack', 'hidden']) keep(k, (v) => typeof v === 'boolean');
  for (const k of ['lang', 'language']) keep(k, (v) => typeof v === 'string' && new RegExp(`^${LANG}$`).test(v));
  keep('code', (v) => typeof v === 'string' && /^[A-Z_]+$/.test(v));
  for (const k of ['op', 'page', 'encoding']) keep(k, (v) => code(v) || (k === 'encoding' && /^[A-Za-z0-9-]+$/.test(v)));
  // The report's item type ("Custom field label"): a fixed name. Elsewhere "type" is not logged.
  keep('type', (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z ()&-]{0,60}$/.test(v));
  if (d.counts) out.counts = Object.fromEntries(Object.entries(d.counts).filter(([k, v]) => code(k) && number(v)));
  if (Array.isArray(d.objects)) out.objects = d.objects.map(publicObject);
  if (code(d.goto?.page)) out.goto = d.goto.page;
  if (code(d.autofill?.page)) out.autofill = d.autofill.page;
  for (const k of ['target', 'edit']) if (code(d[k]?.kind)) out[k] = d[k].kind;
  // A card's title can hold the looked-up text or a name: how sure and which place only.
  if (Array.isArray(d.top)) out.top = d.top.map((t) => String(t).split(' | ').slice(0, 2).join(' | '));
  if (d.path) out.path = publicPath(d.path);
  if (d.hints) out.path = publicPath(pathDetails(d.hints));
  if (Array.isArray(d.warnings)) out.warnings = d.warnings.map(publicWarning);
  if (typeof d.file === 'string') out.file = d.file.split('/').pop();
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/** The extension's own stack frames ("lookup background.js:12:5"): the first line repeats the message. */
function publicStack(stack) {
  const frames = [];
  for (const line of String(stack).split('\n')) {
    const m = /^\s*at (?:async )?(?:([\w$.<>]+) \()?chrome-extension:\/\/[a-p]+\/src\/([\w.]+\.js:\d+:\d+)/.exec(line);
    if (m) frames.push(m[1] ? `${m[1]} ${m[2]}` : m[2]);
  }
  const type = /^[A-Za-z]*Error\b/.exec(stack)?.[0];
  return [type, ...frames].filter(Boolean).join('\n');
}

/** One stored entry with no org data in it. */
export function publicEntry(e) {
  const out = {
    at: /^[\d:.TZ-]+$/.test(e.at || '') ? e.at : '',
    level: LEVELS.has(e.level) ? e.level : 'info',
    where: /^[a-z-]{1,30}$/.test(e.where || '') ? e.where : 'unknown',
  };
  out.message = publicMessage({ ...out, message: e.message });
  if (e.page) out.page = publicPage(e.page);
  const details = e.details && publicDetails(e.details);
  if (details) out.details = details;
  const stack = e.stack && publicStack(e.stack);
  if (stack) out.stack = stack;
  return out;
}

/**
 * The longest "Copy for a public issue" text, in characters (issue #192). GitHub refuses an issue over 65,536
 * characters: the rest is room for the other fields of the issue template.
 */
export const PUBLIC_COPY_MAX = 50_000;

/**
 * The "Copy for a public issue" text, with no org data: { text, shown, total }. Every entry when they fit in
 * `max` characters; else the newest that fit, oldest first, and a line that says how many were left out.
 */
export function publicCopy(entries, version = '', max = PUBLIC_COPY_MAX) {
  const total = entries.length;
  const lines = entries.map((e) => entryText(publicEntry(e)));
  const head = (cut) =>
    [
      `SF Translation Locator log${version ? ' v' + version : ''} (${total} entries) (public copy)`,
      'Left out: looked-up text, record titles and Ids, names, email addresses, web addresses.',
      ...(cut ? [`Too long for one GitHub issue, so the ${cut} oldest of the ${total} entries are left out too: these are the newest ${total - cut}.`] : []),
    ].join('\n');
  const size = (from) => head(from).length + lines.slice(from).reduce((n, l) => n + 1 + l.length, 0);
  let from = 0;
  if (size(0) > max) {
    // Newest first, as many as fit under the heading with its "left out" line.
    let used = head(total).length;
    from = total;
    while (from > 0 && used + 1 + lines[from - 1].length <= max) used += 1 + lines[--from].length;
  }
  return { text: [head(from), ...lines.slice(from)].join('\n'), shown: total - from, total };
}

/** The "Copy for a public issue" text (publicCopy). */
export const formatPublicEntries = (entries, version = '', max = PUBLIC_COPY_MAX) => publicCopy(entries, version, max).text;

/** One entry as text. */
function entryText(e) {
  const parts = [`${e.at} ${e.level.toUpperCase()} [${e.where}] ${e.message}`];
  if (e.page) parts.push(`  page: ${e.page}`);
  if (e.details) parts.push(`  details: ${e.details}`);
  if (e.stack) parts.push(`  stack: ${e.stack.split('\n').slice(0, 4).join(' | ')}`);
  return parts.join('\n');
}

/** Plain-text export for pasting into a chat or ticket. */
export function formatEntries(entries, version = '') {
  const head = `SF Translation Locator log${version ? ' v' + version : ''} (${entries.length} entries)`;
  return [head, ...entries.map(entryText)].join('\n');
}
