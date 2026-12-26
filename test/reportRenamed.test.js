// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Renamed standard objects and fields in the missing-translations report (issue #83). The XML is shaped like
// the dev org's readMetadata answers (Dec 2026): a renamed field is a <fields> entry with name forms and no label,
// named by Rename Tabs and Labels' key (account_number), in the org default file and in each translated language.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, parseObjectTranslation, renamedItems, renameKeyField, renamedFieldKeys, shownName, summarize, masterItems, toCsv } from '../src/report.js';
import { ReportRows, reportTexts } from '../src/reportRows.js';
import { loadMissingTranslations, listMetadataNames, renameCandidates } from '../src/reportApi.js';
import { itemScope, combineAccess, orgScope } from '../src/accessScope.js';
import { itemKey, makeSnapshot, diffSnapshot, CHANGE } from '../src/reportCompare.js';
import { buildGotoUrl } from '../src/locator.js';

const record = (body) => `<records xsi:type="CustomObjectTranslation">${body}</records>`;
const envelope = (records) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const form = (value, { plural = false, caseType = null } = {}) => `<caseValues>${caseType ? `<caseType>${caseType}</caseType>` : ''}<plural>${plural}</plural><value>${value}</value></caseValues>`;
const comment = (text) => `<!-- ${text} -->`;
const CUSTOM_FIELD = '<fields><label><!-- Region --></label><name>Demo_Region__c</name></fields>';

// Org default (English): Account renamed to "Customer", Account Number to "Customer Number".
const ACCOUNT_EN = record(`<fullName>Account-en_US</fullName>${form('Customer')}${form('Customers', { plural: true })}<fields>${form('Customer Number')}<name>account_number</name><startsWith>Consonant</startsWith></fields>${CUSTOM_FIELD}<startsWith>Consonant</startsWith>`);
// French: neither translated (the field has no entry; the object's forms are comments).
const ACCOUNT_FR = record(`<fullName>Account-fr</fullName>${form(comment('Customer'))}${form(comment('Customers'), { plural: true })}${CUSTOM_FIELD}`);
// German: both translated; every grammatical case is written, the Nominative singular is the name shown.
const ACCOUNT_DE = record(
  `<fullName>Account-de</fullName>${form('Kunden', { caseType: 'Genitive' })}${form('Kunde', { caseType: 'Nominative' })}${form('Kunden', { caseType: 'Nominative', plural: true })}` +
    `<fields>${form('Kundennummer', { caseType: 'Genitive' }).replace('Kundennummer', 'Accountnummer')}${form('Kundennummer', { caseType: 'Nominative' })}<gender>Feminine</gender><name>account_number</name></fields>${CUSTOM_FIELD}`
);

const parsed = (xml) => parseObjectTranslation(xml.replace(/^<records[^>]*>|<\/records>$/g, ''));
const FIELDS = new Map([['account_number', 'AccountNumber']]);

test('a renamed object and field: rows per language, missing in French, translated in German', () => {
  const master = parsed(ACCOUNT_EN);
  assert.deepEqual(renamedFieldKeys(master), ['account_number']);
  assert.equal(shownName(master.caseValues), 'Customer');
  const fr = renamedItems({ object: 'Account', objectLabel: 'Customer', language: 'fr', translation: parsed(ACCOUNT_FR), master, fieldNames: FIELDS });
  assert.deepEqual(
    fr.map((i) => [i.type, i.object, i.name, i.master, i.translated, i.translation]),
    [
      [ITEM_TYPE.RENAMED, 'Account', 'Account', 'Customer', false, null],
      [ITEM_TYPE.RENAMED, 'Account', 'Account.AccountNumber', 'Customer Number', false, null],
    ]
  );
  const de = renamedItems({ object: 'Account', objectLabel: 'Customer', language: 'de', translation: parsed(ACCOUNT_DE), master, fieldNames: FIELDS });
  assert.deepEqual(de.map((i) => [i.name, i.translated, i.translation]), [['Account', true, 'Kunde'], ['Account.AccountNumber', true, 'Kundennummer']]);
  // The custom field is not a renamed standard field.
  assert.ok(!fr.some((i) => /Demo_Region__c/.test(i.name)));
});

