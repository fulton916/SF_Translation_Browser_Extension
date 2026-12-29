// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Saving Rename Tabs and Labels names (issue #32): an object's name forms and a renamed standard field's, through
// upsertMetadata with the language's gender and article, from the panel and the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/noNamespace.js';
import { workbenchEntry, renameGrammar, saveWorkbenchTranslation, plainWorkbenchError, WORKBENCH_MESSAGES, RENAME_FIRST, SfError } from '../src/sfApi.js';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { workbenchTarget, renameKeyOf, loadWorkbenchEditor, saveWorkbenchEdit } from '../src/workbenchEdit.js';
import { saveTarget, renameSaveTarget } from '../src/reportSave.js';
import { ITEM_TYPE } from '../src/report.js';
import { SOURCE, locate } from '../src/locator.js';

const session = { host: 'demo.my.salesforce.com', sid: 'sid' };

// Shapes as the dev org returns them (Dec 2026): German lists each case, French has gender and startsWith.
const ASSET_DE =
  '<records xsi:type="CustomObjectTranslation"><fullName>Asset-de</fullName>' +
  '<caseValues><caseType>Nominative</caseType><plural>false</plural><value>Gerät</value></caseValues>' +
  '<caseValues><caseType>Nominative</caseType><plural>true</plural><value>Geräte</value></caseValues>' +
  '<caseValues><caseType>Genitive</caseType><plural>false</plural><value>Geräts</value></caseValues>' +
  '<fields><caseValues><caseType>Nominative</caseType><plural>false</plural><value>Feldname</value></caseValues><gender>Masculine</gender><name>serial_number</name></fields>' +
  '<gender>Neuter</gender></records>';
const ASSET_FR = (singular, plural = 'Appareils') =>
  '<records xsi:type="CustomObjectTranslation"><fullName>Asset-fr</fullName>' +
  `<caseValues><plural>false</plural><value>${singular}</value></caseValues>` +
  (plural == null ? '' : `<caseValues><plural>true</plural><value>${plural}</value></caseValues>`) +
  '<gender>Masculine</gender><startsWith>Vowel</startsWith></records>';
const ACCOUNT_DE = (nom) =>
  '<records xsi:type="CustomObjectTranslation"><fullName>Account-de</fullName>' +
  '<fields><label><!-- Account Name --></label><name>Name</name></fields>' +
  `<fields><caseValues><caseType>Genitive</caseType><plural>false</plural><value>Accountnummer</value></caseValues><caseValues><caseType>Nominative</caseType><plural>false</plural><value>${nom}</value></caseValues><gender>Feminine</gender><name>account_number</name></fields></records>`;
const WIDGET_FR =
  '<records xsi:type="CustomObjectTranslation"><fullName>SFTL_Widget__c-fr</fullName>' +
  '<caseValues><plural>false</plural><value><!-- Widget --></value></caseValues><caseValues><plural>true</plural><value><!-- Widget --></value></caseValues>' +
  '<fields><label>Couleur</label><name>Color__c</name></fields></records>';
const EMPTY = (name) => `<records xsi:type="CustomObjectTranslation"><fullName>${name}</fullName></records>`;
const readReply = (...records) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const upsertOk = '<soapenv:Envelope><soapenv:Body><upsertMetadataResponse><result><created>false</created><fullName>x</fullName><success>true</success></result></upsertMetadataResponse></soapenv:Body></soapenv:Envelope>';
const upsertRefused = (message) =>
  `<soapenv:Envelope><soapenv:Body><upsertMetadataResponse><result><created>false</created><errors><message>${message}</message><statusCode>FIELD_INTEGRITY_EXCEPTION</statusCode></errors><fullName>x</fullName><success>false</success></result></upsertMetadataResponse></soapenv:Body></soapenv:Envelope>`;

function mockFetch(replies) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init?.body || '' });
    const r = replies[calls.length - 1] ?? replies[replies.length - 1];
    return { ok: true, status: 200, text: async () => r };
  };
  return calls;
}

const obj = (form, object = 'Asset') => ({ kind: 'renamedObject', object, form });
const field = (renameKey = 'account_number', object = 'Account') => ({ kind: 'renamedField', object, renameKey });

