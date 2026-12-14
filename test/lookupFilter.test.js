// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Lookup filter messages (issue #17). XML shapes as read in the dev org (Dec 2026: a required filter on
// SFTL_Widget__c.SFTL_Account__c), with made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, SOURCE } from '../src/locator.js';
import { parseLookupFilters, parseLookupFilterTranslations, loadLookupFilters, workbenchEntry } from '../src/sfApi.js';
import { workbenchTarget } from '../src/workbenchEdit.js';
import { ITEM_TYPE, ITEM_TYPES, parseObjectTranslation, objectItems } from '../src/report.js';
import { workbenchSaveTarget } from '../src/reportSave.js';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { itemScope } from '../src/accessScope.js';

const ERR = 'Pick a supplier that is not blocked.';
const INFO = 'Only suppliers that are not blocked are listed.';
const ERR_FR = 'Choisissez un fournisseur non bloqué.';

// readMetadata CustomField: one record per field, the filter inside it.
const FIELD_XML = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope><soapenv:Body><readMetadataResponse><result>
<records xsi:type="CustomField"><fullName>Demo_Gadget__c.Demo_Supplier__c</fullName><deleteConstraint>SetNull</deleteConstraint><label>Supplier</label>
<lookupFilter><active>true</active><errorMessage>${ERR}</errorMessage><filterItems><field>Account.Name</field><operation>notEqual</operation><value>Blocked</value></filterItems><infoMessage>${INFO}</infoMessage><isOptional>false</isOptional></lookupFilter>
<referenceTo>Account</referenceTo><type>Lookup</type></records>
<records xsi:type="CustomField"><fullName>Demo_Gadget__c.Demo_Owner__c</fullName><label>Owner</label><referenceTo>User</referenceTo><type>Lookup</type></records>
<records xsi:type="CustomField"><fullName>Demo_Gadget__c.Demo_Old__c</fullName><lookupFilter><active>false</active><errorMessage>Old message &amp; more.</errorMessage><isOptional>true</isOptional></lookupFilter><type>Lookup</type></records>
</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;

// readMetadata CustomObjectTranslation: translated, and untranslated (the master text as a comment).
const COT = (err, info) => `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-fr</fullName>
<fields><label>Fournisseur</label><lookupFilter><errorMessage>${err}</errorMessage><informationalMessage>${info}</informationalMessage></lookupFilter><name>Demo_Supplier__c</name><relationshipLabel>Gadgets</relationshipLabel></fields>
<fields><label><!-- Color --></label><name>Demo_Color__c</name></fields></records>`;
const COT_FR = COT(ERR_FR, `<!-- ${INFO} -->`);
const COT_EN = COT(`<!-- ${ERR} -->`, `<!-- ${INFO} -->`);

