// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The panel's Translation Workbench editor (issue #29): which cards get an edit box, and what it reads and saves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, SOURCE } from '../src/locator.js';
import { workbenchTarget, layoutsWithSection, loadWorkbenchEditor, saveWorkbenchEdit, workbenchSavedNote } from '../src/workbenchEdit.js';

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
  const pkg = top('Grade');
  assert.equal(pkg.goto.page, 'override');
  assert.equal(workbenchTarget(pkg), null, 'package items are translated on the Override page');
  assert.equal(workbenchTarget({ key: 'label:101000000000001AAA', source: SOURCE.LABEL, goto: { page: 'label' } }), null);
  assert.equal(workbenchTarget(null), null);
  const gvs = { key: 'picklist:Demo_Gadget__c.Demo_Region__c.North', source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Global Value Set', rows: ['North'] } };
  assert.equal(workbenchTarget(gvs), null, 'a global value set card without the set name');
  assert.equal(workbenchTarget({ ...gvs, valueSet: 'acme__Regions' }), null, "a package's global value set");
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

// Issue #90: a related list title is the Related List Label of the child object's lookup field.
const account = { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, fields: [], recordTypeInfos: [], quickActions: [] };
const relatedList = (child, o = org) =>
  locate({
    text: 'Account Gadgets (1)', org: o, describes: [account],
    hints: { tags: ['span', 'a', 'h2', 'lst-related-list-single-container', 'flexipage-component2'], listHeader: true, componentIds: ['force_relatedListContainer'], relatedListApi: 'Demo_Gadgets__r' },
    pageComponent: {
      page: null, id: null, component: 'force:relatedListSingleContainer', label: null, props: { relatedListApiName: 'Demo_Gadgets__r' },
      child: { childSObject: 'Demo_Gadget__c', field: 'Demo_Account__c', relationshipName: 'Demo_Gadgets__r', fieldLabel: 'Gadget Account', objectLabel: 'Gadget', ...child },
    },
  }).results[0];

test('a related list title card saves the Related List Label of its lookup field', () => {
  const r = relatedList({});
  assert.equal(r.key, 'rellist:Demo_Gadget__c.Demo_Account__c');
  assert.deepEqual(workbenchTarget(r), { kind: 'relationshipLabel', object: 'Demo_Gadget__c', field: 'Demo_Account__c' });
  assert.deepEqual(workbenchTarget(relatedList({ childSObject: 'Contact', objectLabel: 'Contact' })), { kind: 'relationshipLabel', object: 'Contact', field: 'Demo_Account__c' }, 'a custom lookup on a standard object');
  assert.deepEqual(workbenchTarget(relatedList({}, { ...org, userLanguage: 'fr' })), workbenchTarget(r), 'the same target in another language');
});

test('no edit box on a related list title of a package field or a standard field', () => {
  const pkg = relatedList({ field: 'acme__Account__c' });
  assert.equal(pkg.key, 'rellist:Demo_Gadget__c.acme__Account__c');
  assert.equal(pkg.goto.page, 'override');
  assert.equal(workbenchTarget(pkg), null);
  const std = relatedList({ field: 'ParentId' });
  assert.equal(std.key, 'rellist:Demo_Gadget__c.ParentId');
  assert.equal(workbenchTarget(std), null);
});

test('the list of a custom lookup on Activity is translated on Activity, not on LookedUpFromActivity', () => {
  const r = relatedList({ childSObject: 'LookedUpFromActivity', objectLabel: 'Lookups from Activity' });
  assert.deepEqual(workbenchTarget(r), { kind: 'relationshipLabel', object: 'Activity', field: 'Demo_Account__c' });
  assert.equal(r.goto.object, 'Activity');
  assert.ok(r.steps.includes('Object: Activity'));
  assert.ok(!JSON.stringify(r).includes('LookedUp') && !JSON.stringify(r).includes('Lookups from'));
});

// Issue #103: global and standard value set values.
test('a global value set value saves through its set; a standard picklist value through its standard value set', () => {
  const regions = { ...org, valueSets: { 'Demo_Gadget__c.Demo_Region__c': { name: 'Demo_Regions', label: 'Regions', namespace: null } } };
  const g2 = { ...gadget, fields: [...gadget.fields, { name: 'Demo_Region__c', label: 'Region', custom: true, type: 'picklist', picklistValues: [{ label: 'North Zone', value: 'North', active: true }] }] };
  const r = locate({ text: 'North Zone', org: regions, describes: [g2], hints: { selectionNames: [] } }).results[0];
  assert.equal(r.goto.componentLabel, 'Global Value Set');
  assert.deepEqual(workbenchTarget(r), { kind: 'globalValueSetValue', valueSet: 'Demo_Regions', value: 'North Zone' }, 'the master label, as the Workbench lists it');
  const withIndustry = { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, fields: [{ name: 'Industry', label: 'Industry', custom: false, type: 'picklist', picklistValues: [{ label: 'Banking', value: 'Banking', active: true }] }] };
  const std = locate({ text: 'Banking', org: { ...org, objects: [...org.objects, { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }] }, describes: [withIndustry], hints: { selectionNames: [] } }).results[0];
  assert.deepEqual(workbenchTarget(std), { kind: 'standardValueSetValue', object: 'Account', field: 'Industry', value: 'Banking' });
  assert.equal(workbenchTarget(top('Banking')), null, 'a custom object has no standard value set');
});

// Issue #137: a Metadata API save of a Forecast Category translation was stored but not shown to users until a later
// save on the Workbench page (scratch org, over 90 minutes), so the panel offers no edit there; Go to translation opens the row.
test('Forecast Category values offer no Edit translations; the card still opens the Workbench row', () => {
  const fc = { name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false, fields: [{ name: 'ForecastCategoryName', label: 'Forecast Category', custom: false, type: 'picklist', picklistValues: [{ label: 'Best Case', value: 'Best Case', active: true }] }] };
  const r = locate({ text: 'Best Case', org: { ...org, objects: [...org.objects, { name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false }] }, describes: [fc], hints: { selectionNames: [] } }).results[0];
  assert.equal(r.key, 'picklist:Opportunity.ForecastCategoryName.Best Case');
  assert.equal(r.goto.componentLabel, 'Picklist Value');
  assert.equal(workbenchTarget(r), null);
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

test('a related list title: one upsert with the lookup field and its label, then read back', async () => {
  const calls = [];
  let label = '<!-- Account Gadgets -->';
  globalThis.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url));
    const body = init?.body || '';
    calls.push(body);
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }] }) };
    if (/upsertMetadata/.test(body)) {
      label = /<s:relationshipLabel>([^<]*)</.exec(body)[1];
      return { ok: true, status: 200, text: async () => '<upsertMetadataResponse><result><success>true</success></result></upsertMetadataResponse>' };
    }
    return { ok: true, status: 200, text: async () => soapReply(`<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-fr</fullName><fields><label>Compte</label><name>Demo_Account__c</name><relationshipLabel>${label}</relationshipLabel></fields></records>`) };
  };
  const session = { host: 'demo.my.salesforce.com', sid: 's' };
  const target = workbenchTarget(relatedList({}));
  const ed = await loadWorkbenchEditor(session, target);
  assert.deepEqual(ed.items[0].values, { fr: null });
  assert.equal(ed.items[0].max, 80);
  const res = await saveWorkbenchEdit(session, target, 'fr', 'Gadgets du compte');
  assert.equal(res.saved, 'Gadgets du compte');
  assert.equal(res.readBack, true);
  assert.deepEqual(res.editor.items[0].values, { fr: 'Gadgets du compte' });
  const ups = calls.filter((b) => /upsertMetadata/.test(b));
  assert.equal(ups.length, 1);
  assert.match(ups[0], /<s:fullName>Demo_Gadget__c-fr<\/s:fullName><s:fields><s:name>Demo_Account__c<\/s:name><s:relationshipLabel>Gadgets du compte<\/s:relationshipLabel><\/s:fields>/);
});