test('renameGrammar takes the gender, article and case use of the object or of the field entry', () => {
  assert.deepEqual(renameGrammar(ASSET_DE, obj('singular')), { gender: 'Neuter', startsWith: null, caseType: true, other: true }, "the field entry's gender is not the object's");
  assert.deepEqual(renameGrammar(ASSET_FR('Appareil'), obj('plural')), { gender: 'Masculine', startsWith: 'Vowel', caseType: false, other: true });
  assert.equal(renameGrammar(ASSET_FR('Appareil', null), obj('singular')).other, false, 'no plural saved');
  assert.equal(renameGrammar(ASSET_FR('Appareil', null), obj('plural')).other, true, 'the singular is there');
  assert.deepEqual(renameGrammar(ACCOUNT_DE('Kundennummer'), field()), { gender: 'Feminine', startsWith: null, caseType: true, other: false });
  assert.deepEqual(renameGrammar(WIDGET_FR, obj('plural', 'SFTL_Widget__c')), { gender: null, startsWith: null, caseType: false, other: false }, 'untranslated forms are comments');
  assert.deepEqual(renameGrammar(EMPTY('Asset-fr'), obj('singular')), { gender: null, startsWith: null, caseType: false, other: false });
  assert.deepEqual(renameGrammar(ACCOUNT_DE('x'), field('billing_city')), { gender: null, startsWith: null, caseType: false, other: false }, 'no entry for that key');
});

test('the upsert entry is one name form with the grammar, in schema order, and reads the form back', () => {
  const o = workbenchEntry({ ...obj('singular'), grammar: { gender: 'Masculine', startsWith: 'Vowel', caseType: false } }, 'fr', 'Appareil & co');
  assert.equal(o.type, 'CustomObjectTranslation');
  assert.equal(o.fullName, 'Asset-fr');
  assert.equal(o.xml, '<s:caseValues><s:plural>false</s:plural><s:value>Appareil &amp; co</s:value></s:caseValues><s:gender>Masculine</s:gender><s:startsWith>Vowel</s:startsWith>');
  const de = workbenchEntry({ ...obj('plural'), grammar: { gender: 'Neuter', startsWith: null, caseType: true } }, 'de', 'Geräte');
  assert.equal(de.xml, '<s:caseValues><s:caseType>Nominative</s:caseType><s:plural>true</s:plural><s:value>Geräte</s:value></s:caseValues><s:gender>Neuter</s:gender>');
  const f = workbenchEntry({ ...field(), grammar: { gender: 'Feminine', startsWith: null, caseType: true } }, 'de', 'Kundennummer');
  assert.equal(f.fullName, 'Account-de');
  assert.equal(f.xml, '<s:fields><s:caseValues><s:caseType>Nominative</s:caseType><s:plural>false</s:plural><s:value>Kundennummer</s:value></s:caseValues><s:gender>Feminine</s:gender><s:name>account_number</s:name></s:fields>');
  // Read-back: the Nominative form (or the one without a case) of that number.
  assert.equal(workbenchEntry(obj('singular'), 'de').read(ASSET_DE), 'Gerät');
  assert.equal(workbenchEntry(obj('plural'), 'de').read(ASSET_DE), 'Geräte');
  assert.equal(workbenchEntry(obj('plural'), 'fr').read(ASSET_FR('Appareil')), 'Appareils');
  assert.equal(workbenchEntry(field(), 'de').read(ACCOUNT_DE('Kundennummer')), 'Kundennummer', 'not the Genitive');
  assert.equal(workbenchEntry(obj('plural', 'SFTL_Widget__c'), 'fr').read(WIDGET_FR), null, 'a comment is no translation');
  assert.equal(workbenchEntry(field('billing_city'), 'de').read(ACCOUNT_DE('x')), null);
  assert.equal(workbenchEntry(obj('singular'), 'fr').read(EMPTY('Asset-fr')), null);
});

