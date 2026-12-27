// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.
//
// Each org text is normalised once, not on every lookup (issue #117). Work is counted, not timed: a slow
// machine cannot fail these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, matchType, normalize } from '../src/locator.js';

/** How many texts `run` normalises from scratch (each one calls String.prototype.normalize once). */
function normalisedDuring(run) {
  const real = String.prototype.normalize;
  let count = 0;
  String.prototype.normalize = function (...args) {
    count++;
    return real.apply(this, args);
  };
  try {
    run();
  } finally {
    String.prototype.normalize = real;
  }
  return count;
}

const label = (i) => ({ Id: `101${i}`, Name: `Speed_${i}`, Value: `Speed label number ${i} text`, Language: 'en_US', NamespacePrefix: null });

test('a second lookup normalises only its own text, not the org texts again', () => {
  const org = { customLabels: Array.from({ length: 2000 }, (_, i) => label(i)), userLanguage: 'en_US', defaultLanguage: 'en_US' };
  const first = normalisedDuring(() => locate({ text: 'Speed label number 7 text', org }));
  assert.ok(first >= 2000, `the first lookup reads every label (${first})`);
  let found;
  const second = normalisedDuring(() => (found = locate({ text: 'Speed label number 1234 text', org })));
  assert.ok(second < 20, `the second lookup normalised ${second} texts`);
  assert.equal(found.results[0].title.includes('Speed_1234'), true);
});

test('a label changed in the org is matched by its new text', () => {
  const l = label(5000);
  const org = { customLabels: [l], userLanguage: 'en_US', defaultLanguage: 'en_US' };
  const keys = (text) => locate({ text, org }).results.filter((r) => r.confidence === 'exact').length;
  assert.equal(keys(l.Value), 1);
  l.Value = 'Renamed speed label';
  assert.equal(keys('Renamed speed label'), 1);
  assert.equal(keys('Speed label number 5000 text'), 0);
});

test('texts are still normalised right when more of them pass through than are kept', () => {
  const long = 'X'.repeat(100_000);
  for (let i = 0; i < 400; i++) assert.equal(normalize(`* ${long}${i}: `), `${long.toLowerCase()}${i}`);
  assert.equal(normalize(`* ${long}0: `), `${long.toLowerCase()}0`);
  assert.equal(normalize('Cases (10+)'), 'cases (10+)');
  for (const empty of [null, undefined, '']) assert.equal(normalize(empty), '');
});

test('a short text inside the highlighted one matches as before', () => {
  assert.equal(matchType('edit industry', 'Industry'), 'partial');
  assert.equal(matchType('new case', 'New'), null); // under 4 characters
  assert.equal(matchType('goldsmith', 'Gold'), null); // inside another word
  assert.equal(matchType('编辑客户', '客户'), 'partial');
  assert.equal(matchType('รายงาน', 'งาน'), null); // not a word of its own
});
