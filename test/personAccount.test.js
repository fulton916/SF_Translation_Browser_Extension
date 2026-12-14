// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Person accounts (#136): Salesforce adds every custom Contact field to Account with the ending __pc. Its label,
// help text and picklist values are translated on the Contact field (Color__c). Checked in a scratch org with
// person accounts (Dec 2026): the describe of Account lists Favorite_Color__pc (custom, with the Contact field's
// help text and values), and only the Contact translation file holds the field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, namespaceOf, personContactField, buildGotoUrl, SOURCE } from '../src/locator.js';
import { workbenchTarget } from '../src/workbenchEdit.js';
import { isOwnItem, objectItems, parseObjectTranslation, ITEM_TYPE } from '../src/report.js';
import { masterObjects, masterTexts } from '../src/pageCheck.js';

const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  objects: [
    { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false },
    { name: 'Contact', label: 'Contact', labelPlural: 'Contacts', custom: false },
  ],
};
const account = {
  name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false,
  fields: [
    {
      name: 'Favorite_Color__pc', label: 'Favorite Color', custom: true, type: 'picklist',
      inlineHelpText: 'The color this person likes best.',
      picklistValues: [{ label: 'Sky Blue', value: 'Sky_Blue', active: true }],
    },
    { name: 'acme__Loyalty_Tier__pc', label: 'Loyalty Tier', custom: true, type: 'string', picklistValues: [] },
  ],
  recordTypeInfos: [],
};
const find = (text, o = org) => locate({ text, org: o, describes: [account], hints: { selectionNames: [] } }).results;

test('namespaceOf knows the __pc ending', () => {
  assert.equal(namespaceOf('Favorite_Color__pc'), null);
  assert.equal(namespaceOf('Account.Favorite_Color__pc'), null);
  assert.equal(namespaceOf('acme__Loyalty_Tier__pc'), 'acme');
  assert.equal(isOwnItem('Favorite_Color__pc'), true);
});

test('personContactField: Account __pc fields only', () => {
  assert.equal(personContactField('Account', 'Favorite_Color__pc'), 'Favorite_Color__c');
  assert.equal(personContactField('Account', 'acme__Loyalty_Tier__pc'), 'acme__Loyalty_Tier__c');
  assert.equal(personContactField('Account', 'Favorite_Color__c'), null);
  assert.equal(personContactField('Contact', 'Favorite_Color__pc'), null);
  assert.equal(personContactField('Account', null), null);
});

test('field label on a person account → Translate, Contact, no package step', () => {
  const r = find('Favorite Color').find((x) => x.key === 'field:Account.Favorite_Color__pc');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.goto.page, 'workbench');
  assert.equal(r.goto.package, null);
  assert.equal(r.goto.object, 'Contact');
  assert.equal(r.goto.objectLabel, 'Contact');
  assert.equal(r.goto.aspect, 'master');
  assert.deepEqual(r.goto.rows, ['Favorite Color']);
  assert.ok(r.steps[0].includes('Translate'));
  assert.ok(r.steps.includes('Object: Contact'));
  assert.ok(!r.steps.some((s) => /Package/.test(s)));
  assert.ok(r.notes[0].includes('Contact (Favorite_Color__c)'));
  assert.ok(r.notes.some((n) => n.includes('Object Manager → Contact → Fields → Favorite Color')));
  assert.deepEqual(workbenchTarget(r), { kind: 'fieldLabel', object: 'Contact', field: 'Favorite_Color__c' });
  assert.equal(buildGotoUrl(r.goto, 'fr').path, '/lightning/setup/LabelWorkbenchTranslate/home');
});

test('help text and picklist value on a person account → Contact', () => {
  const help = find('The color this person likes best.').find((x) => x.key.startsWith('help:'));
  assert.equal(help.goto.object, 'Contact');
  assert.equal(help.goto.aspect, 'help');
  assert.equal(help.goto.package, null);
  assert.deepEqual(workbenchTarget(help), { kind: 'fieldHelp', object: 'Contact', field: 'Favorite_Color__c' });
  const pv = find('Sky Blue').find((x) => x.key.startsWith('picklist:'));
  assert.equal(pv.goto.object, 'Contact');
  assert.equal(pv.goto.component, 'PicklistMaster');
  assert.equal(pv.goto.parent, 'Favorite Color');
  assert.ok(pv.notes[0].includes('Contact (Favorite_Color__c)'));
  assert.deepEqual(workbenchTarget(pv), { kind: 'picklistValue', object: 'Contact', field: 'Favorite_Color__c', value: 'Sky Blue' });
});

