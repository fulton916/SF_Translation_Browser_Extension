// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Identity verification field labels (issue #26). Element paths as seen live in a Health Cloud org (screen flow with
// industries_common:identityVerification, Dec 2026), with made-up field names and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, detectAreas, pageLinkText, SOURCE } from '../src/locator.js';
import { groupVerificationFields, loadVerificationFields } from '../src/sfApi.js';
import { ITEM_TYPE, ITEM_TYPES, summarize, verificationItems } from '../src/report.js';
import { itemScope } from '../src/accessScope.js';

const fld = (Id, DeveloperName, MasterLabel, CustomFieldLabel, FieldType, translations = [], extra = {}) => ({
  Id, DeveloperName, MasterLabel, CustomFieldLabel, FieldType, FieldName: 'X', IsActive: true, NamespacePrefix: null,
  step: 'Example Search', object: 'Account', process: 'Example Verification', translations, ...extra,
});
const fields = [
  fld('17b000000000001AAA', 'Example_Zip', 'Zip Code', 'Example Postal Code', 'optionalVerifier', [{ Language: 'fr', Value: 'Code postal exemple' }]),
  fld('17b000000000002AAA', 'Example_Phone', 'Example Phone', null, 'optionalVerifier'),
  fld('17b000000000003AAA', 'Example_Phone_Result', 'Example Phone', null, 'resultField'),
  fld('17b000000000004AAA', 'Example_DOB', 'Birth Date', 'Example Date of Birth', 'resultField', [{ Language: 'fr', Value: 'Date de naissance exemple' }]),
  fld('17b000000000005AAA', 'Example_Old', 'Old Field', 'Example Old Label', 'requiredVerifier', [], { IsActive: false }),
];
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }],
  tabs: [],
  apps: [],
  validationRules: [],
  customLabels: [{ Id: '101000000000001', Name: 'Example_Postal', MasterLabel: 'Example_Postal', NamespacePrefix: null, Value: 'Example Postal Code', Language: 'en_US' }],
  verificationFields: fields,
};

// Verify screen: the label is lightning-formatted-text < span < legend; the record's value is the same under a p.
const flowTags = ['div', 'flowruntime-lwc-field', 'div', 'flowruntime-screen-field', 'flowruntime-flow'];
const verifierTail = ['div', 'div', 'fieldset', 'industries_common-identity-verifier', 'li', 'ul', 'industries_common-identity-verification', ...flowTags];
const verifyLabel = { tags: ['lightning-formatted-text', 'span', 'legend', ...verifierTail] };
const verifyValue = { tags: ['lightning-formatted-text', 'p', 'legend', ...verifierTail] };
// Search results: "Date of Birth:" is a span in a datatable cell of the search component.
const searchLabel = { tags: ['span', 'div', 'div', 'industries_common-multi-line-object-view', 'div', 'lightning-primitive-custom-cell', 'div', 'lightning-primitive-cell-factory', 'th', 'tr', 'tbody', 'table', 'div', 'lightning-datatable', 'industries_common-identity-search', ...flowTags] };
const run = (text, hints = verifyLabel, extra = {}) => locate({ text, org: { ...org, ...extra }, hints }).results;

test('#26: a verify row label and a search result label are identity verification text; the value under a label is not', () => {
  assert.ok(detectAreas(verifyLabel).has('identityVerification'));
  assert.ok(detectAreas(searchLabel).has('identityVerification'));
  assert.ok(!detectAreas(verifyValue).has('identityVerification'));
  // The value is the record's data: its own card, no "Flow screen text" card.
  const v = run('94105', verifyValue);
  assert.equal(v[0].key, 'idv:value');
  assert.equal(v[0].source, SOURCE.NOT_TRANSLATABLE);
  assert.ok(!v.some((x) => x.key === 'area:flow'));
  assert.ok(!detectAreas({ tags: ['span', 'div', 'article'] }).has('identityVerification'));
});

