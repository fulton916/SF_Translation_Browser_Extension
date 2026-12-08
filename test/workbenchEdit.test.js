// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The panel's Translation Workbench editor (issue #29): which cards get an edit box, and what it reads and saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, SOURCE } from '../src/locator.js';
import { workbenchTarget, layoutsWithSection, loadWorkbenchEditor, saveWorkbenchEdit } from '../src/workbenchEdit.js';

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
    { name: 'acme__Grade__c', label: 'Grade', custom: true, type: 'string', picklistValues: [] },
    { name: 'Industry', label: 'Industry', custom: false, type: 'picklist', picklistValues: [{ label: 'Banking', value: 'Banking', active: true }] },
  ],
};
const top = (text) => locate({ text, org, describes: [gadget], hints: { selectionNames: [] } }).results[0];

test('Workbench cards from the locator get their save target', () => {
  assert.deepEqual(workbenchTarget(top('Coat Color')), { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Color__c' });
  assert.deepEqual(workbenchTarget(top('Pick the coat color.')), { kind: 'fieldHelp', object: 'Demo_Gadget__c', field: 'Demo_Color__c' });
  assert.deepEqual(workbenchTarget(top('Matte Look')), { kind: 'picklistValue', object: 'Demo_Gadget__c', field: 'Demo_Finish__c', value: 'Matte Look' }, 'the master label, as the Workbench lists it');
  assert.deepEqual(workbenchTarget(top('Deluxe Gadget')), { kind: 'recordType', object: 'Demo_Gadget__c', name: 'Demo_Deluxe' });
  assert.deepEqual(workbenchTarget(top('Shipped gadgets need a coat color.')), { kind: 'validationRule', object: 'Demo_Gadget__c', name: 'Demo_Color_Required' });
  assert.deepEqual(workbenchTarget(top('Flag Gadget')), { kind: 'quickAction', object: 'Demo_Gadget__c', name: 'Demo_Flag' });
});

test('no edit box where this save would be wrong', () => {
  assert.equal(workbenchTarget(top('Banking')), null, 'standard picklist: Standard Value Set, not CustomObjectTranslation');
  const pkg = top('Grade');
  assert.equal(pkg.goto.page, 'override');
  assert.equal(workbenchTarget(pkg), null, 'package items are translated on the Override page');
  assert.equal(workbenchTarget({ key: 'label:101000000000001AAA', source: SOURCE.LABEL, goto: { page: 'label' } }), null);
  assert.equal(workbenchTarget(null), null);
  const gvs = { key: 'picklist:Demo_Gadget__c.Demo_Region__c.North', source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Global Value Set', rows: ['North'] } };
  assert.equal(workbenchTarget(gvs), null);
  const stdHelp = { key: 'help:Account.Industry', source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Standard Field Help', object: 'Account' } };
  assert.equal(workbenchTarget(stdHelp), null);
  const stdApp = { key: 'app:LightningSales', source: SOURCE.WORKBENCH, title: 'Salesforce standard app LightningSales', goto: { page: 'workbench', componentLabel: 'App' } };
  assert.equal(workbenchTarget(stdApp), null);
  const pkgApp = { key: 'app:Console', source: SOURCE.WORKBENCH, title: 'App acme__Console', goto: { page: 'workbench', componentLabel: 'App' } };
  assert.equal(workbenchTarget(pkgApp), null);
});

test('sections, tabs, apps and global actions', () => {
  const wb = (key, componentLabel, extra = {}) => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel, ...extra } });
  assert.deepEqual(workbenchTarget(wb('section:Demo_Gadget__c.Gadget Basics', 'Layout Section', { object: 'Demo_Gadget__c' })), { kind: 'layoutSection', object: 'Demo_Gadget__c', section: 'Gadget Basics' });
  assert.deepEqual(workbenchTarget(wb('area:layoutSection', 'Layout Section', { object: 'Demo_Gadget__c', rows: ['Gadget Basics', 'Bases'] })), { kind: 'layoutSection', object: 'Demo_Gadget__c', section: 'Gadget Basics' });
  assert.equal(workbenchTarget(wb('area:layoutSection', 'Layout Section', { object: null, rows: ['X'] })), null);
  assert.deepEqual(workbenchTarget(wb('tab:Demo_Docs', 'Web Tab')), { kind: 'customTab', name: 'Demo_Docs' });
  assert.deepEqual(workbenchTarget({ ...wb('app:Demo_Sales', 'App'), title: 'App Demo_Sales' }), { kind: 'customApplication', name: 'Demo_Sales' });
  assert.deepEqual(workbenchTarget(wb('qa:Demo_Log', 'Action', { object: 'Global' })), { kind: 'globalQuickAction', name: 'Demo_Log' });
  assert.deepEqual(workbenchTarget(wb('field:Demo_Gadget__c.Demo_Owner__c', 'Custom Field', { aspect: 'relationshiplabel' })), { kind: 'relationshipLabel', object: 'Demo_Gadget__c', field: 'Demo_Owner__c' });
  assert.equal(workbenchTarget(wb('tab:Bad Name', 'Web Tab')), null, 'not an API name');
});

const COT = (lang, basics) =>
  `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-${lang}</fullName>` +
  `<layouts><layout>Gadget Layout</layout><sections><label>${basics}</label><section>Gadget Basics</section></sections></layouts>` +
  '<layouts><layout>Other Layout</layout><sections><label><!-- Other --></label><section>Other</section></sections></layouts>' +
  '<layouts><layout>Gadget (Test) Layout</layout><sections><label><!-- Gadget Basics --></label><section>Gadget Basics</section></sections></layouts></records>';
const soapReply = (inner) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${inner}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;

test('layoutsWithSection lists every layout that has the section name', () => {
  assert.deepEqual(layoutsWithSection(COT('fr', 'Bases'), 'Gadget Basics'), ['Gadget Layout', 'Gadget (Test) Layout']);
  assert.deepEqual(layoutsWithSection(COT('fr', 'Bases'), 'Nope'), []);
});

function mockOrg() {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url));
    calls.push({ url: u, body: init?.body || '' });
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }, { Language: 'es', IsActive: false }, { Language: 'en_US', IsActive: true }] }) };
    if (/upsertMetadata/.test(init?.body || '')) return { ok: true, status: 200, text: async () => '<upsertMetadataResponse><result><success>true</success></result></upsertMetadataResponse>' };
    const body = init?.body || '';
    const recs = [...body.matchAll(/<s:fullNames>Demo_Gadget__c-(\w+)<\/s:fullNames>/g)].map((m) => COT(m[1], m[1] === 'fr' ? 'Bases' : '<!-- Gadget Basics -->'));
    return { ok: true, status: 200, text: async () => soapReply(recs.join('')) };
  };
  return calls;
}

