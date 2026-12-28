// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate } from '../src/locator.js';
import { mergeCounted, checkWarnings, pageItems, valueObjects, runPool, textCache, pageScope, masterTexts, masterObjects, languageGap, rowFor, orderRows, countRows, CHECK_LIMIT } from '../src/pageCheck.js';
import { SOURCE } from '../src/locator.js';

const t = (text, kind = 'label', field = null) => ({ text, kind, field, hints: {} });

test('pageItems: top frame first, one row per text across frames, picklist values only', () => {
  const frames = [
    { frameId: 7, url: 'https://x.my.salesforce-setup.com/inner', texts: [t('Save', 'button'), t('Setup Only', 'header')] },
    {
      frameId: 0,
      url: 'https://x.lightning.force.com/lightning/r/Account/001A000001abcdeAAA/view',
      texts: [t('Industry', 'label', 'Account.Industry'), t('Banking', 'value', 'Account.Industry'), t('Big notes', 'value', 'Account.Description'), t('Red;Blue', 'value', 'Account.Colors__c'), t('Save', 'button'), t('save:', 'label'), t('No field', 'value')],
    },
  ];
  const types = { 'Account.Industry': 'picklist', 'Account.Description': 'textarea', 'Account.Colors__c': 'multipicklist' };
  const page = pageItems(frames, (f) => types[f]);
  assert.deepEqual(
    page.items.map((i) => `${i.kind}:${i.text}`),
    ['label:Industry', 'picklist value:Banking', 'picklist value:Red', 'picklist value:Blue', 'button:Save', 'header:Setup Only']
  );
  assert.equal(page.items[1].valueField, 'Account.Industry');
  assert.equal(page.items[0].valueField, null);
  assert.equal(page.items[5].frameUrl, 'https://x.my.salesforce-setup.com/inner');
  assert.equal(page.duplicates, 2); // "save:" and the inner frame's "Save"
  assert.equal(page.values, 2); // the Description text and the value with no field
  assert.equal(page.overLimit, 0);
});

test('pageItems: capped at the limit, with the count over it', () => {
  const texts = Array.from({ length: CHECK_LIMIT + 12 }, (_, i) => t(`Label ${i}`));
  const page = pageItems([{ frameId: 0, url: 'u', texts }]);
  assert.equal(page.items.length, CHECK_LIMIT);
  assert.equal(page.found, CHECK_LIMIT + 12);
  assert.equal(page.overLimit, 12);
  assert.equal(pageItems([{ frameId: 0, texts }], undefined, { limit: 3 }).items.length, 3);
  assert.deepEqual(pageItems(null).items, []);
});

test('valueObjects lists the objects of record field values', () => {
  const frames = [{ frameId: 0, texts: [t('A', 'value', 'Account.Industry'), t('B', 'value', 'Account.Type'), t('C', 'value', 'Case__c.Kind__c'), t('D', 'label', 'Contact.Name')] }];
  assert.deepEqual(valueObjects(frames), ['Account', 'Case__c']);
});

test('runPool: keeps to the concurrency, keeps page order, turns throws into errors', async () => {
  let inFlight = 0;
  let most = 0;
  const done = [];
  const out = await runPool(
    [1, 2, 3, 4, 5, 6, 7],
    async (n) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, (8 - n) * 2));
      inFlight--;
      if (n === 4) throw new Error('boom');
      return n * 10;
    },
    { concurrency: 3, onDone: (i) => done.push(i) }
  );
  assert.equal(most, 3);
  assert.deepEqual(out, [10, 20, 30, { error: 'boom' }, 50, 60, 70]);
  assert.equal(done.length, 7);
  assert.deepEqual(await runPool([], async () => 1), []);
});

test('runPool: Cancel stops starting new lookups', async () => {
  let cancelled = false;
  const out = await runPool(
    [1, 2, 3, 4, 5, 6],
    async (n) => {
      if (n === 2) cancelled = true;
      return n;
    },
    { concurrency: 2, isCancelled: () => cancelled }
  );
  assert.deepEqual(out.slice(0, 2), [1, 2]);
  assert.ok(Array.from(out).filter((x) => x === undefined).length >= 3);
});

test('textCache: by place, language and text; values by field; expires; clear', () => {
  let now = 1000;
  const cache = textCache({ ttl: 100, now: () => now, max: 3 });
  const label = { text: 'Industry:', valueField: null };
  const value = { text: 'Industry', valueField: 'Account.Type' };
  const k1 = cache.key('h/lightning/r/Account/view', 'fr', label);
  assert.equal(k1, cache.key('h/lightning/r/Account/view', 'fr', { text: ' industry ' }));
  assert.notEqual(k1, cache.key('h/lightning/r/Account/view', 'de', label));
  assert.notEqual(k1, cache.key('h/lightning/r/Contact/view', 'fr', label));
  assert.notEqual(k1, cache.key('h/lightning/r/Account/view', 'fr', value));
  cache.set(k1, { results: [] });
  assert.deepEqual(cache.get(k1), { results: [] });
  now += 101;
  assert.equal(cache.get(k1), null);
  for (const k of ['a', 'b', 'c', 'd']) cache.set(k, 1);
  assert.equal(cache.size, 3);
  assert.equal(cache.get('a'), null);
  cache.clear();
  assert.equal(cache.size, 0);
});

