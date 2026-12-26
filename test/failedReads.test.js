// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Issue #104: a read that failed (session ended, no connection) is not kept as "nothing there", and Refresh org data
// (forgetOrgCaches) drops every read of the org.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  forgetMetadataRefusals, forgetOrgCaches, loadActiveLanguageCodes, loadCompactLayoutLabels, loadDescribe, loadFlexiPageComponent, loadFlowScreens,
  loadLayoutLabelsIn, loadLookupFilters, loadMasterDescribe, loadObjectTranslation, loadOrgData, loadOwnNamespace, loadPathStepTranslations,
  loadPipelineMetrics, loadRecordTypeId, loadUserLanguage, loadUtilityApps, loadUtilityBar, loadValueSet, metadataTypes, setUserLanguage,
} from '../src/sfApi.js';
import { clearOrgIndexMemory, loadFlowTranslations, loadOrgSectionTranslations } from '../src/orgIndex.js';

let count = 0;
let urls;
let session;
const RECORD = '001000000000001AAA';
const PAGE_TAG = 'forcegenerated-flexipage_demo_page_account__view_js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => body });
const rows = (records) => ok({ done: true, records });
const rest = (status, errorCode, message = errorCode) => ({ ok: false, status, text: async () => JSON.stringify([{ message, errorCode }]) });
const soapFault = (code, message = code) => ({ ok: false, status: 500, text: async () => `<faultcode>sf:${code}</faultcode><faultstring>${code}: ${message}</faultstring>` });

/** The org's answer to one call. `name` is the suffix of every label, so a second read can be told from the first. */
function answer(url, body, name) {
  if (/describeMetadata/.test(body)) return ok(`<result><metadataObjects><xmlName>Bot${name}</xmlName></metadataObjects></result>`);
  if (/describeSObject/.test(body)) return ok(`<result><fields><label>Rating${name}</label><name>Rating</name></fields><label>Account</label><name>Account</name></result>`);
  if (/<s:type>CustomObjectTranslation</.test(body)) return ok(`<result><records><fullName>Account-fr</fullName><layouts><layout>L</layout><sections><label>Infos${name}</label><section>Info</section></sections></layouts></records></result>`);
  if (/<s:type>CustomField</.test(body)) return ok(`<result><records><fullName>Account.Boss__c</fullName><lookupFilter><active>true</active><errorMessage>No${name}</errorMessage></lookupFilter></records></result>`);
  if (/<s:type>Translations</.test(body)) return ok('<result><records><fullName>fr</fullName></records></result>');
  if (/userinfo/.test(url)) return ok({ language: 'fr', user_id: '005000000000001AAA' });
  if (/compactLayouts/.test(url)) return ok({ compactLayouts: [{ fieldItems: [{ label: `Phone${name}`, layoutComponents: [{ type: 'Field', value: 'Phone' }] }] }] });
  if (/ui-api\/layout/.test(url)) return ok({ sections: [{ layoutRows: [{ layoutItems: [{ label: `Phone${name}`, layoutComponents: [{ apiName: 'Phone' }] }] }] }] });
  if (/quickActions$/.test(url)) return ok([{ name: 'Log', label: `Log${name}`, type: 'LogACall' }]);
  if (/\/describe$/.test(url)) return ok({ name: 'Account', label: `Account${name}`, fields: [] });
  if (/fields=RecordTypeId/.test(url)) return ok({ RecordTypeId: `012${name}` });
  if (/\/sobjects$/.test(url)) return ok({ sobjects: [{ name: 'Account', label: `Account${name}` }] });
  if (/FROM Organization/.test(url)) return rows([{ NamespacePrefix: null, LanguageLocaleKey: 'en_US' }]);
  if (/FROM FlowDefinition/.test(url)) return rows([{ Id: '300000000000001AAA', MasterLabel: `Intake${name}`, ActiveVersionId: '301000000000001AAA', LatestVersionId: '301000000000001AAA' }]);
  if (/FROM Flow /.test(url)) return rows([{ MasterLabel: 'v', VersionNumber: 1, Metadata: { label: 'v', processType: 'Flow', screens: [] } }]);
  if (/SELECT Id FROM CustomField/.test(url)) return rows([{ Id: '00N000000000001AAA' }]);
  if (/SELECT Metadata FROM CustomField/.test(url)) return rows([{ Metadata: { valueSet: { valueSetName: 'Regions' } } }]);
  if (/FROM GlobalValueSet/.test(url)) return rows([{ MasterLabel: `Regions${name}`, NamespacePrefix: null }]);
  if (/SELECT MasterLabel FROM StandardValueSet/.test(url)) return rows([{ MasterLabel: 'Industry' }]);
  if (/SELECT Metadata FROM StandardValueSet/.test(url)) return rows([{ Metadata: { standardValue: [{ valueName: `Farm${name}`, label: 'Farm' }] } }]);
  if (/FROM FlexiPage/.test(url)) {
    const componentInstance = { identifier: 'flexipage_s1', componentName: 'flexipage:fieldSection', componentInstanceProperties: [{ name: 'label', value: `Section${name}`, type: 'decorator' }] };
    return rows([{ DeveloperName: 'demo_page', MasterLabel: 'Demo', Metadata: { flexiPageRegions: [{ itemInstances: [{ componentInstance }] }] } }]);
  }
  if (/FROM Translation /.test(url)) return rows([{ Language: `fr${name}` }]);
  if (/FROM AppDefinition/.test(url)) return rows([{ DurableId: '06m1', Label: `Sales${name}`, UtilityBar: 'Bar' }]);
  if (/FROM UserAppInfo/.test(url)) return rows([{ AppDefinitionId: '06m1' }]);
  if (/FROM PipelineInspMetricConfig/.test(url)) return rows([{ Id: '1', MasterLabel: `Won${name}` }]);
  if (/FROM LocalizedValue/.test(url)) return rows([{ ParentId: '1CF000000000001AAA', Value: `Conseil${name}` }]);
  return rows([]);
}