test('Salesforce names are no rows: an object or field without forms, one saved unchanged, and custom objects', () => {
  const plain = parsed(record(`<fullName>Case-en_US</fullName>${CUSTOM_FIELD}`));
  assert.deepEqual(renamedItems({ object: 'Case', language: 'fr', translation: plain, master: plain }), []);
  // Saved unchanged: the name is the API name in words.
  const same = parsed(record(`<fullName>Opportunity-en_US</fullName>${form('Opportunity')}<fields>${form('Close Date')}<name>close_date</name></fields>`));
  assert.deepEqual(renamedItems({ object: 'Opportunity', language: 'fr', translation: parsed(record('<fullName>Opportunity-fr</fullName>')), master: same }), []);
  // A custom object's org default file always holds its names: they are not a rename.
  const custom = parsed(record(`<fullName>Demo_Gadget__c-en_US</fullName>${form('Gadget')}`));
  assert.deepEqual(renamedItems({ object: 'Demo_Gadget__c', language: 'fr', translation: custom, master: custom }), []);
  // No file for the language: no rows (as for every other object item).
  assert.deepEqual(renamedItems({ object: 'Account', language: 'fr', translation: null, master: parsed(ACCOUNT_EN) }), []);
});

test('a Rename Tabs and Labels key → the field API name; an unknown key keeps the key as the row name', () => {
  const names = ['Id', 'Name', 'AccountNumber', 'OwnerId', 'BillingAddress'];
  assert.equal(renameKeyField('account_number', names), 'AccountNumber');
  assert.equal(renameKeyField('owner', names), 'OwnerId');
  assert.equal(renameKeyField('billing_address', names), 'BillingAddress');
  assert.equal(renameKeyField('ticker_symbol', names), null);
  assert.equal(renameKeyField('', names), null);
  const rows = renamedItems({ object: 'Account', language: 'fr', translation: parsed(ACCOUNT_FR), master: parsed(ACCOUNT_EN) });
  assert.equal(rows[1].name, 'Account.account_number');
  assert.equal(rows[1].goto.fieldName, null);
});

test('Go to translation opens Rename Tabs and Labels for the object and language; a field also clicks Next and looks for its key', () => {
  const [obj, field] = renamedItems({ object: 'Account', objectLabel: 'Customer', language: 'fr', translation: parsed(ACCOUNT_FR), master: parsed(ACCOUNT_EN), fieldNames: FIELDS });
  const o = buildGotoUrl(obj.goto, 'fr', 'en_US');
  assert.equal(decodeURIComponent(o.path), '/lightning/setup/RenameTab/page?address=/_ui/common/i18n/RenameTabStageManager?id=Account&l=fr&setupid=RenameTab');
  assert.deepEqual(o.autofill, { page: 'renameStage', lang: 'fr', fieldLabel: null, plural: false });
  const f = buildGotoUrl(field.goto, 'fr', 'en_US');
  assert.equal(f.path, o.path);
  assert.equal(f.autofill.page, 'renameStage');
  assert.equal(f.autofill.fieldName, 'AccountNumber');
  // Step 2's first column shows Salesforce's own label ("Account Number"): found by the key or the API name in words.
  assert.deepEqual(f.autofill.candidates.slice(0, 4), ['Customer Number', 'AccountNumber', 'account number', 'Account Number']);
});

