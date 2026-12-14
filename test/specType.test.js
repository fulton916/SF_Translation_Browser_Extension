// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Product specification type names (issue #27). Page addresses as seen live on Setup → Product Specification Type in
// a Health Cloud org (Dec 2026), with made-up type names and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, isSpecTypeSetupPage, SOURCE } from '../src/locator.js';
import { groupSpecTypes, loadSpecTypes } from '../src/sfApi.js';
import { ITEM_TYPE, ITEM_TYPES, summarize, specTypeItems } from '../src/report.js';
import { itemScope } from '../src/accessScope.js';

const st = (Id, DeveloperName, MasterLabel, translations = [], extra = {}) => ({ Id, DeveloperName, MasterLabel, NamespacePrefix: null, translations, ...extra });
const specTypes = [
  st('7zi000000000001AAA', 'Example_Care_Service', 'Example Care Service', [{ Language: 'fr', Value: 'Service de soins exemple' }]),
  st('7zi000000000002AAA', 'Example_Care_Kit', 'Example Care Kit'),
];
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [],
  tabs: [],
  apps: [],
  validationRules: [],
  customLabels: [{ Id: '101000000000001', Name: 'Example_Care', MasterLabel: 'Example_Care', NamespacePrefix: null, Value: 'Example Care Kit', Language: 'en_US' }],
  specTypes,
};
// The Lightning Setup page and its classic list frame (key prefix 7zi).
const setupUrls = ['https://example.my.salesforce-setup.com/lightning/setup/ProductSpecificationType/home', 'https://example.my.salesforce-setup.com/7zi?retURL=%2Fsetup%2Fhome&isdtp=p1'];
const recordUrls = ['https://example.lightning.force.com/lightning/r/Product2/01t000000000001AAA/view'];
const run = (text, pageUrls = setupUrls, extra = {}) => locate({ text, org: { ...org, ...extra }, hints: { tags: ['td', 'tr', 'table'] }, pageUrls }).results;

test('#27: Setup → Product Specification Type pages are known by their address', () => {
  assert.ok(isSpecTypeSetupPage([setupUrls[0]]));
  assert.ok(isSpecTypeSetupPage([setupUrls[1]]));
  assert.ok(isSpecTypeSetupPage(['https://example.my.salesforce-setup.com/7zi000000000001/e']));
  // The record type link page (12N) and other Setup pages are not.
  assert.ok(!isSpecTypeSetupPage(['https://example.my.salesforce-setup.com/lightning/setup/ProductSpecificationRecType/home']));
  assert.ok(!isSpecTypeSetupPage(['https://example.my.salesforce-setup.com/12N?isdtp=p1']));
  assert.ok(!isSpecTypeSetupPage(['https://example.my.salesforce-setup.com/7zix']));
  assert.ok(!isSpecTypeSetupPage(recordUrls));
  assert.ok(!isSpecTypeSetupPage([null, 'not a url']));
});

test('#27: on its Setup page a type name is its Product Specification Type row, with no Salesforce text card', () => {
  const r = run('Example Care Service');
  assert.equal(r[0].key, 'spectype:7zi000000000001AAA');
  assert.equal(r[0].confidence, 'confirmed');
  assert.equal(r[0].source, SOURCE.WORKBENCH);
  assert.equal(r[0].goto.component, 'ProductSpecificationType');
  assert.equal(r[0].goto.componentLabel, 'Product Specification Type');
  assert.deepEqual(r[0].goto.rows, ['Example Care Service', 'Example_Care_Service']);
  assert.ok(r[0].steps.includes('Setup Component: Product Specification Type'));
  assert.ok(r[0].notes.some((n) => /Translated into: French/.test(n)));
  assert.ok(!r.some((x) => x.key === 'setup:builtin'));
  // A custom label with the same words: Setup pages show no custom labels.
  const kit = run('Example Care Kit');
  assert.equal(kit[0].key, 'spectype:7zi000000000002AAA');
  assert.ok(kit[0].notes.includes('No translations yet.'));
  // Other Setup text there is still Salesforce's.
  assert.ok(run('Create New View').some((x) => x.key === 'setup:builtin'));
});

