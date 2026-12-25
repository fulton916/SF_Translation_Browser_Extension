// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// An org with a registered namespace of its own (issue #116): acme here. Its own items carry the prefix and are still
// its own; the package pkg's are not. The name formats are the ones a Developer Edition org with a namespace gave
// (Dec 2026): rows and listMetadata without the prefix, describe and readMetadata with it, retrieved files without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, isOwnItem } from '../src/report.js';
import { buildGotoUrl, locate, namespaceOf, SOURCE } from '../src/locator.js';
import { inNamespace, isPackaged, ownRows, ownWhere, plainName, qualify, qualifyFullName, withPlainNames } from '../src/ownNamespace.js';
import { loadMissingTranslations, objectsToCheck, ownReportTypes, reportObjects, withOwnNamespace } from '../src/reportApi.js';
import { saveTarget } from '../src/reportSave.js';
import { loadWorkbenchEditor, workbenchRemoveLink, workbenchTarget } from '../src/workbenchEdit.js';
import { loadFlowScreens, loadOrgData, loadOwnNamespace, loadValueSet } from '../src/sfApi.js';
import { itemScope } from '../src/accessScope.js';
import { listMetadataNames, loadButtons, loadFieldSets, loadScreenFlows } from '../src/orgIndex.js';
import { loadLabelEditor } from '../src/labelEdit.js';
import { loadOrgIndex } from '../src/orgIndex.js';

// ---------- a fake org ----------

/** A zip of stored (uncompressed) files. */
function storedZip(files) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(n.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(n.length, 28);
    head.writeUInt32LE(at, 42);
    locals.push(local, n, data);
    central.push(head, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, end]);
}

const own = (row) => ({ ...row, NamespacePrefix: 'acme' });
const pkg = (row) => ({ ...row, NamespacePrefix: 'pkg' });
const ACCOUNT = { QualifiedApiName: 'Account' };
const ROWS = [
  [/FROM Translation$/, [{ Language: 'en_US', IsActive: true }, { Language: 'fr', IsActive: true }]],
  [/FROM ExternalString$/, [own({ Id: '101000000000001AAA', Name: 'Bye', Value: 'Bye now', Language: 'en_US' }), pkg({ Id: '101000000000002AAA', Name: 'Hi', Value: 'Hi there', Language: 'en_US' })]],
  [/FROM TabDefinition/, [{ Name: 'acme__Help', Label: 'Help Desk', IsCustom: true, SobjectName: '000000000000000' }]],
  [/FROM CustomTab /, [own({ DeveloperName: 'Help' }), pkg({ DeveloperName: 'Guide' })]],
  [/FROM AppMenuItem/, [own({ Label: 'Paint Shop', Name: 'Paint', Type: 'TabSet' }), pkg({ Label: 'Their App', Name: 'Theirs', Type: 'TabSet' })]],
  [/FROM CustomApplication /, [own({ DeveloperName: 'Paint' }), pkg({ DeveloperName: 'Theirs' })]],
  [/FROM CustomField /, [own({ EntityDefinition: ACCOUNT }), pkg({ EntityDefinition: { QualifiedApiName: 'Contact' } })]],
  [/FROM ValidationRule/, [own({ Id: '03d000000000001AAA', ValidationName: 'Need_SLA', ErrorMessage: 'Pick an SLA.', EntityDefinition: ACCOUNT }), pkg({ Id: '03d000000000002AAA', ValidationName: 'Their_Rule', ErrorMessage: 'Not theirs.', EntityDefinition: ACCOUNT })]],
  [/FROM WebLink$/, [own({ Name: 'Billing', MasterLabel: 'Billing', PageOrSobjectType: 'Account' }), pkg({ Name: 'Ship', MasterLabel: 'Ship it', PageOrSobjectType: 'Account' })]],
  [/FROM QuickActionDefinition /, [own({ DeveloperName: 'Paint_It', MasterLabel: 'Paint it', SobjectType: 'Account' }), own({ DeveloperName: 'Log_Paint', MasterLabel: 'Log paint', SobjectType: 'Global' }), pkg({ DeveloperName: 'Pkg_Do', MasterLabel: 'Do it', SobjectType: 'Account' })]],
  [/FROM Layout WHERE/, [own({ Name: 'My__Odd Layout', TableEnumOrId: 'Account', EntityDefinition: ACCOUNT, CreatedDate: 'a', LastModifiedDate: 'b' })]],
  [/FROM FieldSet$/, [own({ DeveloperName: 'Basics', MasterLabel: 'The basics', EntityDefinition: ACCOUNT }), pkg({ DeveloperName: 'Extras', MasterLabel: 'Their extras', EntityDefinition: ACCOUNT })]],
  [/FROM GlobalValueSet /, [own({ DeveloperName: 'Region', MasterLabel: 'Region' }), pkg({ DeveloperName: 'Zone', MasterLabel: 'Zone' })]],
  [/FROM RecordType WHERE NamespacePrefix != null/, [{ Id: '012000000000002AAA', NamespacePrefix: 'pkg' }]],
  [/FROM Prompt$/, [own({ Id: '0qX000000000001AAA', DeveloperName: 'Tour', MasterLabel: 'Tour' })]],
  [/FROM PromptVersion$/, [{ Id: '0qY000000000001AAA', ParentId: '0qX000000000001AAA', MasterLabel: 'Tour', Title: 'Welcome', StepNumber: null, VersionNumber: 1 }]],
  [/FROM FlowDefinitionView /, [
    own({ ApiName: 'Intake', DurableId: '300000000000001AAA', Label: 'Intake', ActiveVersionId: '301000000000001AAA', LatestVersionId: '301000000000001AAA', ProcessType: 'Flow', VersionNumber: 2 }),
    pkg({ ApiName: 'Theirs', DurableId: '300000000000002AAA', Label: 'Theirs', ActiveVersionId: '301000000000002AAA', LatestVersionId: '301000000000002AAA', ProcessType: 'Flow', VersionNumber: 1 }),
  ]],
];
const names = (...list) => list.map((n) => `<name>${n}</name>`);
const objectFile = (lang) =>
  `<records xsi:type="CustomObjectTranslation"><fullName>Account-${lang}</fullName>
   <fields><help><!-- Service level --></help><label><!-- SLA --></label><name>acme__SLA__c</name><picklistValues><masterLabel>Gold</masterLabel><translation><!-- Gold --></translation></picklistValues></fields>
   <fields><label><!-- Rank --></label><name>pkg__Rank__c</name></fields>
   <layouts><layout>acme__My__Odd Layout</layout><sections><label><!-- Paint --></label><section>Paint</section></sections></layouts>
   <validationRules><errorMessage><!-- Pick an SLA. --></errorMessage><name>acme__Need_SLA</name></validationRules>
   <validationRules><errorMessage><!-- Not theirs. --></errorMessage><name>pkg__Their_Rule</name></validationRules>
   <quickActions><label><!-- Paint it --></label><name>acme__Paint_It</name></quickActions>
   <webLinks><label><!-- Billing --></label><name>acme__Billing</name></webLinks>
   <webLinks><label><!-- Ship --></label><name>pkg__Ship</name></webLinks>
   <fieldSets><label><!-- The basics --></label><name>acme__Basics</name></fieldSets></records>`;
