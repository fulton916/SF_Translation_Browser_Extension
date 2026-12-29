// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Issues #139 and #213: "sObject type 'X' is not supported" means the org has no X, or this user cannot read it.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  forgetMetadataRefusals, loadExplanationTemplates, loadForecastColumns, loadPipelineMetrics, loadPrompts, loadSpecTypes, loadTimelines, loadVerificationFields, metadataTypes,
} from '../src/sfApi.js';
import { loadRecordAlerts } from '../src/recordAlerts.js';
import { loadDataConnectors } from '../src/dataConnectors.js';
import { READ_MESSAGES, plainReadError } from '../src/readErrors.js';
import { hiddenOrg, permissions, refusal, typeList } from './helpers/hiddenOrg.js';

const FEATURES = [
  [loadForecastColumns, 'ForecastingColumnDefinition', 'ForecastingType', READ_MESSAGES.setupOrFeature],
  [loadTimelines, 'TimelineObjectDefinition', 'TimelineObjectDefinition', READ_MESSAGES.setupOrFeature],
  [loadSpecTypes, 'ProductSpecificationType', 'ProductSpecificationType', READ_MESSAGES.notInOrg],
  [loadVerificationFields, 'IdentityVerificationProcFld', 'IdentityVerificationProcDef', READ_MESSAGES.notInOrg],
  [loadExplanationTemplates, 'ExplainabilityMsgTemplate', 'ExplainabilityMsgTemplate', READ_MESSAGES.notInOrg],
  [loadPrompts, 'Prompt', 'Prompt', READ_MESSAGES.notInOrg],
  [loadPipelineMetrics, 'PipelineInspMetricConfig', 'PipelineInspMetricConfig', READ_MESSAGES.customizeOrFeature],
  [loadRecordAlerts, 'RecordAlertCategory', 'RecordAlertCategory', READ_MESSAGES.notInOrg, { categories: [], templates: [] }],
  [loadDataConnectors, 'DataConnector', 'DataConnector', READ_MESSAGES.notInOrg, { items: [] }],
];
const notSupported = (object) => `sObject type '${object}' is not supported.`;

let calls = [];
const counted = (org) => (url, init) => (calls.push(decodeURIComponent(url)), org(url, init));
let hosts = 0;
const newSession = () => ({ host: `hidden${++hosts}.my.salesforce.com`, sid: 's' });
beforeEach(() => {
  forgetMetadataRefusals();
  calls = [];
});

test('a feature the org does not have: an empty list, no note', async () => {
  for (const [load, object, , , empty = []] of FEATURES) {
    globalThis.fetch = counted(hiddenOrg(notSupported(object), ['CustomObject']));
    assert.deepEqual(await load(newSession()), empty, object);
  }
});

test('a feature the org has and this user cannot read: the read fails, kept until Refresh org data', async () => {
  for (const [load, object, type, note] of FEATURES) {
    const session = newSession();
    globalThis.fetch = counted(hiddenOrg(notSupported(object), [type]));
    calls = [];
    await assert.rejects(load(session), (e) => plainReadError(e) === note, object);
    const read = calls.length;
    await assert.rejects(load(session), (e) => plainReadError(e) === note, object);
    assert.equal(calls.length, read, `${object}: the refusal is kept`);
    await assert.rejects(load(session, { refresh: true }));
    assert.ok(calls.length > read, `${object}: read again on refresh`);
  }
});

// Health Cloud scratch org, Dec 2026 (issue #213): describeMetadata leaves out the types this user cannot see.
test('a user without Modify All Data: the list of types is not the org\'s, so the read fails without asking for it', async () => {
  for (const [load, object, , note] of FEATURES) {
    calls = [];
    globalThis.fetch = counted(hiddenOrg(notSupported(object), ['CustomObject'], { modifyAll: false }));
    await assert.rejects(load(newSession()), (e) => plainReadError(e) === note, object);
    assert.ok(!calls.some((u) => u.includes('/Soap/m/')), object);
  }
});

test('the user\'s permissions: refused, the read fails; not answered, it is tried again', async () => {
  globalThis.fetch = async () => refusal(notSupported('TimelineObjectDefinition'));
  await assert.rejects(loadTimelines(newSession()), (e) => plainReadError(e) === READ_MESSAGES.setupOrFeature);
  const session = newSession();
  globalThis.fetch = async (url) => {
    if (String(url).includes('UserPermissionAccess')) throw new TypeError('Failed to fetch');
    return refusal(notSupported('TimelineObjectDefinition'));
  };
  await assert.rejects(loadTimelines(session), (e) => plainReadError(e) === READ_MESSAGES.unreachable);
  globalThis.fetch = hiddenOrg(notSupported('TimelineObjectDefinition'));
  assert.deepEqual(await loadTimelines(session), []);
});

