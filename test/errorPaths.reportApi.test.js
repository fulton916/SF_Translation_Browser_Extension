// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The missing-translations report when one read fails (issue #80): a warning and the rest of the report,
// except for an expired session, which stops it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE } from '../src/report.js';
import { loadMissingTranslations, loadActiveLanguages, readMetadata, unreadNames } from '../src/reportApi.js';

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

// ---------- one failed call costs one item (issue #105) ----------

/** A zip of stored (uncompressed) files, as a retrieve answers. */
function storedZip(files) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(at, 42);
    locals.push(local, nameBytes, data);
    central.push(head, nameBytes);
    at += 30 + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, end]);
}

const CUSTOM = ['A', 'B', 'C', 'D', 'E', 'F'].map((x) => `Demo_${x}__c`);
const SETS = [1, 2, 3, 4, 5, 6].map((x) => `Demo_Set${x}`);
const form = (name) => `<caseValues><plural>false</plural><value>${name}</value></caseValues>`;
// Account and Case are renamed, with one standard field each.
const RENAMED = { Account: ['Customer', 'account_number', 'Customer Number'], Case: ['Ticket', 'case_number', 'Ticket Number'] };
const SHADE = '<screens><fields><fieldText><!-- Shade --></fieldText><name>Shade</name></fields><name>Pick</name></screens>';
const TRANSLATIONS = `<customApplications><label><!-- Paint Shop --></label><name>Paint</name></customApplications><customTabs><label><!-- Help Desk --></label><name>Demo_Help</name></customTabs><flowDefinitions><flows>${SHADE}</flows><fullName>Intake</fullName></flowDefinitions>`;
const FLOW = '<label>Intake</label><processType>Flow</processType><screens><name>Pick</name><label>Pick</label><fields><name>Shade</name><fieldText>Shade</fieldText><fieldType>InputField</fieldType></fields></screens>';

function fileOf(type, name) {
  const [item, code] = name.split(/-(?=[^-]+$)/);
  const inner = {
    CustomObjectTranslation: () => (RENAMED[item] ? (code === 'en_US' ? `${form(RENAMED[item][0])}<fields>${form(RENAMED[item][2])}<name>${RENAMED[item][1]}</name></fields>` : '') : '<fields><label><!-- Coat Color --></label><name>Demo_Color__c</name></fields>'),
    GlobalValueSetTranslation: () => '<valueTranslation><masterLabel>North</masterLabel><translation><!-- North --></translation></valueTranslation>',
    Translations: () => TRANSLATIONS,
    Flow: () => FLOW,
  }[type];
  return inner ? record(type, `<fullName>${name}</fullName>${inner()}`) : '';
}

let orgs = 0;
/**
 * A fake org with French and German: two renamed standard objects, six custom objects, six global value sets, a web
 * tab, an app and a flow, none translated. `fail(type, names)` / `failDescribe`: the reply of a call that fails.
 * `zip`: the languages whose Translations file the retrieve answers with; null: the retrieve fails.
 */
