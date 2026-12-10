// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "What changed since the last run" for the missing-translations report (issue #76): pure logic, no chrome.*
// calls, so it is unit tested in Node. reportPage.js keeps the snapshots in chrome.storage.local, on this
// computer only: nothing is sent anywhere.

import { ITEM_TYPE } from './report.js';

/** The change a row shows; also the CSV "Change" column. */
export const CHANGE = {
  TRANSLATED: 'Newly translated',
  NEW_MISSING: 'New, missing',
  LOST: 'Translation removed',
  GONE: 'Gone',
};

/** chrome.storage.local keys: one entry per org and language, holding the latest run per set of report options. */
export const RUNS_PREFIX = 'sftl:report-runs:';

/** The storage key of an org (its Id, which stays the same when the My Domain name changes) and a language. */
export function runsKey(orgId, language) {
  if (!orgId || !language) throw new Error('runsKey needs an org Id and a language');
  return `${RUNS_PREFIX}${orgId}:${language}`;
}

/** The report options a run is compared under: "Only what … users can see" and the org default language. */
export function optionsKey({ scoped, orgDefault }) {
  return `${scoped ? 'scoped' : 'all'}|${orgDefault || ''}`;
}

// The stable name of a row type (ITEM_TYPE key), so a reworded type text does not turn every row into a change.
const TYPE_ID = new Map(Object.entries(ITEM_TYPE).map(([id, text]) => [text, id]));

/**
 * One row's key: type, object API name and name. It holds for every row type (labels have no object, object
 * items name the object, a later row type only needs a type, an object or null, and a name).
 * The type and object never hold "|", so the name may.
 */
export function itemKey(item) {
  return `${TYPE_ID.get(item.type) || item.type}|${item.object || ''}|${item.name}`;
}

/** A key back to the parts a "Gone" row shows. */
export function parseItemKey(key) {
  const [typeId, object, ...rest] = String(key).split('|');
  return { type: ITEM_TYPE[typeId] || typeId, object: object || null, name: rest.join('|') };
}

/** The parts of the org a run could not read (report warnings "<part> not checked: <reason>"), sorted. */
export function notCheckedParts(warnings) {
  return [...new Set((warnings || []).map(String).filter((w) => w.includes(' not checked')).map((w) => w.split(' not checked')[0]))].sort();
}

/** One language's snapshot: the keys of its translated (`t`) and missing (`m`) rows, sorted. */
export function makeSnapshot(items, { at, options, notChecked = [] }) {
  const t = [];
  const m = [];
  for (const i of items || []) (i.translated ? t : m).push(itemKey(i));
  return { at, options: { scoped: !!options.scoped, orgDefault: options.orgDefault || null }, notChecked: [...notChecked].sort(), t: t.sort(), m: m.sort() };
}

/**
 * One language's rows against its earlier snapshot. Returns { changes: Map key → CHANGE, gone: [key],
 * translated, missing, gone count }. A new row that is already translated is no change.
 */
export function diffSnapshot(prev, items) {
  const before = new Map([...(prev?.t || []).map((k) => [k, true]), ...(prev?.m || []).map((k) => [k, false])]);
  const changes = new Map();
  const now = new Set();
  for (const i of items || []) {
    const key = itemKey(i);
    now.add(key);
    const was = before.get(key);
    if (i.translated && was === false) changes.set(key, CHANGE.TRANSLATED);
    else if (!i.translated && was === true) changes.set(key, CHANGE.LOST);
    else if (!i.translated && was === undefined) changes.set(key, CHANGE.NEW_MISSING);
  }
  const gone = [...before.keys()].filter((k) => !now.has(k)).sort();
  for (const k of gone) changes.set(k, CHANGE.GONE);
  const count = (c) => [...changes.values()].filter((v) => v === c).length;
  return { changes, gone, translated: count(CHANGE.TRANSLATED), missing: count(CHANGE.NEW_MISSING) + count(CHANGE.LOST), goneCount: gone.length };
}

/** A row for an item of the earlier run that this run no longer has. */
export function goneRow(key, language) {
  const { type, object, name } = parseItemKey(key);
  return { language, type, object, objectLabel: object, name, master: '', translated: null, translation: null, goto: null, change: CHANGE.GONE };
}

/**
 * Compares a run with the kept runs and gives the snapshots to keep.
 * `entries`: { language code → stored entry ({ optionsKey → snapshot }) }, read before this run kept anything.
 * `items`: this run's rows (all languages), `languages`: [{ code }], `options`: { scoped, orgDefault },
 * `notChecked`: notCheckedParts of this run's warnings, `notCheckedByLanguage`: { code → [part] } read for one
 * language only (what its users can see), `at`: the run's time (ms).
 * Returns { results: Map code → result, changes: Map "code\nkey" → CHANGE, gone: [rows], snapshots: { code → snapshot } }
 * (keepSnapshot adds each to its stored entry).
 * A result is { state: 'first' } (no earlier run), { state: 'options', at, options } (the latest earlier run used
 * other options), { state: 'partial', at, before, now } (one of the two runs could not read some parts), or
 * { state: 'compared', at, translated, missing, gone } (counts of changed rows).
 */
export function compareRun({ entries = {}, items = [], languages = [], options, notChecked = [], notCheckedByLanguage = {}, at }) {
  const opt = optionsKey(options);
  const results = new Map();
  const changes = new Map();
  const gone = [];
  const snapshots = {};
  for (const { code } of languages) {
    const parts = [...new Set([...notChecked, ...(notCheckedByLanguage[code] || [])])].sort();
    const mine = items.filter((i) => i.language === code);
    const entry = entries[code] || {};
    const prev = entry[opt];
    snapshots[code] = makeSnapshot(mine, { at, options, notChecked: parts });
    if (!prev) {
      const other = Object.values(entry).sort((a, b) => (b?.at || 0) - (a?.at || 0))[0];
      results.set(code, other ? { state: 'options', at: other.at, options: other.options || {} } : { state: 'first' });
      continue;
    }
    const before = prev.notChecked || [];
    if (before.join('\n') !== parts.join('\n')) {
      results.set(code, { state: 'partial', at: prev.at, before, now: parts });
      continue;
    }
    const d = diffSnapshot(prev, mine);
    for (const [k, c] of d.changes) changes.set(`${code}\n${k}`, c);
    gone.push(...d.gone.map((k) => goneRow(k, code)));
    results.set(code, { state: 'compared', at: prev.at, translated: d.translated, missing: d.missing, gone: d.goneCount });
  }
  return { results, changes, gone, snapshots };
}

/** A stored entry with `snapshot` as the latest run of its options; the runs of other options stay. */
export function keepSnapshot(entry, snapshot) {
  return { ...(entry || {}), [optionsKey(snapshot.options)]: snapshot };
}

/** The key compareRun's `changes` uses for a row. */
export const changeKey = (item) => `${item.language}\n${itemKey(item)}`;
