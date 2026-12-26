// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The report table's rows, filtered, sorted and changed by a save without walking 400,000 row objects each time
// (issue #118). Pure, unit tested in Node. Each column keeps one number per row: the id of its text in a TextList.
// A filter tests each distinct text once, a sort ranks each distinct text once, and a save changes one row.

import { changeKey, parseItemKey } from './reportCompare.js';
import { TextList, placeByRank } from './textRanks.js';

/** What each column holds of a row. `objectApi` is only searched, the others are also the table's sort buttons. */
const COLUMNS = {
  language: (i) => i.language,
  type: (i) => i.type,
  object: (i) => i.objectLabel,
  objectApi: (i) => i.object,
  name: (i) => i.name,
  master: (i) => i.master,
  translation: (i) => (i.translated ? i.translation : null),
};
const SEARCHED = ['object', 'objectApi', 'name', 'master', 'translation'];

// Bits of a row's `flags`.
const TRANSLATED = 1;
const MISSING = 2; // translated false; a "Gone" row is neither
const NO_GRAMMAR = 4; // Rename Tabs and Labels: no gender or starts-with saved

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * The texts of a report's columns, shared by its ReportRows (every row, what users can see, the org default's).
 * `languageNames`: { code: name }; the Language column sorts by name.
 */
export function reportTexts(languageNames = {}) {
  const nameOf = (code) => languageNames[code] || code;
  const byLanguage = (a, b) => collator.compare(nameOf(a), nameOf(b));
  return Object.fromEntries([...Object.keys(COLUMNS), 'change'].map((c) => [c, new TextList(c === 'language' ? byLanguage : collator.compare)]));
}

export class ReportRows {
  #texts;
  #ids; // { column: text id by row }; the "Gone" rows of the comparison follow the rows of `items`
  #flags;
  #gone = [];
  #orders = new Map(); // "column|direction" → row numbers in that order
  #byName = null; // { start, rows }: the row numbers of each name's text id

  /** `items`: the rows in the report order. A save changes this list itself. `texts`: reportTexts. */
  constructor(items, texts) {
    this.items = items;
    this.#texts = texts;
    this.#ids = Object.fromEntries(Object.entries(COLUMNS).map(([c, get]) => [c, Uint32Array.from(items, (i) => texts[c].add(get(i)))]));
    this.#ids.change = new Uint32Array(items.length).fill(texts.change.add(''));
    this.#flags = Uint8Array.from(items, flagsOf);
  }