test('#27: French: a translation names its row; on Setup the name as typed with a translation says the page does not use it', () => {
  // Elsewhere a French user who points at the French translation: the same words as that row.
  const fr = run('Service de soins exemple', recordUrls, { userLanguage: 'fr' })[0];
  assert.equal(fr.key, 'spectype:7zi000000000001AAA');
  assert.equal(fr.confidence, 'exact');
  assert.ok(fr.notes.some((n) => /^The text is this row's French translation/.test(n)));
  // Setup shows names as typed: a translation there is a coincidence, and Setup's own card stays.
  const onSetup = run('Service de soins exemple', setupUrls, { userLanguage: 'fr' });
  assert.ok(onSetup.some((x) => x.key === 'setup:builtin'));
  assert.ok(!onSetup.some((x) => x.key.startsWith('spectype:') && x.confidence !== 'partial'));
  // A German user and a French translation: a coincidence too, also when German is not the org default.
  assert.equal(run('Service de soins exemple', recordUrls, { userLanguage: 'de' }).find((x) => x.key.startsWith('spectype:')).confidence, 'partial');
  // Checked live: Setup showed a French user the name as typed.
  const typed = run('Example Care Service', setupUrls, { userLanguage: 'fr' })[0];
  assert.match(typed.notes[0], /not its French translation "Service de soins exemple"/);
  assert.ok(!run('Example Care Kit', setupUrls, { userLanguage: 'fr' })[0].notes.some((n) => /not its French/.test(n)));
  // An English user who points at the French translation: a coincidence (partial, and hidden under Setup's own card).
  const en = run('Service de soins exemple', recordUrls).find((x) => x.key.startsWith('spectype:'));
  assert.equal(en.confidence, 'partial');
  assert.ok(!run('Service de soins exemple').some((x) => x.key.startsWith('spectype:')));
});

test('#27: elsewhere a type name is the same words, not confirmed; types not read add nothing', () => {
  const r = run('Example Care Service', recordUrls).find((x) => x.key === 'spectype:7zi000000000001AAA');
  assert.equal(r.confidence, 'exact');
  assert.equal(r.notes[0], "Same words as this product specification type's name.");
  assert.ok(!r.notes.some((n) => /This Setup page/.test(n)));
  assert.ok(!run('Example Care Service', recordUrls, { specTypes: null }).some((x) => x.key.startsWith('spectype:')));
  assert.ok(!run('Something else').some((x) => x.key.startsWith('spectype:')));
});

test('#27: groupSpecTypes and loadSpecTypes; an org without Product Catalog Management has none', async () => {
  const g = groupSpecTypes([{ Id: 'S1', MasterLabel: 'A' }], [{ ParentId: 'S1', Language: 'fr', Value: 'Af' }, { ParentId: 'S9', Language: 'fr', Value: 'X' }]);
  assert.deepEqual(g, [{ Id: 'S1', MasterLabel: 'A', translations: [{ Language: 'fr', Value: 'Af' }] }]);
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const records = url.includes('FROM ProductSpecificationTypeLocalization')
      ? [{ ParentId: 'S1', Language: 'fr', Value: 'Af' }]
      : [{ Id: 'S1', DeveloperName: 'A', MasterLabel: 'A', NamespacePrefix: null }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadSpecTypes({ host: 'st.my.salesforce.com', sid: 's' });
  assert.equal(loaded[0].translations[0].Value, 'Af');
  assert.equal(urls.length, 2);
  // Kept 5 minutes: no second read.
  await loadSpecTypes({ host: 'st.my.salesforce.com', sid: 's' });
  assert.equal(urls.length, 2);
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"sObject type \'ProductSpecificationType\' is not supported.","errorCode":"INVALID_TYPE"}]' });
  assert.deepEqual(await loadSpecTypes({ host: 'st-none.my.salesforce.com', sid: 's' }), []);
  // Types read, translations refused: an error, not every name untranslated.
  globalThis.fetch = async (u) => decodeURIComponent(u).includes('Localization')
    ? { ok: false, status: 400, text: async () => '[{"message":"sObject type \'ProductSpecificationTypeLocalization\' is not supported.","errorCode":"INVALID_TYPE"}]' }
    : { ok: true, json: async () => ({ done: true, records: [{ Id: 'S1', DeveloperName: 'A', MasterLabel: 'A' }] }) };
  await assert.rejects(loadSpecTypes({ host: 'st-nolocal.my.salesforce.com', sid: 's' }));
});

test('#27: the report lists each type name per language, translated or missing; package types are left out', () => {
  const rows = [...specTypes, st('7zi000000000009AAA', 'Pkg_Type', 'Package Type', [], { NamespacePrefix: 'acme' })];
  const fr = specTypeItems(rows, 'fr');
  assert.deepEqual(fr.map((i) => i.name).sort(), ['Example_Care_Kit', 'Example_Care_Service']);
  const care = fr.find((i) => i.name === 'Example_Care_Service');
  assert.deepEqual(
    { type: care.type, master: care.master, translated: care.translated, translation: care.translation, objectLabel: care.objectLabel },
    { type: ITEM_TYPE.SPEC_TYPE, master: 'Example Care Service', translated: true, translation: 'Service de soins exemple', objectLabel: 'Product Catalog Management' }
  );
  assert.equal(care.goto.component, 'ProductSpecificationType');
  assert.deepEqual(care.goto.rows, ['Example Care Service', 'Example_Care_Service']);
  assert.equal(fr.find((i) => i.name === 'Example_Care_Kit').translated, false);
  const de = specTypeItems(rows, 'de');
  assert.ok(de.every((i) => !i.translated));
  const s = summarize([{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }], [...fr, ...de]);
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.SPEC_TYPE));
  assert.equal(s.languages[0].byType[ITEM_TYPE.SPEC_TYPE], 1);
  assert.equal(s.languages[1].byType[ITEM_TYPE.SPEC_TYPE], 2);
  assert.deepEqual(specTypeItems(null, 'fr'), []);
  // Access does not decide a type name row: it is kept, with the reason.
  const scope = itemScope(care, {}, {});
  assert.deepEqual([scope.keep, scope.scoped], [true, false]);
});