test('pageScope drops record Ids, so every record of an object shares results', () => {
  assert.equal(pageScope('https://x.lightning.force.com/lightning/r/Account/001A000001abcdeAAA/view'), 'x.lightning.force.com/lightning/r/Account/view');
  assert.equal(pageScope('https://x.lightning.force.com/lightning/r/Account/001A000001abcde/view?ws=1'), 'x.lightning.force.com/lightning/r/Account/view');
  assert.equal(pageScope('https://x.my.salesforce-setup.com/lightning/setup/ObjectManager/home'), 'x.my.salesforce-setup.com/lightning/setup/ObjectManager/home');
  assert.equal(pageScope('not a url'), 'not a url');
});

const masters = {
  Demo__c: {
    label: 'Demo',
    labelPlural: 'Demos',
    fields: [
      { name: 'Paint_Color__c', label: 'Paint Color', picklistValues: [] },
      { name: 'Size__c', label: 'Size', picklistValues: [{ value: 'L', label: 'Large' }] },
    ],
    recordTypeInfos: [{ developerName: 'Retail', name: 'Retail' }],
  },
  Account: { label: 'Account', fields: [{ name: 'Name', label: 'Account Name', picklistValues: [] }] },
};

test('masterTexts and masterObjects: custom fields, values, objects and record types only', () => {
  assert.deepEqual(masterTexts({ key: 'field:Demo__c.Paint_Color__c' }, masters), ['Paint Color']);
  assert.deepEqual(masterTexts({ key: 'picklist:Demo__c.Size__c.L' }, masters), ['Large']);
  assert.deepEqual(masterTexts({ key: 'object:Demo__c' }, masters), ['Demo', 'Demos']);
  assert.deepEqual(masterTexts({ key: 'rt:Demo__c.Retail' }, masters), ['Retail']);
  // Standard items: Salesforce translates them itself.
  assert.deepEqual(masterTexts({ key: 'field:Account.Name' }, masters), []);
  assert.deepEqual(masterTexts({ key: 'label:000' }, masters), []);
  assert.deepEqual(masterTexts(null, masters), []);
  assert.deepEqual(masterObjects([{ key: 'field:Demo__c.Paint_Color__c' }, { key: 'field:Account.Name' }, { key: 'field:Account.Region__c' }, { key: 'rt:Case.Support' }, { key: 'label:1' }, null]), ['Demo__c', 'Account', 'Case']);
});

const fr = { user: 'fr', orgDefault: 'en_US' };
const labelCard = (existing = {}) => ({ key: 'label:1', source: SOURCE.CUSTOM_LABEL, confidence: 'exact', goto: { page: 'label', labelId: '1', masterLanguage: 'en_US', existing } });

test('languageGap: a custom label with no translation in the language viewed, or a custom item showing its master text', () => {
  assert.equal(languageGap('Welcome', labelCard(), fr), 'No French translation');
  assert.equal(languageGap('Bienvenue', labelCard({ fr: 'tr1' }), fr), null);
  // The org default language: nothing is missing.
  assert.equal(languageGap('Welcome', labelCard(), { user: 'en_US', orgDefault: 'en_US' }), null);
  assert.equal(languageGap('Welcome', labelCard(), {}), null);
  const field = { key: 'field:Demo__c.Paint_Color__c', source: SOURCE.WORKBENCH, confidence: 'confirmed' };
  assert.equal(languageGap('Paint Color', field, fr, masters), 'Shows the American English text');
  assert.equal(languageGap('Couleur de peinture', field, fr, masters), null);
  assert.equal(languageGap('Paint Color', field, fr, {}), null);
  assert.equal(languageGap('Account Name', { key: 'field:Account.Name' }, fr, masters), null);
  assert.equal(languageGap('x', null, fr), null);
});

const result = (cards, language = fr) => ({ results: cards, language });

