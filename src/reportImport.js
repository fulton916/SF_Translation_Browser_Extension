// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Import a filled-in report CSV (issue #3): read the file in the browser, match each row to a report row, show a
// preview, then save the translations with the row Save's own saves. Workbench rows go in groups: one Metadata API
// upsertMetadata call sends up to 10 records, each with many entries (Salesforce merges them like one entry).
// Every text is read from the org again just before its write: one changed after the run is not overwritten (#142).
// Parsing, matching and grouping are pure and unit tested; saveImport gets its Salesforce calls passed in.

import { saveTarget, checkValue, rowKey, SAVE_KIND } from './reportSave.js';
import { RENAME_KINDS, readsFirst, WORKBENCH_MESSAGES, workbenchEntry, checkUpsertResult, SfError, plainWorkbenchError, escapeXml, xmlBlocks, xmlValue, sessionEnded } from './sfApi.js';
import { MESSAGES as LABEL_MESSAGES } from './labelEdit.js';
import { MID_FORMULA, parseObjectTranslation, shownName, tabName } from './report.js';
import { htmlToText } from './locator.js';
import { translationSaveName } from './ownNamespace.js';

export const STATUS = { NEW: 'new', CHANGED: 'changed', SAME: 'same', SKIPPED: 'skipped' };

export const IMPORT_MESSAGES = {
  noMatch: 'No row of this report has this language, type, object and API name. Check the API name, or run the report again.',
  notRun: (code) => `${code} is not in this run. Tick it in Languages to check, run the report, then import again.`,
  orgDefault: 'This is the org default language: its texts are the master texts, not translations.',
  masterChanged: 'The master text changed since the export. Check the translation, then export again.',
  lostCharacters: 'The file lost characters of the master text (shown as ?). Save it in Excel as "CSV UTF-8", then import again.',
  cannotSave: 'The report cannot save this row. Use Go to translation.',
  twice: (row) => `The same item is on row ${row} of the file: only that row is used.`,
  notUtf8: 'The file is not saved as UTF-8, which the letters of this language need. In Excel, save as "CSV UTF-8", then import again.',
  savedFromRow: 'Saved from its own row after the file was read: that text is kept.',
  typedInRow: "The row's box in the report holds other text that is typed and not saved: that text is kept. To import this row, clear the box or type the same text, then import again.",
  cancelled: 'Cancel was clicked before this row.',
  notReadBack: 'Saved, but the read-back did not return it. Run again to see it.',
  signIn: 'sign in again',
  changedSince: (now) =>
    now
      ? `Changed in the org after the run, so not overwritten. The org now has: "${now}". To replace it, run the report again, then import the file again.`
      : 'Removed from the org after the run, so not written. To write it, run the report again, then import the file again.',
  notChecked: (why) => `The text in the org was not read, so it was not overwritten: ${why}`,
};

// ---------- reading the file ----------

/**
 * The file's bytes → its text. Excel's "CSV UTF-8" is UTF-8 with a BOM; its plain "CSV" is the Windows code page
 * (Windows-1252 in Western Europe and the Americas), where é is one byte that is not valid UTF-8.
 * Returns { text (no BOM), encoding: 'utf-8' | 'windows-1252' }.
 */
export function decodeCsvBytes(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(b), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(b), encoding: 'windows-1252' };
  }
}

/** The separator of a CSV: Excel's "sep=;" first line, else , or ; whichever the first line (outside quotes) has more of. */
export function detectSeparator(text) {
  const sep = /^sep=(.)\r?\n/i.exec(text);
  if (sep) return { sep: sep[1], skip: sep[0].length };
  let commas = 0;
  let semis = 0;
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c === ',') commas++;
    else if (!quoted && c === ';') semis++;
  }
  return { sep: semis > commas ? ';' : ',', skip: 0 };
}

/**
 * CSV text → rows of cells (RFC 4180: quoted cells may hold the separator, "" and line breaks; CRLF, LF or CR
 * line ends). A leading BOM is dropped. Empty lines are left out. Pure.
 */
export function parseCsv(text) {
  let s = String(text ?? '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const { sep, skip } = detectSeparator(s);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let i = skip;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
    cell = '';
  };
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += c;
      i++;
      continue;
    }
    if (c === '"' && cell === '') quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\r' || c === '\n') {
      endRow();
      if (c === '\r' && s[i + 1] === '\n') i++;
    } else cell += c;
    i++;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

