// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Guided Remove (issue #102): the Translate page that clears one Workbench translation, for each kind the panel
// editor has, and the read after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, SOURCE, SETUP } from '../src/locator.js';
import { workbenchTarget, workbenchRemoveLink, rereadAfterRemove } from '../src/workbenchEdit.js';

const org = {
  userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], tabs: [], apps: [], customLabels: [],
  objects: [{ name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', custom: true }],
  validationRules: [{ Id: '03d000000000001AAA', ValidationName: 'Demo_Color_Required', ErrorMessage: 'Shipped gadgets need a coat color.', EntityDefinition: { QualifiedApiName: 'Demo_Gadget__c' } }],
};
const gadget = {
  name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', custom: true,
  quickActions: [{ name: 'Demo_Gadget__c.Demo_Flag', label: 'Flag Gadget', type: 'Update' }],
  recordTypeInfos: [{ name: 'Deluxe Gadget', developerName: 'Demo_Deluxe', master: false }],
  fields: [
    { name: 'Demo_Color__c', label: 'Coat Color', custom: true, type: 'string', inlineHelpText: 'Pick the coat color.', picklistValues: [] },
    { name: 'Demo_Finish__c', label: 'Finish', custom: true, type: 'picklist', picklistValues: [{ label: 'Matte Look', value: 'Matte', active: true }] },
  ],
};
const top = (text) => locate({ text, org, describes: [gadget], hints: { selectionNames: [] } }).results[0];
const wb = (key, componentLabel, extra = {}) => ({ key, source: SOURCE.WORKBENCH, title: key.startsWith('app:') ? `App ${key.slice(4)}` : key, goto: { page: 'workbench', componentLabel, ...extra } });

// Every kind of Workbench card the panel editor has: its kind, and what the Translate page is set to.
const CARDS = [
  [top('Coat Color'), 'fieldLabel', { component: 'CustomFieldDefinition', componentLabel: 'Custom Field', object: 'Demo_Gadget__c', aspect: 'master', rows: ['Coat Color'] }],
  [top('Pick the coat color.'), 'fieldHelp', { component: 'CustomFieldDefinition', componentLabel: 'Custom Field', object: 'Demo_Gadget__c', aspect: 'help', rows: ['Coat Color'] }],
  [wb('field:Demo_Gadget__c.Demo_Owner__c', 'Custom Field', { component: 'CustomFieldDefinition', object: 'Demo_Gadget__c', aspect: 'relationshiplabel', rows: ['Owner'] }), 'relationshipLabel', { componentLabel: 'Custom Field', object: 'Demo_Gadget__c', aspect: 'relationshiplabel', rows: ['Owner'] }],
  [wb('rellist:Demo_Gadget__c.Demo_Account__c', 'Custom Field', { component: 'CustomFieldDefinition', object: 'Demo_Gadget__c', aspect: 'relationshiplabel', rows: ['Gadget Account', 'Demo_Account__c'] }), 'relationshipLabel', { componentLabel: 'Custom Field', object: 'Demo_Gadget__c', aspect: 'relationshiplabel', rows: ['Gadget Account', 'Demo_Account__c'] }],
  [top('Matte Look'), 'picklistValue', { component: 'PicklistMaster', componentLabel: 'Picklist Value', object: 'Demo_Gadget__c', parent: 'Finish', rows: ['Matte Look', 'Matte'] }],
  [top('Deluxe Gadget'), 'recordType', { component: 'RecordType', componentLabel: 'Record Type', object: 'Demo_Gadget__c', aspect: 'master', rows: ['Deluxe Gadget'] }],
  [top('Shipped gadgets need a coat color.'), 'validationRule', { component: 'ValidationFormula', componentLabel: 'Validation Error Message', object: 'Demo_Gadget__c', rows: ['Demo_Color_Required', 'Shipped gadgets need a coat color.'] }],
  [top('Flag Gadget'), 'quickAction', { component: 'QuickActionDefinition', componentLabel: 'Action', object: 'Demo_Gadget__c', aspect: 'master', rows: ['Flag Gadget', 'Demo_Flag'] }],
  [wb('qa:Demo_Log', 'Action', { component: 'QuickActionDefinition', object: 'Global', aspect: 'master', rows: ['Log Visit'] }), 'globalQuickAction', { componentLabel: 'Action', object: 'Global', rows: ['Log Visit'] }],
  [wb('tab:Demo_Docs', 'Web Tab', { component: 'CustomTab', rows: ['Docs'] }), 'customTab', { componentLabel: 'Web Tab', rows: ['Docs'] }],
  [wb('app:Demo_Sales', 'App', { component: 'CustomApplication', rows: ['Demo Sales'] }), 'customApplication', { componentLabel: 'App', rows: ['Demo Sales'] }],
  [wb('section:Demo_Gadget__c.Gadget Basics', 'Layout Section', { component: 'LayoutSection', object: 'Demo_Gadget__c', rows: ['Gadget Basics'] }), 'layoutSection', { componentLabel: 'Layout Section', object: 'Demo_Gadget__c', rows: ['Gadget Basics'] }],
];

test('Remove opens the Translate page at the one value, for each kind', () => {
  assert.deepEqual(CARDS.map(([r]) => workbenchTarget(r)?.kind), CARDS.map(([, kind]) => kind), 'each card is the kind it stands for');
  for (const [r, kind, want] of CARDS) {
    const link = workbenchRemoveLink(r.goto, 'fr');
    assert.ok(link, kind);
    assert.equal(link.path, SETUP.workbench, `${kind}: the Translate page`);
    assert.equal(link.autofill.page, 'workbench', kind);
    assert.equal(link.autofill.lang, 'fr', `${kind}: language`);
    assert.equal(link.autofill.remove, true, `${kind}: shows the steps to clear it`);
    for (const [k, v] of Object.entries(want)) assert.deepEqual(link.autofill[k], v, `${kind}: ${k}`);
  }
});

test('a layout section is cleared in the one page layout of its editor row', () => {
  const [section] = CARDS.find(([, kind]) => kind === 'layoutSection');
  assert.equal(workbenchRemoveLink(section.goto, 'de', 'Gadget Layout').autofill.parent, 'Gadget Layout');
  assert.equal(workbenchRemoveLink(section.goto, 'de').autofill.parent, undefined, 'no layout: every layout is searched');
  const picklist = CARDS.find(([, kind]) => kind === 'picklistValue')[0];
  assert.equal(workbenchRemoveLink(picklist.goto, 'de').autofill.parent, 'Finish', 'a picklist value keeps its field');
});

test('no Remove page without a Workbench card or a language', () => {
  const [field] = CARDS[0];
  assert.equal(workbenchRemoveLink(field.goto, ''), null);
  assert.equal(workbenchRemoveLink(field.goto, 'not a code'), null);
  assert.equal(workbenchRemoveLink({ page: 'label', labelId: '101000000000001AAA' }, 'fr'), null);
  assert.equal(workbenchRemoveLink({ page: 'override', componentLabel: 'Custom Field' }, 'fr'), null, 'package items are not edited in the panel');
  assert.equal(workbenchRemoveLink(null, 'fr'), null);
});

test('after Remove the editor reads the value again and shows it missing', async () => {
  const COT = (label) =>
    `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-fr</fullName><fields>${label}<name>Demo_Color__c</name></fields></records>`;
  let fields = '<label>Couleur</label>';
  globalThis.fetch = async (url, init) => {
    const body = String(init?.body || '');
    let inner;
    const u = decodeURIComponent(String(url));
    if (/FROM Organization/.test(u)) inner = { records: [{ LanguageLocaleKey: 'en_US' }], done: true };
    else if (/FROM Translation/.test(u)) inner = { records: [{ Language: 'fr', IsActive: true }], done: true };
    if (inner) return { ok: true, status: 200, json: async () => inner, text: async () => JSON.stringify(inner) };
    assert.match(body, /readMetadata/);
    const xml = `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${COT(fields)}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
    return { ok: true, status: 200, text: async () => xml };
  };
  const session = { host: 'demo.my.salesforce.com', sid: 'x' };
  const target = { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Color__c' };
  assert.equal((await rereadAfterRemove(session, target, 'fr')).items[0].values.fr, 'Couleur');
  fields = '<label><!-- Coat Color --></label>'; // cleared on the Translate page
  assert.equal((await rereadAfterRemove(session, target, 'fr')).items[0].values.fr, null);
});