const flowEntry = (name) => `<flowDefinitions><flows><screens><fields><fieldText><!-- Shade --></fieldText><name>Shade</name></fields><name>Pick</name></screens></flows><fullName>${name}</fullName></flowDefinitions>`;
/** A Translations file: retrieved (own names without the prefix) or read with readMetadata (`p`: 'acme__'). */
const translationsFile = (p) =>
  `<customApplications><label><!-- Paint Shop --></label>${names(`${p}Paint`)}</customApplications>
   <customTabs><label><!-- Help Desk --></label>${names(`${p}Help`)}</customTabs>${flowEntry(`${p}Intake`)}
   <prompts>${names(`${p}Tour`)}<promptVersions><name>Tour</name></promptVersions></prompts>
   <quickActions><label><!-- Log paint --></label>${names(`${p}Log_Paint`)}</quickActions>
   <reportTypes><label><!-- Paints --></label>${names(`${p}Paints`)}</reportTypes>`;
const FLOW = '<label>Intake</label><processType>Flow</processType><screens><name>Pick</name><label>Pick</label><fields><name>Shade</name><fieldText>Shade</fieldText><fieldType>InputField</fieldType></fields></screens>';
const METADATA = {
  'Account-en_US': objectFile('en_US'),
  'Account-fr': objectFile('fr'),
  'acme__Region-fr': '<records xsi:type="GlobalValueSetTranslation"><fullName>acme__Region-fr</fullName><valueTranslation><masterLabel>North</masterLabel><translation><!-- North --></translation></valueTranslation></records>',
  'acme__Intake-2': `<records xsi:type="Flow"><fullName>acme__Intake-2</fullName>${FLOW}</records>`,
  en_US: `<records xsi:type="Translations"><fullName>en_US</fullName>${translationsFile('acme__')}</records>`,
  fr: `<records xsi:type="Translations"><fullName>fr</fullName>${translationsFile('acme__')}</records>`,
};
const LISTED = {
  ReportType: [['Paints', 'acme'], ['pkg__Theirs', 'pkg']],
  Layout: [['Account-My__Odd Layout', 'acme'], ['Account-pkg__Their Layout', 'pkg', 'installed']],
};
const listed = (type) => (LISTED[type] || []).map(([n, ns, state = 'unmanaged']) => `<result><fullName>${n}</fullName><id>1</id><manageableState>${state}</manageableState><namespacePrefix>${ns}</namespacePrefix></result>`).join('');