/** A cell as the report wrote it before report.js csvCell guarded it: "'=x" → "=x" (also +, -, @, tab, CR), and "a,'=x" → "a,=x". */
export const unguard = (v) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v).replace(new RegExp(`([,;\r\n][\t ]*)'${MID_FORMULA}`, 'g'), '$1');

// Languages whose letters Windows-1252 holds. A file that is not UTF-8 is read as Windows-1252, the code page of
// Excel's plain "CSV" in Western Europe and the Americas; other code pages (1250 Polish, 1251 Cyrillic, Shift-JIS…)
// and letters 1252 lacks (saved as ?) would come out wrong, so other languages need a "CSV UTF-8" file.
const WESTERN = new Set(['ca', 'da', 'de', 'en', 'es', 'eu', 'fi', 'fr', 'ga', 'gl', 'id', 'in', 'is', 'it', 'ms', 'nl', 'no', 'pt', 'sv']);

/** A file read as Windows-1252 keeps the letters of language `code`. */
export const westernLanguage = (code) => WESTERN.has(String(code || '').split('_')[0].toLowerCase());

/** Line breaks inside a text as one kind (\n): Excel writes LF inside a cell, Salesforce may hold CRLF. */
const lines = (v) => String(v ?? '').replace(/\r\n?/g, '\n');

const COLUMN = { language: 'Language code', type: 'Type', object: 'Object', name: 'API name', master: 'Master text', translation: 'Translation' };
const REQUIRED = ['language', 'type', 'name', 'translation'];

/**
 * The rows of an imported file. `text`: the file's text. Returns { records, missing, empty, total }:
 * records [{ row (the row number Excel shows, header = 1), language, type, object, name, master, translation }]
 * with a non-empty Translation; missing: the needed column names the header lacks (then records is empty);
 * empty: rows with no translation; total: the file's rows below the header.
 */
export function readImportRows(text) {
  const [header = [], ...body] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMN).map(([k, n]) => [k, names.indexOf(n.toLowerCase())]));
  const missing = REQUIRED.filter((k) => at[k] < 0).map((k) => COLUMN[k]);
  if (missing.length) return { records: [], missing, empty: 0, total: body.length };
  const get = (cells, k) => (at[k] < 0 ? null : unguard(cells[at[k]] ?? ''));
  const records = [];
  let empty = 0;
  body.forEach((cells, n) => {
    const translation = get(cells, 'translation').trim();
    if (!translation) return void empty++;
    records.push({
      row: n + 2,
      language: get(cells, 'language').trim(),
      type: get(cells, 'type').trim(),
      object: get(cells, 'object')?.trim() ?? null,
      name: get(cells, 'name').trim(),
      master: get(cells, 'master'),
      translation,
    });
  });
  return { records, missing: [], empty, total: body.length };
}

// ---------- matching ----------

/** A row as the row Save sees a missing one: a translated row's text can be changed the same way. */
const asMissing = (item) => (item.translated ? { ...item, translated: false } : item);

/** The master text in the file matches the report's, with ? standing for any one character the file lost. */
function lostOnly(fileMaster, master) {
  if (!fileMaster.includes('?') || fileMaster.length !== master.length) return false;
  return [...fileMaster].every((c, i) => c === master[i] || c === '?');
}

/**
 * Each imported record matched to a report row (by language, type, object and API name), with what Save would do.
 * `report`: { items, languages, orgDefault }; `encoding`: decodeCsvBytes's. Returns [{ ...record, status,
 * reason (skipped), item, target (reportSave.js saveTarget), old (changed: the text the org has) }].
 */
