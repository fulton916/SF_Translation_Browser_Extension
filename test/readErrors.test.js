// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Issue #86: plain words, with the missing permission, when a source can't be read.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { READ_MESSAGES, isMetadataRefusal, plainReadError } from '../src/readErrors.js';
import { SfError, WORKBENCH_MESSAGES, saveWorkbenchTranslation, askMetadataAgain, forgetMetadataRefusals, loadOrgData, soapCall } from '../src/sfApi.js';
import { clearOrgIndexMemory, loadFlowTranslations, loadOrgIndex } from '../src/orgIndex.js';
import { loadMissingTranslations } from '../src/reportApi.js';

// As Salesforce sends them (dev org, December 2026, user without Modify Metadata).
const REFUSED = 'INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions';
const FAULT = `<soapenv:Fault><faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>${REFUSED}</faultstring></soapenv:Fault>`;
const RAW = /INSUFFICIENT_ACCESS|INVALID_FIELD|No such column|SELECT|Failed to fetch|not supported|INVALID_TYPE|readMetadata|sObject/;
const refused = () => ({ ok: false, status: 500, text: async () => FAULT });
const rows = (records) => ({ ok: true, status: 200, json: async () => ({ done: true, records }) });
const hidden = (type) => ({ ok: false, status: 400, text: async () => JSON.stringify([{ message: `sObject type '${type}' is not supported.`, errorCode: 'INVALID_TYPE' }]) });
// PathAssistant is readable without View Setup, its RecordTypeId is not (issue #214).
const PATH_COLUMN = "\nSobjectType, SobjectProcessField, RecordTypeId, IsActive FROM PathAssistant\n                                  ^\nERROR at Row:1:Column:74\nNo such column 'RecordTypeId' on entity 'PathAssistant'. If you are attempting to use a custom field, be sure to append the '__c' after the custom field name. Please reference your WSDL or the describe call for the appropriate names.";
const session = { host: 'refused.my.salesforce.com', sid: 's' };

beforeEach(() => {
  forgetMetadataRefusals();
  clearOrgIndexMemory();
});

test('plainReadError: each kind of refusal names its permission', () => {
  const type = (t) => new SfError(400, `sObject type '${t}' is not supported.`, 'INVALID_TYPE');
  const cases = [
    [new SfError(500, REFUSED, 'INSUFFICIENT_ACCESS'), 'this needs the Modify Metadata Through Metadata API Functions permission (or Modify All Data).'],
    [type('CustomField'), 'this needs the View All Data permission.'],
    [type('WebLink'), 'this needs the Customize Application permission.'],
    [type('ValidationRule'), 'this needs the View Setup and Configuration permission.'],
    [new SfError(400, "\nSELECT Id FROM BotVersion LIMIT 1\n               ^\nERROR at Row:1:Column:16\nsObject type 'BotVersion' is not supported.", 'INVALID_TYPE'), READ_MESSAGES.setupOrFeature],
    [new SfError(400, PATH_COLUMN, 'INVALID_FIELD'), 'this needs the View Setup and Configuration permission.'],
    [type('SomethingNew'), READ_MESSAGES.notInOrg],
    [new SfError(500, 'Unknown type', 'INVALID_TYPE'), READ_MESSAGES.notInOrg],
    [new SfError(403, 'no', 'INSUFFICIENT_ACCESS_OR_READONLY'), READ_MESSAGES.noAccess],
    [new TypeError('Failed to fetch'), READ_MESSAGES.unreachable],
  ];
  for (const [e, plain] of cases) {
    assert.equal(plainReadError(e), plain);
    assert.doesNotMatch(plainReadError(e), RAW);
  }
});

test('plainReadError: an error that is not about access keeps its own message', () => {
  assert.equal(plainReadError(new SfError(408, 'Salesforce did not answer within 60 seconds')), 'Salesforce did not answer within 60 seconds');
  assert.equal(plainReadError('text'), 'text');
  const other = "No such column 'Nope' on entity 'PathAssistant'.";
  assert.equal(plainReadError(new SfError(400, other, 'INVALID_FIELD')), other, 'a column no permission is known for');
  assert.equal(isMetadataRefusal(new SfError(500, 'INSUFFICIENT_ACCESS: no', 'INSUFFICIENT_ACCESS')), false);
});

