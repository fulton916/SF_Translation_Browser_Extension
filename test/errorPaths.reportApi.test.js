// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The missing-translations report when one read fails (issue #80): a warning and the rest of the report,
// except for an expired session, which stops it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE } from '../src/report.js';
import { loadMissingTranslations, loadActiveLanguages } from '../src/reportApi.js';

const envelope = (records) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const record = (type, body) => `<records xsi:type="${type}">${body}</records>`;
const METADATA = {
  'Demo_Gadget__c-en_US': record('CustomObjectTranslation', '<fullName>Demo_Gadget__c-en_US</fullName><fields><label><!-- Coat Color --></label><name>Demo_Color__c</name></fields>'),
  'Demo_Gadget__c-fr': record('CustomObjectTranslation', '<fullName>Demo_Gadget__c-fr</fullName><fields><label><!-- Coat Color --></label><name>Demo_Color__c</name></fields>'),
  en_US: record('Translations', '<fullName>en_US</fullName><customTabs><label><!-- Help Desk --></label><name>Demo_Help</name></customTabs>'),
  fr: record('Translations', '<fullName>fr</fullName><customTabs><label><!-- Help Desk --></label><name>Demo_Help</name></customTabs>'),
  'Demo_Region-fr': record('GlobalValueSetTranslation', '<fullName>Demo_Region-fr</fullName><valueTranslation><masterLabel>North</masterLabel><translation><!-- North --></translation></valueTranslation>'),
};
const QUERIES = [
  [/FROM Organization/, [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }]],
  [/FROM Translation$/, [{ Language: 'fr', IsActive: true }]],
  [/FROM ExternalString$/, [{ Id: '101000000000001AAA', Name: 'Demo_Bye', NamespacePrefix: null, Value: 'Bye', Language: 'en_US' }]],
  // A web tab: Salesforce sends SobjectName '000000000000000', not null (dev org, Dec 2026, issue #2).
  [/FROM TabDefinition/, [{ Name: 'Demo_Help', Label: 'Help Desk', IsCustom: true, SobjectName: '000000000000000' }]],
  [/FROM CustomTab /, [{ DeveloperName: 'Demo_Help', NamespacePrefix: null }]],
  [/FROM GlobalValueSet /, [{ DeveloperName: 'Demo_Region', MasterLabel: 'Region' }]],
];
const restFail = (status, message) => ({ ok: false, status, text: async () => JSON.stringify([{ message, errorCode: 'X' }]) });
const soapFail = (status, message) => ({ ok: false, status, text: async () => `<faultcode>sf:X</faultcode><faultstring>${message}</faultstring>` });

let n = 0;
/**
 * A fake org with a custom label, a custom object, a web tab and a global value set, none translated into French.
 * `failQuery` / `failSoap`: a URL / metadata type pattern that gets `reply` (default: a 400 or 500 "no access").
 */
async function run({ failQuery = null, failSoap = null, reply = null } = {}) {
  const read = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      // describeMetadata (#67): an org without bots or messaging, so the report lists none of their types.
      if (/<s:describeMetadata>/.test(init.body)) return { ok: true, text: async () => '<result><metadataObjects><xmlName>CustomLabels</xmlName></metadataObjects></result>' };
      const type = /<s:type>(\w+)<\/s:type>/.exec(init.body)[1];
      read.push(type);
      if (failSoap?.test(type)) return reply || soapFail(500, 'no access');
      const names = [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      return { ok: true, text: async () => envelope(names.map((name) => METADATA[name] || '')) };
    }
    if (failQuery?.test(url)) return reply || restFail(400, 'no access');
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [{ name: 'Demo_Gadget__c', label: 'Gadget', custom: true }] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    const rows = QUERIES.find(([re]) => re.test(url))?.[1] || [];
    return { ok: true, json: async () => ({ records: rows, done: true }) };
  };
  const out = await loadMissingTranslations({ host: `errors${++n}.my.salesforce.com`, sid: 's' });
  return { ...out, read, types: [...new Set(out.missing.map((i) => i.type))].sort() };
}
const ALL = [ITEM_TYPE.CUSTOM_LABEL, ITEM_TYPE.FIELD_LABEL, ITEM_TYPE.TAB, ITEM_TYPE.PICKLIST_VALUE].sort();

test('every read succeeds: no warning, every kind of item', async () => {
  const out = await run();
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.types, ALL);
});