test('the list of types did not answer: the read fails with that, and is tried again', async () => {
  const session = newSession();
  globalThis.fetch = async (url) => {
    if (String(url).includes('/Soap/m/')) throw new TypeError('Failed to fetch');
    if (String(url).includes('UserPermissionAccess')) return permissions(true);
    return refusal(notSupported('TimelineObjectDefinition'));
  };
  await assert.rejects(loadTimelines(session), (e) => plainReadError(e) === READ_MESSAGES.unreachable);
  globalThis.fetch = hiddenOrg(notSupported('TimelineObjectDefinition'), ['CustomObject']);
  assert.deepEqual(await loadTimelines(session), []);
});

// Dev org, a user without View Setup and Configuration: Prompt is read, PromptVersion is refused.
const promptOrg = (refused) => async (u) => {
  const url = decodeURIComponent(u);
  if (url.includes('/Soap/m/')) return typeList(['Prompt']);
  const object = /FROM (\w+)/.exec(url)[1];
  if (refused.includes(object)) return refusal(notSupported(object));
  const records = object === 'Prompt' ? [{ Id: 'P1', DeveloperName: 'A', MasterLabel: 'A' }] : object === 'PromptVersion' ? [{ Id: 'V1', ParentId: 'P1', Title: 'T' }] : [];
  return { ok: true, json: async () => ({ done: true, records }) };
};

test('In-App Guidance prompts without View Setup: a note naming the permission, not an empty answer', async () => {
  globalThis.fetch = counted(promptOrg(['PromptVersion', 'PromptVersionLocalization']));
  await assert.rejects(loadPrompts(newSession()), (e) => plainReadError(e) === 'this needs the View Setup and Configuration permission.');
  assert.ok(!calls.some((u) => u.includes('/Soap/m/')), 'Prompt was read: the org has the feature, no need to ask');
});

test('Translation Workbench off (translations hidden, records read): the records, untranslated', async () => {
  globalThis.fetch = promptOrg(['PromptVersionLocalization']);
  assert.deepEqual((await loadPrompts(newSession()))[0].versions[0].translations, []);
  globalThis.fetch = async (u) =>
    decodeURIComponent(u).includes('Localization')
      ? refusal(notSupported('ForecastingColumnDefinitionLocalization'))
      : { ok: true, json: async () => ({ done: true, records: [{ Id: 'C1', DeveloperName: 'A', MasterLabel: 'A' }] }) };
  assert.deepEqual((await loadForecastColumns(newSession()))[0].translations, []);
});

// Scratch org with Translation Workbench off, Dec 2026: every *Localization object is hidden from an admin too.
test('Translation Workbench off: timelines, types, verification fields, templates and record alerts untranslated', async () => {
  const row = { Id: 'R1', DeveloperName: 'A', MasterLabel: 'A', CustomFieldLabel: 'A', Message: 'A' };
  globalThis.fetch = async (u) => {
    const object = /FROM (\w+)/.exec(decodeURIComponent(u))?.[1];
    return object?.endsWith('Localization') ? refusal(notSupported(object)) : { ok: true, json: async () => ({ done: true, records: [row] }) };
  };
  for (const load of [loadTimelines, loadSpecTypes, loadVerificationFields, loadExplanationTemplates]) {
    const list = await load(newSession());
    assert.deepEqual(list.map((r) => [r.Id, r.translations]), [['R1', []]], load.name);
  }
  const alerts = await loadRecordAlerts(newSession());
  for (const items of [alerts.categories, alerts.templates]) assert.deepEqual(items.map((r) => [r.Id, r.local]), [['R1', []]]);
});

test('data connectors: the report\'s read and the lookup\'s are kept apart, a refusal too', async () => {
  const session = newSession();
  globalThis.fetch = counted(hiddenOrg(notSupported('DataConnector'), ['DataConnector']));
  await assert.rejects(loadDataConnectors(session));
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ done: true, records: [] }) });
  assert.deepEqual(await loadDataConnectors(session, { localized: false }), { items: [] });
  await assert.rejects(loadDataConnectors(session));
});

test('the list of types is each user\'s own: another user of the same org does not get it', async () => {
  const host = newSession().host;
  globalThis.fetch = hiddenOrg('', ['CustomObject']);
  assert.ok(!(await metadataTypes({ host, sid: 'limited' })).has('RecordAlertCategory'));
  globalThis.fetch = hiddenOrg(notSupported('RecordAlertCategory'), ['RecordAlertCategory']);
  await assert.rejects(loadRecordAlerts({ host, sid: 'admin' }), (e) => plainReadError(e) === READ_MESSAGES.notInOrg);
});
