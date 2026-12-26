// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, toCsv } from '../src/report.js';
import { ReportRows, reportTexts } from '../src/reportRows.js';
import {
  CHANGE,
  RUNS_PREFIX,
  changeKey,
  compareRun,
  diffSnapshot,
  goneRow,
  itemKey,
  keepSnapshot,
  makeSnapshot,
  notCheckedParts,
  optionsKey,
  parseItemKey,
  runsKey,
} from '../src/reportCompare.js';

const ORG = '00D000000000001AAA';
const row = (language, type, object, name, translated) => ({ language, type, object, objectLabel: object, name, master: name, translated, translation: translated ? `${name} (t)` : null });

test('storage key: one per org Id and language, under the report-runs prefix', () => {
  assert.equal(runsKey(ORG, 'fr'), `${RUNS_PREFIX}${ORG}:fr`);
  assert.equal(RUNS_PREFIX, 'sftl:report-runs:');
  assert.notEqual(runsKey(ORG, 'fr'), runsKey(ORG, 'de'));
  assert.notEqual(runsKey(ORG, 'fr'), runsKey('00D000000000002AAA', 'fr'));
  assert.throws(() => runsKey(null, 'fr'), /org Id/);
  assert.throws(() => runsKey(ORG, ''), /language/);
});

test('options key: the scope option and the org default language', () => {
  assert.equal(optionsKey({ scoped: false, orgDefault: 'en_US' }), 'all|en_US');
  assert.equal(optionsKey({ scoped: true, orgDefault: 'en_US' }), 'scoped|en_US');
  assert.notEqual(optionsKey({ scoped: false, orgDefault: 'en_US' }), optionsKey({ scoped: false, orgDefault: 'de' }));
});

test('item key: type name, object and name for every row type; a "|" in a name survives', () => {
  assert.equal(itemKey(row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Demo_Hello')), 'CUSTOM_LABEL||Demo_Hello');
  assert.equal(itemKey(row('fr', ITEM_TYPE.FIELD_LABEL, 'Demo_Gadget__c', 'Demo_Gadget__c.Demo_Color__c')), 'FIELD_LABEL|Demo_Gadget__c|Demo_Gadget__c.Demo_Color__c');
  assert.notEqual(itemKey(row('fr', ITEM_TYPE.FIELD_LABEL, 'Account', 'Account.X__c')), itemKey(row('fr', ITEM_TYPE.HELP_TEXT, 'Account', 'Account.X__c')), 'label and help text of one field');
  assert.notEqual(itemKey(row('fr', ITEM_TYPE.TAB, 'Demo_Gadget__c', 'Demo_Gadget__c')), itemKey(row('fr', ITEM_TYPE.TAB, null, 'Demo_Gadget__c')), 'object tab and web tab');
  // A row type added later (flows, #75) needs no change here: its type text stands in for the name.
  assert.equal(itemKey(row('fr', 'Flow screen label', null, 'Demo_Flow.Screen1.Label')), 'Flow screen label||Demo_Flow.Screen1.Label');
  const pick = row('fr', ITEM_TYPE.PICKLIST_VALUE, 'Case', 'Case.Demo_Kind__c: A | B');
  assert.deepEqual(parseItemKey(itemKey(pick)), { type: ITEM_TYPE.PICKLIST_VALUE, object: 'Case', name: 'Case.Demo_Kind__c: A | B' });
  assert.deepEqual(parseItemKey(itemKey(row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Demo_Hello'))), { type: ITEM_TYPE.CUSTOM_LABEL, object: null, name: 'Demo_Hello' });
  assert.equal(changeKey(pick), `fr\n${itemKey(pick)}`);
});

test('parts not checked: the part names of the warnings, once each, sorted', () => {
  assert.deepEqual(notCheckedParts(['Web tabs not checked: timeout', 'Custom labels not checked: 500', 'Web tabs not checked: again']), ['Custom labels', 'Web tabs']);
  assert.deepEqual(notCheckedParts(null), []);
});

test('snapshot: keys of translated and missing rows, sorted, with the options and the time; no texts', () => {
  const s = makeSnapshot([row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'B', true), row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false), row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'C', false)], {
    at: 1000,
    options: { scoped: true, orgDefault: 'en_US' },
    notChecked: ['Web tabs'],
  });
  assert.deepEqual(s, { at: 1000, options: { scoped: true, orgDefault: 'en_US' }, notChecked: ['Web tabs'], t: ['CUSTOM_LABEL||B'], m: ['CUSTOM_LABEL||A', 'CUSTOM_LABEL||C'] });
  assert.ok(!JSON.stringify(s).includes('(t)'), 'translations are not kept');
});

test('diff: newly translated, new and missing, translation removed, gone; new translated rows and unchanged rows are no change', () => {
  const prev = { t: ['CUSTOM_LABEL||Kept_T', 'CUSTOM_LABEL||Lost', 'CUSTOM_LABEL||Gone_T'], m: ['CUSTOM_LABEL||Kept_M', 'CUSTOM_LABEL||Done', 'CUSTOM_LABEL||Gone_M'] };
  const now = [
    row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Kept_T', true),
    row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Kept_M', false),
    row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Done', true),
    row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Lost', false),
    row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'New_M', false),
    row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'New_T', true),
  ];
  const d = diffSnapshot(prev, now);
  assert.deepEqual(Object.fromEntries(d.changes), {
    'CUSTOM_LABEL||Done': CHANGE.TRANSLATED,
    'CUSTOM_LABEL||Lost': CHANGE.LOST,
    'CUSTOM_LABEL||New_M': CHANGE.NEW_MISSING,
    'CUSTOM_LABEL||Gone_M': CHANGE.GONE,
    'CUSTOM_LABEL||Gone_T': CHANGE.GONE,
  });
  assert.deepEqual(d.gone, ['CUSTOM_LABEL||Gone_M', 'CUSTOM_LABEL||Gone_T']);
  assert.deepEqual([d.translated, d.missing, d.goneCount], [1, 2, 2], 'newly missing counts new items and lost translations');
  assert.deepEqual(goneRow('FIELD_LABEL|Account|Account.X__c', 'fr'), {
    language: 'fr', type: ITEM_TYPE.FIELD_LABEL, object: 'Account', objectLabel: 'Account', name: 'Account.X__c', master: '', translated: null, translation: null, goto: null, change: CHANGE.GONE,
  });
});