test('listMetadata names; standard objects whose org default file is listed are the rename candidates', async () => {
  globalThis.fetch = async (u, init) => {
    assert.match(init.body, /<s:listMetadata><s:queries><s:type>CustomObjectTranslation<\/s:type><\/s:queries>/);
    return { ok: true, text: async () => '<listMetadataResponse><result><fullName>Account-en_US</fullName><type>CustomObjectTranslation</type></result><result><fullName>Lead-fr</fullName></result></listMetadataResponse>' };
  };
  assert.deepEqual(await listMetadataNames({ host: 'list.my.salesforce.com', sid: 's' }, 'CustomObjectTranslation'), ['Account-en_US', 'Lead-fr']);
  const objects = ['Account', 'Case', 'Lead', 'Demo_Gadget__c'].map((name) => ({ name }));
  const listed = ['Account-en_US', 'Case-en_US', 'Lead-fr', 'Demo_Gadget__c-en_US', 'Gone-en_US', 'acme__Pkg__c-en_US'];
  assert.deepEqual(renameCandidates(objects, listed, 'en_US'), ['Account', 'Case']);
  assert.deepEqual(renameCandidates(objects, listed, 'en_US', ['Case']), ['Account']);
  assert.deepEqual(renameCandidates(objects, null, 'en_US'), []);
});