test('rename targets that are not one are refused', () => {
  assert.throws(() => workbenchEntry({ kind: 'renamedObject', object: 'Asset', form: 'both' }, 'fr'), /name form/);
  assert.throws(() => workbenchEntry({ kind: 'renamedObject', object: 'Asset-x', form: 'plural' }, 'fr'), /object/);
  assert.throws(() => workbenchEntry({ kind: 'renamedField', object: 'Account', renameKey: 'AccountNumber' }, 'fr'), /field/, 'a key is lower case');
  assert.throws(() => workbenchEntry({ kind: 'renamedField', object: 'Account' }, 'fr'), /field/);
});

test('both kinds hold 80 characters, the size of the boxes on Rename Tabs and Labels', () => {
  assert.deepEqual(workbenchLimit(obj('plural')), { max: 80, message: 'Rename Tabs and Labels name translations hold at most 80 characters.' });
  assert.equal(workbenchLimit(field()).max, 80);
});

test('a save reads the grammar, sends one form with it, then reads the form back', async () => {
  const calls = mockFetch([readReply(ASSET_DE), upsertOk, readReply(ASSET_DE.replace('>Gerät<', '>Apparat<'))]);
  const res = await saveWorkbenchTranslation(session, obj('singular'), 'de', ' Apparat ');
  assert.deepEqual(res, { language: 'de', saved: 'Apparat', readBack: true });
  assert.equal(calls.length, 3);
  assert.match(calls[0].body, /<s:readMetadata><s:type>CustomObjectTranslation<\/s:type><s:fullNames>Asset-de<\/s:fullNames>/);
  assert.match(calls[1].body, /<s:upsertMetadata><s:metadata xsi:type="s:CustomObjectTranslation"><s:fullName>Asset-de<\/s:fullName><s:caseValues><s:caseType>Nominative<\/s:caseType><s:plural>false<\/s:plural><s:value>Apparat<\/s:value><\/s:caseValues><s:gender>Neuter<\/s:gender><\/s:metadata>/);
});

test('a field save sends its entry by the Rename Tabs key with the field gender', async () => {
  const calls = mockFetch([readReply(ACCOUNT_DE('Kundennummer')), upsertOk, readReply(ACCOUNT_DE('Kundennr.'))]);
  const res = await saveWorkbenchTranslation(session, field(), 'de', 'Kundennr.');
  assert.equal(res.saved, 'Kundennr.');
  assert.match(calls[1].body, /<s:fields><s:caseValues><s:caseType>Nominative<\/s:caseType><s:plural>false<\/s:plural><s:value>Kundennr\.<\/s:value><\/s:caseValues><s:gender>Feminine<\/s:gender><s:name>account_number<\/s:name><\/s:fields>/);
});

test('an object without a name for the other number is not saved: Go to translation', async () => {
  const calls = mockFetch([readReply(ASSET_FR('Appareil', null))]);
  await assert.rejects(saveWorkbenchTranslation(session, obj('singular'), 'fr', 'Appareil'), (e) => e instanceof SfError && e.code === RENAME_FIRST && e.message === WORKBENCH_MESSAGES.renameFirst);
  assert.equal(calls.length, 1, 'nothing sent after the read');
  mockFetch([readReply(WIDGET_FR)]);
  await assert.rejects(saveWorkbenchTranslation(session, obj('plural', 'SFTL_Widget__c'), 'fr', 'Gadgets'), (e) => e.code === RENAME_FIRST, 'untranslated custom object');
});

test("Salesforce's grammar refusals become the plain Go to translation message", async () => {
  for (const message of ['Gender is required for language GERMAN', 'StartsWith is required for language FRENCH']) {
    mockFetch([readReply(EMPTY('Account-de')), upsertRefused(message)]);
    await assert.rejects(saveWorkbenchTranslation(session, field(), 'de', 'Kundennummer'), (e) => e.code === RENAME_FIRST && e.message === WORKBENCH_MESSAGES.renameFirst, message);
  }
  assert.equal(plainWorkbenchError({ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'Gender is required for language GERMAN' }), WORKBENCH_MESSAGES.renameFirst);
  assert.equal(plainWorkbenchError({ code: 'FIELD_INTEGRITY_EXCEPTION', message: 'Something else' }), 'Something else');
});