test('soapCall: a refused Metadata API is not asked again for a while; saves, other APIs and other sessions are', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => (sent.push(init.body), refused());
  const read = (s = session) => soapCall(s, 'metadata', '', '<s:readMetadata></s:readMetadata>');
  await assert.rejects(read(), isMetadataRefusal);
  await assert.rejects(read(), isMetadataRefusal);
  assert.equal(sent.length, 1);
  await assert.rejects(soapCall(session, 'metadata', '', '<s:upsertMetadata></s:upsertMetadata>'), isMetadataRefusal);
  assert.equal(sent.length, 2, 'a save is sent');
  await assert.rejects(read({ ...session, sid: 'other' }), isMetadataRefusal);
  assert.equal(sent.length, 3);
  await assert.rejects(soapCall(session, 'partner', '', '<s:describeSObject></s:describeSObject>'));
  assert.equal(sent.length, 4);
});

test('soapCall: asked again once the refusal is old', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  globalThis.fetch = async () => refused();
  const read = () => soapCall(session, 'metadata', '', '<s:readMetadata></s:readMetadata>');
  await assert.rejects(read());
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '<ok/>' });
  await assert.rejects(read(), isMetadataRefusal);
  t.mock.timers.tick(30_001);
  assert.equal(await read(), '<ok/>');
});

test('soapCall: a call Chrome blocks a while after the refusal still names the permission', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const read = () => soapCall(session, 'metadata', '', '<s:readMetadata></s:readMetadata>');
  globalThis.fetch = async () => refused();
  await assert.rejects(read());
  t.mock.timers.tick(60_000);
  globalThis.fetch = async () => Promise.reject(new TypeError('Failed to fetch'));
  await assert.rejects(read(), isMetadataRefusal);
});

test('saveWorkbenchTranslation: the read before a save asks again after a refusal', async () => {
  globalThis.fetch = async () => refused();
  await assert.rejects(soapCall(session, 'metadata', '', '<s:readMetadata></s:readMetadata>'));
  let sent = 0;
  globalThis.fetch = async () => (sent++, refused());
  await assert.rejects(saveWorkbenchTranslation(session, { kind: 'workflowTask', object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget' }, 'fr', 'Essai'), (e) => e.message === WORKBENCH_MESSAGES.noPermission);
  assert.equal(sent, 1);
});

test('soapCall: a refresh asks again at once, and a call Chrome then blocks still names the permission', async () => {
  const read = () => soapCall(session, 'metadata', '', '<s:readMetadata></s:readMetadata>');
  globalThis.fetch = async () => refused();
  await assert.rejects(read());
  askMetadataAgain(session);
  globalThis.fetch = async () => Promise.reject(new TypeError('Failed to fetch'));
  await assert.rejects(read(), isMetadataRefusal);
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '<ok/>' });
  assert.equal(await read(), '<ok/>', 'the permission was given');
  assert.equal(await read(), '<ok/>', 'the refusal is forgotten');
});

test('soapCall: a call Chrome blocks after refusals gives the refusal; a lost connection stays its own error', async () => {
  const lost = new TypeError('Failed to fetch');
  const read = () => soapCall(session, 'metadata', '', '<s:readMetadata></s:readMetadata>');
  globalThis.fetch = async () => Promise.reject(lost);
  await assert.rejects(read(), (e) => e === lost);
  // Both are sent before the first answer: the first is refused, then the second is blocked.
  let n = 0;
  globalThis.fetch = async () => {
    if (n++ === 0) return refused();
    await new Promise((r) => setTimeout(r, 20));
    throw lost;
  };
  const out = await Promise.allSettled([read(), read()]);
  assert.equal(n, 2);
  assert.ok(out.every((r) => isMetadataRefusal(r.reason)));
});

/** An org as the dev org's translator-only user sees it: View Setup, no Modify Metadata. After two 500s Chrome blocks. */
function translatorOrg() {
  let refusals = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = decodeURIComponent(String(url)).replace(/\+/g, ' ');
    if (/\/services\/Soap\/m\//.test(u)) {
      if (refusals >= 2) throw new TypeError('Failed to fetch');
      refusals++;
      await new Promise((r) => setTimeout(r, 1));
      return refused();
    }
    if (/\/sobjects$/.test(u)) return { ok: true, status: 200, json: async () => ({ sobjects: [{ name: 'Lead', label: 'Lead', labelPlural: 'Leads' }, { name: 'SFTL_Widget__c', label: 'Widget', labelPlural: 'Widgets', custom: true }] }) };
    if (/userinfo/.test(u)) return { ok: true, status: 200, json: async () => ({ language: 'en_US' }) };
    if (/FROM CustomField /.test(u)) return hidden('CustomField');
    if (/FROM WebLink/.test(u)) return hidden('WebLink');
    if (/FROM FlowDefinitionView/.test(u)) return rows([{ ApiName: 'SFTL_Widget_Intake', DurableId: '300000000000001AAA', Label: 'SFTL Widget Intake', ActiveVersionId: '301000000000001AAA', LatestVersionId: '301000000000001AAA', ProcessType: 'Flow', VersionNumber: 1 }]);
    if (/FROM Organization/.test(u)) return rows([{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }]);
    if (/FROM Translation/.test(u)) return rows([{ Id: '01h000000000001AAA', Language: 'fr', IsActive: true }]);
    if (/FROM FieldDefinition/.test(u)) return rows([{ EntityDefinition: { QualifiedApiName: 'Lead' }, QualifiedApiName: 'Status', Label: 'Lead Status' }]);
    if (/FROM GlobalValueSet/.test(u)) return rows([{ DeveloperName: 'SFTL_Colors', MasterLabel: 'Colors' }]);
    return rows([]);
  };
}