async function bigOrg({ fail = () => null, failDescribe = null, zip = ['en_US', 'fr', 'de'] } = {}) {
  const soap = (inner) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body><r>${inner}</r></soapenv:Body></soapenv:Envelope>` });
  const queries = [
    [/FROM Organization/, [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }]],
    [/FROM Translation$/, [{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }]],
    [/FROM TabDefinition/, [{ Name: 'Demo_Help', Label: 'Help Desk', IsCustom: true, SobjectName: '000000000000000' }]],
    [/FROM CustomTab /, [{ DeveloperName: 'Demo_Help', NamespacePrefix: null }]],
    [/FROM CustomApplication /, [{ DeveloperName: 'Paint', NamespacePrefix: null }]],
    [/FROM GlobalValueSet /, SETS.map((s) => ({ DeveloperName: s, MasterLabel: s }))],
    [/FROM FlowDefinitionView /, [{ ApiName: 'Intake', DurableId: '300000000000001AAA', Label: 'Intake', ActiveVersionId: '301000000000001AAA', LatestVersionId: '301000000000001AAA', ProcessType: 'Flow', VersionNumber: 1 }]],
  ];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      const body = String(init.body);
      if (/<s:describeMetadata>/.test(body)) return soap('<result><metadataObjects><xmlName>CustomLabels</xmlName></metadataObjects></result>');
      if (/<s:retrieve>/.test(body)) return zip ? soap('<result><id>09S000000000001AAA</id></result>') : soapFail(500, 'no retrieve');
      if (/<s:checkRetrieveStatus>/.test(body)) {
        const root = (tag, inner) => `<?xml version="1.0" encoding="UTF-8"?>\n<${tag} xmlns="http://soap.sforce.com/2006/04/metadata">${inner}</${tag}>`;
        const files = { ...Object.fromEntries(zip.map((c) => [`translations/${c}.translation`, root('Translations', TRANSLATIONS)])), 'flows/Intake.flow': root('Flow', FLOW) };
        return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${storedZip(files).toString('base64')}</zipFile></result>`);
      }
      const type = /<s:type>(\w+)<\/s:type>/.exec(body)[1];
      if (/<s:listMetadata>/.test(body)) return soap(type === 'CustomObjectTranslation' ? Object.keys(RENAMED).map((o) => `<result><fullName>${o}-en_US</fullName></result>`).join('') : '');
      const asked = [...body.matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      return fail(type, asked) || { ok: true, text: async () => envelope(asked.map((name) => fileOf(type, name))) };
    }
    const described = /\/sobjects\/(\w+)\/describe$/.exec(url)?.[1];
    if (described) {
      if (described === failDescribe?.object) return failDescribe.reply;
      return { ok: true, json: async () => ({ name: described, fields: [{ name: 'AccountNumber' }, { name: 'CaseNumber' }] }) };
    }
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [...Object.keys(RENAMED), ...CUSTOM].map((name) => ({ name, label: name })) }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    return { ok: true, json: async () => ({ records: queries.find(([re]) => re.test(url))?.[1] || [], done: true }) };
  };
  const out = await loadMissingTranslations({ host: `partly${++orgs}.my.salesforce.com`, sid: 's' }, { pollMs: 0 });
  const of = (type, language) => out.missing.filter((i) => i.type === type && i.language === language).map((i) => i.name);
  return { ...out, of, objects: [...new Set(out.items.map((i) => i.object).filter(Boolean))].sort() };
}

test('#105: every read of the larger fake org answers', async () => {
  const out = await bigOrg();
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.objects, ['Account', 'Case', ...CUSTOM]);
  assert.deepEqual(out.of(ITEM_TYPE.RENAMED, 'fr'), ['Account', 'Account.AccountNumber', 'Case', 'Case.CaseNumber']);
  assert.equal(out.of(ITEM_TYPE.PICKLIST_VALUE, 'de').length, 6);
  for (const c of ['fr', 'de']) assert.deepEqual([out.of(ITEM_TYPE.TAB, c), out.of(ITEM_TYPE.APP, c), out.of(ITEM_TYPE.FLOW, c).length], [['Demo_Help'], ['Paint'], 2], c);
});

test('#105: one failed describe: the object is named, and every row is still listed', async () => {
  const out = await bigOrg({ failDescribe: { object: 'Account', reply: restFail(500, 'server trouble') } });
  assert.deepEqual(out.warnings, ['API names of renamed fields on Account not checked: server trouble']);
  assert.deepEqual(out.objects, ['Account', 'Case', ...CUSTOM]);
  // Account's renamed field keeps its Rename Tabs and Labels key; Case's has its API name.
  assert.deepEqual(out.of(ITEM_TYPE.RENAMED, 'fr'), ['Account', 'Account.account_number', 'Case', 'Case.CaseNumber']);
  await assert.rejects(bigOrg({ failDescribe: { object: 'Account', reply: restFail(401, 'Session expired or invalid') } }), (e) => e.status === 401);
});