test('empty and too long names are refused before any call', async () => {
  const calls = mockFetch([readReply(ASSET_DE)]);
  await assert.rejects(saveWorkbenchTranslation(session, obj('singular'), 'de', '  '), /Type a translation/);
  await assert.rejects(saveWorkbenchTranslation(session, obj('singular'), 'de', 'x'.repeat(81)), /at most 80/);
  assert.equal(calls.length, 0);
});

// ---------- the panel ----------

const card = (key, goto) => ({ key, source: SOURCE.RENAME_TABS, goto: { page: 'rename', ...goto } });

test('Rename Tabs cards get a save target: object names and standard fields', () => {
  assert.deepEqual(workbenchTarget(card('object:Asset', { object: 'Asset', custom: false, tabLabel: 'Devices', plural: true })), obj('plural'));
  assert.deepEqual(workbenchTarget(card('object:Asset', { object: 'Asset', custom: false, tabLabel: 'Devices', plural: false })), obj('singular'));
  assert.deepEqual(workbenchTarget(card('object:SFTL_Widget__c', { object: 'SFTL_Widget__c', custom: true, plural: true })), obj('plural', 'SFTL_Widget__c'));
  assert.deepEqual(workbenchTarget(card('field:Account.AccountNumber', { object: 'Account', custom: false, fieldLabel: 'Customer Number', fieldName: 'AccountNumber' })), { kind: 'renamedField', object: 'Account', field: 'AccountNumber' });
});

test('record names, borrowed labels, package objects and other sources keep Go to translation only', () => {
  assert.equal(workbenchTarget(card('field:SFTL_Widget__c.Name', { object: 'SFTL_Widget__c', custom: true, recordName: true })), null);
  assert.equal(workbenchTarget(card('field:Contact.AccountId', { object: 'Account', custom: false, fieldLabel: 'Account Name', fieldName: null })), null, 'borrowed label');
  assert.equal(workbenchTarget(card('object:acme__Thing__c', { object: 'acme__Thing__c', custom: true, plural: true })), null, 'package object');
  assert.equal(workbenchTarget(card('field:Account.Color__c', { object: 'Account', custom: false, fieldName: 'Color__c' })), null, 'custom fields are Workbench items');
  assert.equal(workbenchTarget({ ...card('object:Asset', { object: 'Asset', plural: true }), source: SOURCE.WORKBENCH }), null);
});

test('the locator gives a standard field card the panel can save', () => {
  const org = {
    userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], tabs: [], apps: [], customLabels: [], validationRules: [],
    objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }],
  };
  const account = { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, fields: [{ name: 'AccountNumber', label: 'Customer Number', custom: false, type: 'string', picklistValues: [] }] };
  const r = locate({ text: 'Customer Number', org, describes: [account], hints: { selectionNames: [] } }).results.find((x) => x.source === SOURCE.RENAME_TABS);
  assert.deepEqual(workbenchTarget(r), { kind: 'renamedField', object: 'Account', field: 'AccountNumber' });
});

test('renameKeyOf finds the key of a field renamed in the org default language', () => {
  const master = readReply(
    '<records xsi:type="CustomObjectTranslation"><fullName>Account-en_US</fullName><fields><caseValues><plural>false</plural><value>Customer Number</value></caseValues><name>account_number</name><startsWith>Consonant</startsWith></fields><fields><label><!-- Color --></label><name>Color__c</name></fields></records>'
  );
  assert.equal(renameKeyOf(master, 'AccountNumber'), 'account_number');
  assert.equal(renameKeyOf(master, 'Phone'), null);
  assert.equal(renameKeyOf(readReply(EMPTY('Account-en_US')), 'AccountNumber'), null);
});

function mockOrg(records) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url));
    const body = init?.body || '';
    calls.push({ url: u, body });
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }, { Language: 'en_US', IsActive: true }] }) };
    if (/upsertMetadata/.test(body)) {
      const v = /<s:caseType>Nominative<\/s:caseType><s:plural>false<\/s:plural><s:value>([^<]*)</.exec(body)?.[1];
      if (v) records['Account-de'] = ACCOUNT_DE(v);
      return { ok: true, status: 200, text: async () => upsertOk };
    }
    const names = [...body.matchAll(/<s:fullNames>([^<]+)<\/s:fullNames>/g)].map((m) => m[1]);
    return { ok: true, status: 200, text: async () => readReply(...names.map((n) => records[n] || EMPTY(n))) };
  };
  return calls;
}

