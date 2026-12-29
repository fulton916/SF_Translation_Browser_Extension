// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Rename Tabs and Labels grammar (issue #21): the gender and starts-with saved with a name, on report rows and in
// the panel editor. XML shaped like the dev org's readMetadata answers (Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/noNamespace.js';
import { ITEM_TYPE, grammarAsked, grammarLine, parseObjectTranslation, renamedItems, objectItems, toCsv } from '../src/report.js';
import { loadWorkbenchTranslations } from '../src/sfApi.js';

const form = (value, { plural = false, caseType = null } = {}) => `<caseValues>${caseType ? `<caseType>${caseType}</caseType>` : ''}<plural>${plural}</plural><value>${value}</value></caseValues>`;
const parsed = (body) => parseObjectTranslation(body);

// Org default (English): Asset renamed to "Device", Serial Number to "Device Code".
const ASSET_EN = `<fullName>Asset-en_US</fullName>${form('Device')}${form('Devices', { plural: true })}<fields>${form('Device Code')}<name>serial_number</name><startsWith>Consonant</startsWith></fields><startsWith>Consonant</startsWith>`;

test('which languages Rename Tabs and Labels asks gender and starts-with for, regional codes by their base', () => {
  assert.deepEqual(grammarAsked('fr'), { gender: true, startsWith: true });
  assert.deepEqual(grammarAsked('fr_CA'), { gender: true, startsWith: true });
  assert.deepEqual(grammarAsked('de'), { gender: true, startsWith: false });
  assert.deepEqual(grammarAsked('de_AT'), { gender: true, startsWith: false });
  assert.deepEqual(grammarAsked('it'), { gender: true, startsWith: true });
  assert.deepEqual(grammarAsked('en_US'), { gender: false, startsWith: true });
  assert.deepEqual(grammarAsked('hu'), { gender: false, startsWith: true });
  assert.deepEqual(grammarAsked('es_MX'), { gender: true, startsWith: false });
  for (const c of ['ja', 'fi', 'zh_CN', 'ko', 'tr', 'th', '', null]) assert.deepEqual(grammarAsked(c), { gender: false, startsWith: false }, String(c));
});

test('the grammar line names what is saved and what the language asks for and lacks', () => {
  assert.deepEqual(grammarLine('fr', { gender: 'Masculine', startsWith: 'Consonant' }), { text: 'Gender: masculine · starts with a consonant', missing: [] });
  assert.deepEqual(grammarLine('fr', { gender: 'Feminine', startsWith: 'Vowel' }), { text: 'Gender: feminine · starts with a vowel', missing: [] });
  assert.deepEqual(grammarLine('fr', { gender: null, startsWith: null }), { text: 'Gender: none saved · starts-with: none saved', missing: ['gender', 'starts-with'] });
  assert.deepEqual(grammarLine('de', { gender: 'Neuter', startsWith: null }), { text: 'Gender: neuter', missing: [] });
  assert.deepEqual(grammarLine('de', null), { text: 'Gender: none saved', missing: ['gender'] });
  assert.deepEqual(grammarLine('it', { gender: 'Masculine', startsWith: 'Special' }), { text: 'Gender: masculine · starts with a special sound', missing: [] });
  assert.deepEqual(grammarLine('pl', { gender: 'AnimateMasculine' }), { text: 'Gender: animate masculine', missing: [] });
  assert.deepEqual(grammarLine('ja', { gender: null, startsWith: null }), { text: null, missing: [] }, 'nothing asked, nothing saved');
  assert.deepEqual(grammarLine('ja', { gender: 'Neuter' }), { text: 'Gender: neuter', missing: [] }, 'a saved value is shown even where not asked');
});

test('the object and each field entry keep their own grammar', () => {
  const de = parsed(
    `<fullName>Account-de</fullName>${form('Kunde', { caseType: 'Nominative' })}<fields>${form('Kundennummer', { caseType: 'Nominative' })}<gender>Feminine</gender><name>account_number</name></fields>` +
      '<layouts><layout>Account Layout</layout><sections><label>Info</label><section>Info</section></sections></layouts><gender>Masculine</gender>'
  );
  assert.deepEqual(de.grammar, { gender: 'Masculine', startsWith: null });
  assert.deepEqual(de.fields[0].grammar, { gender: 'Feminine', startsWith: null });
  const none = parsed(`<fullName>Contact-fr</fullName><fields><gender>Feminine</gender><name>x</name></fields>`);
  assert.deepEqual(none.grammar, { gender: null, startsWith: null }, "a field's gender is not the object's");
});

