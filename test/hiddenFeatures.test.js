// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Issue #139: "sObject type 'X' is not supported" means the org has no X, or this user cannot read it.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  forgetMetadataRefusals, loadExplanationTemplates, loadForecastColumns, loadPipelineMetrics, loadPrompts, loadSpecTypes, loadTimelines, loadVerificationFields,
} from '../src/sfApi.js';
import { READ_MESSAGES, plainReadError } from '../src/readErrors.js';
import { hiddenOrg, refusal, typeList } from './helpers/hiddenOrg.js';

const FEATURES = [
  [loadForecastColumns, 'ForecastingColumnDefinition', 'ForecastingType', READ_MESSAGES.setupOrFeature],
  [loadTimelines, 'TimelineObjectDefinition', 'TimelineObjectDefinition', READ_MESSAGES.setupOrFeature],
  [loadSpecTypes, 'ProductSpecificationType', 'ProductSpecificationType', READ_MESSAGES.notInOrg],
  [loadVerificationFields, 'IdentityVerificationProcFld', 'IdentityVerificationProcDef', READ_MESSAGES.notInOrg],
  [loadExplanationTemplates, 'ExplainabilityMsgTemplate', 'ExplainabilityMsgTemplate', READ_MESSAGES.notInOrg],
  [loadPrompts, 'Prompt', 'Prompt', READ_MESSAGES.notInOrg],
  [loadPipelineMetrics, 'PipelineInspMetricConfig', 'PipelineInspMetricConfig', READ_MESSAGES.customizeOrFeature],
];
const notSupported = (object) => `sObject type '${object}' is not supported.`;
const METADATA_REFUSED = 'INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions';

let calls = [];
const counted = (org) => (url, init) => (calls.push(decodeURIComponent(url)), org(url, init));
let hosts = 0;
const newSession = () => ({ host: `hidden${++hosts}.my.salesforce.com`, sid: 's' });
beforeEach(() => {
  forgetMetadataRefusals();
  calls = [];
});

test('a feature the org does not have: an empty list, no note', async () => {
  for (const [load, object] of FEATURES) {
    globalThis.fetch = counted(hiddenOrg(notSupported(object), ['CustomObject']));
    assert.deepEqual(await load(newSession()), [], object);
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

test('a user who cannot use the Metadata API: not known which, so the read fails', async () => {
  for (const [load, object, , note] of FEATURES) {
    globalThis.fetch = counted(async (url) =>
      String(url).includes('/Soap/m/')
        ? { ok: false, status: 500, text: async () => `<soapenv:Fault><faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>${METADATA_REFUSED}</faultstring></soapenv:Fault>` }
        : refusal(notSupported(object))
    );
    await assert.rejects(load(newSession()), (e) => plainReadError(e) === note, object);
  }
});

test('the list of types did not answer: the read fails with that, and is tried again', async () => {
  const session = newSession();
  globalThis.fetch = async (url) => {
    if (String(url).includes('/Soap/m/')) throw new TypeError('Failed to fetch');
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