let count = 0;
/** Points fetch at the fake org; `retrieve` false: every retrieve fails. Returns { session, urls, bodies }. */
function fakeOrg({ namespace = 'acme', retrieve = true, unread = false } = {}) {
  const urls = [];
  const bodies = [];
  const json = (records) => ({ ok: true, json: async () => ({ done: true, records }) });
  const soap = (inner) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body><r>${inner}</r></soapenv:Body></soapenv:Envelope>` });
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      const body = String(init.body);
      bodies.push(body);
      if (/<s:describeMetadata>/.test(body)) return soap('<result><metadataObjects><xmlName>CustomLabels</xmlName></metadataObjects></result>');
      if (/<s:retrieve>/.test(body)) return retrieve ? soap('<result><id>09S000000000001AAA</id></result>') : { ok: false, status: 500, text: async () => '<faultstring>no</faultstring>' };
      if (/<s:checkRetrieveStatus>/.test(body)) {
        const root = (tag, inner) => `<?xml version="1.0" encoding="UTF-8"?>\n<${tag} xmlns="http://soap.sforce.com/2006/04/metadata">${inner}</${tag}>`;
        const translations = root('Translations', translationsFile(''));
        const files = { 'translations/en_US.translation': translations, 'translations/fr.translation': translations, 'flows/Intake.flow': root('Flow', FLOW), 'reportTypes/Paints.reportType': root('ReportType', '<label>Paints</label><description>All paints</description>') };
        return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${storedZip(files).toString('base64')}</zipFile></result>`);
      }
      const type = /<s:type>(\w+)<\/s:type>/.exec(body)[1];
      if (/<s:listMetadata>/.test(body)) return soap(listed(type));
      return soap(`<result>${[...body.matchAll(/<s:fullNames>([^<]+)</g)].map((m) => METADATA[m[1]] || '').join('')}</result>`);
    }
    urls.push(url);
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [{ name: 'Account', label: 'Account' }, { name: 'Contact', label: 'Contact' }] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    if (unread && /NamespacePrefix FROM Organization$/.test(url)) return { ok: false, status: 503, text: async () => '[{"message":"busy","errorCode":"SERVER_UNAVAILABLE"}]' };
    if (/FROM Organization/.test(url)) return json([{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US', NamespacePrefix: namespace }]);
    const rows = ROWS.find(([re]) => re.test(url))?.[1] || [];
    // The rows Salesforce would give for the query's NamespacePrefix filter.
    const filter = /NamespacePrefix = null OR [\w.]*NamespacePrefix = '(\w+)'/.exec(url);
    if (filter) return json(rows.filter((r) => !r.NamespacePrefix || r.NamespacePrefix === filter[1]));
    return json(/NamespacePrefix = null/.test(url) ? rows.filter((r) => !r.NamespacePrefix) : rows);
  };
  return { session: { host: `acme${++count}.my.salesforce.com`, sid: 's' }, urls, bodies };
}

// ---------- names ----------

test('#116: names with and without the org\'s own namespace; without one, nothing changes', () => {
  assert.equal(namespaceOf('acme__SLA__c', 'acme'), null);
  assert.equal(namespaceOf('Account.acme__Billing', 'acme'), null);
  assert.equal(namespaceOf('pkg__SLA__c', 'acme'), 'pkg');
  assert.equal(namespaceOf('acme__SLA__c'), 'acme');
  assert.equal(isOwnItem('acme__SLA__c', 'acme'), true);
  assert.equal(isOwnItem('acmeplus__SLA__c', 'acme'), false);
  assert.deepEqual([qualify('SLA__c', 'acme'), qualify('acme__SLA__c', 'acme'), qualify('SLA__c', null)], ['acme__SLA__c', 'acme__SLA__c', 'SLA__c']);
  assert.deepEqual([inNamespace('Help', 'acme'), inNamespace('pkg__Help', 'acme'), inNamespace('Help', null), inNamespace(undefined, 'acme')], ['acme__Help', 'pkg__Help', 'Help', undefined]);
  assert.deepEqual([plainName('acme__SLA__c', 'acme'), plainName('pkg__SLA__c', 'acme'), plainName('acme__SLA__c', null)], ['SLA__c', 'pkg__SLA__c', 'acme__SLA__c']);
  assert.deepEqual([isPackaged('acme__Help', 'acme'), isPackaged('pkg__Help', 'acme'), isPackaged('acme__Help'), isPackaged('Help')], [false, true, true, false]);
  assert.deepEqual([ownWhere(null), ownWhere('acme')], ['NamespacePrefix = null', "(NamespacePrefix = null OR NamespacePrefix = 'acme')"]);
  assert.equal(qualifyFullName('Layout', 'Account-Account Layout', 'acme'), 'Account-acme__Account Layout');
  assert.equal(qualifyFullName('Layout', 'Widget__c-Widget Layout', 'acme'), 'acme__Widget__c-acme__Widget Layout');
  assert.equal(qualifyFullName('SharingReason', 'Widget__c.Partner__c', 'acme'), 'acme__Widget__c.acme__Partner__c');
  assert.equal(qualifyFullName('ReportType', 'Paints', 'acme'), 'acme__Paints');
  assert.deepEqual(withPlainNames(['Billing', 'acme__Billing'], 'acme'), ['Billing', 'acme__Billing']);
  const rows = [own({ Name: 'A' }), pkg({ Name: 'B' }), { Name: 'C', NamespacePrefix: null }];
  assert.deepEqual(ownRows(rows, 'acme', 'Name'), [{ Name: 'acme__A', NamespacePrefix: null }, pkg({ Name: 'B' }), { Name: 'C', NamespacePrefix: null }]);
  assert.equal(ownRows(rows, null, 'Name'), rows);
});

test('#116: Organization.NamespacePrefix is read once per org; a failed read is an error and is not kept', async () => {
  const { session, urls } = fakeOrg();
  assert.deepEqual(await Promise.all([loadOwnNamespace(session), loadOwnNamespace(session)]), ['acme', 'acme']);
  assert.equal(await loadOwnNamespace(session), 'acme');
  assert.equal(urls.length, 1);
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"no","errorCode":"X"}]' });
  const failing = { host: 'acme-fail.my.salesforce.com', sid: 's' };
  await assert.rejects(loadOwnNamespace(failing), (e) => e.status === 400);
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '[{"message":"no","errorCode":"INVALID_SESSION_ID"}]' });
  await assert.rejects(loadOwnNamespace(failing), (e) => e.status === 401);
  assert.equal(await loadOwnNamespace(fakeOrg({ namespace: null }).session), null);
});