/** The org answers; a call that `fails` returns something for fails with it. */
function org({ name = '', fails = () => null } = {}) {
  urls = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    const body = String(init.body || '');
    urls.push(`${url} ${body}`);
    const bad = fails(url, body);
    if (bad instanceof Error) throw bad;
    return bad || answer(url, body, name);
  };
}
const isSoap = (url) => /\/services\/Soap\//.test(url);
/** What each kind of failure looks like: REST 401 / SOAP HTTP 500 INVALID_SESSION_ID, no connection. */
const FAILURES = {
  'the session ended': (url) => (isSoap(url) ? soapFault('INVALID_SESSION_ID') : /userinfo/.test(url) ? { ok: false, status: 403, text: async () => 'Bad_OAuth_Token' } : rest(401, 'INVALID_SESSION_ID')),
  'no connection': () => new TypeError('Failed to fetch'),
};
const trouble = (url) => (isSoap(url) ? soapFault('SERVER_UNAVAILABLE') : rest(503, 'SERVER_UNAVAILABLE'));

beforeEach(() => {
  session = { host: `failed${++count}.my.salesforce.com`, sid: 's' };
  clearOrgIndexMemory();
  forgetMetadataRefusals();
});

// Each read, and what tells its answer (the label with the org's `name` in it).
const READS = {
  describe: [() => loadDescribe(session, 'Account'), (d) => d?.label, 'Account'],
  'quick actions of a describe': [() => loadDescribe(session, 'Account'), (d) => d?.quickActions[0]?.label, 'Log'],
  'master describe': [() => loadMasterDescribe(session, 'Account', 'en_US'), (d) => d?.fields[0].label, 'Rating'],
  flow: [() => loadFlowScreens(session, 'Intake'), (f) => f?.label, 'Intake'],
  'global value set': [() => loadValueSet(session, 'Account', 'Region__c'), (v) => v?.label, 'Regions'],
  'standard value set': [() => loadValueSet(session, 'Account', 'Industry'), (v) => v?.values[0].value, 'Farm'],
  'object translation': [() => loadObjectTranslation(session, 'Account', 'fr'), (t) => t.sections[0]?.label, 'Infos'],
  'Lightning page': [() => loadFlexiPageComponent(session, PAGE_TAG, 'flexipage_s1', ['Account']), (c) => c?.label, 'Section'],
  'record type': [() => loadRecordTypeId(session, 'Account', RECORD), (id) => id, '012'],
  'compact layout': [() => loadCompactLayoutLabels(session, 'Account'), (l) => l?.Phone[0], 'Phone'],
  'layout in a language': [() => loadLayoutLabelsIn(session, 'Account', 'fr'), (l) => l?.Phone[0], 'Phone'],
  'lookup filter': [() => loadLookupFilters(session, ['Account.Boss__c']), (l) => l[0]?.errorMessage, 'No'],
  'active languages': [() => loadActiveLanguageCodes(session), (l) => l[0], 'fr'],
  'utility apps': [() => loadUtilityApps(session), (a) => a[0]?.app, 'Sales'],
  'utility bar': [() => loadUtilityBar(session, { bar: 'Bar', app: 'Sales' }), (b) => b?.items[0].label, 'Section'],
  'pipeline metrics': [() => loadPipelineMetrics(session), (m) => m[0]?.MasterLabel, 'Won'],
  'path guidance translations': [() => loadPathStepTranslations(session, [{ Id: '1CF000000000001AAA' }], 'fr'), (t) => t['1CF000000000001AAA'], 'Conseil'],
  'metadata types': [() => metadataTypes(session), (t) => [...t][0], 'Bot'],
};