export function matchImport(records, report, { encoding = 'utf-8' } = {}) {
  const byName = new Map();
  for (const i of report?.items || []) {
    const k = `${i.language}\n${i.type}\n${i.name}`;
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(i);
  }
  const run = new Set((report?.languages || []).map((l) => l.code));
  const seen = new Map(); // rowKey → the file row that has it
  const skip = (r, reason, item = null) => ({ ...r, status: STATUS.SKIPPED, reason, item, target: null });
  return records.map((r) => {
    if (r.language && r.language === report?.orgDefault) return skip(r, IMPORT_MESSAGES.orgDefault);
    if (!run.has(r.language)) return skip(r, IMPORT_MESSAGES.notRun(r.language || 'This language'));
    if (encoding !== 'utf-8' && !westernLanguage(r.language)) return skip(r, IMPORT_MESSAGES.notUtf8);
    const found = byName.get(`${r.language}\n${r.type}\n${r.name}`) || [];
    // The object label tells rows apart that share a name; a label renamed since the export still finds its one row.
    const sameObject = r.object == null ? found : found.filter((i) => (i.objectLabel || '') === r.object);
    const item = sameObject.length === 1 ? sameObject[0] : found.length === 1 ? found[0] : null;
    if (!item) return skip(r, IMPORT_MESSAGES.noMatch);
    const key = rowKey(item);
    if (seen.has(key)) return skip(r, IMPORT_MESSAGES.twice(seen.get(key)), item);
    seen.set(key, r.row);
    if (r.master != null && lines(r.master) !== lines(item.master)) {
      return skip(r, encoding !== 'utf-8' && lostOnly(lines(r.master), lines(item.master)) ? IMPORT_MESSAGES.lostCharacters : IMPORT_MESSAGES.masterChanged, item);
    }
    if (item.translated && lines(item.translation).trim() === lines(r.translation)) return { ...r, status: STATUS.SAME, reason: null, item, target: null };
    const target = saveTarget(asMissing(item), report?.namespace);
    if (!target) return skip(r, item.noSave || IMPORT_MESSAGES.cannotSave, item);
    // Salesforce takes a name only with the language's gender and article, and an object's name only when its other
    // number (singular or plural) has one too (issue #32): the row Save's message (report.js nameCheck).
    if (target.kind === SAVE_KIND.WORKBENCH && RENAME_KINDS.has(target.target.kind)) {
      const n = item.nameCheck;
      if (n ? !n.other || n.missing.length : item.grammar?.missing?.length) return skip(r, WORKBENCH_MESSAGES.renameFirst, item);
    }
    const bad = checkValue(target, r.translation);
    if (bad) return skip(r, bad, item);
    return { ...r, status: item.translated ? STATUS.CHANGED : STATUS.NEW, reason: null, item, target, old: item.translated ? item.translation : null };
  });
}

/**
 * `rows` with the rows of `keys` (rowKey) skipped: their report row was saved from its own Save box after the file
 * was read, so the file's text does not replace it. Pure.
 */
export function skipSavedRows(rows, keys) {
  if (!keys?.size) return rows;
  return rows.map((r) => ((r.status === STATUS.NEW || r.status === STATUS.CHANGED) && keys.has(rowKey(r.item)) ? { ...r, status: STATUS.SKIPPED, reason: IMPORT_MESSAGES.savedFromRow, target: null } : r));
}

/**
 * `rows` with the New and Changed rows skipped whose report row has text typed in its box and not saved (`drafts`:
 * Map rowKey → text) that differs from the file's: the import would replace it without a word (issue #183). Pure.
 */
export function skipTypedRows(rows, drafts) {
  if (!drafts?.size) return rows;
  const differs = (r) => {
    const typed = lines(drafts.get(rowKey(r.item)) ?? '').trim();
    return !!typed && typed !== lines(r.translation).trim();
  };
  return rows.map((r) => ((r.status === STATUS.NEW || r.status === STATUS.CHANGED) && differs(r) ? { ...r, status: STATUS.SKIPPED, reason: IMPORT_MESSAGES.typedInRow, target: null } : r));
}

/** How many rows have each status: { new, changed, same, skipped }. */
export function countStatuses(rows) {
  const out = { [STATUS.NEW]: 0, [STATUS.CHANGED]: 0, [STATUS.SAME]: 0, [STATUS.SKIPPED]: 0 };
  for (const r of rows || []) out[r.status]++;
  return out;
}

// ---------- the org as it is now ----------

/**
 * What the org holds now for a Workbench row's target. `record`: the XML of its translation record, '' when none.
 * Returns { raw: the text the save would overwrite, shown: the text a report run would show }, '' for none;
 * `quote`: the text to tell the user, when `raw` is rich text.
 */