test('#105: no access to a renamed object: a log note, and the report is not marked partial', async () => {
  const out = await bigOrg({ failDescribe: { object: 'Account', reply: restFail(404, 'The requested resource does not exist') } });
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.notes.filter((n) => /renamed fields/.test(n)), ['API names of renamed fields on Account not read: The requested resource does not exist']);
  assert.deepEqual(out.of(ITEM_TYPE.RENAMED, 'fr'), ['Account', 'Account.account_number', 'Case', 'Case.CaseNumber']);
});

test('#105: the retrieve leaves a language out and its file cannot be read: the other languages keep their rows', async () => {
  const fail = (type, names) => (type === 'Translations' && names.includes('de') ? soapFail(500, 'timed out') : null);
  const out = await bigOrg({ fail, zip: ['en_US', 'fr'] });
  assert.deepEqual(out.warnings, ['Web tabs, app names and flow text in de not checked: timed out']);
  assert.deepEqual([out.of(ITEM_TYPE.TAB, 'fr'), out.of(ITEM_TYPE.APP, 'fr'), out.of(ITEM_TYPE.FLOW, 'fr').length], [['Demo_Help'], ['Paint'], 2]);
  assert.deepEqual([out.of(ITEM_TYPE.TAB, 'de'), out.of(ITEM_TYPE.APP, 'de'), out.of(ITEM_TYPE.FLOW, 'de')], [[], [], []]);
});

test('#105: every left-out language fails: each keeps its own reason, and the org default\'s rows stay readable', async () => {
  const fail = (type, names) => (type === 'Translations' ? soapFail(500, names.includes('fr') ? 'timed out' : 'server trouble') : null);
  const out = await bigOrg({ fail, zip: ['en_US'] });
  assert.deepEqual(out.warnings, ['Web tabs, app names and flow text in fr not checked: timed out', 'Web tabs, app names and flow text in de not checked: server trouble']);
  assert.deepEqual(out.objects, ['Account', 'Case', ...CUSTOM]);
});

test('#105: the retrieve fails and one language file cannot be read: the other files are kept', async () => {
  const fail = (type, names) => (type === 'Translations' && names.includes('de') ? soapFail(500, 'timed out') : null);
  const out = await bigOrg({ fail, zip: null });
  assert.deepEqual(out.warnings, ['Web tabs, app names and flow text in de not checked: timed out']);
  assert.deepEqual([out.of(ITEM_TYPE.TAB, 'fr'), out.of(ITEM_TYPE.APP, 'fr'), out.of(ITEM_TYPE.FLOW, 'fr').length], [['Demo_Help'], ['Paint'], 2]);
});

test('#105: the org default file alone cannot be read: every language keeps its rows', async () => {
  const fail = (type, names) => (type === 'Translations' && names.includes('en_US') ? soapFail(500, 'timed out') : null);
  const out = await bigOrg({ fail, zip: null });
  // Nothing is left unchecked, so the warning does not say "not checked" (the cards and the run comparison read that).
  assert.deepEqual(out.warnings, ['Master texts of web tabs and apps not read: timed out']);
  for (const c of ['fr', 'de']) assert.deepEqual([out.of(ITEM_TYPE.TAB, c), out.of(ITEM_TYPE.APP, c)], [['Demo_Help'], ['Paint']], c);
});

test('#105: one failed batch of object files: the other objects and the value sets are listed', async () => {
  const fail = (type, names) => (type === 'CustomObjectTranslation' && names.includes('Demo_A__c-fr') ? soapFail(500, 'timed out') : null);
  const out = await bigOrg({ fail });
  assert.deepEqual(out.warnings, ['Field labels, picklist values and other texts of Account, Case, Demo_A__c, Demo_B__c not checked: timed out']);
  assert.deepEqual(out.objects, CUSTOM.slice(2));
  assert.equal(out.of(ITEM_TYPE.FIELD_LABEL, 'fr').length, 4);
  assert.equal(out.of(ITEM_TYPE.PICKLIST_VALUE, 'fr').length, 6);
});