test('compare a run: first run, other options, parts not checked, compared; each language on its own', () => {
  const opts = { scoped: false, orgDefault: 'en_US' };
  const fr = [row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', true), row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'B', false)];
  const de = [row('de', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false)];
  const languages = [{ code: 'fr' }, { code: 'de' }, { code: 'es' }, { code: 'it' }];
  const earlier = (items, options, notChecked = []) => ({ [optionsKey(options)]: makeSnapshot(items, { at: 500, options, notChecked }) });
  const entries = {
    fr: earlier([row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false), row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Old', true)], opts),
    de: earlier([row('de', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false)], { scoped: true, orgDefault: 'en_US' }),
    es: earlier([], opts, ['Web tabs']),
  };
  const out = compareRun({ entries, items: [...fr, ...de], languages, options: opts, notChecked: [], at: 900 });
  assert.deepEqual(out.results.get('fr'), { state: 'compared', at: 500, translated: 1, missing: 1, gone: 1 });
  assert.deepEqual(out.results.get('de'), { state: 'options', at: 500, options: { scoped: true, orgDefault: 'en_US' } }, 'only a run with the scope option on: not compared');
  assert.deepEqual(out.results.get('es'), { state: 'partial', at: 500, before: ['Web tabs'], now: [] }, 'the earlier run could not read web tabs');
  assert.deepEqual(out.results.get('it'), { state: 'first' });
  assert.equal(out.changes.get(changeKey(fr[0])), CHANGE.TRANSLATED);
  assert.equal(out.changes.get(changeKey(fr[1])), CHANGE.NEW_MISSING);
  assert.equal(out.changes.get(`fr\nCUSTOM_LABEL||Old`), CHANGE.GONE);
  assert.equal(out.changes.get(changeKey(de[0])), undefined, 'not compared: no change rows');
  assert.deepEqual(out.gone.map((g) => [g.language, g.name, g.change]), [['fr', 'Old', CHANGE.GONE]]);
  // Every language gets this run's snapshot; keeping it replaces only the run of the same options.
  assert.deepEqual(Object.keys(out.snapshots), ['fr', 'de', 'es', 'it']);
  assert.equal(out.snapshots.fr.at, 900);
  const kept = keepSnapshot(entries.de, out.snapshots.de);
  assert.deepEqual(Object.keys(kept).sort(), ['all|en_US', 'scoped|en_US']);
  assert.equal(kept['all|en_US'].at, 900);
  assert.equal(kept['scoped|en_US'].at, 500);
  assert.deepEqual(Object.keys(keepSnapshot(undefined, out.snapshots.it)), ['all|en_US']);
});

test('compare a run: the latest run of other options is named; the same options compare again', () => {
  const opts = { scoped: true, orgDefault: 'en_US' };
  const entry = {
    'all|de': makeSnapshot([], { at: 100, options: { scoped: false, orgDefault: 'de' } }),
    'all|en_US': makeSnapshot([], { at: 300, options: { scoped: false, orgDefault: 'en_US' } }),
  };
  const first = compareRun({ entries: { fr: entry }, items: [], languages: [{ code: 'fr' }], options: opts, at: 400 });
  assert.deepEqual(first.results.get('fr'), { state: 'options', at: 300, options: { scoped: false, orgDefault: 'en_US' } });
  const again = compareRun({ entries: { fr: keepSnapshot(entry, first.snapshots.fr) }, items: [], languages: [{ code: 'fr' }], options: opts, at: 500 });
  assert.deepEqual(again.results.get('fr'), { state: 'compared', at: 400, translated: 0, missing: 0, gone: 0 });
});

test('compare a run: a language whose users\' access was not read is not compared with a fully scoped run', () => {
  const opts = { scoped: true, orgDefault: 'en_US' };
  const prev = makeSnapshot([row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false)], { at: 100, options: opts });
  const entries = { fr: { [optionsKey(opts)]: prev }, de: { [optionsKey(opts)]: { ...prev } } };
  const items = [row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false), row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'Hidden_before', false), row('de', ITEM_TYPE.CUSTOM_LABEL, null, 'A', false)];
  const out = compareRun({ entries, items, languages: [{ code: 'fr' }, { code: 'de' }], options: opts, notChecked: [], notCheckedByLanguage: { fr: ['What users can see'] }, at: 200 });
  assert.deepEqual(out.results.get('fr'), { state: 'partial', at: 100, before: [], now: ['What users can see'] });
  assert.equal(out.results.get('de').state, 'compared');
  assert.deepEqual(out.snapshots.fr.notChecked, ['What users can see']);
  assert.deepEqual(out.snapshots.de.notChecked, []);
});