test('a standard picklist value: the editor finds the standard value set, then reads StandardValueSetTranslation', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url));
    calls.push({ url: u, body: init?.body || '' });
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }] }) };
    if (/FROM StandardValueSet/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ MasterLabel: 'LeadSource' }] }) };
    return { ok: true, status: 200, text: async () => soapReply('<records xsi:type="StandardValueSetTranslation"><fullName>LeadSource-fr</fullName><valueTranslation><masterLabel>Web</masterLabel><translation>Site web</translation></valueTranslation></records>') };
  };
  const ed = await loadWorkbenchEditor({ host: 'demo.my.salesforce.com', sid: 's' }, { kind: 'standardValueSetValue', object: 'Contact', field: 'LeadSource', value: 'Web' });
  assert.match(calls.find((c) => /FROM StandardValueSet/.test(c.url)).url, /MasterLabel IN \('ContactLeadSource','LeadSource'\)/);
  assert.deepEqual(ed.items[0].target, { kind: 'standardValueSetValue', object: 'Contact', field: 'LeadSource', value: 'Web', valueSet: 'LeadSource' }, 'the save target names the set');
  assert.deepEqual(ed.items[0].values, { fr: 'Site web' });
  assert.equal(ed.items[0].max, 255);
  assert.match(calls.at(-1).body, /<s:type>StandardValueSetTranslation<\/s:type><s:fullNames>LeadSource-fr<\/s:fullNames>/);
});