test('panel: a user without Modify Metadata sees the permission for every source, flows included', async () => {
  translatorOrg();
  const index = await loadOrgIndex(session);
  const metadata = `not searched org-wide: ${READ_MESSAGES.metadata}`;
  assert.deepEqual(index.warnings, []);
  assert.deepEqual(index.notices.sort(), [
    `Apex sharing reasons ${metadata}`,
    'Buttons not searched org-wide: this needs the Customize Application permission.',
    `Flows ${metadata}`,
    `Page layout sections ${metadata}`,
    `Workflow task subjects ${metadata}`,
  ]);
  assert.equal((await loadFlowTranslations(session, 'fr')).warning, `Flow translations not searched: ${READ_MESSAGES.metadata}`);
});

test('panel: org data without View Setup names that permission', async () => {
  globalThis.fetch = async (url) => (/FROM ExternalString/.test(decodeURIComponent(String(url))) ? hidden('ExternalString') : rows([]));
  const org = await loadOrgData({ host: 'nosetup.my.salesforce.com', sid: 's' }, { refresh: true });
  assert.ok(org.warnings.includes('Custom labels not searched: this needs the View Setup and Configuration permission.'), org.warnings.join('\n'));
});

test('panel: paths without View Setup name that permission, and no query text (#214)', async () => {
  const refusedColumn = { ok: false, status: 400, text: async () => JSON.stringify([{ message: PATH_COLUMN, errorCode: 'INVALID_FIELD' }]) };
  globalThis.fetch = async (url) => (/RecordTypeId.* FROM PathAssistant$/.test(decodeURIComponent(String(url)).replace(/\+/g, ' ')) ? refusedColumn : rows([]));
  const org = await loadOrgData({ host: 'nopaths.my.salesforce.com', sid: 's' }, { refresh: true });
  assert.equal(org.paths, null);
  assert.deepEqual(org.warnings.filter((w) => /^Paths/.test(w)), ['Paths not searched: this needs the View Setup and Configuration permission.']);
});

test('report: no note shows a raw Salesforce error or "Failed to fetch"', async () => {
  translatorOrg();
  const { warnings } = await loadMissingTranslations(session, { pollMs: 1 });
  assert.ok(warnings.length >= 8, warnings.join('\n'));
  for (const w of warnings) {
    assert.doesNotMatch(w, RAW);
    assert.match(w, / not checked: this needs the .+ permission( \(or Modify All Data\))?\.$/);
  }
  assert.ok(warnings.includes('Field labels on standard objects not checked: this needs the View All Data permission.'));
  assert.ok(warnings.some((w) => /^Flow text not checked/.test(w)));
  assert.ok(warnings.some((w) => /^Standard picklist values not checked/.test(w)));
});