test('#26: a Custom Field Label is its Workbench row, first, above a custom label with the same text', () => {
  const r = run('Example Postal Code');
  assert.equal(r[0].key, 'idv:17b000000000001AAA');
  assert.equal(r[0].confidence, 'confirmed');
  assert.equal(r[0].source, SOURCE.WORKBENCH);
  assert.equal(r[0].goto.component, 'IdentityVerificationProcFld');
  assert.equal(r[0].goto.componentLabel, 'Identity Verification Process Custom Field Label');
  assert.deepEqual(r[0].goto.rows, ['Example Postal Code']);
  assert.ok(r[0].steps.includes('Setup Component: Identity Verification Process Custom Field Label'));
  assert.match(r[0].subtitle, /An optional verifier in the identity verification process "Example Verification", search "Example Search"/);
  assert.ok(r[0].notes.some((n) => /Translated into: French/.test(n)));
  // The custom label with the same words is demoted, and hidden under the confirmed card.
  assert.ok(!r.some((x) => x.source === SOURCE.CUSTOM_LABEL));
  assert.ok(run('Example Postal Code', { tags: ['span', 'div'] }).some((x) => x.source === SOURCE.CUSTOM_LABEL));
  // A search result's label ends with a colon on the page.
  const dob = run('Example Date of Birth:', searchLabel)[0];
  assert.equal(dob.key, 'idv:17b000000000004AAA');
  assert.match(dob.subtitle, /^A search result field/);
});

test('#26: French: the translation shown on the page names its row', () => {
  const fr = run('Code postal exemple', verifyLabel, { userLanguage: 'fr' })[0];
  assert.equal(fr.key, 'idv:17b000000000001AAA');
  assert.match(fr.notes[0], /^The text is this row's French translation/);
  const dob = run('Date de naissance exemple:', searchLabel, { userLanguage: 'fr' })[0];
  assert.equal(dob.key, 'idv:17b000000000004AAA');
});

test('#26: a field without a Custom Field Label shows its name: admin work, no Workbench row; verify screen and search list keep to their own fields', () => {
  const r = run('Example Phone');
  // Only the verifier: the result field with the same name shows in the search results, not here.
  assert.deepEqual(r.filter((x) => x.key.startsWith('idv:')).map((x) => x.key), ['idv:17b000000000002AAA']);
  assert.equal(r[0].source, SOURCE.NOT_TRANSLATABLE);
  assert.equal(r[0].goto, undefined);
  assert.equal(pageLinkText(r[0]), 'Open Identity Verification Process Fields');
  assert.ok(r[0].steps.some((s) => /set its Custom Field Label/.test(s)));
  const s = run('Example Phone:', searchLabel);
  assert.deepEqual(s.filter((x) => x.key.startsWith('idv:')).map((x) => x.key), ['idv:17b000000000003AAA']);
  // A verifier's label is not looked for in the search list.
  assert.ok(!run('Example Postal Code', searchLabel).some((x) => x.key.startsWith('idv:')));
});

test('#26: an inactive field says so; text that is no field label keeps the usual search', () => {
  assert.ok(run('Example Old Label')[0].notes.includes('This verification field is inactive.'));
  assert.ok(!run('Required Verification Information').some((x) => x.key.startsWith('idv:')));
  // The component sits in a screen flow: a heading there is flow text, a field label is not.
  assert.ok(run('Required Verification Information').some((x) => x.key === 'area:flow'));
  assert.ok(!run('Example Postal Code').some((x) => x.key === 'area:flow'));
  assert.ok(!run('Example Postal Code', verifyLabel, { verificationFields: null }).some((x) => x.key.startsWith('idv:')));
  // Outside a verification screen the same text is not a verification field.
  assert.ok(!run('Example Postal Code', { tags: ['span', 'div'] }).some((x) => x.key.startsWith('idv:')));
});

test('#26: groupVerificationFields and loadVerificationFields; an org without the feature has none', async () => {
  const g = groupVerificationFields(
    [{ attributes: { type: 'IdentityVerificationProcFld' }, Id: 'F1', MasterLabel: 'A', CustomFieldLabel: 'Ac', IdentityVerificationProcDtl: { MasterLabel: 'S', ObjectName: 'Account', IdentityVerificationProcDef: { MasterLabel: 'P' } } }],
    [{ ParentId: 'F1', Language: 'fr', Value: 'Af' }, { ParentId: 'F9', Language: 'fr', Value: 'X' }]
  );
  assert.deepEqual(g, [{ Id: 'F1', MasterLabel: 'A', CustomFieldLabel: 'Ac', step: 'S', object: 'Account', process: 'P', translations: [{ Language: 'fr', Value: 'Af' }] }]);
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const records = url.includes('FROM IdentityVerificationProcFldLocalization')
      ? [{ ParentId: 'F1', Language: 'fr', Value: 'Af' }]
      : [{ Id: 'F1', DeveloperName: 'A', MasterLabel: 'A', CustomFieldLabel: 'Ac', FieldType: 'resultField', IsActive: true, NamespacePrefix: null, IdentityVerificationProcDtl: null }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadVerificationFields({ host: 'iv.my.salesforce.com', sid: 's' });
  assert.equal(loaded[0].translations[0].Value, 'Af');
  assert.equal(urls.length, 2);
  // No Custom Field Label anywhere: nothing to translate, the translations are not read.
  urls.length = 0;
  globalThis.fetch = async (u) => (urls.push(u), { ok: true, json: async () => ({ done: true, records: [{ Id: 'F1', MasterLabel: 'A', CustomFieldLabel: null }] }) });
  assert.equal((await loadVerificationFields({ host: 'iv-nolabels.my.salesforce.com', sid: 's' }))[0].translations.length, 0);
  assert.equal(urls.length, 1);
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"sObject type \'IdentityVerificationProcFld\' is not supported.","errorCode":"INVALID_TYPE"}]' });
  assert.deepEqual(await loadVerificationFields({ host: 'iv-none.my.salesforce.com', sid: 's' }), []);
  // Fields read, translations refused: an error, not every label untranslated.
  globalThis.fetch = async (u) => decodeURIComponent(u).includes('Localization')
    ? { ok: false, status: 400, text: async () => '[{"message":"sObject type \'IdentityVerificationProcFldLocalization\' is not supported.","errorCode":"INVALID_TYPE"}]' }
    : { ok: true, json: async () => ({ done: true, records: [{ Id: 'F1', MasterLabel: 'A', CustomFieldLabel: 'Ac' }] }) };
  await assert.rejects(loadVerificationFields({ host: 'iv-nolocal.my.salesforce.com', sid: 's' }));
});