test('one failed query: a warning that names what was not checked, and the other items are still reported', async () => {
  const cases = [
    [/FROM ExternalStringLocalization/, 'Custom labels', [ITEM_TYPE.CUSTOM_LABEL]],
    [/FROM CustomField /, 'Field labels on standard objects', []],
    [/FROM RecordType /, 'Record types on standard objects', []],
    [/FROM GlobalValueSet /, 'Global value sets', [ITEM_TYPE.PICKLIST_VALUE]],
    [/FROM QuickActionDefinition /, 'Quick actions', []],
    [/FROM WebLink$/, 'Buttons and links on standard objects without custom fields', []],
    [/FROM Layout WHERE/, 'Layout sections on standard objects without custom fields', []],
    [/FROM FieldSet$/, 'Field set labels on standard objects without custom fields', []],
  ];
  for (const [failQuery, what, lost] of cases) {
    const out = await run({ failQuery });
    assert.deepEqual(out.warnings, [`${what} not checked: no access`], what);
    assert.deepEqual(out.types, ALL.filter((t) => !lost.includes(t)), what);
  }
});

test('one failed metadata read: a warning, and the items of the other reads are still reported', async () => {
  const cases = [
    ['CustomObjectTranslation', 'Field labels, help texts, picklist values, related list labels, record types, validation messages, layout sections, quick actions, buttons and links, field sets, workflow task subjects, object tabs, and renamed standard objects and fields', ITEM_TYPE.FIELD_LABEL],
    ['Translations', 'Web tabs', ITEM_TYPE.TAB],
    ['GlobalValueSetTranslation', 'Global value set values', ITEM_TYPE.PICKLIST_VALUE],
  ];
  for (const [type, what, lost] of cases) {
    const out = await run({ failSoap: new RegExp(`^${type}$`) });
    // The object files are also listed first (renamed standard objects, issue #83): that call fails too.
    const listed = type === 'CustomObjectTranslation' ? ['Renamed standard objects and fields on standard objects without custom fields not checked: no access'] : [];
    assert.deepEqual(out.warnings, [...listed, `${what} not checked: no access`], type);
    assert.deepEqual(out.types, ALL.filter((t) => t !== lost), type);
  }
});

test('an expired session (401) in any of these reads stops the report instead of becoming a warning', async () => {
  const expired = restFail(401, 'Session expired or invalid');
  for (const failQuery of [/FROM ExternalStringLocalization/, /FROM QuickActionDefinition /, /FROM Layout WHERE/]) {
    await assert.rejects(run({ failQuery, reply: expired }), (e) => e.status === 401, String(failQuery));
  }
  for (const type of ['CustomObjectTranslation', 'Translations', 'GlobalValueSetTranslation']) {
    await assert.rejects(run({ failSoap: new RegExp(`^${type}$`), reply: soapFail(401, 'INVALID_SESSION_ID') }), (e) => e.status === 401 && e.message === 'INVALID_SESSION_ID', type);
  }
});

test('languages: Workbench off is explained; an expired session is passed on; a missing org default stops the report', async () => {
  const languages = (translation, org = [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }]) => {
    globalThis.fetch = async (u) => {
      const url = decodeURIComponent(String(u));
      if (/FROM Translation$/.test(url)) return translation;
      return { ok: true, json: async () => ({ records: /FROM Organization/.test(url) ? org : [], done: true }) };
    };
    return { host: `langs${++n}.my.salesforce.com`, sid: 's' };
  };
  await assert.rejects(loadActiveLanguages(languages(restFail(400, "sObject type 'Translation' is not supported."))), (e) =>
    e.status === 400 && e.message === "Translation Workbench languages not read: sObject type 'Translation' is not supported. The report needs Translation Workbench on (Setup → Translation Language Settings)."
  );
  await assert.rejects(loadActiveLanguages(languages(restFail(401, 'x'))), (e) => e.status === 401 && /^Session expired/.test(e.message));
  const noDefault = languages({ ok: true, json: async () => ({ records: [{ Language: 'fr', IsActive: true }], done: true }) }, [{ Id: '00D000000000001AAA', LanguageLocaleKey: null }]);
  await assert.rejects(loadMissingTranslations(noDefault), (e) => e.status === 400 && e.message === 'Org default language not read (empty).');
});