// ---------- lookup and Edit translations ----------

const field = (name, label) => ({ name, label, custom: true, type: 'picklist', inlineHelpText: null, picklistValues: [{ value: 'Gold', label: `${label} Gold`, active: true }] });
const describes = [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, fields: [field('acme__SLA__c', 'SLA'), field('pkg__Rank__c', 'Rank')], recordTypeInfos: [], quickActions: [{ name: 'acme__LogACall', label: 'Log a Call' }, { name: 'acme__Log_Paint', label: 'Log paint' }] }];
async function lookup(text, options = {}) {
  const { session } = fakeOrg(options);
  const org = await loadOrgData(session);
  org.orgIndex = { at: 1, buttons: await loadButtons(session), fieldSets: await loadFieldSets(session) };
  const { results } = locate({ text, hints: {}, org, describes, labelTranslations: [], dataTranslations: [] });
  return { org, results, edit: (r) => workbenchTarget(r, org.namespace) };
}

test('#116 lookup: an own custom field gives a Translation Workbench card with Edit translations; a package field keeps Override', async () => {
  const mine = await lookup('SLA');
  const card = mine.results.find((r) => r.key === 'field:Account.acme__SLA__c');
  assert.equal(card.source, SOURCE.WORKBENCH);
  assert.equal(card.goto.page, 'workbench');
  assert.ok(!(card.notes || []).some((n) => /package/.test(n)));
  assert.deepEqual(mine.edit(card), { kind: 'fieldLabel', object: 'Account', field: 'acme__SLA__c' });

  const theirs = await lookup('Rank');
  const pkgCard = theirs.results.find((r) => r.key === 'field:Account.pkg__Rank__c');
  assert.equal(pkgCard.source, SOURCE.OVERRIDE);
  assert.equal(pkgCard.goto.package, 'pkg');
  assert.equal(theirs.edit(pkgCard), null);

  // The same field in an org that installed it: a package's.
  const elsewhere = await lookup('SLA', { namespace: null });
  assert.equal(elsewhere.results.find((r) => r.key === 'field:Account.acme__SLA__c').source, SOURCE.OVERRIDE);
});