test('a standard picklist value save returns the note: users see it after a Workbench page save (issue #54)', async () => {
  let stored = 'Site web';
  globalThis.fetch = async (url, init) => {
    const u = decodeURIComponent(String(url));
    const body = init?.body || '';
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }] }) };
    if (/FROM StandardValueSet/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ MasterLabel: 'LeadSource' }] }) };
    if (/upsertMetadata/.test(body)) {
      stored = /<s:translation>([^<]*)</.exec(body)[1];
      return { ok: true, status: 200, text: async () => '<upsertMetadataResponse><result><success>true</success></result></upsertMetadataResponse>' };
    }
    return { ok: true, status: 200, text: async () => soapReply(`<records xsi:type="StandardValueSetTranslation"><fullName>LeadSource-fr</fullName><valueTranslation><masterLabel>Web</masterLabel><translation>${stored}</translation></valueTranslation></records>`) };
  };
  const target = { kind: 'standardValueSetValue', object: 'Contact', field: 'LeadSource', value: 'Web', valueSet: 'LeadSource' };
  const res = await saveWorkbenchEdit({ host: 'demo.my.salesforce.com', sid: 's' }, target, 'fr', 'Site internet');
  assert.equal(res.saved, 'Site internet');
  assert.equal(res.note, workbenchSavedNote(target));
  assert.match(res.note, /^Users see standard picklist values saved here after the next translation changed and saved on the Translation Workbench page\. To show it now, translate your next value of this picklist on that page: click Go to translation on this card/);
});

test('only a standard picklist value gets the Workbench page note', () => {
  assert.equal(workbenchSavedNote({ kind: 'picklistValue', object: 'Demo_Gadget__c', field: 'Demo_Color__c', value: 'Red' }), null);
  assert.equal(workbenchSavedNote({ kind: 'globalValueSetValue', valueSet: 'Colors', value: 'Red' }), null);
  assert.equal(workbenchSavedNote({ kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Color__c' }), null);
  assert.equal(workbenchSavedNote(null), null);
  // No hedging words in the panel (feedback: panel wording never doubtful).
  assert.doesNotMatch(workbenchSavedNote({ kind: 'standardValueSetValue', valueSet: 'LeadSource', value: 'Web' }), /\b(may|might|probably|could|should)\b/i);
});

test('a standard picklist with no standard value set says so in plain words', async () => {
  globalThis.fetch = async (url) => {
    const u = decodeURIComponent(String(url));
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }] }) };
    return { ok: true, status: 200, json: async () => ({ done: true, records: [] }) };
  };
  await assert.rejects(loadWorkbenchEditor({ host: 'demo.my.salesforce.com', sid: 's' }, { kind: 'standardValueSetValue', object: 'Opportunity', field: 'ForecastCategoryName', value: 'Pipeline' }), {
    message: 'Opportunity.ForecastCategoryName has no standard value set, so the panel cannot save its values. Use Go to translation.',
  });
});