test('report rows: a translated rename shows its grammar, a missing one has none; the CSV has it', () => {
  const fr = parsed(`<fullName>Asset-fr</fullName>${form('Appareil')}${form('Appareils', { plural: true })}<fields>${form('Code')}<name>serial_number</name></fields><gender>Masculine</gender><startsWith>Vowel</startsWith>`);
  const rows = renamedItems({ object: 'Asset', objectLabel: 'Device', language: 'fr', translation: fr, master: parsed(ASSET_EN), fieldNames: new Map([['serial_number', 'SerialNumber']]) });
  assert.deepEqual(
    rows.map((r) => [r.name, r.translation, r.grammar]),
    [
      ['Asset', 'Appareil', { text: 'Gender: masculine · starts with a vowel', missing: [] }],
      ['Asset.SerialNumber', 'Code', { text: 'Gender: none saved · starts-with: none saved', missing: ['gender', 'starts-with'] }],
    ]
  );
  const untranslated = renamedItems({ object: 'Asset', language: 'de', translation: parsed('<fullName>Asset-de</fullName>'), master: parsed(ASSET_EN) });
  assert.equal(untranslated[0].translated, false);
  assert.deepEqual(untranslated[0].grammar, { text: 'Gender: none saved', missing: ['gender'] }, 'no name in German: Salesforce keeps its own gender');
  const csv = toCsv(rows, { languageNames: { fr: 'French' } }).slice(1).split('\r\n');
  assert.match(csv[0], /,Grammar$/);
  assert.match(csv[1], /,Gender: masculine · starts with a vowel$/);
});

test("a custom object's tab row shows the object's grammar when translated", () => {
  const master = parsed(`<fullName>Gadget__c-en_US</fullName>${form('Gadget')}${form('Gadgets', { plural: true })}`);
  const de = parsed(`<fullName>Gadget__c-de</fullName>${form('Gerät', { caseType: 'Nominative' })}${form('Geräte', { plural: true, caseType: 'Nominative' })}`);
  const tab = objectItems({ object: 'Gadget__c', objectLabel: 'Gadget', language: 'de', translation: de, master, hasTab: true }).find((i) => i.type === ITEM_TYPE.TAB);
  assert.equal(tab.translation, 'Geräte');
  assert.deepEqual(tab.grammar, { text: 'Gender: none saved', missing: ['gender'] });
  const fr = parsed(`<fullName>Gadget__c-fr</fullName>${form('<!-- Gadget -->')}${form('<!-- Gadgets -->', { plural: true })}`);
  const missing = objectItems({ object: 'Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: fr, master, hasTab: true }).find((i) => i.type === ITEM_TYPE.TAB);
  assert.equal(missing.translated, false);
  assert.equal(missing.grammar, undefined);
});

test('the panel read of Rename Tabs names gives each language its grammar from the same records', async () => {
  const records = [
    `<records xsi:type="CustomObjectTranslation"><fullName>Asset-fr</fullName>${form('Appareil')}${form('Appareils', { plural: true })}<gender>Masculine</gender><startsWith>Vowel</startsWith></records>`,
    `<records xsi:type="CustomObjectTranslation"><fullName>Asset-de</fullName>${form('Gerät', { caseType: 'Nominative' })}<gender>Neuter</gender></records>`,
  ];
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(init?.body || '');
    return { ok: true, status: 200, text: async () => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>` };
  };
  const grammar = {};
  const values = await loadWorkbenchTranslations({ host: 'demo.my.salesforce.com', sid: 'sid' }, { kind: 'renamedObject', object: 'Asset', form: 'singular' }, ['fr', 'de', 'it'], grammar);
  assert.equal(calls.length, 1, 'one read for all languages');
  assert.deepEqual(values, { fr: 'Appareil', de: 'Gerät', it: undefined });
  assert.equal(grammar.fr.gender, 'Masculine');
  assert.equal(grammar.fr.startsWith, 'Vowel');
  assert.equal(grammar.de.gender, 'Neuter');
  assert.deepEqual([grammar.it.gender, grammar.it.startsWith], [null, null]);
});

test("the org default's master rows carry no other language's grammar", async () => {
  const { masterItems } = await import('../src/report.js');
  const fr = parsed(`<fullName>Asset-fr</fullName>`);
  const rows = renamedItems({ object: 'Asset', objectLabel: 'Device', language: 'fr', translation: fr, master: parsed(ASSET_EN) });
  assert.ok(rows[0].grammar.missing.length);
  const masters = masterItems(rows, 'en_US');
  assert.equal(masters[0].language, 'en_US');
  assert.equal(masters[0].grammar, null);
});