test('the panel editor finds the field key, shows each language, and saves one', async () => {
  const records = {
    'Account-en_US': '<records xsi:type="CustomObjectTranslation"><fullName>Account-en_US</fullName><fields><caseValues><plural>false</plural><value>Customer Number</value></caseValues><name>account_number</name></fields></records>',
    'Account-de': ACCOUNT_DE('Kundennummer'),
  };
  mockOrg(records);
  const target = { kind: 'renamedField', object: 'Account', field: 'AccountNumber' };
  const ed = await loadWorkbenchEditor(session, target);
  assert.deepEqual(ed.languages.map((l) => l.code).sort(), ['de', 'fr']);
  assert.equal(ed.items[0].target.renameKey, 'account_number');
  assert.deepEqual(ed.items[0].values, { de: 'Kundennummer', fr: null });
  // Issue #21: each translated language's gender and starts-with; a language without a name has none.
  assert.deepEqual(ed.items[0].grammar, { de: { text: 'Gender: feminine', missing: [] } });
  assert.equal(ed.items[0].max, 80);
  const res = await saveWorkbenchEdit(session, ed.items[0].target, 'de', 'Kundennr.');
  assert.equal(res.saved, 'Kundennr.');
  assert.equal(res.editor.items[0].values.de, 'Kundennr.');
});

test('the panel editor of a field Salesforce named says so and points to Go to translation', async () => {
  mockOrg({});
  await assert.rejects(loadWorkbenchEditor(session, { kind: 'renamedField', object: 'Account', field: 'Phone' }), /Salesforce's own name in this org.*Go to translation/);
});

// ---------- the report ----------

const row = (type, name, goto, more = {}) => ({ language: 'fr', type, object: goto.object, name, master: 'x', translated: false, translation: null, goto: { page: 'rename', ...goto }, ...more });

test('report rows of Rename Tabs and Labels get Save', () => {
  const tab = row(ITEM_TYPE.TAB, 'SFTL_Widget__c', { object: 'SFTL_Widget__c', custom: true, tabLabel: 'Widgets', plural: true });
  assert.deepEqual(renameSaveTarget(tab), obj('plural', 'SFTL_Widget__c'));
  const renamedObject = row(ITEM_TYPE.RENAMED, 'Asset', { object: 'Asset', custom: false, tabLabel: 'Devices', plural: false });
  assert.deepEqual(renameSaveTarget(renamedObject), obj('singular'));
  const renamedField = row(ITEM_TYPE.RENAMED, 'Account.AccountNumber', { object: 'Account', custom: false, fieldLabel: 'Customer Number', fieldName: 'AccountNumber', renameKey: 'account_number' });
  assert.deepEqual(renameSaveTarget(renamedField), field());
  // Save on the row: the kind's limit, as for other Workbench rows.
  assert.deepEqual(saveTarget(renamedField), { kind: 'workbench', target: field(), language: 'fr', max: 80, tooLong: 'Rename Tabs and Labels field name translations hold at most 80 characters.' });
  assert.equal(saveTarget({ ...renamedField, translated: true }), null, 'translated rows keep Open translation');
});

test('report rows that are not one keep Go to translation only', () => {
  assert.equal(renameSaveTarget(row(ITEM_TYPE.TAB, 'acme__Thing__c', { object: 'acme__Thing__c', custom: true, plural: true })), null, 'package object');
  assert.equal(renameSaveTarget(row(ITEM_TYPE.RENAMED, 'Account.AccountNumber', { object: 'Account', renameKey: 'Account Number' })), null, 'a key is lower case');
  assert.equal(renameSaveTarget(row(ITEM_TYPE.RENAMED, 'Account.AccountNumber', { object: 'Contact', renameKey: 'account_number' }, { object: 'Account' })), null, 'goto on another object');
  assert.equal(renameSaveTarget(row(ITEM_TYPE.FIELD_LABEL, 'Asset', { object: 'Asset' })), null);
});
