// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Saving a Translation Workbench translation (issue #29): upsertMetadata with one entry, then a read-back.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/noNamespace.js';
import { forgetSectionTranslations, loadOrgSectionTranslations, clearOrgIndexMemory } from '../src/orgIndex.js';
import { forgetMetadataRefusals, workbenchEntry, checkUpsertResult, plainWorkbenchError, loadWorkbenchTranslations, saveWorkbenchTranslation, WORKBENCH_MESSAGES, SfError } from '../src/sfApi.js';

const session = { host: 'demo.my.salesforce.com', sid: 'sid' };
beforeEach(forgetMetadataRefusals);

// readMetadata shape as the dev org returns it; untranslated entries are XML comments.
const COT_FR =
  '<records xsi:type="CustomObjectTranslation"><fullName>Demo_Widget__c-fr</fullName>' +
  '<fields><help>Choisissez la couleur.</help><label>Couleur</label><name>Demo_Color__c</name></fields>' +
  '<fields><label><!-- Finish --></label><name>Demo_Finish__c</name><picklistValues><masterLabel>Gloss</masterLabel><translation>Brillant</translation></picklistValues>' +
  '<picklistValues><masterLabel>Matte</masterLabel><translation><!-- Matte --></translation></picklistValues></fields>' +
  '<fields><label><!-- Account --></label><name>Demo_Account__c</name><relationshipLabel>Widgets du compte</relationshipLabel></fields>' +
  '<layouts><layout>Widget Layout</layout><sections><label>Bases</label><section>Basics</section></sections><sections><label><!-- Status --></label><section>Status</section></sections></layouts>' +
  '<layouts><layout>Other Layout</layout><sections><label>Autre</label><section>Basics</section></sections></layouts>' +
  '<quickActions><label>Archiver</label><name>Demo_Archive</name></quickActions>' +
  '<recordTypes><label>Widget standard</label><name>Demo_Standard</name></recordTypes>' +
  '<validationRules><errorMessage>Il faut une couleur.</errorMessage><name>Demo_Color_Required</name></validationRules>' +
  '<webLinks><label><!-- Open Docs --></label><name>Demo_Open_Docs</name></webLinks></records>';
const readReply = (...records) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const upsertOk = '<soapenv:Envelope><soapenv:Body><upsertMetadataResponse><result><created>false</created><fullName>x</fullName><success>true</success></result></upsertMetadataResponse></soapenv:Body></soapenv:Envelope>';

function mockFetch(replies) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init?.body || '' });
    const r = replies[calls.length - 1] ?? replies[replies.length - 1];
    const [status, text] = typeof r === 'string' ? [200, r] : r;
    return { ok: status < 400, status, text: async () => text };
  };
  return calls;
}