test('the editor offers active languages without the org default, one item per layout of a section', async () => {
  mockOrg();
  const ed = await loadWorkbenchEditor({ host: 'demo.my.salesforce.com', sid: 's' }, { kind: 'layoutSection', object: 'Demo_Gadget__c', section: 'Gadget Basics' });
  assert.deepEqual(ed.languages.map((l) => l.code).sort(), ['de', 'fr'], 'inactive es and the default en_US are left out');
  assert.deepEqual(ed.items.map((i) => i.layout), ['Gadget Layout', 'Gadget (Test) Layout']);
  assert.deepEqual(ed.items[0].values, { fr: 'Bases', de: null });
  assert.deepEqual(ed.items[1].values, { fr: null, de: null });
  assert.equal(ed.items[0].target.layout, 'Gadget Layout');
  // Each item carries its kind's limit for the edit box (issue #101).
  for (const i of ed.items) {
    assert.equal(i.max, 80);
    assert.equal(i.tooLong, 'Layout section translations hold at most 80 characters.');
  }
});

test('a save writes one layout and returns the editor read again', async () => {
  const calls = mockOrg();
  const res = await saveWorkbenchEdit({ host: 'demo.my.salesforce.com', sid: 's' }, { kind: 'layoutSection', object: 'Demo_Gadget__c', section: 'Gadget Basics', layout: 'Gadget Layout' }, 'fr', 'Bases');
  assert.equal(res.saved, 'Bases');
  assert.equal(res.readBack, true);
  assert.equal(res.editor.items.length, 2, 'all layouts again, not only the one saved');
  const ups = calls.filter((c) => /upsertMetadata/.test(c.body));
  assert.equal(ups.length, 1);
  assert.match(ups[0].body, /<s:layouts><s:layout>Gadget Layout<\/s:layout><s:sections><s:label>Bases<\/s:label><s:section>Gadget Basics<\/s:section><\/s:sections><\/s:layouts>/);
});