  /** Ranks and lower-cases the texts now, so the first sort and the first filter do not wait for it. */
  prepare() {
    for (const list of Object.values(this.#texts)) void list.ranking;
    for (const c of SEARCHED) void this.#texts[c].lower;
    return this;
  }

  /** Shows what changed since the last run: `compared` is a compareRun result; null shows no changes. */
  compareWith(compared) {
    const n = this.items.length;
    this.#gone = compared?.gone || [];
    const { change } = this.#texts;
    for (const [c, ids] of Object.entries(this.#ids)) {
      const longer = new Uint32Array(n + this.#gone.length);
      longer.set(ids.subarray(0, n));
      if (c !== 'change') this.#gone.forEach((i, k) => (longer[n + k] = this.#texts[c].add(COLUMNS[c](i))));
      this.#ids[c] = longer;
    }
    const flags = new Uint8Array(n + this.#gone.length);
    flags.set(this.#flags.subarray(0, n));
    this.#flags = flags;
    this.#byName = null;
    this.#orders.clear();
    this.#ids.change.fill(change.add(''));
    this.#gone.forEach((i, k) => (this.#ids.change[n + k] = change.add(i.change)));
    for (const [key, text] of compared?.changes || []) for (const row of this.#find(key)) this.#ids.change[row] = change.add(text);
  }

  /** The row numbers of a row key (reportCompare.js changeKey), without the "Gone" rows. */
  #find(key) {
    const name = this.#texts.name.id(parseItemKey(key.slice(key.indexOf('\n') + 1)).name);
    if (name < 0) return [];
    if (!this.#byName || name >= this.#byName.start.length - 1) this.#byName = this.#indexNames();
    const { start, rows } = this.#byName;
    return [...rows.subarray(start[name], start[name + 1])].filter((row) => changeKey(this.items[row]) === key);
  }

  #indexNames() {
    const ids = this.#ids.name;
    const start = new Uint32Array(this.#texts.name.values.length + 1);
    for (let row = 0; row < this.items.length; row++) start[ids[row] + 1]++;
    for (let id = 1; id < start.length; id++) start[id] += start[id - 1];
    return { start, rows: placeByRank(this.items.length, null, (row) => ids[row], start.length - 1) };
  }

  /** Row number `row` as the table shows it: with `change` when it changed since the last run. */
  #row(row) {
    const item = this.items[row];
    if (!item) return this.#gone[row - this.items.length];
    const change = this.#texts.change.values[this.#ids.change[row]];
    return change ? { ...item, change } : item;
  }

  /** The row of `key` as the table shows it, or null. */
  get(key) {
    const [row] = this.#find(key);
    return row === undefined ? null : this.#row(row);
  }

  /**
   * Turns the saved rows translated. `saved`: Map row key → { value: the text Salesforce has now, existing: { language:
   * record Id } of a new custom label translation, so Open translation opens it to edit }. A saved row is a new object
   * marked `saved`; the others stay the same objects. Returns the rows as they were before.
   */
  save(saved) {
    const before = [];
    for (const [key, { value, existing }] of saved) {
      for (const row of this.#find(key)) {
        const item = this.items[row];
        before.push(item);
        const goto = existing && item.goto ? { ...item.goto, existing: { ...(item.goto.existing || {}), ...existing } } : item.goto;
        const now = (this.items[row] = { ...item, translated: true, translation: value, saved: true, goto });
        this.#ids.translation[row] = this.#texts.translation.add(value);
        this.#flags[row] = flagsOf(now);
      }
    }
    for (const dir of ['asc', 'desc']) this.#orders.delete(`translation|${dir}`);
    return before;
  }

  /**
   * The rows in the order of a column; null: the report order. Kept for the next time. Rows with the same text keep
   * the report order, and empty cells (no object, a missing translation) go last, both ways.
   */
  #order({ key = null, dir = 'asc' } = {}) {
    const ids = this.#ids[key];
    if (!ids) return null;
    const name = `${key}|${dir}`;
    if (!this.#orders.has(name)) {
      const { ranks, size } = this.#texts[key].ranking;
      const rankOf = dir === 'desc' ? (row) => (ranks[ids[row]] === size ? size : size - 1 - ranks[ids[row]]) : (row) => ranks[ids[row]];
      this.#orders.set(name, placeByRank(ids.length, null, rankOf, size));
    }
    return this.#orders.get(name);
  }

  /**
   * The rows that match a filter, sorted. `language`, `type`: '' for all; `show`: 'missing', 'translated', 'all',
   * 'grammar' (no gender or starts-with saved) or 'changed' (since the last run, with the "Gone" rows); `text`: in the
   * object, API name, master text or translation; `sort`: { key, dir }. Returns { count, missing, rows(from, to) }:
   * how many rows match, how many of them are missing, and those rows (all of them without `from` and `to`).
   */
  view({ language = '', type = '', show = 'all', text = '', sort } = {}) {
    const { language: languages, type: types, change } = this.#ids;
    const texts = this.#texts;
    const wantLanguage = language && texts.language.id(language);
    const wantType = type && texts.type.id(type);
    const q = text.trim().toLowerCase();
    const searched = q ? SEARCHED.map((c) => ({ ids: this.#ids[c], found: Uint8Array.from(texts[c].lower, (s) => (s.includes(q) ? 1 : 0)) })) : null;
    const wantFlag = { missing: MISSING, translated: TRANSLATED, grammar: NO_GRAMMAR }[show] || 0;
    const noChange = texts.change.id('');
    const n = show === 'changed' ? languages.length : this.items.length;
    const order = this.#order(sort);
    const out = new Uint32Array(n);
    let count = 0;
    let missing = 0;
    for (let k = 0; k < languages.length; k++) {
      const row = order ? order[k] : k;
      if (row >= n) continue;
      if (language && languages[row] !== wantLanguage) continue;
      if (type && types[row] !== wantType) continue;
      if (wantFlag && !(this.#flags[row] & wantFlag)) continue;
      if (show === 'changed' && change[row] === noChange) continue;
      if (searched && !searched.some(({ ids, found }) => found[ids[row]])) continue;
      out[count++] = row;
      if (this.#flags[row] & MISSING) missing++;
    }
    return { count, missing, rows: (from = 0, to = count) => Array.from(out.subarray(from, Math.min(to, count)), (row) => this.#row(row)) };
  }
}

const flagsOf = (i) => (i.translated ? TRANSLATED : i.translated === false ? MISSING : 0) | (i.grammar?.missing.length ? NO_GRAMMAR : 0);
