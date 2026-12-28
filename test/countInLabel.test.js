// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.
import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, pageText, dropCount } from '../src/locator.js';

const lbl = (n, value) => ({ Id: `101S0000000000${n}`, Name: `L${n}`, MasterLabel: `L${n}`, Value: value, Language: 'en_US' });
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  customLabels: [lbl(1, 'Tier (1)'), lbl(2, 'Tier (2)'), lbl(3, 'Revenue (2023)'), lbl(4, 'Revenue (2024)'), lbl(5, 'Contacts')],
};
const exact = (text) => locate({ text, org }).results.filter((r) => r.confidence === 'exact').map((r) => r.key);

test('a label ending in a number in brackets is found, not its sibling (#127)', () => {
  assert.deepEqual(exact('Tier (1)'), ['label:101S00000000001']);
  assert.deepEqual(exact('Tier (2)'), ['label:101S00000000002']);
  assert.deepEqual(exact('Revenue (2024)'), ['label:101S00000000004']);
  assert.deepEqual(exact('Revenue (2023):'), ['label:101S00000000003']);
});

test('a list count is still dropped when no text has that number (#127)', () => {
  assert.deepEqual(exact('Contacts (3)'), ['label:101S00000000005']);
});

test('a translation ending in a number in brackets is found in its language (#127)', () => {
  const fr = { ...org, userLanguage: 'fr', labelTranslations: [{ ExternalStringId: '101S00000000001', Language: 'fr', Value: 'Niveau (1)' }, { ExternalStringId: '101S00000000002', Language: 'fr', Value: 'Niveau (2)' }] };
  const keys = locate({ text: 'Niveau (2)', org: fr }).results.filter((r) => r.confidence === 'exact').map((r) => r.key);
  assert.deepEqual(keys, ['label:101S00000000002']);
});

test('a short translation with a number, FY (2024), is found, and "Accounts (3)" still finds Account (#189)', () => {
  const short = {
    ...org,
    userLanguage: 'fr',
    customLabels: [...org.customLabels, lbl(6, 'Fiscal year 2024'), lbl(7, 'Fiscal year 2023'), lbl(8, 'Accounts')],
    // What the search of #189 reads for "FY (2024)": the translation with that number.
    labelTranslations: [{ ExternalStringId: '101S00000000006', Language: 'fr', Value: 'FY (2024)' }, { ExternalStringId: '101S00000000007', Language: 'fr', Value: 'FY (2023)' }],
  };
  const found = (text) => locate({ text, org: short }).results.filter((r) => r.confidence === 'exact').map((r) => r.key);
  assert.deepEqual(found('FY (2024)'), ['label:101S00000000006']);
  assert.deepEqual(found('Accounts (3)'), ['label:101S00000000008']);
});

test('rich text holds the number too, and odd characters after a count do not keep it (#127)', () => {
  assert.equal(pageText('Call the client (2)', [{ Info: '<p>Call the client (2)</p>' }]), 'Call the client (2)');
  for (const s of ['Cases (3)\u200B', 'Cases (3)：', 'Cases （３）']) assert.equal(dropCount(s).replace(/[\u200B：]/g, ''), 'Cases', s);
});