test('Change column: sorts by change and fills the CSV column', () => {
  const table = new ReportRows([row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', true), row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'B', false)], reportTexts());
  table.compareWith({ changes: new Map([['fr\nCUSTOM_LABEL||B', CHANGE.NEW_MISSING], ['fr\nCUSTOM_LABEL||C', CHANGE.GONE]]), gone: [goneRow('CUSTOM_LABEL||C', 'fr')] });
  const names = (show, dir) => table.view({ show, sort: { key: 'change', dir } }).rows().map((i) => i.name);
  assert.deepEqual(names('changed', 'asc'), ['C', 'B'], 'Gone, New missing');
  assert.deepEqual(names('all', 'asc'), ['B', 'A'], 'rows without a change last; Gone rows only under Changed');
  assert.deepEqual(names('all', 'desc'), ['B', 'A']);
  const items = [{ ...row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'A', true) }, { ...row('fr', ITEM_TYPE.CUSTOM_LABEL, null, 'B', false), change: CHANGE.NEW_MISSING }, goneRow('CUSTOM_LABEL||C', 'fr')];
  const lines = toCsv(items, { languageNames: { fr: 'French' } }).slice(1).split('\r\n');
  assert.match(lines[0], /,Change,Grammar$/);
  assert.equal(lines[1], 'fr,French,Custom label,,A,A,A (t),,,');
  assert.equal(lines[2], 'fr,French,Custom label,,B,B,,,"New, missing",');
  assert.equal(lines[3], 'fr,French,Custom label,,C,,,,Gone,');
});