test('#116 lookup: own labels, apps, tabs, rules, buttons and field sets are the org\'s own, saved with the prefix', async () => {
  const cards = [
    ['Paint Shop', 'app:acme__Paint', { kind: 'customApplication', name: 'acme__Paint' }],
    ['Help Desk', 'tab:acme__Help', { kind: 'customTab', name: 'acme__Help' }],
    ['Pick an SLA.', 'vr:03d000000000001AAA', { kind: 'validationRule', object: 'Account', name: 'acme__Need_SLA' }],
    ['Billing', 'btn:Account.acme__Billing', { kind: 'webLink', object: 'Account', name: 'acme__Billing' }],
    ['The basics', 'fs:Account.acme__Basics', { kind: 'fieldSet', object: 'Account', name: 'acme__Basics' }],
    ['Log paint', 'qa:acme__Log_Paint', { kind: 'globalQuickAction', name: 'acme__Log_Paint' }],
  ];
  for (const [text, key, target] of cards) {
    const { results, edit } = await lookup(text);
    const r = results.find((x) => x.key === key);
    assert.ok(r, `${key} in ${results.map((x) => x.key)}`);
    assert.equal(r.source, SOURCE.WORKBENCH, key);
    assert.deepEqual(edit(r), target, key);
  }
  for (const [text, key] of [['Ship it', 'btn:Account.pkg__Ship'], ['Their extras', 'fs:Account.pkg__Extras'], ['Not theirs.', 'vr:03d000000000002AAA'], ['Their App', 'app:Theirs']]) {
    const { results, edit } = await lookup(text);
    const r = results.find((x) => x.key === key);
    assert.ok(r, key);
    assert.equal(edit(r), null, key);
  }
  const label = (await lookup('Bye now')).results.find((r) => r.key === 'label:101000000000001AAA');
  assert.equal(label.pkg, null);
  assert.equal(label.goto.namespace, null);
  assert.ok(!label.notes.some((n) => /Managed package/.test(n)));
  // Salesforce's standard global actions carry the own prefix too: still Salesforce's text.
  assert.equal((await lookup('Log a Call')).results[0].source, SOURCE.SALESFORCE);
});

test('#116: Go to translation looks for an own name with and without the prefix', async () => {
  const { results } = await lookup('Billing');
  const goto = results.find((r) => r.key === 'btn:Account.acme__Billing').goto;
  const { autofill } = buildGotoUrl(goto, 'fr');
  assert.deepEqual(autofill.rows, ['acme__Billing', 'Billing']);
  assert.ok(!('ownNamespace' in autofill));
  const section = buildGotoUrl({ page: 'workbench', rows: ['Paint'], parent: 'acme__My Layout', ownNamespace: 'acme' }, 'fr').autofill;
  assert.deepEqual(section.parents, ['acme__My Layout', 'My Layout']);
  // Remove opens one layout's row: that layout, in both forms, also when the card names another.
  const card = { page: 'workbench', component: 'LayoutSection', rows: ['Paint'], parent: 'acme__Other', parents: ['acme__Other'], ownNamespace: 'acme' };
  const remove = workbenchRemoveLink(card, 'fr', 'acme__My Layout').autofill;
  assert.deepEqual([remove.parents, remove.remove], [['acme__My Layout', 'My Layout'], true]);
});

test('#116 Edit translations: own items of each kind whose card names them, and no package item', () => {
  const card = (key, componentLabel, more = {}, goto = {}) => ({ key, source: SOURCE.WORKBENCH, ...more, goto: { page: 'workbench', componentLabel, object: 'acme__Widget__c', rows: ['Row'], ...goto } });
  const kinds = [
    (ns) => card('picklist:Account.acme__SLA__c.Gold', 'Global Value Set', { valueSet: `${ns}__Region` }),
    (ns) => card(`sr:acme__Widget__c.${ns}__Partner`, 'Apex Sharing Reason'),
    (ns) => card(`wft:acme__Widget__c.${ns}__Review`, 'Workflow Task'),
    (ns) => card(`reportType:${ns}__Paints__c`, 'Custom Report Type', {}, { crtEntity: 'CustomReportType' }),
    (ns) => card('prompt:1.title', 'Prompt Version', { prompt: { name: `${ns}__Tour`, version: 'Tour', step: null, tag: 'title' } }),
  ];
  for (const make of kinds) {
    assert.ok(workbenchTarget(make('acme'), 'acme'), make('acme').key);
    assert.equal(workbenchTarget(make('pkg'), 'acme'), null, make('pkg').key);
    assert.equal(workbenchTarget(make('acme')), null, `${make('acme').key} in an org without the namespace`);
  }
  assert.equal(workbenchTarget(card('msgcomp:Picker.name', 'Messaging Component', { messaging: { name: 'Picker', master: 'Pick', part: 'label' } }), 'acme').name, 'acme__Picker');
  const rename = (object) => ({ key: `object:${object}`, source: SOURCE.RENAME_TABS, goto: { page: 'rename', object, custom: true } });
  assert.deepEqual(workbenchTarget(rename('acme__Widget__c'), 'acme'), { kind: 'renamedObject', object: 'acme__Widget__c', form: 'singular' });
  assert.equal(workbenchTarget(rename('pkg__Thing__c'), 'acme'), null);
});