test('rowFor: status of each text from its top card', () => {
  const item = { text: 'Paint Color', kind: 'label', field: 'Demo__c.Paint_Color__c' };
  const admin = { key: 'value:x', source: SOURCE.NOT_TRANSLATABLE, confidence: 'confirmed' };
  const sf = { key: 'sfdctab:home', source: SOURCE.SALESFORCE, confidence: 'confirmed' };
  const wb = { key: 'field:Demo__c.Paint_Color__c', source: SOURCE.WORKBENCH, confidence: 'confirmed' };
  const partial = { key: 'label:2', source: SOURCE.CUSTOM_LABEL, confidence: 'partial', goto: { page: 'label', masterLanguage: 'en_US', existing: { fr: 'x' } } };

  assert.equal(rowFor(item, result([admin, wb])).status, 'admin');
  assert.equal(rowFor(item, result([admin, wb])).more, 1);
  // Cards held back by the lookup (issue #137) are more cards too.
  assert.equal(rowFor(item, { ...result([admin, wb]), overflow: [{ kind: 'field sets', total: 7, cards: [wb, wb] }] }).more, 3);
  const missing = rowFor(item, result([wb]), masters);
  assert.deepEqual([missing.status, missing.note, missing.card.key], ['missing', 'Shows the American English text', wb.key]);
  assert.equal(rowFor({ text: 'Couleur' }, result([wb]), masters).status, 'ok');
  assert.equal(rowFor(item, result([sf])).status, 'salesforce');
  // A Setup page's text is Salesforce's from the page area alone (seen live: confidence "context").
  assert.equal(rowFor(item, result([{ ...sf, confidence: 'context' }])).status, 'salesforce');
  assert.equal(rowFor(item, result([partial])).status, 'nomatch');
  assert.equal(rowFor(item, result([partial])).card.key, 'label:2');
  assert.equal(rowFor(item, result([])).status, 'nomatch');
  assert.deepEqual([rowFor(item, { error: 'Session expired' }).status, rowFor(item, { error: 'Session expired' }).note], ['error', 'Session expired']);
  assert.equal(rowFor(item, undefined).status, 'error');
});

test('orderRows: Admin work required and no translation first, then no match, found, Salesforce; page order within', () => {
  const rows = [
    { text: 'a', status: 'ok' },
    { text: 'b', status: 'salesforce' },
    { text: 'c', status: 'missing' },
    { text: 'd', status: 'nomatch' },
    { text: 'e', status: 'admin' },
    { text: 'f', status: 'ok' },
    { text: 'g', status: 'missing' },
    { text: 'h', status: 'error' },
  ];
  assert.deepEqual(orderRows(rows).map((r) => r.text), ['c', 'e', 'g', 'd', 'h', 'a', 'f', 'b']);
  assert.deepEqual(countRows(rows), { admin: 1, missing: 2, nomatch: 1, error: 1, ok: 2, salesforce: 1 });
  assert.deepEqual(orderRows(null), []);
});

// ---------- issue #188: numbered labels and list counts, and what was not read ----------

test('a page with "Tier (1)" and "Tier (2)" lists both, each with its own result; a list count is one text with its name', () => {
  const lbl = (n, value) => ({ Id: `101S0000000000${n}`, Name: `L${n}`, MasterLabel: `L${n}`, Value: value, Language: 'en_US' });
  const org = { userLanguage: 'en_US', defaultLanguage: 'en_US', customLabels: [lbl(1, 'Tier (1)'), lbl(2, 'Tier (2)'), lbl(5, 'Contacts')] };
  const frames = [{ frameId: 0, url: 'https://x.lightning.force.com/lightning/page/home', texts: ['Tier (1)', 'Tier (2)', 'Contacts (3)', 'Contacts', 'Contacts (10+)', 'Unknown (4)'].map((text) => ({ text, kind: 'label' })) }];
  const { items } = pageItems(frames);
  assert.equal(items.length, 6, 'each text is looked up');
  const looked = items.map((item) => [item, locate({ text: item.text, org })]);
  assert.deepEqual(looked.map(([, r]) => r.lookedUp), ['Tier (1)', 'Tier (2)', 'Contacts', 'Contacts', 'Contacts', 'Unknown']);
  const checked = mergeCounted(looked);
  const rows = checked.map(([item, r]) => rowFor(item, r));
  assert.deepEqual(rows.map((r) => [r.text, r.status, r.card?.key || null]), [
    ['Tier (1)', 'ok', 'label:101S00000000001'],
    ['Tier (2)', 'ok', 'label:101S00000000002'],
    ['Contacts (3)', 'ok', 'label:101S00000000005'],
    ['Unknown (4)', 'nomatch', null],
  ]);
  // A lookup that failed has no looked-up text: it keeps its own row.
  assert.equal(mergeCounted([[{ text: 'A (1)' }, { error: 'x' }], [{ text: 'A' }, { error: 'x' }], [{ text: 'a:' }, { error: 'x' }]]).length, 2);
  assert.deepEqual(mergeCounted(null), []);
});

test('checkWarnings: what the lookups could not read, each once, in the order met', () => {
  const a = 'Custom label translations not searched: Salesforce did not answer.';
  const b = 'Flows not read: no access.';
  assert.deepEqual(checkWarnings([{ warnings: [a] }, { error: 'x' }, null, { warnings: [b, a] }, { warnings: [] }]), [a, b]);
  assert.deepEqual(checkWarnings([]), []);
});