for (const [why, fails] of Object.entries(FAILURES)) {
  for (const [what, [read, value, expected]] of Object.entries(READS)) {
    test(`${what}: ${why}, and the next read gives the real answer`, async () => {
      org({ fails });
      await read().catch(() => null); // some give an empty answer, some throw for the caller's warning
      org();
      assert.equal(value(await read()), expected);
    });
  }
}

for (const [what, [read, value, expected]] of Object.entries(READS)) {
  test(`${what}: Salesforce has trouble: an empty answer is kept for a short time only`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    org({ fails: trouble });
    let threw = false;
    await read().catch(() => (threw = true));
    org();
    if (!threw) {
      assert.notEqual(value(await read()), expected);
      assert.deepEqual(urls, [], 'not asked again at once');
    }
    t.mock.timers.tick(60_001);
    assert.equal(value(await read()), expected);
  });
}

test('Refresh org data and a save (forgetOrgCaches) drop every read of this org, and no other org\'s', async () => {
  const other = { host: 'another.my.salesforce.com', sid: 's' };
  org();
  for (const [read] of Object.values(READS)) await read();
  await loadFlowScreens(other, 'Intake');
  org({ name: ' 2' });
  for (const [what, [read, value, expected]] of Object.entries(READS)) assert.equal(value(await read()), expected, `${what} is kept`);
  assert.deepEqual(urls, []);
  forgetOrgCaches(session.host);
  for (const [what, [read, value, expected]] of Object.entries(READS)) assert.equal(value(await read()), `${expected} 2`, `${what} is read again`);
  assert.equal((await loadFlowScreens(other, 'Intake')).label, 'Intake');
});

test('part of a read failed: this lookup gets the rest, the next one all of it', async () => {
  org({ fails: (u) => (/quickActions$/.test(u) ? new TypeError('Failed to fetch') : null) });
  const d = await loadDescribe(session, 'Account');
  assert.deepEqual([d.label, d.quickActions], ['Account', []]);
  org();
  assert.equal((await loadDescribe(session, 'Account')).quickActions.length, 1);

  org({ fails: (u) => (/userinfo|UserAppInfo/.test(u) ? new TypeError('Failed to fetch') : null) });
  assert.equal((await loadUtilityApps(session))[0].current, false);
  org();
  assert.equal((await loadUtilityApps(session))[0].current, true);

  org({ fails: (u) => (/GlobalValueSet/.test(u) ? new TypeError('Failed to fetch') : null) });
  assert.equal((await loadValueSet(session, 'Account', 'Region__c')).name, 'Regions');
  org({ name: ' 2' });
  assert.equal((await loadValueSet(session, 'Account', 'Region__c')).label, 'Regions 2');
});