test('#116 Edit translations: the editor reads an own field by its prefixed name, and an own flow by its row', async () => {
  const { session, bodies } = fakeOrg();
  const editor = await loadWorkbenchEditor(session, { kind: 'fieldLabel', object: 'Account', field: 'acme__SLA__c' });
  assert.deepEqual(editor.languages.map((l) => l.code), ['fr']);
  assert.deepEqual(editor.items[0].values, { fr: null });
  assert.ok(bodies.some((b) => b.includes('Account-fr')));
  const flow = fakeOrg();
  await assert.rejects(loadWorkbenchEditor(flow.session, { kind: 'flowText', flow: 'acme__Intake', part: 'version', tag: 'label' }), /not in this org any more/);
  assert.ok(flow.urls.some((u) => u.includes("FROM FlowDefinition WHERE DeveloperName = 'Intake' AND (NamespacePrefix = null OR NamespacePrefix = 'acme') LIMIT 1")));
  await assert.rejects(loadWorkbenchEditor(flow.session, { kind: 'flowText', flow: 'pkg__Theirs', part: 'version', tag: 'label' }), /Unexpected flow/);
});

test('#116: the label editor, a flow on the page and a global value set know an own item', async () => {
  const answer = (map) => {
    globalThis.fetch = async (u) => {
      const url = decodeURIComponent(String(u));
      return { ok: true, json: async () => ({ done: true, records: map.find(([re]) => re.test(url))?.[1] || [] }) };
    };
    return { host: `acme${++count}.my.salesforce.com`, sid: 's' };
  };
  const organization = [/FROM Organization/, [{ NamespacePrefix: 'acme' }]];
  const label = (ns) => answer([organization, [/FROM ExternalString /, [{ Id: '101000000000001AAA', Name: 'Bye', NamespacePrefix: ns, Language: 'en_US', Value: 'Bye' }]]]);
  assert.equal((await loadLabelEditor(label('acme'), '101000000000001AAA')).label.namespace, null);
  assert.equal((await loadLabelEditor(label('pkg'), '101000000000001AAA')).label.namespace, 'pkg');
  const flow = answer([organization, [/FROM FlowDefinition WHERE DeveloperName = 'Intake' AND \(NamespacePrefix = null OR NamespacePrefix = 'acme'\)/, [{ Id: '300000000000001AAA', MasterLabel: 'Intake', ActiveVersionId: '301000000000001AAA', LatestVersionId: '301000000000001AAA' }]], [/FROM Flow WHERE/, [{ MasterLabel: 'Intake', VersionNumber: 1, Metadata: { label: 'Intake', processType: 'Flow', screens: [] } }]]]);
  assert.equal((await loadFlowScreens(flow, 'Intake')).name, 'acme__Intake');
  const valueSet = (ns) => answer([organization, [/SELECT Id FROM CustomField/, [{ Id: '00N000000000001AAA' }]], [/SELECT Metadata FROM CustomField/, [{ Metadata: { valueSet: { valueSetName: 'Region' } } }]], [/FROM GlobalValueSet/, [{ MasterLabel: 'Region', NamespacePrefix: ns }]]]);
  assert.deepEqual(await loadValueSet(valueSet('acme'), 'Account', 'acme__Region__c'), { name: 'acme__Region', label: 'Region', namespace: null });
  assert.equal((await loadValueSet(valueSet('pkg'), 'Account', 'pkg__Region__c')).namespace, 'pkg');
});

test('#116: a package\'s record type with the name of an own one is not saved as the org\'s', async () => {
  const { session, urls } = fakeOrg();
  const org = await loadOrgData(session);
  const types = [['012000000000001', 'Retail'], ['012000000000002', 'Retail sale']].map(([recordTypeId, name]) => ({ recordTypeId, name, developerName: 'Retail', master: false }));
  const cards = (o) => types.map((rt) => locate({ text: rt.name, hints: {}, org: o, describes: [{ ...describes[0], fields: [], recordTypeInfos: [rt] }], labelTranslations: [], dataTranslations: [] }).results.find((r) => r.key === 'rt:Account.Retail'));
  const [mine, theirs] = cards(org);
  assert.deepEqual(workbenchTarget(mine, 'acme'), { kind: 'recordType', object: 'Account', name: 'acme__Retail' });
  assert.equal(theirs.source, SOURCE.OVERRIDE);
  assert.equal(theirs.goto.package, 'pkg');
  assert.equal(workbenchTarget(theirs, 'acme'), null);
  // The packages' record types could not be read: no save that could be the wrong one.
  for (const r of cards({ ...org, packageRecordTypes: null })) assert.equal(workbenchTarget(r, 'acme'), null);
  assert.equal(urls.filter((u) => /FROM RecordType/.test(u)).length, 1);
  // An org without a namespace: not read, and the card as before.
  const plain = fakeOrg({ namespace: null });
  const plainOrg = await loadOrgData(plain.session);
  assert.ok(!plain.urls.some((u) => /FROM RecordType/.test(u)));
  assert.deepEqual(workbenchTarget(cards(plainOrg)[0], null), { kind: 'recordType', object: 'Account', name: 'Retail' });
});

