// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The report table's rows (issue #118): what a filter, a sort and a save give, checked against plain filter and sort.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TextList, placeByRank } from '../src/textRanks.js';
import { ReportRows, reportTexts } from '../src/reportRows.js';
import { CHANGE, changeKey, goneRow } from '../src/reportCompare.js';
import { ITEM_TYPE, masterItems, summarize } from '../src/report.js';

const LANGUAGES = [{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }, { code: 'ja', name: 'Japanese' }];
const NAMES = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name]));
const TYPES = [ITEM_TYPE.TAB, ITEM_TYPE.CUSTOM_LABEL, ITEM_TYPE.FIELD_LABEL];
const TEXTS = ['banana', 'Apple', 'apple', 'Äpfel', 'Item 10', 'Item 9', '顧客', '', 'zebra', 'Größe', 'grosse'];

function rows(n = 600) {
  let s = 3;
  const pick = (list) => list[(s = (s * 48271) % 2147483647) % list.length];
  return Array.from({ length: n }, (_, k) => {
    const translated = pick([true, false]);
    const object = pick([null, 'Account', 'Gadget__c']);
    return { language: pick(LANGUAGES).code, type: pick(TYPES), object, objectLabel: object && pick(['Client', 'gadget 2', 'Gadget 10']), name: `${object || 'L'}.${pick(TEXTS)}|${k % 150}`, master: pick(TEXTS), translated, translation: translated ? pick(TEXTS) : null, goto: null, ...(pick([1, 2, 3]) === 1 ? { grammar: { text: null, missing: ['gender'] } } : {}) };
  });
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const CELL = { language: (i) => NAMES[i.language], type: (i) => i.type, object: (i) => i.objectLabel, name: (i) => i.name, master: (i) => i.master, translation: (i) => i.translation, change: (i) => i.change };

/** The same view, the plain way. */
function plainView(items, { language, type, show = 'all', text = '', sort = {} }) {
  const q = text.trim().toLowerCase();
  const kept = items.filter(
    (i) =>
      (!language || i.language === language) &&
      (!type || i.type === type) &&
      { all: true, missing: !i.translated, translated: i.translated, grammar: i.grammar?.missing.length, changed: i.change }[show] &&
      (!q || [i.objectLabel, i.object, i.name, i.master, i.translation].some((v) => String(v || '').toLowerCase().includes(q)))
  );
  const cell = CELL[sort.key];
  if (!cell) return kept;
  const value = (i) => String(cell(i) ?? '');
  const sign = sort.dir === 'desc' ? -1 : 1;
  return kept.sort((a, b) => (!value(a) || !value(b) ? !value(a) - !value(b) : sign * collator.compare(value(a), value(b))));
}

function sameAsPlain(table, items, shows, tag) {
  for (const show of shows)
    for (const text of ['', ' GAD', 'größe', '顧', 'no such text'])
      for (const filter of [{}, { language: 'de' }, { type: ITEM_TYPE.TAB }, { language: 'fr', type: ITEM_TYPE.FIELD_LABEL }, { language: 'xx' }])
        for (const key of [null, ...Object.keys(CELL)])
          for (const dir of ['asc', 'desc']) {
            const f = { ...filter, show, text, sort: { key, dir } };
            const view = table.view(f);
            const plain = plainView(items, f);
            assert.deepEqual(view.rows(), plain, `${tag} ${JSON.stringify(f)}`);
            assert.deepEqual([view.count, view.missing], [plain.length, plain.filter((i) => i.translated === false).length]);
          }
}

test('every filter and sort gives the rows a plain filter and sort gives, before and after saves', () => {
  const items = rows();
  const table = new ReportRows(items, reportTexts(NAMES));
  const shows = ['all', 'missing', 'translated', 'grammar'];
  sameAsPlain(table, items, shows, 'read');
  assert.equal(table.view({ show: 'changed' }).count, 0, 'nothing to compare with');
  const missing = items.filter((i) => !i.translated).slice(0, 5);
  table.save(new Map(missing.map((i, k) => [changeKey(i), { value: `Item 9.${k}` }])));
  assert.equal(items.filter((i) => i.saved).length >= 5, true);
  sameAsPlain(table, items, shows, 'saved');
});

test('changes since the last run: marked, filtered with the Gone rows, kept by a save, and forgotten', () => {
  const items = rows(200);
  const table = new ReportRows(items, reportTexts(NAMES));
  const changed = [items[3], items[50], items[120]];
  const changes = new Map([...changed.map((i) => [changeKey(i), CHANGE.LOST]), ['fr\nTAB||Old|tab', CHANGE.GONE]]);
  const gone = [goneRow('TAB||Old|tab', 'fr')];
  table.compareWith({ changes, gone });
  const marked = () => items.map((i) => (changes.has(changeKey(i)) ? { ...i, change: CHANGE.LOST } : i));
  sameAsPlain(table, marked(), ['all', 'missing'], 'compared');
  sameAsPlain(table, [...marked(), ...gone], ['changed'], 'compared');
  assert.equal(table.get('fr\nTAB||Old|tab'), null, 'a Gone row has no box to draw again');
  table.save(new Map([[changeKey(items[3]), { value: 'Neu' }]]));
  assert.deepEqual([table.get(changeKey(items[3])).translation, table.get(changeKey(items[3])).change], ['Neu', CHANGE.LOST]);
  assert.equal(items[3].change, undefined, 'the mark is not in the report rows');
  sameAsPlain(table, [...marked(), ...gone], ['changed'], 'saved');
  table.compareWith(null);
  assert.equal(table.view({ show: 'changed' }).count, 0);
  sameAsPlain(table, items, ['all'], 'forgotten');
});

test('tables share their texts: a save in one does not change the other, and both sort the new text', () => {
  const items = rows(100);
  const texts = reportTexts(NAMES);
  const all = new ReportRows(items, texts).prepare();
  const some = items.filter((i) => i.language === 'fr').map((i) => ({ ...i, scope: null }));
  const scoped = new ReportRows(some, texts);
  const row = some.find((i) => !i.translated);
  all.save(new Map([[changeKey(row), { value: 'Brand new' }]]));
  assert.equal(scoped.get(changeKey(row)).translated, false);
  scoped.save(new Map([[changeKey(row), { value: 'Brand new' }], ['fr\nTAB||not here', { value: 'x' }]]));
  sameAsPlain(all, items, ['all'], 'all');
  sameAsPlain(scoped, some, ['all'], 'scoped');
});

test('rows(from, to) gives one page of the sorted rows', () => {
  const items = rows(50);
  const view = new ReportRows(items, reportTexts(NAMES)).view({ sort: { key: 'name', dir: 'asc' } });
  assert.deepEqual([...view.rows(0, 20), ...view.rows(20, 999)], view.rows());
});

test('an empty report has no rows', () => {
  const table = new ReportRows([], reportTexts()).prepare();
  assert.deepEqual([table.view().count, table.view({ text: 'a', sort: { key: 'name', dir: 'desc' } }).rows()], [0, []]);
  assert.equal(table.get('fr\nTAB||x'), null);
});

test('summarize and masterItems give the order a plain sort gives, an empty object first', () => {
  const items = rows();
  const types = Object.values(ITEM_TYPE);
  const plain = (list, codes) =>
    [...list].sort((a, b) => codes.indexOf(a.language) - codes.indexOf(b.language) || types.indexOf(a.type) - types.indexOf(b.type) || (a.objectLabel || '').localeCompare(b.objectLabel || '') || a.name.localeCompare(b.name));
  const out = summarize(LANGUAGES.slice(0, 2).reverse(), items);
  assert.deepEqual(out.items, plain(items.filter((i) => i.language !== 'ja'), ['de', 'fr']));
  assert.deepEqual(out.missing, out.items.filter((i) => !i.translated));
  const masters = masterItems(items, 'en_US');
  assert.deepEqual(masters, plain(masters, ['en_US']));
});

test('TextList: texts the compare calls equal share a rank, the empty text ranks last, later texts find their place', () => {
  const list = new TextList(collator.compare);
  const ids = ['pear', 'Fig', '', 'fig', null].map((t) => list.add(t));
  assert.deepEqual(ids, [0, 1, 2, 3, 2]);
  assert.deepEqual([[...list.ranking.ranks], list.ranking.size], [[1, 0, 2, 0], 2]);
  for (const t of ['apple', 'FIG', 'plum']) list.add(t);
  assert.deepEqual([[...list.ranking.ranks], list.ranking.size], [[2, 1, 4, 1, 0, 1, 3], 4]);
  assert.deepEqual([list.id('pear'), list.id('kiwi'), list.lower.at(-1)], [0, -1, 'plum']);
  assert.deepEqual([...placeByRank(4, null, (row) => [1, 0, 1, 0][row], 1)], [1, 3, 0, 2]);
});