test('"not there" and "no permission" are answers: kept, so lookups do not ask each time', async () => {
  const cases = [
    [() => loadDescribe(session, 'Gone__c'), () => rest(404, 'NOT_FOUND'), null],
    [() => loadCompactLayoutLabels(session, 'Gone__c'), () => rest(404, 'NOT_FOUND'), null],
    [() => loadRecordTypeId(session, 'Contact', RECORD), () => rest(400, 'INVALID_FIELD', "No such column 'RecordTypeId'"), undefined],
    [() => loadValueSet(session, 'Account', 'Hidden__c'), () => rest(400, 'INVALID_TYPE', "sObject type 'CustomField' is not supported."), null],
    [() => loadMasterDescribe(session, 'Gone__c', 'en_US'), () => soapFault('INVALID_TYPE'), null],
    [() => loadLookupFilters(session, ['Account.X__c']), () => soapFault('INSUFFICIENT_ACCESS', 'use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions'), []],
  ];
  for (const [read, fails, empty] of cases) {
    org({ fails });
    assert.deepEqual(await read(), empty);
    org();
    assert.deepEqual(await read(), empty);
    assert.deepEqual(urls, [], String(read));
  }
});

test('an older read that fails late does not drop the newer one', async () => {
  let failOld;
  globalThis.fetch = () => new Promise((_, reject) => (failOld = reject));
  const old = loadPipelineMetrics(session).catch(() => 'failed');
  org();
  await loadPipelineMetrics(session, { refresh: true });
  failOld(new TypeError('Failed to fetch'));
  assert.equal(await old, 'failed');
  org({ name: ' 2' });
  assert.equal((await loadPipelineMetrics(session))[0].MasterLabel, 'Won');
});

test("the user's language: a failed read is not kept, a saved one is used", async () => {
  org({ fails: FAILURES['the session ended'] });
  assert.equal(await loadUserLanguage(session), null);
  org();
  assert.equal(await loadUserLanguage(session), 'fr');
  setUserLanguage(session, 'de');
  assert.equal(await loadUserLanguage(session), 'de');
});

test('org data: only the sources that failed are read again, and their warnings go', async () => {
  org({ fails: (u) => (/\/sobjects$|FROM TabDefinition/.test(u) ? new TypeError('Failed to fetch') : /FROM PathAssistantStepInfo/.test(u) ? rest(400, 'INVALID_TYPE', "sObject type 'PathAssistantStepInfo' is not supported.") : null) });
  const first = await loadOrgData(session, { language: 'fr' });
  assert.deepEqual([first.objects, first.tabs, first.pathSteps], [null, null, null]);
  assert.equal(first.warnings.length, 3);
  org();
  const next = await loadOrgData(session, { language: 'fr' });
  assert.equal(next.objects[0].name, 'Account');
  assert.deepEqual(next.tabs, []);
  assert.equal(urls.length, 2, urls.join('\n'));
  assert.deepEqual(next.warnings.map((w) => w.split(' not searched')[0]), ['Path guidance'], 'a refusal is kept, with its warning');
  await loadOrgData(session, { language: 'fr' });
  assert.equal(urls.length, 2);
});

test('org data: after a failed namespace read, what depends on it is read again too', async () => {
  const labels = (u) => (/FROM ExternalString/.test(u) ? rows([{ Id: '1', Name: 'Bye', NamespacePrefix: 'acme', Value: 'Bye' }]) : null);
  org({ fails: (u) => (/SELECT NamespacePrefix FROM Organization/.test(u) ? new TypeError('Failed to fetch') : labels(u)) });
  assert.equal((await loadOrgData(session)).customLabels[0].NamespacePrefix, 'acme');
  org({ fails: (u) => (/SELECT NamespacePrefix FROM Organization/.test(u) ? rows([{ NamespacePrefix: 'acme' }]) : labels(u)) });
  const next = await loadOrgData(session);
  assert.deepEqual([next.namespace, next.customLabels[0].NamespacePrefix, next.warnings], ['acme', null, []]);
  assert.equal(await loadOwnNamespace(session), 'acme');
});

