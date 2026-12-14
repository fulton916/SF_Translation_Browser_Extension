// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// #89: highlights panel field labels in another language. The panel shows compact layout labels, which are not
// the describe labels and follow no English rule (dev org, French, Dec 2026). Made-up record Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, withLayoutLabels, displayLabels, SOURCE } from '../src/locator.js';
import { compactLayoutLabels, loadCompactLayoutLabels } from '../src/sfApi.js';

// Shape of GET /sobjects/Account/describe/compactLayouts, user in French (labels as the dev org returned them).
const COMPACT_FR = {
  defaultCompactLayoutId: null,
  recordTypeCompactLayoutMappings: [],
  compactLayouts: [
    {
      name: 'SYSTEM',
      fieldItems: [
        { label: 'Nom du compte', layoutComponents: [{ type: 'Field', value: 'Name' }] },
        { label: 'Type', layoutComponents: [{ type: 'Field', value: 'Type' }] },
        { label: 'Téléphone', layoutComponents: [{ type: 'Field', value: 'Phone' }] },
        { label: 'Propriétaire du compte', layoutComponents: [{ type: 'Field', value: 'OwnerId' }] },
        { label: '', layoutComponents: [{ type: 'EmptySpace' }] },
      ],
    },
    // A second layout with the same field: its label is kept once.
    { name: 'Other', fieldItems: [{ label: 'Téléphone', layoutComponents: [{ type: 'Field', value: 'Phone' }] }] },
  ],
};

// French describe labels (dev org): none of them is what the highlights panel shows.
const accountFr = {
  name: 'Account', label: 'Compte', labelPlural: 'Comptes', custom: false, recordTypeInfos: [], quickActions: [],
  fields: [
    { name: 'Name', label: 'Nom du compte', custom: false, type: 'string', picklistValues: [] },
    { name: 'Type', label: 'Type du compte', custom: false, type: 'picklist', picklistValues: [] },
    { name: 'Phone', label: 'N° de téléphone du compte', custom: false, type: 'phone', picklistValues: [] },
    { name: 'OwnerId', label: 'ID du propriétaire', custom: false, type: 'reference', picklistValues: [] },
  ],
};
const accountEn = {
  ...accountFr, label: 'Account', labelPlural: 'Accounts',
  fields: [
    { name: 'Name', label: 'Account Name', custom: false, type: 'string', picklistValues: [] },
    { name: 'Type', label: 'Account Type', custom: false, type: 'picklist', picklistValues: [] },
    { name: 'Phone', label: 'Account Phone', custom: false, type: 'phone', picklistValues: [] },
    { name: 'OwnerId', label: 'Owner ID', custom: false, type: 'reference', picklistValues: [] },
  ],
};
const orgFr = { userLanguage: 'fr', defaultLanguage: 'en_US', customLabels: [], labelTranslations: [], objects: [], masterDescribes: { Account: accountEn } };
const orgEn = { userLanguage: 'en_US', defaultLanguage: 'en_US', customLabels: [], labelTranslations: [], objects: [] };
// Real composed path of a highlights panel label (see sandboxSweep SB-03).
const hlHints = (label) => ({
  tags: ['p', 'div', 'records-highlights-details-item', 'slot', 'div', 'records-highlights2', 'records-lwc-highlights-panel'],
  fieldPart: 'label', highlightsLabel: label,
});
const record = { object: 'Account', id: '001000000000001AAA' };

test('#89: compact layout labels by field, once each, empty items skipped', () => {
  assert.deepEqual(compactLayoutLabels(COMPACT_FR), { Name: ['Nom du compte'], Type: ['Type'], Phone: ['Téléphone'], OwnerId: ['Propriétaire du compte'] });
  assert.deepEqual(compactLayoutLabels(null), {});
  assert.deepEqual(compactLayoutLabels({ compactLayouts: [{ fieldItems: [{ label: 'X' }] }] }), {});
});

test('#89: withLayoutLabels copies the describe and adds the shown labels', () => {
  const d = withLayoutLabels(accountFr, compactLayoutLabels(COMPACT_FR));
  assert.notEqual(d, accountFr);
  assert.equal(accountFr.fields.find((f) => f.name === 'Phone').layoutLabels, undefined);
  assert.deepEqual(displayLabels(d, d.fields.find((f) => f.name === 'Phone')), ['N° de téléphone du compte', 'Téléphone']);
  assert.equal(withLayoutLabels(accountFr, null), accountFr);
});

test('#89: French highlights panel labels give the field card, as in English', () => {
  const d = withLayoutLabels(accountFr, compactLayoutLabels(COMPACT_FR));
  const english = { 'Account Type': 'Type', Phone: 'Phone', 'Account Owner': 'OwnerId' };
  const french = { Type: 'Type', Téléphone: 'Phone', 'Propriétaire du compte': 'OwnerId' };
  for (const [text, field] of Object.entries(english)) {
    const out = locate({ text, org: orgEn, describes: [accountEn], hints: hlHints(text), record });
    assert.equal(out.results[0].key, `field:Account.${field}`, text);
    assert.equal(out.results[0].confidence, 'confirmed', text);
  }
  for (const [text, field] of Object.entries(french)) {
    const out = locate({ text, org: orgFr, describes: [d], hints: hlHints(text), record });
    const top = out.results[0];
    assert.equal(top.key, `field:Account.${field}`, text);
    assert.equal(top.confidence, 'confirmed', text);
    assert.equal(top.source, SOURCE.RENAME_TABS, text);
    // Rename Tabs and Labels Step 2 lists the field by its master (English) label.
    // Owner's row is "Account Owner"; no row is named by its API label, "Owner ID" (issue #109).
    const rowName = field === 'OwnerId' ? 'Account Owner' : accountEn.fields.find((f) => f.name === field).label;
    assert.match(top.steps.at(-1), new RegExp(`find "${rowName}"`), text);
  }
  // Without the compact layout labels, "Propriétaire du compte" matches no field (the bug).
  const before = locate({ text: 'Propriétaire du compte', org: orgFr, describes: [accountFr], hints: hlHints('Propriétaire du compte'), record });
  assert.ok(!before.results.some((r) => r.key === 'field:Account.OwnerId'));
});

test('#89: loadCompactLayoutLabels reads one object, caches it, and gives null on failure', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    calls.push(u);
    if (/Broken/.test(u)) return { ok: false, status: 500, text: async () => '[]', json: async () => [] };
    return { ok: true, status: 200, json: async () => COMPACT_FR };
  };
  try {
    const session = { host: 'hl89.my.salesforce.com', sid: 's' };
    const a = await loadCompactLayoutLabels(session, 'Account', { language: 'fr' });
    assert.deepEqual(a.OwnerId, ['Propriétaire du compte']);
    assert.match(calls[0], /\/sobjects\/Account\/describe\/compactLayouts$/);
    await loadCompactLayoutLabels(session, 'Account', { language: 'fr' });
    assert.equal(calls.length, 1);
    await loadCompactLayoutLabels(session, 'Account', { language: 'en_US' });
    assert.equal(calls.length, 2);
    assert.equal(await loadCompactLayoutLabels(session, 'Broken__c', { language: 'fr' }), null);
    assert.equal(await loadCompactLayoutLabels(session, 'Bad/Name'), null);
    assert.equal(calls.length, 3);
  } finally {
    globalThis.fetch = realFetch;
  }
});