export function orgText(target, language, record) {
  const raw = workbenchEntry(target, language).read(record) ?? '';
  if (RENAME_KINDS.has(target.kind)) {
    // The report can show a name's other form: a tab with no plural yet shows the singular.
    const t = parseObjectTranslation(record);
    const field = () => t?.fields.find((f) => f.name === target.renameKey)?.caseValues;
    const shown = target.kind === 'renamedField' ? shownName(field()) : (target.form === 'plural' ? tabName : shownName)(t?.caseValues);
    return { raw, shown: shown ?? '' };
  }
  // A prompt's body is rich text: compared as it is, quoted as plain text.
  if (target.kind === 'prompt' && target.tag === 'body') return { raw, shown: raw, quote: htmlToText(raw) };
  return { raw, shown: raw };
}

const compared = (v) => lines(v).trim();

/**
 * A New or Changed row against the org's text now (orgText): 'same' when the org already has the file's text,
 * 'write' when it still has what the run read (or nothing a save would replace), else 'changed'. Pure.
 */
export function checkCurrent(row, { raw, shown = raw }) {
  if (compared(raw) === compared(row.translation)) return 'same';
  // A rich prompt body is shown as plain text: the run's own copy is compared. A saved row holds the text read back.
  const { item } = row;
  const run = compared(item.translated ? (item.saved ? null : item.prompt?.raw) ?? item.translation : '');
  return run === compared(raw) || run === compared(shown) ? 'write' : 'changed';
}

/**
 * The report rows an import replaced, each with the text it had before: what "Export previous values" writes, in the
 * import's own format. `results`: saveImport's. A row that had no text before is left out: an import removes nothing.
 */
export function previousItems(rows, results) {
  return (rows || []).flatMap((r) => {
    const was = results?.get(r.row)?.previous;
    return was ? [{ ...r.item, translation: was, change: '', grammar: null }] : [];
  });
}

// ---------- saving ----------

const MAX_RECORDS = 10; // upsertMetadata and readMetadata: at most 10 records a call
const MAX_ENTRIES = 200; // entries in one call, so a call stays small and Cancel comes soon

/** What one entry writes in its record: two entries with the same slot never go in one call (the second could replace the first). */
function slotOf(t) {
  switch (t.kind) {
    case 'fieldLabel':
    case 'fieldHelp':
    case 'relationshipLabel':
    case 'picklistValue':
    case 'lookupFilter':
      return `field:${t.field}`;
    case 'layoutSection':
      return `layout:${t.layout}`;
    case 'flowText':
      return `flow:${t.flow}`;
    case 'globalValueSetValue':
    case 'standardValueSetValue':
      return `value:${t.value}`;
    default:
      return `${t.kind}:${t.name}`;
  }
}

/** The top element of an entry's XML ("fields", "layouts", "flowDefinitions"): records list them in schema (A to Z) order. */
const topTag = (xml) => /^<s:(\w+)/.exec(xml)?.[1] || '';

/**
 * Groups Workbench saves into upsertMetadata calls. `saves`: [{ id, target, language, value }] (not Rename Tabs
 * names or workflow task subjects: those read their record first). Returns calls [{ type, records: [{ fullName, entries: [{ id, xml, read }] }] }]:
 * one type a call, at most 10 records and 200 entries, a record at most once a call, and two entries of the same
 * field, layout or flow in different calls. Pure.
 */
export function planBatches(saves) {
  const rounds = []; // round → Map `${type}\n${fullName}` → { type, fullName, slots: Set, entries }
  for (const s of saves) {
    const e = workbenchEntry(s.target, s.language, s.value);
    const slot = slotOf(s.target);
    const key = `${e.type}\n${e.fullName}`;
    let r = 0;
    while (rounds[r]?.get(key)?.slots.has(slot)) r++;
    rounds[r] ||= new Map();
    if (!rounds[r].has(key)) rounds[r].set(key, { type: e.type, fullName: e.fullName, slots: new Set(), entries: [] });
    const rec = rounds[r].get(key);
    rec.slots.add(slot);
    rec.entries.push({ id: s.id, xml: e.xml, read: e.read });
  }
  const calls = [];
  for (const round of rounds) {
    const byType = new Map();
    for (const rec of round.values()) {
      if (!byType.has(rec.type)) byType.set(rec.type, []);
      // A record with very many entries goes in parts, each in its own call.
      for (let i = 0; i < rec.entries.length; i += MAX_ENTRIES) byType.get(rec.type).push({ fullName: rec.fullName, entries: rec.entries.slice(i, i + MAX_ENTRIES) });
    }
    for (const [type, recs] of byType) {
      let call = null;
      for (const rec of recs) {
        const size = call ? call.records.reduce((n, x) => n + x.entries.length, 0) : 0;
        if (!call || call.records.length >= MAX_RECORDS || size + rec.entries.length > MAX_ENTRIES || call.records.some((x) => x.fullName === rec.fullName)) calls.push((call = { type, records: [] }));
        call.records.push(rec);
      }
    }
  }
  return calls;
}