test('org data: a source Salesforce has trouble with is not asked for on every lookup', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  org({ fails: (u) => (/FROM ExternalString/.test(u) ? rest(400, 'QUERY_TIMEOUT') : null) });
  assert.equal((await loadOrgData(session)).customLabels, null);
  org();
  assert.match((await loadOrgData(session)).warnings[0], /^Custom labels not searched/);
  assert.deepEqual(urls, []);
  t.mock.timers.tick(30_001);
  const next = await loadOrgData(session);
  assert.deepEqual([next.customLabels, next.warnings, urls.length], [[], [], 1]);
});

test('org data: a second read that fails keeps what the first one read', async () => {
  const labels = (u) => (/FROM ExternalString/.test(u) ? rows([{ Id: '1', Name: 'Bye', NamespacePrefix: 'acme', Value: 'Bye' }]) : null);
  org({ fails: (u) => (/SELECT NamespacePrefix FROM Organization/.test(u) ? new TypeError('Failed to fetch') : labels(u)) });
  await loadOrgData(session);
  org({ fails: (u) => (/FROM ExternalString/.test(u) ? new TypeError('Failed to fetch') : null) });
  const second = await loadOrgData(session);
  assert.equal(second.customLabels.length, 1);
  assert.deepEqual(second.warnings, []);
  org();
  assert.deepEqual((await loadOrgData(session)).customLabels, []);
});

test('org data: after a language switch, labels in the old language are not kept when the new ones cannot be read', async () => {
  org();
  assert.equal((await loadOrgData(session, { language: 'fr' })).objects.length, 1);
  org({ fails: (u) => (/\/sobjects$/.test(u) ? new TypeError('Failed to fetch') : null) });
  const de = await loadOrgData(session, { language: 'de' });
  assert.deepEqual([de.userLanguage, de.objects], ['de', null]);
  org();
  assert.equal((await loadOrgData(session, { language: 'de' })).objects.length, 1);
});

test('org data: the object Ids of the paths could not be read: the paths are used, and the Ids are read later', async () => {
  const paths = (u) => (/FROM PathAssistant$/.test(u) ? rows([{ Id: '1', SobjectType: 'Opportunity' }, { Id: '2', SobjectType: 'Demo__c' }]) : null);
  org({ fails: (u) => (/FROM EntityDefinition/.test(u) ? new TypeError('Failed to fetch') : paths(u)) });
  assert.deepEqual((await loadOrgData(session)).paths.map((p) => p.SobjectId), [null, null]);
  org({ fails: (u) => (/FROM EntityDefinition/.test(u) ? rows([{ DurableId: '01I1', QualifiedApiName: 'Demo__c' }]) : paths(u)) });
  assert.deepEqual((await loadOrgData(session)).paths.map((p) => p.SobjectId), [null, '01I1']);
});

test("org data: the user's language stays known when its own read fails again", async () => {
  const fails = (u) => (/userinfo/.test(u) ? new TypeError('Failed to fetch') : null);
  org({ fails });
  await loadOrgData(session);
  assert.equal((await loadOrgData(session, { language: 'fr' })).userLanguage, 'fr');
});

for (const why of ['the session ended', 'no connection']) {
  test(`org-wide translations: ${why}, and the next lookup reads them again`, async () => {
    const index = { at: 1, layouts: [{ object: 'Account', sections: ['Info'] }] };
    org({ fails: FAILURES[why] });
    await loadFlowTranslations(session, 'fr').catch(() => null);
    await loadOrgSectionTranslations(session, index, 'fr').catch(() => null);
    org();
    assert.ok((await loadFlowTranslations(session, 'fr')).map);
    assert.equal((await loadOrgSectionTranslations(session, index, 'fr')).list[0]?.label, 'Infos');
  });
}