test('reads each kind of entry from a CustomObjectTranslation record', () => {
  const read = (t) => workbenchEntry(t, 'fr').read(COT_FR);
  assert.equal(read({ kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }), 'Couleur');
  assert.equal(read({ kind: 'fieldHelp', object: 'Demo_Widget__c', field: 'Demo_Color__c' }), 'Choisissez la couleur.');
  assert.equal(read({ kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Finish__c' }), null, 'a comment is no translation');
  assert.equal(read({ kind: 'relationshipLabel', object: 'Demo_Widget__c', field: 'Demo_Account__c' }), 'Widgets du compte');
  assert.equal(read({ kind: 'picklistValue', object: 'Demo_Widget__c', field: 'Demo_Finish__c', value: 'Gloss' }), 'Brillant');
  assert.equal(read({ kind: 'picklistValue', object: 'Demo_Widget__c', field: 'Demo_Finish__c', value: 'Matte' }), null);
  assert.equal(read({ kind: 'layoutSection', object: 'Demo_Widget__c', layout: 'Other Layout', section: 'Basics' }), 'Autre', 'the section of the named layout');
  assert.equal(read({ kind: 'layoutSection', object: 'Demo_Widget__c', layout: 'Widget Layout', section: 'Status' }), null);
  assert.equal(read({ kind: 'quickAction', object: 'Demo_Widget__c', name: 'Demo_Archive' }), 'Archiver');
  assert.equal(read({ kind: 'recordType', object: 'Demo_Widget__c', name: 'Demo_Standard' }), 'Widget standard');
  assert.equal(read({ kind: 'validationRule', object: 'Demo_Widget__c', name: 'Demo_Color_Required' }), 'Il faut une couleur.');
  assert.equal(read({ kind: 'webLink', object: 'Demo_Widget__c', name: 'Demo_Open_Docs' }), null);
  assert.equal(read({ kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Missing__c' }), undefined, 'not in the record');
  assert.equal(read({ kind: 'picklistValue', object: 'Demo_Widget__c', field: 'Demo_Finish__c', value: 'Satin' }), undefined);
});

test('the upsert entry holds only the one item, escaped, in schema order', () => {
  const e = workbenchEntry({ kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, 'pt_BR', 'Cor <&> "tinta"');
  assert.equal(e.type, 'CustomObjectTranslation');
  assert.equal(e.fullName, 'Demo_Widget__c-pt_BR');
  assert.equal(e.xml, '<s:fields><s:label>Cor &lt;&amp;&gt; &quot;tinta&quot;</s:label><s:name>Demo_Color__c</s:name></s:fields>');
  assert.equal(
    workbenchEntry({ kind: 'picklistValue', object: 'Demo_Widget__c', field: 'Demo_Finish__c', value: 'Matte & Soft' }, 'fr', 'Mat').xml,
    '<s:fields><s:name>Demo_Finish__c</s:name><s:picklistValues><s:masterLabel>Matte &amp; Soft</s:masterLabel><s:translation>Mat</s:translation></s:picklistValues></s:fields>'
  );
  assert.equal(
    workbenchEntry({ kind: 'layoutSection', object: 'Demo_Widget__c', layout: 'Widget Layout', section: 'Status' }, 'fr', 'Statut').xml,
    '<s:layouts><s:layout>Widget Layout</s:layout><s:sections><s:label>Statut</s:label><s:section>Status</s:section></s:sections></s:layouts>'
  );
  assert.equal(workbenchEntry({ kind: 'relationshipLabel', object: 'A', field: 'B__c' }, 'fr', 'x').xml, '<s:fields><s:name>B__c</s:name><s:relationshipLabel>x</s:relationshipLabel></s:fields>');
  const tab = workbenchEntry({ kind: 'customTab', name: 'Demo_Widget__c' }, 'fr', 'Widgets');
  assert.deepEqual([tab.type, tab.fullName, tab.xml], ['Translations', 'fr', '<s:customTabs><s:label>Widgets</s:label><s:name>Demo_Widget__c</s:name></s:customTabs>']);
  assert.equal(workbenchEntry({ kind: 'globalQuickAction', name: 'LogACall' }, 'fr', 'Appel').xml, '<s:quickActions><s:label>Appel</s:label><s:name>LogACall</s:name></s:quickActions>');
});

test('refuses targets it cannot save and names that are not API names', () => {
  assert.throws(() => workbenchEntry({ kind: 'objectLabel', object: 'A' }, 'fr'), /cannot be saved from the panel/);
  assert.throws(() => workbenchEntry({ kind: 'fieldLabel', object: 'A</s:name>', field: 'B' }, 'fr'), /Unexpected object/);
  assert.throws(() => workbenchEntry({ kind: 'fieldLabel', object: 'A' }, 'fr'), /Unexpected field/);
  assert.throws(() => workbenchEntry({ kind: 'fieldLabel', object: 'A', field: 'B' }, 'fr-x'), /Pick a language/);
});

test('checkUpsertResult passes a success and throws Salesforce\'s statusCode on a refusal', () => {
  assert.doesNotThrow(() => checkUpsertResult(upsertOk));
  const refused = '<result><created>false</created><errors><message>In field: fullName - no CustomField named Demo_Widget__c.Demo_Color__c found</message><statusCode>INVALID_CROSS_REFERENCE_KEY</statusCode></errors><fullName>Demo_Widget__c-fr</fullName><success>false</success></result>';
  assert.throws(() => checkUpsertResult(refused), (e) => e instanceof SfError && e.code === 'INVALID_CROSS_REFERENCE_KEY' && /no CustomField/.test(e.message));
  assert.throws(() => checkUpsertResult('<nothing/>'), /did not answer/);
});

test('refusals in plain words name the missing permission', () => {
  const noMeta = new SfError(500, 'INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions', 'INSUFFICIENT_ACCESS');
  assert.equal(plainWorkbenchError(noMeta), WORKBENCH_MESSAGES.noPermission);
  assert.match(WORKBENCH_MESSAGES.noPermission, /Modify Metadata Through Metadata API Functions/);
  assert.equal(plainWorkbenchError(new SfError(400, 'In field: fullName - no CustomField named A.B__c found', 'INVALID_CROSS_REFERENCE_KEY')), WORKBENCH_MESSAGES.noField);
  assert.equal(plainWorkbenchError(new SfError(400, 'no Layout named X found', 'INVALID_CROSS_REFERENCE_KEY')), WORKBENCH_MESSAGES.notFound);
  assert.equal(plainWorkbenchError(new SfError(400, 'Label: value too long', 'STRING_TOO_LONG')), 'Label: value too long');
  assert.equal(plainWorkbenchError(new SfError(400, 'insufficient access rights on cross-reference id', 'INSUFFICIENT_ACCESS_ON_CROSS_REFERENCE_ENTITY')), 'insufficient access rights on cross-reference id', 'other access codes keep their own words');
});

test('save sends one partial upsert, then reads the value back', async () => {
  const back = COT_FR.replace('<translation><!-- Matte --></translation>', '<translation>Mat</translation>');
  const calls = mockFetch([upsertOk, readReply(back)]);
  const target = { kind: 'picklistValue', object: 'Demo_Widget__c', field: 'Demo_Finish__c', value: 'Matte' };
  const res = await saveWorkbenchTranslation(session, target, 'fr', 'Mat');
  assert.deepEqual(res, { language: 'fr', saved: 'Mat', readBack: true });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/services\/Soap\/m\/67\.0$/);
  assert.match(calls[0].body, /xmlns:xsi="http:\/\/www\.w3\.org\/2001\/XMLSchema-instance"/);
  assert.match(calls[0].body, /<s:upsertMetadata><s:metadata xsi:type="s:CustomObjectTranslation"><s:fullName>Demo_Widget__c-fr<\/s:fullName><s:fields><s:name>Demo_Finish__c<\/s:name><s:picklistValues>/);
  assert.equal((calls[0].body.match(/<s:fields>/g) || []).length, 1, 'only the one entry is sent');
  assert.match(calls[1].body, /<s:readMetadata><s:type>CustomObjectTranslation<\/s:type><s:fullNames>Demo_Widget__c-fr<\/s:fullNames>/);
});

test('without the permission the save names it and nothing more is called', async () => {
  const fault = [500, '<soapenv:Fault><faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions</faultstring></soapenv:Fault>'];
  const calls = mockFetch([fault]);
  await assert.rejects(saveWorkbenchTranslation(session, { kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, 'fr', 'Teinte'), (e) => e.message === WORKBENCH_MESSAGES.noPermission && e.code === 'INSUFFICIENT_ACCESS');
  assert.equal(calls.length, 1);
});

test('a refused upsert (success false) is an error, not a save', async () => {
  const refused = '<upsertMetadataResponse><result><errors><message>In field: fullName - no CustomField named Demo_Widget__c.Demo_Color__c found</message><statusCode>INVALID_CROSS_REFERENCE_KEY</statusCode></errors><success>false</success></result></upsertMetadataResponse>';
  const calls = mockFetch([refused]);
  await assert.rejects(saveWorkbenchTranslation(session, { kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, 'fr', 'Teinte'), { message: WORKBENCH_MESSAGES.noField });
  assert.equal(calls.length, 1);
});

test('empty and too long values are refused before any call', async () => {
  const calls = mockFetch([upsertOk]);
  const t = { kind: 'fieldLabel', object: 'A', field: 'B__c' };
  await assert.rejects(saveWorkbenchTranslation(session, t, 'fr', '  '), { message: WORKBENCH_MESSAGES.empty });
  // Issue #101: a field label holds 40 characters, a help text 510, a flow's custom error message 255.
  await assert.rejects(saveWorkbenchTranslation(session, t, 'fr', 'x'.repeat(41)), { message: 'Field label translations hold at most 40 characters.' });
  await assert.rejects(saveWorkbenchTranslation(session, { ...t, kind: 'fieldHelp' }, 'fr', 'x'.repeat(511)), { message: 'Help text translations hold at most 510 characters.' });
  const flowError = { kind: 'flowText', flow: 'Demo_Intake', part: 'customError', tag: 'errorMessage', name: 'Block_Name' };
  await assert.rejects(saveWorkbenchTranslation(session, flowError, 'fr', 'x'.repeat(256)), { message: 'Flow custom error message translations hold at most 255 characters.' });
  assert.equal(calls.length, 0);
});

test('a value at the limit of its kind is sent (spaces around it are trimmed first)', async () => {
  const calls = mockFetch([upsertOk, readReply('<records xsi:type="CustomObjectTranslation"><fullName>A-fr</fullName><fields><label>' + 'x'.repeat(40) + '</label><name>B__c</name></fields></records>')]);
  const res = await saveWorkbenchTranslation(session, { kind: 'fieldLabel', object: 'A', field: 'B__c' }, 'fr', `  ${'x'.repeat(40)}  `);
  assert.equal(res.saved, 'x'.repeat(40));
  assert.match(calls[0].body, new RegExp(`<s:label>x{40}</s:label>`));
});

test('loadWorkbenchTranslations reads ten records a call and maps them by language', async () => {
  const langs = ['fr', 'de', 'es', 'it', 'ja', 'ko', 'nl_NL', 'pt_BR', 'ru', 'sv', 'fi', 'da'];
  const rec = (l, v) => `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Widget__c-${l}</fullName><fields><label>${v}</label><name>Demo_Color__c</name></fields></records>`;
  const calls = mockFetch([readReply(rec('fr', 'Couleur'), rec('de', 'Farbe')), readReply(rec('da', 'Farve'))]);
  const out = await loadWorkbenchTranslations(session, { kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, langs);
  assert.equal(calls.length, 2);
  assert.equal((calls[0].body.match(/<s:fullNames>/g) || []).length, 10);
  assert.equal((calls[1].body.match(/<s:fullNames>/g) || []).length, 2);
  assert.equal(out.fr, 'Couleur');
  assert.equal(out.de, 'Farbe');
  assert.equal(out.da, 'Farve');
  assert.equal(out.es, undefined, 'no record in that language');
});

test('a save whose read-back fails still reports the save', async () => {
  const calls = mockFetch([upsertOk, [503, 'Service Unavailable']]);
  const res = await saveWorkbenchTranslation(session, { kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, 'fr', 'Teinte');
  assert.deepEqual(res, { language: 'fr', saved: null, readBack: false });
  assert.equal(calls.length, 2);
});

test('a read-back refused because the session ended says so (issue #114)', async () => {
  mockFetch([upsertOk, [500, '<soapenv:Fault><faultcode>sf:INVALID_SESSION_ID</faultcode><faultstring>INVALID_SESSION_ID: Invalid Session ID found in SessionHeader</faultstring></soapenv:Fault>']]);
  const res = await saveWorkbenchTranslation(session, { kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, 'fr', 'Teinte');
  assert.deepEqual(res, { language: 'fr', saved: null, readBack: false, signedOut: true });
});

test('an entry Salesforce did not keep (not in the record after the save) is an error', async () => {
  mockFetch([upsertOk, readReply(COT_FR)]);
  await assert.rejects(saveWorkbenchTranslation(session, { kind: 'picklistValue', object: 'Demo_Widget__c', field: 'Demo_Region__c', value: 'North' }, 'fr', 'Nord'), { message: WORKBENCH_MESSAGES.notKept });
});

test('the value is trimmed and loses characters XML does not allow', async () => {
  const calls = mockFetch([upsertOk, readReply(COT_FR)]);
  await saveWorkbenchTranslation(session, { kind: 'fieldLabel', object: 'Demo_Widget__c', field: 'Demo_Color__c' }, 'fr', '  Cou\u000bleur\u0000 ');
  assert.match(calls[0].body, /<s:label>Couleur<\/s:label>/);
});

test('a language code that is not one is left out of the read', async () => {
  const calls = mockFetch([readReply()]);
  const out = await loadWorkbenchTranslations(session, { kind: 'fieldLabel', object: 'A', field: 'B__c' }, ['fr', 'x-y-z', '']);
  assert.deepEqual(Object.keys(out), ['fr']);
  assert.equal(calls.length, 1);
});

test('forgetSectionTranslations drops one org and language from the org-wide memory', async () => {
  clearOrgIndexMemory();
  const index = { at: 1, layouts: [{ object: 'Demo_Widget__c', sections: ['Basics'] }] };
  const calls = mockFetch([readReply(COT_FR)]);
  await loadOrgSectionTranslations(session, index, 'fr');
  await loadOrgSectionTranslations(session, index, 'fr');
  assert.equal(calls.length, 1, 'kept in memory');
  forgetSectionTranslations('other.my.salesforce.com', 'fr');
  await loadOrgSectionTranslations(session, index, 'fr');
  assert.equal(calls.length, 1, 'another org is not touched');
  forgetSectionTranslations(session.host, 'fr');
  await loadOrgSectionTranslations(session, index, 'fr');
  assert.equal(calls.length, 2, 'read again after a save');
  clearOrgIndexMemory();
});

// Issue #103: global and standard value set values, one <valueTranslation> in "<set>-<language>".
const GVS_FR = '<records xsi:type="GlobalValueSetTranslation"><fullName>Demo_Regions-fr</fullName>' +
  '<valueTranslation><masterLabel>North Zone</masterLabel><translation>Zone Nord</translation></valueTranslation>' +
  '<valueTranslation><masterLabel>South &amp; East</masterLabel><translation><!-- South &amp; East --></translation></valueTranslation></records>';

test('value set entries: type, record name, the one value sent, and its read-back', () => {
  for (const [kind, type] of [['globalValueSetValue', 'GlobalValueSetTranslation'], ['standardValueSetValue', 'StandardValueSetTranslation']]) {
    const e = workbenchEntry({ kind, valueSet: 'Demo_Regions', value: 'South & East' }, 'pt_BR', 'Sul <e> Leste');
    assert.equal(e.type, type);
    assert.equal(e.fullName, 'Demo_Regions-pt_BR');
    assert.equal(e.xml, '<s:valueTranslation><s:masterLabel>South &amp; East</s:masterLabel><s:translation>Sul &lt;e&gt; Leste</s:translation></s:valueTranslation>', 'masterLabel before translation');
    const read = (value) => workbenchEntry({ kind, valueSet: 'Demo_Regions', value }, 'fr').read(GVS_FR);
    assert.equal(read('North Zone'), 'Zone Nord');
    assert.equal(read('South & East'), null, 'a comment is no translation');
    assert.equal(read('West'), undefined, 'not in the set');
  }
  assert.throws(() => workbenchEntry({ kind: 'globalValueSetValue', valueSet: 'Bad Name', value: 'X' }, 'fr'), /Unexpected valueSet/);
  assert.throws(() => workbenchEntry({ kind: 'standardValueSetValue', value: 'X' }, 'fr'), /Unexpected valueSet/);
  assert.throws(() => workbenchEntry({ kind: 'globalValueSetValue', valueSet: 'Demo_Regions', value: '' }, 'fr'), /Unexpected value/);
});

test('a value set save sends one value, then reads the set back', async () => {
  const back = GVS_FR.replace('<translation><!-- South &amp; East --></translation>', '<translation>Sud et Est</translation>');
  const calls = mockFetch([upsertOk, readReply(back)]);
  const res = await saveWorkbenchTranslation(session, { kind: 'globalValueSetValue', valueSet: 'Demo_Regions', value: 'South & East' }, 'fr', 'Sud et Est');
  assert.deepEqual(res, { language: 'fr', saved: 'Sud et Est', readBack: true });
  assert.match(calls[0].body, /<s:upsertMetadata><s:metadata xsi:type="s:GlobalValueSetTranslation"><s:fullName>Demo_Regions-fr<\/s:fullName><s:valueTranslation>/);
  assert.equal((calls[0].body.match(/<s:valueTranslation>/g) || []).length, 1, 'only the one value is sent');
  assert.match(calls[1].body, /<s:readMetadata><s:type>GlobalValueSetTranslation<\/s:type><s:fullNames>Demo_Regions-fr<\/s:fullNames>/);
});

test('value set refusals in plain words; no permission is the same message as other Workbench saves', async () => {
  const refused = (msg) => `<upsertMetadataResponse><result><errors><message>${msg}</message><statusCode>FIELD_INTEGRITY_EXCEPTION</statusCode></errors><success>false</success></result></upsertMetadataResponse>`;
  const t = { kind: 'standardValueSetValue', valueSet: 'LeadSource', value: 'Fax' };
  mockFetch([refused('Invalid picklist value: Fax in picklist value set translations: LeadSource-fr')]);
  await assert.rejects(saveWorkbenchTranslation(session, t, 'fr', 'Télécopie'), { message: WORKBENCH_MESSAGES.notFound });
  mockFetch([refused('The value set Gone-fr doesn&apos;t exist and can&apos;t be translated.')]);
  await assert.rejects(saveWorkbenchTranslation(session, { ...t, kind: 'globalValueSetValue', valueSet: 'Gone' }, 'fr', 'X'), { message: WORKBENCH_MESSAGES.notFound });
  mockFetch([[500, '<soapenv:Fault><faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions</faultstring></soapenv:Fault>']]);
  await assert.rejects(saveWorkbenchTranslation(session, t, 'fr', 'Web'), { message: WORKBENCH_MESSAGES.noPermission });
  await assert.rejects(saveWorkbenchTranslation(session, t, 'fr', 'x'.repeat(256)), { message: 'Picklist value translations hold at most 255 characters.' });
  await assert.rejects(saveWorkbenchTranslation(session, { kind: 'globalValueSetValue', valueSet: 'Demo_Regions', value: 'North Zone' }, 'fr', 'x'.repeat(41)), { message: 'Global value set value translations hold at most 40 characters.' });
});
