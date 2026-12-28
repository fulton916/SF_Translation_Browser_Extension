// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSeparator, defaultSeparator } from '../src/csvSeparator.js';
import { toCsv } from '../src/report.js';
import { checkCsv } from '../src/checkView.js';
import { parseCsv, readImportRows } from '../src/reportImport.js';

test('the separator starts as the language writes its numbers: ; where the decimal sign is a comma', () => {
  for (const l of ['fr', 'fr-FR', 'de', 'pl', 'es-ES', 'pt-BR', 'de-CH', 'fr-CH']) assert.equal(defaultSeparator(l), ';', l);
  for (const l of ['en-US', 'en-GB', 'ja', 'zh-CN', 'es-MX', '', 'not a locale', undefined]) assert.equal(defaultSeparator(l), ',', String(l));
});

test('an export with either separator imports the same texts, also those holding , ; " and line breaks', () => {
  const item = { language: 'fr', type: 'Custom label', objectLabel: '', name: 'A_b', master: 'One, two; "three"\nfour', translation: '=Un; deux, trois', change: '' };
  for (const separator of [',', ';']) {
    const csv = toCsv([item], { separator });
    assert.ok(csv.startsWith(`﻿Language code${separator}Language${separator}`), separator);
    const { records, missing } = readImportRows(csv);
    assert.deepEqual(missing, []);
    assert.equal(records[0].master, item.master);
    assert.equal(records[0].translation, item.translation);
  }
});

test('the Check tab export takes the separator too', () => {
  const rows = [{ text: 'a;b', kind: 'label', status: 'nomatch' }];
  const cells = parseCsv(checkCsv(rows, { separator: ';' }));
  assert.equal(cells[0].length, 7);
  assert.equal(cells[1].length, 7);
  assert.equal(cells[1][0], 'a;b');
});

test('the pick is kept and wins over the language; a bad kept value does not', async () => {
  const kept = {};
  const storage = { get: async () => ({ ...kept }), set: async (v) => void Object.assign(kept, v) };
  const select = () => Object.assign(new EventTarget(), { value: '' });
  const first = select();
  await bindSeparator(first, storage, 'fr');
  assert.equal(first.value, ';');
  assert.deepEqual(kept, {}, 'nothing is kept before a pick');
  first.value = ',';
  first.dispatchEvent(new Event('change'));
  const next = select();
  await bindSeparator(next, storage, 'fr');
  assert.equal(next.value, ',');
  kept.csvSeparator = '|';
  const bad = select();
  await bindSeparator(bad, storage, 'en-US');
  assert.equal(bad.value, ',');
});

test('no text starts a formula when Excel splits at the other separator, and import gets the text back', () => {
  const master = 'x,=1+1,y; =2\n=3,@SUM(A1),-cmd|x!A0';
  const fine = 'Oui, -5 % ; +33 1 23, @nom';
  for (const separator of [',', ';']) {
    const csv = toCsv([{ language: 'fr', type: 'Custom label', name: 'A_b', master, translation: fine }], { separator });
    assert.doesNotMatch(csv, /[,;\n][\t ]*(=|@SUM|-cmd)/);
    assert.ok(csv.includes(fine), 'ordinary - + @ text stays as it is');
    const [record] = readImportRows(csv).records;
    assert.equal(record.master, master);
    assert.equal(record.translation, fine);
  }
});