/** A fake org: Account renamed (object and field), nothing else of its own on Account, fr and de active. */
async function report({ listed = ['Account-en_US', 'Account-de'], describe = true, files: own = {} } = {}) {
  const read = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      // Standard value sets (issue #6) are listed and read for every org: none here, and only object files count.
      const standard = /StandardValueSetTranslation/.test(init.body);
      if (/<s:listMetadata>/.test(init.body)) return { ok: true, text: async () => `<listMetadataResponse>${(standard ? [] : listed).map((n) => `<result><fullName>${n}</fullName></result>`).join('')}</listMetadataResponse>` };
      const names = [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      if (!standard) read.push(...names);
      // Nothing else of the org's own on Account: no custom field.
      const files = { 'Account-en_US': ACCOUNT_EN, 'Account-fr': ACCOUNT_FR, 'Account-de': ACCOUNT_DE, ...own };
      return { ok: true, text: async () => envelope(names.map((n) => (files[n] || record(`<fullName>${n}</fullName>`)).replace(CUSTOM_FIELD, ''))) };
    }
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [{ name: 'Account', label: 'Customer', custom: false }, { name: 'Case', label: 'Case', custom: false }] }) };
    if (/\/sobjects\/Account\/describe$/.test(url) && describe) return { ok: true, json: async () => ({ name: 'Account', fields: [{ name: 'Name' }, { name: 'AccountNumber' }] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    let rows = [];
    if (/FROM Organization/.test(url)) rows = [{ Id: '00D000000000083AAA', LanguageLocaleKey: 'en_US' }];
    else if (/FROM Translation$/.test(url)) rows = [{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }];
    return { ok: true, json: async () => ({ records: rows, done: true }) };
  };
  const out = await loadMissingTranslations({ host: `renamed${Math.random().toString(36).slice(2)}.my.salesforce.com`, sid: 's' });
  return { out, read };
}

test('the report finds a renamed standard object with nothing else of its own through listMetadata, and lists its rows', async () => {
  const { out, read } = await report();
  assert.deepEqual(out.warnings, []);
  // The org default file first (once), then each language (French, German); Case (not listed) is never read.
  assert.deepEqual(read, ['Account-en_US', 'Account-fr', 'Account-de']);
  assert.deepEqual(out.missing.map((i) => [i.language, i.type, i.name, i.master]), [
    ['fr', ITEM_TYPE.RENAMED, 'Account', 'Customer'],
    ['fr', ITEM_TYPE.RENAMED, 'Account.AccountNumber', 'Customer Number'],
  ]);
  const de = out.languages.find((l) => l.code === 'de');
  assert.deepEqual([de.checked, de.missing], [2, 0]);
  assert.equal(out.languages.find((l) => l.code === 'fr').byType[ITEM_TYPE.RENAMED], 2);
  // The org default language lists each rename once, with its new name.
  assert.deepEqual(masterItems(out.items, 'en_US').map((i) => [i.name, i.translation, i.goto]), [['Account', 'Customer', null], ['Account.AccountNumber', 'Customer Number', null]]);
});

test('not listed or saved unchanged: no rename rows and no language file read; no describe: the row keeps the Rename Tabs and Labels key', async () => {
  assert.deepEqual((await report({ listed: [] })).out.items, []);
  const unchanged = await report({ files: { 'Account-en_US': record(`<fullName>Account-en_US</fullName>${form('Account')}`) } });
  assert.deepEqual(unchanged.out.items, []);
  assert.deepEqual(unchanged.read, ['Account-en_US']);
  const { out } = await report({ describe: false });
  assert.deepEqual(out.missing.map((i) => i.name), ['Account', 'Account.account_number']);
});

test('scope: a renamed object needs Read on the object, a renamed field Read on the field', () => {
  const rows = renamedItems({ object: 'Account', language: 'fr', translation: parsed(ACCOUNT_FR), master: parsed(ACCOUNT_EN), fieldNames: FIELDS });
  const scope = orgScope({ objects: ['Account'], fields: ['Account.AccountNumber'], tabs: [] });
  const readOnlyObject = combineAccess({ objects: [{ SobjectType: 'Account', PermissionsRead: true }], fields: [], tabs: [] });
  const readField = combineAccess({ objects: [{ SobjectType: 'Account', PermissionsRead: true }], fields: [{ Field: 'Account.AccountNumber', PermissionsRead: true }], tabs: [] });
  const none = combineAccess({ objects: [], fields: [], tabs: [] });
  assert.deepEqual(itemScope(rows[0], readOnlyObject, scope), { keep: true, scoped: true, why: null });
  assert.equal(itemScope(rows[0], none, scope).keep, false);
  assert.equal(itemScope(rows[1], readOnlyObject, scope).keep, false, 'no Read on the field');
  assert.deepEqual(itemScope(rows[1], readField, scope), { keep: true, scoped: true, why: null });
  // A key without an API name has no field-level security: the object decides.
  const keyRow = { ...rows[1], name: 'Account.account_number' };
  assert.equal(itemScope(keyRow, readOnlyObject, scope).keep, true);
  assert.equal(itemScope(keyRow, none, scope).keep, false);
});

test('the Show filter, sort, CSV and "what changed" handle the new type', () => {
  const rows = renamedItems({ object: 'Account', objectLabel: 'Customer', language: 'fr', translation: parsed(ACCOUNT_FR), master: parsed(ACCOUNT_EN), fieldNames: FIELDS });
  const { items } = summarize([{ code: 'fr', name: 'French' }], rows);
  assert.deepEqual(new ReportRows(items, reportTexts()).view({ sort: { key: 'name', dir: 'desc' } }).rows().map((i) => i.name), ['Account.AccountNumber', 'Account']);
  assert.deepEqual(items.filter((i) => i.type === ITEM_TYPE.RENAMED).length, 2);
  const csv = toCsv(items, { languageNames: { fr: 'French' }, pageOf: (i) => `https://x.my.salesforce.com${buildGotoUrl(i.goto, i.language, 'en_US').path}` }).split('\r\n');
  assert.equal(csv[2].split(',').slice(0, 7).join(','), 'fr,French,Rename Tabs and Labels,Customer,Account.AccountNumber,Customer Number,');
  assert.match(csv[2], /RenameTabStageManager/);
  assert.equal(itemKey(items[1]), 'RENAMED|Account|Account.AccountNumber');
  // Translated since the last run.
  const before = makeSnapshot(items, { at: 1, options: { scoped: false, orgDefault: 'en_US' } });
  const now = items.map((i) => (i.name === 'Account' ? { ...i, translated: true, translation: 'Client' } : i));
  const diff = diffSnapshot(before, now);
  assert.equal(diff.changes.get('RENAMED|Account|Account'), CHANGE.TRANSLATED);
});