/** The upsertMetadata body of one call. Entries in schema order (A to Z by element, stable). `own`: the org's own namespace, or null. */
export function upsertBody(call, own = null) {
  const records = call.records.map((rec) => {
    const xml = [...rec.entries].sort((a, b) => (topTag(a.xml) < topTag(b.xml) ? -1 : topTag(a.xml) > topTag(b.xml) ? 1 : 0)).map((e) => e.xml).join('');
    return `<s:metadata xsi:type="s:${call.type}"><s:fullName>${escapeXml(translationSaveName(call.type, rec.fullName, own))}</s:fullName>${xml}</s:metadata>`;
  });
  return `<s:upsertMetadata>${records.join('')}</s:upsertMetadata>`;
}

/** upsertMetadata response → Map fullName → null (saved) or the error (an SfError from checkUpsertResult). */
export function upsertResults(xml) {
  const out = new Map();
  for (const r of xmlBlocks(xml, 'result')) {
    const name = xmlValue(r.replace(/<(?:\w+:)?errors[\s\S]*?<\/(?:\w+:)?errors>/g, ''), 'fullName');
    try {
      checkUpsertResult(`<result>${r}</result>`);
      out.set(name, null);
    } catch (e) {
      out.set(name, e);
    }
  }
  return out;
}

const isWorkbenchNoAccess = (e) => plainWorkbenchError(e) === WORKBENCH_MESSAGES.noPermission;
const isLabelNoAccess = (e) => e?.message === LABEL_MESSAGES.noSavePermission || e?.message === LABEL_MESSAGES.noReadPermission;

/**
 * Saves the New and Changed rows of an import. `rows`: matchImport's (others are left out).
 * `api`: { namespace (the org's own, or null), read(type, names, targets) → readMetadata XML of the files `targets` are
 * saved in, soap(kind, body) → XML, saveWorkbench(target, language, value, { check }) → { saved, readBack },
 * saveLabel({ labelId, language, value, check }) → { saved, editor }, forget() (drop the org's cached reads) }.
 * Each text is read just before its write (checkCurrent): a row changed in the org after the run is not written.
 * `stopped()`: true once Cancel is clicked; checked before each call. `onProgress(done, total)`.
 * Returns Map row → { ok: true, saved, existing } | { ok: false, reason }. `unchanged`: the org already had the text,
 * nothing was written; `changed`: changed in the org after the run; `previous`: the text a write replaced.
 * An ended session stops every save left (IMPORT_MESSAGES.signIn). Its rows, and the saved ones it could not read back
 * (`saved` is then the text sent), have signedOut: true.
 * A missing permission stops the saves of that kind (Workbench or custom label): every one left gets the message.
 */