test('#105: a batch without an org default file: that object has no rows in any language', async () => {
  // The second batch starts with Demo_C__c and ends with the org default file of Demo_F__c.
  const fail = (type, names) => (type === 'CustomObjectTranslation' && names.includes('Demo_F__c-en_US') ? soapFail(500, 'timed out') : null);
  const out = await bigOrg({ fail });
  assert.deepEqual(out.warnings, ['Field labels, picklist values and other texts of Demo_C__c, Demo_D__c, Demo_E__c, Demo_F__c not checked: timed out']);
  assert.deepEqual(out.objects, ['Account', 'Case', 'Demo_A__c', 'Demo_B__c']);
});

test('#105: one failed batch of value sets: the other sets and the field labels are listed', async () => {
  const fail = (type, names) => (type === 'GlobalValueSetTranslation' && names.includes('Demo_Set6-fr') ? soapFail(500, 'timed out') : null);
  const out = await bigOrg({ fail });
  assert.deepEqual(out.warnings, ['Values of global value sets Demo_Set6 not checked: timed out']);
  assert.deepEqual(out.of(ITEM_TYPE.PICKLIST_VALUE, 'fr'), SETS.slice(0, 5).map((s) => `${s}: North`));
  assert.equal(out.of(ITEM_TYPE.FIELD_LABEL, 'fr').length, 6);
});

test('#105: readMetadata keeps the calls that answered; every call failed or an ended session throws', async () => {
  const names = Array.from({ length: 25 }, (_, i) => `Set${i}-fr`);
  const session = { host: 'batches.my.salesforce.com', sid: 's' };
  const answer = (bad, reply) => {
    globalThis.fetch = async (u, init) => {
      const asked = [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      return bad(asked) ? reply : { ok: true, text: async () => envelope(asked.map((n) => record('Flow', `<fullName>${n}</fullName>`))) };
    };
  };
  const told = [];
  const onUnread = (failed) => told.push(...failed.flatMap((f) => f.names));
  answer((asked) => asked.includes('Set10-fr'), soapFail(500, 'timed out'));
  assert.equal(Object.keys(await readMetadata(session, 'Flow', names, undefined, { onUnread })).length, 15);
  assert.deepEqual(told, names.slice(10, 20));
  await assert.rejects(readMetadata(session, 'Flow', names), /timed out/);
  answer(() => true, soapFail(500, 'no access'));
  await assert.rejects(readMetadata(session, 'Flow', names, undefined, { onUnread }), /no access/);
  // As Salesforce answers an ended session on a SOAP call: HTTP 500 with this fault code.
  answer((asked) => asked.includes('Set10-fr'), { ok: false, status: 500, text: async () => '<faultcode>sf:INVALID_SESSION_ID</faultcode><faultstring>gone</faultstring>' });
  await assert.rejects(readMetadata(session, 'Flow', names, undefined, { onUnread }), (e) => e.code === 'INVALID_SESSION_ID');
});

test('#105: unread file names by item', () => {
  const how = { codes: ['fr', 'de'], master: 'en_US' };
  assert.equal(unreadNames(['Case-fr', 'Account-fr', 'Account-de', 'Lead-en_US'], how), 'Account, Case (fr), Lead');
  assert.equal(unreadNames(['Intake-2', 'My_Flow-11']), 'Intake, My_Flow');
  assert.equal(unreadNames(['de']), 'de');
});

test('#144: readMetadata runs 6 calls at a time, or as many as asked', async () => {
  const session = { host: 'parallel.my.salesforce.com', sid: 's' };
  const names = Array.from({ length: 200 }, (_, i) => `Set${i}-fr`);
  const run = async (options) => {
    let now = 0;
    let max = 0;
    globalThis.fetch = async (u, init) => {
      // Calls an earlier test left behind are not this read's.
      if (String(u).includes(session.host)) {
        max = Math.max(max, ++now);
        await new Promise((r) => setTimeout(r, 2));
        now--;
      }
      const asked = [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      return { ok: true, text: async () => envelope(asked.map((n) => record('Flow', `<fullName>${n}</fullName>`))) };
    };
    assert.equal(Object.keys(await readMetadata(session, 'Flow', names, undefined, options)).length, 200);
    return max;
  };
  assert.equal(await run(), 6);
  assert.equal(await run({ batch: 1, parallel: 3 }), 3);
});