test('parseLookupFilters: the master messages of each filtered field; a field without a filter is left out', () => {
  assert.deepEqual(parseLookupFilters(FIELD_XML), [
    { object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', active: true, errorMessage: ERR, infoMessage: INFO },
    { object: 'Demo_Gadget__c', field: 'Demo_Old__c', active: false, errorMessage: 'Old message & more.', infoMessage: null },
  ]);
});

test('parseLookupFilterTranslations: translated texts only, untranslated (a comment) is null', () => {
  assert.deepEqual(parseLookupFilterTranslations(COT_FR), [{ field: 'Demo_Supplier__c', errorMessage: ERR_FR, infoMessage: null }]);
  assert.deepEqual(parseLookupFilterTranslations(COT_EN), []);
});

test('loadLookupFilters: one readMetadata call per 10 fields, cached per field', async () => {
  const bodies = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    bodies.push(o.body);
    return { ok: true, status: 200, text: async () => FIELD_XML };
  };
  try {
    const session = { host: 'lf-test.my.salesforce.com', sid: 'x' };
    const names = Array.from({ length: 11 }, (_, i) => `Demo_Gadget__c.Demo_F${i}__c`).concat('Demo_Gadget__c.Demo_Supplier__c');
    const got = await loadLookupFilters(session, names);
    assert.equal(bodies.length, 2);
    assert.equal((bodies[0].match(/<s:fullNames>/g) || []).length, 10);
    assert.deepEqual(got.map((f) => f.field), ['Demo_Supplier__c']);
    await loadLookupFilters(session, ['Demo_Gadget__c.Demo_Supplier__c']);
    assert.equal(bodies.length, 2, 'served from the cache');
    assert.deepEqual(await loadLookupFilters(session, ['bad name', "Demo_Gadget__c.X'"]), []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

const gadget = {
  name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', custom: true, quickActions: [], recordTypeInfos: [],
  fields: [{ name: 'Demo_Supplier__c', label: 'Supplier', custom: true, type: 'reference', lookupFilter: true, picklistValues: [] }],
};
const filters = [{ object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', active: true, errorMessage: ERR, infoMessage: INFO, fieldLabel: 'Supplier' }];
const org = (extra = {}) => ({
  userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], tabs: [], apps: [], validationRules: [], customLabels: [],
  objects: [{ name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', custom: true }],
  lookupFilters: filters,
  ...extra,
});
const onError = { selectionNames: ['sfdc:RecordField.Demo_Gadget__c.Demo_Supplier__c'], fieldPart: 'error' };

test('the error under a lookup field is its lookup filter error message (confirmed), with its Workbench row', () => {
  const rs = locate({ text: ERR, org: org(), describes: [gadget], hints: onError }).results;
  const r = rs[0];
  assert.equal(r.key, 'lf:Demo_Gadget__c.Demo_Supplier__c.error');
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.title, 'Lookup filter error message: Gadget.Supplier');
  assert.match(r.notes[0], /pointed at the error message shown under the field Supplier/);
  assert.deepEqual(
    [r.goto.component, r.goto.componentLabel, r.goto.object, r.goto.aspect, r.goto.rows],
    ['NamedFilter', 'Lookup Filter', 'Demo_Gadget__c', 'errormessage', [ERR, 'Demo_Supplier']]
  );
  assert.ok(r.steps.includes('Setup Component: Lookup Filter') && r.steps.includes('Aspect: Error Message'));
  assert.deepEqual(workbenchTarget(r), { kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'errorMessage' });
});

test('a custom label with the same words drops below the lookup filter card', () => {
  const label = { Id: '101000000000009', Name: 'Supplier_Blocked', MasterLabel: 'Supplier_Blocked', NamespacePrefix: null, Value: ERR, Language: 'en_US' };
  const rs = locate({ text: ERR, org: org({ customLabels: [label] }), describes: [gadget], hints: onError }).results;
  assert.equal(rs[0].key, 'lf:Demo_Gadget__c.Demo_Supplier__c.error');
  const l = rs.find((r) => r.key.startsWith('label:'));
  assert.equal(l.confidence, 'exact');
  assert.match(l.notes[0], /lookup filter message/);
});

test('the informational message is found anywhere on the page (Aspect Informational Message)', () => {
  const r = locate({ text: INFO, org: org(), describes: [gadget], hints: {} }).results.find((x) => x.key.startsWith('lf:'));
  assert.equal(r.key, 'lf:Demo_Gadget__c.Demo_Supplier__c.info');
  assert.equal(r.confidence, 'exact');
  assert.equal(r.goto.aspect, 'infomessage');
  assert.deepEqual(workbenchTarget(r), { kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'informationalMessage' });
});

test('viewing French: the translated error finds the card by its translation, and the error hint confirms it', () => {
  const fr = org({ userLanguage: 'fr', lookupFilterTranslations: [{ object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', errorMessage: ERR_FR, infoMessage: null }] });
  const rs = locate({ text: ERR_FR, org: fr, describes: [{ ...gadget, fields: [{ ...gadget.fields[0], label: 'Fournisseur' }] }], hints: onError }).results;
  const r = rs[0];
  assert.equal(r.key, 'lf:Demo_Gadget__c.Demo_Supplier__c.error');
  assert.equal(r.confidence, 'confirmed');
  assert.ok(r.notes.some((n) => n === `Matched the French translation: "${ERR_FR}".`));
  assert.deepEqual(r.goto.rows, [ERR, 'Demo_Supplier'], 'the Workbench row is found by the master text');
  assert.ok(r.steps.includes('Language: French (the language you are viewing now)'));
});

test('an inactive filter says its message does not show now; no filters, no card', () => {
  const r = locate({ text: ERR, org: org({ lookupFilters: [{ ...filters[0], active: false }] }), describes: [gadget], hints: {} }).results[0];
  assert.ok(r.notes.includes('This filter is not active, so its message does not show now.'));
  assert.equal(locate({ text: ERR, org: org({ lookupFilters: null }), describes: [gadget], hints: onError }).results.filter((x) => x.key.startsWith('lf:')).length, 0);
});

test('workbenchEntry lookupFilter: the entry sent and the value read back', () => {
  const e = workbenchEntry({ kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'errorMessage' }, 'fr', 'Choisissez <un> fournisseur');
  assert.equal(e.type, 'CustomObjectTranslation');
  assert.equal(e.fullName, 'Demo_Gadget__c-fr');
  assert.equal(e.xml, '<s:fields><s:lookupFilter><s:errorMessage>Choisissez &lt;un&gt; fournisseur</s:errorMessage></s:lookupFilter><s:name>Demo_Supplier__c</s:name></s:fields>');
  assert.equal(e.read(COT_FR), ERR_FR);
  const info = workbenchEntry({ kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'informationalMessage' }, 'fr', 'x');
  assert.equal(info.read(COT_FR), null, 'untranslated');
  assert.equal(info.read('<fields><label>A</label><name>Demo_Supplier__c</name></fields>'), undefined, 'not in the record');
  assert.throws(() => workbenchEntry({ kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'label' }, 'fr', 'x'), /lookup filter/);
  assert.deepEqual(workbenchLimit({ kind: 'lookupFilter' }), { max: 255, message: 'Lookup filter message translations hold at most 255 characters.' });
});

test('report: one row per message and language, translated or not, each with its Workbench row and Save target', () => {
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.LOOKUP_FILTER));
  const items = objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: parseObjectTranslation(COT_FR), master: parseObjectTranslation(COT_EN) })
    .filter((i) => i.type === ITEM_TYPE.LOOKUP_FILTER);
  assert.deepEqual(
    items.map((i) => [i.name, i.master, i.translated, i.translation, i.goto.aspect, i.goto.rows]),
    [
      ['Demo_Gadget__c.Demo_Supplier__c: Error message', ERR, true, ERR_FR, 'errormessage', [ERR, 'Demo_Supplier']],
      ['Demo_Gadget__c.Demo_Supplier__c: Informational message', INFO, false, null, 'infomessage', [INFO, 'Demo_Supplier']],
    ]
  );
  assert.equal(items[0].goto.component, 'NamedFilter');
  assert.deepEqual(items.map(workbenchSaveTarget), [
    { kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'errorMessage' },
    { kind: 'lookupFilter', object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', tag: 'informationalMessage' },
  ]);
  // The field's own label is still read from the field, not from inside the filter.
  assert.equal(parseObjectTranslation(COT_FR).fields[0].label.translation, 'Fournisseur');
});

test('report: a filter shows on records being created or edited, like a validation message', () => {
  const row = { type: ITEM_TYPE.LOOKUP_FILTER, object: 'Demo_Gadget__c', name: 'Demo_Gadget__c.Demo_Supplier__c: Error message' };
  const scope = { objects: new Set(['Demo_Gadget__c']) };
  const access = (p) => ({ objects: new Map([['Demo_Gadget__c', { read: true, create: false, edit: false, viewAllFields: false, ...p }]]) });
  assert.equal(itemScope(row, access({}), scope).keep, false);
  assert.equal(itemScope(row, access({ edit: true }), scope).keep, true);
});

test('viewing French: a confirmed lookup filter error does not also list the field validation rules', () => {
  const vr = { Id: '03d000000000001AAA', ValidationName: 'Demo_Supplier_Check', ErrorMessage: 'Supplier is wrong.', ErrorDisplayField: 'Demo_Supplier__c', EntityDefinition: { QualifiedApiName: 'Demo_Gadget__c' } };
  const label = { Id: '101000000000009', Name: 'Supplier_Blocked', MasterLabel: 'Supplier_Blocked', NamespacePrefix: null, Value: ERR, Language: 'en_US', };
  const fr = org({
    userLanguage: 'fr', validationRules: [vr], customLabels: [label],
    labelTranslations: [{ Id: '1x', ExternalStringId: '101000000000009', Language: 'fr', Value: ERR_FR }],
    lookupFilterTranslations: [{ object: 'Demo_Gadget__c', field: 'Demo_Supplier__c', errorMessage: ERR_FR, infoMessage: null }],
  });
  const rs = locate({ text: ERR_FR, org: fr, describes: [gadget], hints: onError }).results;
  assert.equal(rs[0].key, 'lf:Demo_Gadget__c.Demo_Supplier__c.error');
  assert.equal(rs.filter((r) => r.key.startsWith('vr:')).length, 0);
  const l = rs.find((r) => r.key.startsWith('label:'));
  if (l) assert.ok(l.notes.some((n) => /lookup filter message/.test(n)));
});

test('report: a lookup filter that is turned off gives no rows', () => {
  const items = objectItems({
    object: 'Demo_Gadget__c', language: 'fr', translation: parseObjectTranslation(COT_FR), master: parseObjectTranslation(COT_EN),
    inactiveFilters: new Set(['Demo_Gadget__c.Demo_Supplier__c']),
  });
  assert.equal(items.filter((i) => i.type === ITEM_TYPE.LOOKUP_FILTER).length, 0);
  assert.ok(items.some((i) => i.type === ITEM_TYPE.FIELD_LABEL), 'the field label row stays');
});

test('report: a language with only the informational message translated still lists its untranslated error message', () => {
  // As read in the dev org (German): the untranslated message is left out of the file, not kept as a comment.
  const de = `<records><fullName>Demo_Gadget__c-de</fullName><fields><label><!-- Supplier --></label><lookupFilter><informationalMessage>Nur freie Lieferanten.</informationalMessage></lookupFilter><name>Demo_Supplier__c</name></fields></records>`;
  const items = objectItems({ object: 'Demo_Gadget__c', language: 'de', translation: parseObjectTranslation(de), master: parseObjectTranslation(COT_EN) })
    .filter((i) => i.type === ITEM_TYPE.LOOKUP_FILTER);
  assert.deepEqual(items.map((i) => [i.name, i.master, i.translated]), [
    ['Demo_Gadget__c.Demo_Supplier__c: Error message', ERR, false],
    ['Demo_Gadget__c.Demo_Supplier__c: Informational message', INFO, true],
  ]);
});