export async function saveImport(rows, api, { stopped = () => false, onProgress = () => {} } = {}) {
  const todo = (rows || []).filter((r) => r.status === STATUS.NEW || r.status === STATUS.CHANGED);
  const out = new Map();
  let done = 0;
  const previous = new Map(); // row → the text in the org just before its write
  // `wrote`: the text reached Salesforce, so the one it replaced is kept.
  const finish = (r, result, wrote = result.ok && !result.unchanged) => {
    // `unchanged` after an earlier read that differed: the group's write (or someone) put the text there since.
    const was = wrote || result.unchanged ? previous.get(r.row) : null;
    out.set(r.row, was ? { ...result, previous: was } : result);
    onProgress(++done, todo.length);
  };
  const fail = (r, reason) => finish(r, { ok: false, reason });
  const unconfirmed = (r, reason) => finish(r, { ok: false, reason }, true);
  // True when the row is not written, as the org's text `now` (orgText) says; the row is then finished.
  const leave = (r, now) => {
    const verdict = checkCurrent(r, now);
    if (verdict === 'same') finish(r, { ok: true, saved: now.raw, existing: now.existing ?? null, unchanged: true });
    else if (verdict === 'changed') finish(r, { ok: false, reason: IMPORT_MESSAGES.changedSince(now.quote || now.shown || now.raw), changed: true });
    else {
      if (compared(now.raw)) previous.set(r.row, now.raw);
      return false;
    }
    return true;
  };
  const readRecords = async (type, records) => {
    const targets = records.flatMap((rec) => rec.entries.map((e) => byRow.get(e.id).target.target));
    const xml = await api.read(type, records.map((rec) => rec.fullName), targets);
    return new Map(xmlBlocks(xml, 'records').map((x) => [xmlValue(x, 'fullName'), x]));
  };
  const workbench = todo.filter((r) => r.target.kind === SAVE_KIND.WORKBENCH);
  // Rename Tabs names, workflow task subjects and report type descriptions read their record first: each is saved on its own.
  const grouped = workbench.filter((r) => !readsFirst(r.target.target));
  const oneByOne = workbench.filter((r) => readsFirst(r.target.target));
  const labels = todo.filter((r) => r.target.kind === SAVE_KIND.LABEL);
  let workbenchStop = null; // the message every Workbench row left gets
  const labelStop = new Map(); // language → the message every custom label row left in it gets (a translator saves only their languages)
  let labelReadStop = null; // no read access: every custom label row left gets it
  const byRow = new Map(todo.map((r) => [r.row, r]));
  let signedOut = false; // the session ended: no more calls
  const halted = () => signedOut || stopped();
  // Salesforce took the row, then the session ended before the read-back.
  const unread = (r) => ((signedOut = true), finish(r, { ok: true, saved: r.translation, existing: null, signedOut: true }));

  // One Workbench row on its own, with the row Save's own save (also the way after a group refused as a whole).
  const saveSingle = async (r, check) => {
    if (workbenchStop) return fail(r, workbenchStop);
    try {
      const res = await api.saveWorkbench(r.target.target, r.target.language, r.translation, { check });
      if (res.skipped) return;
      if (res.signedOut) return unread(r);
      if (!res.readBack) return unconfirmed(r, IMPORT_MESSAGES.notReadBack);
      if (res.saved == null) return unconfirmed(r, RENAME_KINDS.has(r.target.target.kind) ? 'Saved, but Salesforce shows no name yet. Run again to see it.' : WORKBENCH_MESSAGES.notKept);
      finish(r, { ok: true, saved: res.saved, existing: null });
    } catch (e) {
      if (sessionEnded(e)) return void (signedOut = true); // this row and the rest are marked at the end
      if (isWorkbenchNoAccess(e)) workbenchStop = WORKBENCH_MESSAGES.noPermission;
      finish(r, { ok: false, reason: e.message || String(e) }, !!e.written);
    }
  };

  const calls = planBatches(grouped.map((r) => ({ id: r.row, target: r.target.target, language: r.target.language, value: r.translation })));
  for (const call of calls) {
    let entries = call.records.flatMap((rec) => rec.entries);
    if (halted()) break;
    if (workbenchStop) {
      for (const e of entries) fail(byRow.get(e.id), workbenchStop);
      continue;
    }
    let now;
    try {
      now = await readRecords(call.type, call.records);
    } catch (e) {
      if (sessionEnded(e)) {
        signedOut = true;
        break;
      }
      if (isWorkbenchNoAccess(e)) workbenchStop = WORKBENCH_MESSAGES.noPermission;
      for (const x of entries) fail(byRow.get(x.id), workbenchStop || IMPORT_MESSAGES.notChecked(plainWorkbenchError(e)));
      continue;
    }
    if (halted()) break; // Cancel during the read: nothing of this group is written yet
    const records = call.records
      .map((rec) => {
        const keep = rec.entries.filter((e) => {
          const r = byRow.get(e.id);
          return !leave(r, orgText(r.target.target, r.target.language, now.get(rec.fullName) || ''));
        });
        return { ...rec, entries: keep };
      })
      .filter((rec) => rec.entries.length);
    if (!records.length) continue;
    entries = records.flatMap((rec) => rec.entries);
    let results;
    try {
      results = upsertResults(await api.soap('metadata', upsertBody({ type: call.type, records }, api.namespace)));
      // Salesforce answers with the names it was sent.
      results = new Map(records.map((rec) => [rec.fullName, translationSaveName(call.type, rec.fullName, api.namespace)]).filter(([, sent]) => results.has(sent)).map(([name, sent]) => [name, results.get(sent)]));
    } catch (e) {
      if (sessionEnded(e)) {
        signedOut = true;
        break;
      }
      if (isWorkbenchNoAccess(e)) {
        workbenchStop = WORKBENCH_MESSAGES.noPermission;
        for (const x of entries) fail(byRow.get(x.id), workbenchStop);
        continue;
      }
      results = new Map(records.map((rec) => [rec.fullName, e]));
    }
    api.forget?.();
    const saved = records.filter((rec) => results.get(rec.fullName) === null);
    // Read the saved records back, as the row Save does: the text Salesforce kept.
    let back = null;
    if (saved.length) {
      try {
        back = await readRecords(call.type, saved);
      } catch (e) {
        if (sessionEnded(e)) signedOut = true; // the rows below are saved: keep them
      }
    }
    for (const rec of records) {
      const err = results.has(rec.fullName) ? results.get(rec.fullName) : new Error('Salesforce did not answer the save.');
      if (err === null) {
        for (const e of rec.entries) {
          const r = byRow.get(e.id);
          if (!back) {
            if (signedOut) unread(r);
            else unconfirmed(r, IMPORT_MESSAGES.notReadBack);
            continue;
          }
          const record = back.get(rec.fullName);
          const value = record == null ? undefined : e.read(record);
          if (value == null) unconfirmed(r, WORKBENCH_MESSAGES.notKept);
          else finish(r, { ok: true, saved: value, existing: null });
        }
      } else if (rec.entries.length === 1) {
        // Not Salesforce's answer (a lost connection): the write may have happened.
        finish(byRow.get(rec.entries[0].id), { ok: false, reason: plainWorkbenchError(err) }, !(err instanceof SfError));
      } else {
        // The record was refused as a whole: each row alone, so each gets its own answer. Each is read again first:
        // these saves take time, and someone may change a text meanwhile.
        for (const e of rec.entries) {
          if (halted()) break;
          const r = byRow.get(e.id);
          let again;
          try {
            again = await readRecords(call.type, [{ ...rec, entries: [e] }]);
          } catch (e2) {
            if (sessionEnded(e2)) {
              signedOut = true;
              break;
            }
            fail(r, IMPORT_MESSAGES.notChecked(plainWorkbenchError(e2)));
            continue;
          }
          if (!leave(r, orgText(r.target.target, r.target.language, again.get(rec.fullName) || ''))) await saveSingle(r);
        }
      }
    }
  }

  for (const r of oneByOne) {
    if (halted()) break;
    await saveSingle(r, (record) => leave(r, orgText(r.target.target, r.target.language, record)));
  }

  for (const r of labels) {
    if (halted()) break;
    const stop = labelReadStop || labelStop.get(r.target.language);
    if (stop) {
      fail(r, stop);
      continue;
    }
    try {
      const res = await api.saveLabel({ labelId: r.target.labelId, language: r.target.language, value: r.translation, check: (current, id) => leave(r, { raw: current ?? '', existing: id ? { [r.target.language]: id } : null }) });
      if (res.skipped) continue;
      if (res.saved == null) {
        unconfirmed(r, IMPORT_MESSAGES.notReadBack);
        continue;
      }
      const id = res.editor?.languages?.find((l) => l.code === r.target.language)?.id;
      finish(r, { ok: true, saved: res.saved, existing: id ? { [r.target.language]: id } : null });
    } catch (e) {
      if (sessionEnded(e)) {
        if (e.written) unread(r);
        signedOut = true;
        break;
      }
      if (e?.message === LABEL_MESSAGES.noReadPermission) labelReadStop = e.message;
      else if (isLabelNoAccess(e)) labelStop.set(r.target.language, e.message);
      finish(r, { ok: false, reason: e.message || String(e) }, !!e.written);
    }
  }

  const notReached = signedOut ? { ok: false, reason: IMPORT_MESSAGES.signIn, signedOut: true } : { ok: false, reason: IMPORT_MESSAGES.cancelled, cancelled: true };
  for (const r of todo) if (!out.has(r.row)) out.set(r.row, { ...notReached });
  return out;
}