test('#26: the report lists each Custom Field Label per language; no label, inactive and package fields are left out', () => {
  const rows = [...fields, fld('17b000000000009AAA', 'Pkg_Field', 'Pkg', 'Package Label', 'resultField', [], { NamespacePrefix: 'acme' })];
  const fr = verificationItems(rows, 'fr');
  assert.deepEqual(fr.map((i) => i.name).sort(), ['Example_DOB', 'Example_Zip']);
  const zip = fr.find((i) => i.name === 'Example_Zip');
  assert.deepEqual(
    { type: zip.type, master: zip.master, translated: zip.translated, translation: zip.translation, objectLabel: zip.objectLabel, object: zip.object },
    { type: ITEM_TYPE.VERIFICATION, master: 'Example Postal Code', translated: true, translation: 'Code postal exemple', objectLabel: 'Verification: Example Verification', object: null }
  );
  assert.equal(zip.goto.component, 'IdentityVerificationProcFld');
  assert.deepEqual(zip.goto.rows, ['Example Postal Code']);
  const de = verificationItems(rows, 'de');
  assert.ok(de.every((i) => !i.translated));
  const s = summarize([{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }], [...fr, ...de]);
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.VERIFICATION));
  assert.equal(s.languages[0].byType[ITEM_TYPE.VERIFICATION], 0);
  assert.equal(s.languages[1].byType[ITEM_TYPE.VERIFICATION], 2);
  // Access does not decide a verification label row: it is kept, with the reason.
  const scope = itemScope(zip, {}, {});
  assert.deepEqual([scope.keep, scope.scoped], [true, false]);
});