test('#116: a namespace with an underscore, for a flow and a value set', async () => {
  const urls = [];
  globalThis.fetch = async (u) => (urls.push(decodeURIComponent(String(u))), { ok: true, json: async () => ({ done: true, records: [] }) });
  const session = { host: 'acme-underscore.my.salesforce.com', sid: 's' };
  await loadFlowScreens(session, 'my_ns__Intake_Form');
  assert.ok(urls.some((u) => u.includes("DeveloperName = 'Intake_Form' AND NamespacePrefix = 'my_ns'")), urls.join('\n'));
  await loadValueSet(session, 'Account', 'my_ns__Region_Two__c');
  await loadValueSet(session, 'Account', 'Region_Two__c');
  assert.ok(urls.some((u) => u.includes("DeveloperName = 'Region_Two' AND NamespacePrefix = 'my_ns'")));
  assert.ok(urls.some((u) => u.includes("DeveloperName = 'Region_Two' AND NamespacePrefix = null")));
});

test('#116: a namespace that could not be read is said, and the org-wide data read without it is not kept', async () => {
  const { session } = fakeOrg({ unread: true });
  const org = await loadOrgData(session);
  assert.ok(org.warnings.some((w) => /^Items with your org's own namespace not searched/.test(w)), org.warnings.join('\n'));
  assert.equal(org.customLabels.length, 2);
  assert.ok((await loadOrgIndex(session)).warnings.length);
  const report = await loadMissingTranslations(fakeOrg({ unread: true }).session, { pollMs: 1 });
  assert.ok(report.warnings.some((w) => /^Items with your org's own namespace not checked/.test(w)), report.warnings.join('\n'));
});

test('#116: Refresh org data reads the namespace again, once, for everything read after it', async () => {
  const before = fakeOrg({ namespace: null });
  assert.equal((await loadOrgData(before.session)).namespace, null);
  const now = fakeOrg();
  assert.equal((await loadOrgData(before.session, { refresh: true })).namespace, 'acme');
  assert.deepEqual((await loadScreenFlows(before.session)).map((f) => f.name), ['acme__Intake']);
  assert.equal(now.urls.filter((u) => /SELECT NamespacePrefix FROM Organization/.test(u)).length, 1);
});

// ---------- the org-wide search ----------

test('#116 org-wide search: own layouts, flows, buttons and field sets are read by their prefixed names', async () => {
  const { session } = fakeOrg();
  assert.deepEqual(await listMetadataNames(session, 'Layout'), ['Account-acme__My__Odd Layout']);
  assert.deepEqual((await loadScreenFlows(session)).map((f) => [f.name, f.version]), [['acme__Intake', 2]]);
  assert.deepEqual((await loadButtons(session)).map((b) => [b.name, b.namespace]), [['acme__Billing', null], ['Ship', 'pkg']]);
  assert.deepEqual((await loadFieldSets(session)).map((f) => [f.name, f.namespace]), [['acme__Basics', null], ['Extras', 'pkg']]);
});

// ---------- the report ----------

const EXPECTED = [
  [ITEM_TYPE.CUSTOM_LABEL, 'Bye'],
  [ITEM_TYPE.FIELD_LABEL, 'Account.acme__SLA__c'],
  [ITEM_TYPE.HELP_TEXT, 'Account.acme__SLA__c'],
  [ITEM_TYPE.PICKLIST_VALUE, 'Account.acme__SLA__c: Gold'],
  [ITEM_TYPE.PICKLIST_VALUE, 'acme__Region: North'],
  [ITEM_TYPE.VALIDATION_MESSAGE, 'Account.acme__Need_SLA'],
  [ITEM_TYPE.LAYOUT_SECTION, 'Account.acme__My__Odd Layout: Paint'],
  [ITEM_TYPE.QUICK_ACTION, 'Account.acme__Paint_It'],
  [ITEM_TYPE.QUICK_ACTION, 'Global.acme__Log_Paint'],
  [ITEM_TYPE.BUTTON_LINK, 'Account.acme__Billing'],
  [ITEM_TYPE.FIELD_SET, 'Account.acme__Basics'],
  [ITEM_TYPE.TAB, 'acme__Help'],
  [ITEM_TYPE.APP, 'acme__Paint'],
  [ITEM_TYPE.REPORT_TYPE, 'acme__Paints'],
  [ITEM_TYPE.PROMPT, 'acme__Tour: Title'],
  [ITEM_TYPE.FLOW, 'acme__Intake.Pick.Shade: Field Label'],
];

for (const retrieve of [true, false]) {
  test(`#116 report: own items of every kind are listed and can be saved, package items are not (${retrieve ? 'retrieved files' : 'files read with readMetadata'})`, async () => {
    const { session, bodies } = fakeOrg({ retrieve });
    const report = await loadMissingTranslations(session, { pollMs: 1 });
    assert.deepEqual(report.warnings, []);
    assert.equal(report.namespace, 'acme');
    const rows = new Set(report.items.map((i) => `${i.type}|${i.name}`));
    for (const [type, name] of EXPECTED) assert.ok(rows.has(`${type}|${name}`), `${type} ${name} in ${[...rows].join('\n')}`);
    assert.deepEqual(report.items.filter((i) => /pkg|Their|Hi/.test(i.name)).map((i) => i.name), []);
    for (const [type, name] of EXPECTED) {
      const item = report.items.find((i) => i.type === type && i.name === name);
      assert.ok(saveTarget(item, report.namespace), `${name} can be saved`);
    }
    const sla = report.items.find((i) => i.name === 'Account.acme__SLA__c' && i.type === ITEM_TYPE.FIELD_LABEL);
    assert.deepEqual(saveTarget(sla, 'acme').target, { kind: 'fieldLabel', object: 'Account', field: 'acme__SLA__c' });
    assert.equal(saveTarget(sla), null, 'a package item in an org without the namespace');
    // A retrieve is asked for own items without the prefix.
    const asked = bodies.find((b) => /<s:retrieve>/.test(b));
    assert.match(asked, /<s:members>Paints<\/s:members>/);
    assert.doesNotMatch(asked, /acme__/);
  });
}

test('#116 report: in an org without a namespace the queries and the rows stay as they were', async () => {
  const { session, urls } = fakeOrg({ namespace: null });
  const report = await loadMissingTranslations(session, { pollMs: 1 });
  assert.equal(report.namespace, null);
  assert.deepEqual(report.items.filter((i) => /acme|pkg/.test(i.name)).map((i) => i.name), []);
  assert.ok(!urls.some((u) => /NamespacePrefix = null OR/.test(u)));
  assert.ok(report.items.every((i) => !i.goto || !('ownNamespace' in i.goto)));
});

test('#116 report: objects, report types and renamed file entries of the own namespace', () => {
  const objects = ['Account', 'acme__Widget__c', 'pkg__Thing__c'].map((name) => ({ name }));
  assert.deepEqual(objectsToCheck('acme', objects, [['Account', 'pkg__Thing__c']]), ['Account', 'acme__Widget__c']);
  assert.deepEqual(reportObjects(objects, ['Account']), ['Account']);
  assert.deepEqual(ownReportTypes(listed('ReportType'), new Set(), 'acme').names, ['acme__Paints']);
  assert.deepEqual(ownReportTypes(listed('ReportType')).names, []);
  const file = { customTabs: [{ name: 'Help' }, { name: 'standard-Account' }], pipelineInspMetricConfigs: [{ name: 'acme__Open' }] };
  const read = withOwnNamespace(file, 'acme', new Set(['acme__Help']), true);
  assert.deepEqual(read.customTabs.map((t) => t.name), ['acme__Help', 'standard-Account']);
  assert.deepEqual(read.pipelineInspMetricConfigs, [{ name: 'Open' }]);
  assert.equal(withOwnNamespace(file, null, new Set(), true), file);
});

test('#116 "Only what users can see": an own button, action or layout is found with or without the prefix', () => {
  const access = { objects: new Map([['Account', { read: true }]]), layouts: new Map([['Account', new Set(['Account Layout'])]]) };
  const scope = (contents, namespace = 'acme') => ({ objects: new Set(['Account']), listButtons: new Set(), recordPageActions: new Map([['Account', new Set()]]), layoutContents: new Map([['Account.Account Layout', contents]]), namespace });
  const button = { type: ITEM_TYPE.BUTTON_LINK, object: 'Account', name: 'Account.acme__Billing' };
  for (const name of ['acme__Billing', 'Billing']) assert.equal(itemScope(button, access, scope({ buttons: new Set([name]), actions: new Set() })).keep, true, name);
  assert.equal(itemScope(button, access, scope({ buttons: new Set(['Other']), actions: new Set() })).keep, false);
  const section = { type: ITEM_TYPE.LAYOUT_SECTION, object: 'Account', name: 'x', layout: 'acme__Account Layout' };
  assert.equal(itemScope(section, access, scope({})).keep, true);
  assert.equal(itemScope(section, access, scope({}, null)).keep, false);
});