test('another language: the row names the Contact field API name', () => {
  const fr = {
    ...org, userLanguage: 'fr',
    masterDescribes: { Account: { name: 'Account', label: 'Account', fields: [{ name: 'Favorite_Color__pc', label: 'Favorite Color' }] }, Contact: { name: 'Contact', label: 'Contact' } },
  };
  const d = { ...account, fields: [{ ...account.fields[0], label: 'Couleur préférée' }] };
  const r = locate({ text: 'Couleur préférée', org: fr, describes: [d], hints: { selectionNames: [] } }).results.find((x) => x.key.startsWith('field:'));
  assert.equal(r.goto.object, 'Contact');
  assert.ok(r.goto.rows.includes('Favorite_Color__c'));
  assert.ok(!r.goto.rows.includes('Favorite_Color__pc'));
  assert.ok(r.steps.includes('Find the row: Favorite Color (Favorite_Color__c)'));
  assert.ok(r.notes.includes('Master label (American English): Object Manager → Contact → Fields → Favorite Color (Favorite_Color__c) → Edit.'));
});

test('a packaged __pc field still opens Override with its package', () => {
  const r = find('Loyalty Tier').find((x) => x.key === 'field:Account.acme__Loyalty_Tier__pc');
  assert.equal(r.source, SOURCE.OVERRIDE);
  assert.equal(r.goto.page, 'override');
  assert.equal(r.goto.package, 'acme');
  assert.equal(r.goto.object, 'Contact');
  assert.equal(workbenchTarget(r), null, 'package items are translated on the Override page');
});

test('page check reads master texts of __pc fields', () => {
  const card = { key: 'field:Account.Favorite_Color__pc' };
  assert.deepEqual(masterObjects([card]), ['Account']);
  assert.deepEqual(masterTexts(card, { Account: { fields: [{ name: 'Favorite_Color__pc', label: 'Favorite Color' }] } }), ['Favorite Color']);
});

test('report: each Contact field once, under Contact', () => {
  const contact = parseObjectTranslation(
    '<fullName>Contact-fr</fullName><fields><help>La couleur que cette personne préfère.</help><label>Couleur préférée</label><name>Favorite_Color__c</name>' +
      '<picklistValues><masterLabel>Forest Green</masterLabel><translation><!-- Forest Green --></translation></picklistValues>' +
      '<picklistValues><masterLabel>Sky Blue</masterLabel><translation>Bleu ciel</translation></picklistValues></fields>'
  );
  const items = objectItems({ object: 'Contact', objectLabel: 'Contact', language: 'fr', translation: contact, master: null });
  assert.deepEqual(items.map((i) => [i.type, i.name, i.translated]), [
    [ITEM_TYPE.FIELD_LABEL, 'Contact.Favorite_Color__c', true],
    [ITEM_TYPE.HELP_TEXT, 'Contact.Favorite_Color__c', true],
    [ITEM_TYPE.PICKLIST_VALUE, 'Contact.Favorite_Color__c: Forest Green', false],
    [ITEM_TYPE.PICKLIST_VALUE, 'Contact.Favorite_Color__c: Sky Blue', true],
  ]);
  // Were an Account file to hold the __pc copy, it is not listed a second time.
  const acct = parseObjectTranslation('<fullName>Account-fr</fullName><fields><label><!-- Favorite Color --></label><name>Favorite_Color__pc</name></fields>');
  assert.deepEqual(objectItems({ object: 'Account', objectLabel: 'Account', language: 'fr', translation: acct, master: null }), []);
});

// A related list from a person account lookup (Account.X__pc) does not occur: with a Contact lookup to Account, the
// Account describe lists only Contact → Referrals__r, no __pr list (scratch org, Dec 2026).

test('edit target: a __pc key saves on Contact only when the card points at Contact', () => {
  const wb = (key, extra = {}) => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Custom Field', aspect: 'master', ...extra } });
  assert.equal(workbenchTarget(wb('field:Account.Favorite_Color__pc', { object: 'Account' })), null, 'card and save must name the same object');
  assert.deepEqual(workbenchTarget(wb('field:Account.Favorite_Color__pc', { object: 'Contact' })), { kind: 'fieldLabel', object: 'Contact', field: 'Favorite_Color__c' });
  const section = { key: 'section:Account.Info__pc', source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Layout Section', object: 'Account' } };
  assert.deepEqual(workbenchTarget(section), { kind: 'layoutSection', object: 'Account', section: 'Info__pc' }, 'a section name is not a field');
});
