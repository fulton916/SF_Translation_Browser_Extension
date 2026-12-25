// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { forgetMetadataRefusals } from '../src/sfApi.js';
import { layoutName, layoutSections, parseLayoutSections, parseFlow, readMetadataRecords, childBlocks, loadOrgIndex, loadOrgSectionTranslations, loadOrgFieldSetTranslations, loadOrgSharingReasonTranslations, loadOrgWorkflowTaskTranslations, loadOrgWorkflowTaskTranslationsAll, sharingReasonOf, workflowTaskOf, forgetSectionTranslations, clearOrgIndexMemory } from '../src/orgIndex.js';

// Shapes as read from the dev org (Nov 2026): SFTL_Widget__c-Widget Layout, SFTL_Widget_Intake.
const LAYOUT = `<?xml version="1.0" encoding="UTF-8"?>
<Layout xmlns="http://soap.sforce.com/2006/04/metadata">
    <layoutSections>
        <customLabel>true</customLabel>
        <detailHeading>true</detailHeading>
        <editHeading>true</editHeading>
        <label>Widget Basics</label>
        <layoutColumns>
            <layoutItems><behavior>Required</behavior><field>Name</field></layoutItems>
        </layoutColumns>
        <style>TwoColumnsTopToBottom</style>
    </layoutSections>
    <layoutSections>
        <label>Owner &amp; Status</label>
        <layoutColumns/>
        <style>OneColumn</style>
    </layoutSections>
    <layoutSections>
        <customLabel>false</customLabel>
        <detailHeading>false</detailHeading>
        <editHeading>false</editHeading>
        <layoutColumns/>
        <style>CustomLinks</style>
    </layoutSections>
    <showHighlightsPanel>false</showHighlightsPanel>
</Layout>`;

const FLOW = `<?xml version="1.0" encoding="UTF-8"?>
<Flow xmlns="http://soap.sforce.com/2006/04/metadata">
    <apiVersion>62.0</apiVersion>
    <label>SFTL Widget Intake</label>
    <processMetadataValues><name>BuilderType</name><value><stringValue>LightningFlowBuilder</stringValue></value></processMetadataValues>
    <processType>Flow</processType>
    <screens>
        <name>Intake_Screen</name>
        <label>Widget Intake</label>
        <allowBack>true</allowBack>
        <fields>
            <name>Intro_Text</name>
            <fieldText>&lt;p&gt;Tell us about the widget.&lt;/p&gt;</fieldText>
            <fieldType>DisplayText</fieldType>
        </fields>
        <fields>
            <name>Two_Columns</name>
            <fieldType>RegionContainer</fieldType>
            <fields>
                <name>Two_Columns_Column1</name>
                <fieldType>Region</fieldType>
                <inputParameters><name>width</name><value><stringValue>6</stringValue></value></inputParameters>
                <fields>
                    <name>Widget_Nickname</name>
                    <dataType>String</dataType>
                    <fieldText>Widget Nickname</fieldText>
                    <fieldType>InputField</fieldType>
                    <helpText>&lt;p&gt;The name your team uses.&lt;/p&gt;</helpText>
                </fields>
            </fields>
        </fields>
        <nextOrFinishButtonLabel>Send it</nextOrFinishButtonLabel>
    </screens>
    <start><connector><targetReference>Intake_Screen</targetReference></connector></start>
    <status>Active</status>
</Flow>`;

test('layoutName splits the object from the URL-encoded layout name', () => {
  assert.deepEqual(layoutName('Account-Account %28Sales%29 Layout'), { object: 'Account', layout: 'Account (Sales) Layout' });
  assert.deepEqual(layoutName('SFTL_Widget__c-Widget Layout'), { object: 'SFTL_Widget__c', layout: 'Widget Layout' });
  assert.equal(layoutName('NoDash'), null);
});

test('parseLayoutSections lists named sections in page order, entities decoded', () => {
  assert.deepEqual(parseLayoutSections(LAYOUT), ['Widget Basics', 'Owner & Status']);
});

test('childBlocks keeps nested blocks of the same tag whole', () => {
  const blocks = childBlocks('<a><x>1<x>2</x></x><x>3</x><x/><x a="b"/></a>', 'x');
  assert.deepEqual(blocks, ['1<x>2</x>', '3']);
});

test('parseFlow reads screen text at any depth, not parameter names', () => {
  const flow = parseFlow('SFTL_Widget_Intake', FLOW, 'SFTL Widget Intake');
  assert.equal(flow.label, 'SFTL Widget Intake');
  assert.equal(parseFlow('SFTL_Widget_Intake', FLOW).label, 'SFTL_Widget_Intake', 'no label: the API name, never an element label');
  assert.equal(flow.screens.length, 1);
  const s = flow.screens[0];
  assert.equal(s.name, 'Intake_Screen');
  assert.equal(s.label, 'Widget Intake');
  assert.equal(s.nextOrFinishButtonLabel, 'Send it');
  assert.deepEqual(
    s.fields.map((f) => [f.name, f.fieldType, f.fieldText]),
    [
      ['Intro_Text', 'DisplayText', '<p>Tell us about the widget.</p>'],
      ['Two_Columns', 'RegionContainer', null],
      ['Two_Columns_Column1', 'Region', null],
      ['Widget_Nickname', 'InputField', 'Widget Nickname'],
    ]
  );
  assert.equal(s.fields[3].helpText, '<p>The name your team uses.</p>');
  assert.equal(parseFlow('SFTL_Widget_Intake', ''), null, 'nothing read');
});

const body = (records) => `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const record = (type, fullName, xml) => `<records xsi:type="${type}"><fullName>${fullName}</fullName>${xml.replace(/^<\?xml[^>]*>\s*<\w+[^>]*>|<\/\w+>\s*$/g, '')}</records>`;

test('readMetadataRecords splits a response into its records', () => {
  // A name that cannot be read comes back as <records xsi:nil="true"/>.
  const recs = readMetadataRecords(body('<records xsi:nil="true"/>' + record('Layout', 'SFTL_Widget__c-Widget Layout', LAYOUT) + record('Layout', 'Account-Account %28Sales%29 Layout', '<Layout></Layout>')));
  assert.deepEqual(recs.map((r) => r.fullName), ['SFTL_Widget__c-Widget Layout', 'Account-Account %28Sales%29 Layout']);
  assert.deepEqual(parseLayoutSections(recs[0].xml), ['Widget Basics', 'Owner & Status']);
});

// ---------- loadOrgIndex: one read per org, then the cache ----------

const session = { host: 'x.my.salesforce.com', sid: '00D!s' };
let calls;
let store;
let retrieveFails;
let failOneBatch;
let listDenied;
// The Metadata API's answer to a user without Modify Metadata or Modify All Data.
const ACCESS_FAULT = '<soapenv:Fault><faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions</faultstring></soapenv:Fault>';

function fakeOrg() {
  calls = [];
  const layoutNames = Array.from({ length: 12 }, (_, i) => `Obj${i}__c-Obj${i} Layout`);
  globalThis.fetch = async (url, opts = {}) => {
    const u = decodeURIComponent(url);
    // The org's own namespace (issue #116): none.
    if (/NamespacePrefix FROM Organization$/.test(u)) return { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) };
    if (opts.method === 'POST') {
      const soap = String(opts.body);
      if (soap.includes('<s:listMetadata>') && soap.includes('<s:type>SharingReason</s:type>')) {
        // Issue #19: a user without Modify Metadata is refused this list too.
        calls.push('listSharingReasons');
        if (listDenied) return { ok: false, status: 500, text: async () => ACCESS_FAULT };
        const managed = '<result><fullName>acme__Gadget__c.acme__Partner__c</fullName><manageableState>installed</manageableState></result>';
        const own = ['SFTL_Widget__c.SFTL_Partner_Access__c', 'SFTL_Widget__c.SFTL_Audit__c'].map((n) => `<result><fullName>${n}</fullName><manageableState>unmanaged</manageableState></result>`).join('');
        return { ok: true, text: async () => `<result>${managed}${own}</result>` };
      }
      if (soap.includes('<s:listMetadata>') && soap.includes('<s:type>WorkflowTask</s:type>')) {
        // Issue #20: workflow tasks on a custom and a standard object, and one of a package (left out).
        calls.push('listWorkflowTasks');
        if (listDenied) return { ok: false, status: 500, text: async () => ACCESS_FAULT };
        const managed = '<result><fullName>acme__Gadget__c.acme__Follow_Up</fullName><manageableState>installed</manageableState></result>';
        const own = ['SFTL_Widget__c.SFTL_Review_Widget', 'Account.Call_Back'].map((n) => `<result><fullName>${n}</fullName><manageableState>unmanaged</manageableState></result>`).join('');
        return { ok: true, text: async () => `<result>${managed}${own}</result>` };
      }
      if (soap.includes('<s:listMetadata>')) {
        calls.push('listLayouts');
        if (listDenied) return { ok: false, status: 500, text: async () => ACCESS_FAULT };
        assert.match(soap, /<s:type>Layout<\/s:type>/);
        const names = ['SFTL_Widget__c-Widget Layout', ...layoutNames];
        // A managed-package layout is not read (readMetadata returns it empty).
        const managed = '<result><fullName>Account-acme__Map Layout</fullName><manageableState>installed</manageableState><namespacePrefix>acme</namespacePrefix></result>';
        return { ok: true, text: async () => `<result>${managed}${names.map((n) => `<result><fullName>${n}</fullName><manageableState>unmanaged</manageableState></result>`).join('')}</result>` };
      }
      const type = /<s:type>(\w+)<\/s:type>/.exec(soap)[1];
      const names = [...soap.matchAll(/<s:fullNames>([^<]*)<\/s:fullNames>/g)].map((m) => m[1]);
      calls.push(`read${type}:${names.length}`);
      assert.ok(names.length <= 10);
      if (type === 'Layout' && failOneBatch && names.length === 3) return { ok: false, status: 500, text: async () => '<faultstring>UNKNOWN_EXCEPTION</faultstring>' };
      if (type === 'Layout' && retrieveFails) return { ok: false, status: 500, text: async () => '<faultstring>INSUFFICIENT_ACCESS: no Modify Metadata</faultstring>' };
      if (type === 'SharingReason') {
        // readMetadata SharingReason (dev org, Dec 2026): fullName Object.Name__c and the master label.
        const labels = { 'SFTL_Widget__c.SFTL_Partner_Access__c': 'SFTL Partner Access', 'SFTL_Widget__c.SFTL_Audit__c': 'Audit &amp; Review' };
        return { ok: true, text: async () => body(names.map((n) => record('SharingReason', n, `<SharingReason><label>${labels[n]}</label></SharingReason>`)).join('')) };
      }
      if (type === 'WorkflowTask') {
        // readMetadata WorkflowTask (dev org, Dec 2026): fullName Object.Name and the subject.
        const subjects = { 'SFTL_Widget__c.SFTL_Review_Widget': 'SFTL Review the widget', 'Account.Call_Back': 'Call &amp; confirm' };
        return { ok: true, text: async () => body(names.map((n) => record('WorkflowTask', n, `<WorkflowTask><priority>Normal</priority><subject>${subjects[n]}</subject></WorkflowTask>`)).join('')) };
      }
      if (type === 'CustomObjectTranslation') {
        const tr = '<?xml version="1.0" encoding="UTF-8"?><CustomObjectTranslation><workflowTasks><description><!-- Check it --></description><name>SFTL_Review_Widget</name><subject>Vérifier le widget</subject></workflowTasks><fieldSets><label>Résumé du widget</label><name>SFTL_Widget_Summary</name></fieldSets><sharingReasons><label>Accès partenaire SFTL</label><name>SFTL_Partner_Access</name></sharingReasons><sharingReasons><label><!-- Audit & Review --></label><name>SFTL_Audit</name></sharingReasons><layouts><layout>Widget Layout</layout><sections><label>Bases du widget</label><section>Widget Basics</section></sections></layouts></CustomObjectTranslation>';
        return { ok: true, text: async () => body(names.map((n) => record('CustomObjectTranslation', n, n === 'SFTL_Widget__c-fr' ? tr : '')).join('')) };
      }
      if (type === 'Flow') {
        assert.deepEqual(names, ['SFTL_Widget_Intake-2', 'SFTL_Draft']);
        return { ok: true, text: async () => body(names.map((n) => record('Flow', n, FLOW)).join('')) };
      }
      return { ok: true, text: async () => body(names.map((n) => record('Layout', n, n.startsWith('SFTL') ? LAYOUT : '<Layout></Layout>')).join('')) };
    }
    if (u.includes('FROM FlowDefinitionView')) {
      calls.push('flows');
      // The active version is read: "<ApiName>-<VersionNumber>". A flow with no active version: its newest one.
      assert.match(u, /SELECT ApiName, Label, DurableId, ActiveVersionId, LatestVersionId, VersionNumber FROM FlowDefinitionView WHERE ProcessType = 'Flow' AND NamespacePrefix = null/);
      return {
        ok: true,
        json: async () => ({
          done: true,
          records: [
            { ApiName: 'SFTL_Widget_Intake', Label: 'SFTL Widget Intake', DurableId: '300000000000001AAA', ActiveVersionId: '301000000000002AAA', LatestVersionId: '301000000000003AAA', VersionNumber: 2 },
            { ApiName: 'SFTL_Draft', Label: 'SFTL Draft', DurableId: '300000000000002AAA', ActiveVersionId: null, LatestVersionId: '301000000000009AAA', VersionNumber: 1 },
          ],
        }),
      };
    }
    if (u.includes('FROM WebLink')) {
      calls.push('buttons');
      return { ok: true, json: async () => ({ done: true, records: [{ Name: 'Ship_It', MasterLabel: 'Ship It', NamespacePrefix: null, PageOrSobjectType: 'SFTL_Widget__c' }] }) };
    }
    if (u.includes('/tooling/query/') && u.includes('FROM FieldSet')) {
      calls.push('fieldSets');
      // Dev org, Dec 2026: a standard object's EntityDefinitionId is its name, a custom object's an Id.
      return {
        ok: true,
        json: async () => ({
          done: true,
          records: [
            { DeveloperName: 'SFTL_Contact_Info', MasterLabel: 'SFTL Contact Info', NamespacePrefix: null, EntityDefinitionId: 'Account', EntityDefinition: { QualifiedApiName: 'Account' } },
            { DeveloperName: 'SFTL_Widget_Summary', MasterLabel: 'Widget Summary', NamespacePrefix: null, EntityDefinitionId: '01Iaj00000GZTsL', EntityDefinition: { QualifiedApiName: 'SFTL_Widget__c' } },
            { DeveloperName: 'Map_Fields', MasterLabel: 'Map Fields', NamespacePrefix: 'acme', EntityDefinitionId: 'Contact', EntityDefinition: null },
            { DeveloperName: 'Orphan', MasterLabel: 'Orphan', NamespacePrefix: null, EntityDefinitionId: '01Iaj00000XXXXX', EntityDefinition: null },
          ],
        }),
      };
    }
    throw new Error('unexpected ' + u);
  };
}

beforeEach(() => {
  clearOrgIndexMemory();
  forgetMetadataRefusals();
  retrieveFails = false;
  failOneBatch = false;
  listDenied = false;
  store = {};
  globalThis.chrome = {
    storage: {
      local: {
        get: async (k) => (k in store ? { [k]: store[k] } : {}),
        set: async (o) => Object.assign(store, o),
      },
    },
  };
  fakeOrg();
});

test('loadOrgIndex reads layouts, flows and buttons once, then serves the cache', async () => {
  const first = await loadOrgIndex(session);
  assert.deepEqual(calls.sort(), ['buttons', 'fieldSets', 'flows', 'listLayouts', 'listSharingReasons', 'listWorkflowTasks', 'readFlow:2', 'readLayout:10', 'readLayout:3', 'readSharingReason:2', 'readWorkflowTask:2']);
  assert.deepEqual(first.layouts.length, 1);
  assert.deepEqual(
    first.flows.map((f) => [f.name, f.label, f.id, f.version, f.active, f.newest]),
    [
      ['SFTL_Widget_Intake', 'SFTL Widget Intake', '300000000000001AAA', 2, true, false],
      ['SFTL_Draft', 'SFTL Draft', '300000000000002AAA', null, false, true],
    ]
  );
  assert.deepEqual(first.layouts[0].sections, ['Widget Basics', 'Owner & Status']);
  assert.equal(first.flows[0].screens[0].fields[0].name, 'Intro_Text');
  assert.deepEqual(first.buttons, [{ name: 'Ship_It', label: 'Ship It', object: 'SFTL_Widget__c', namespace: null }]);
  // Field sets (issue #18): one Tooling query; a row whose object is not named (an Id only) is left out.
  assert.deepEqual(first.fieldSets, [
    { name: 'SFTL_Contact_Info', label: 'SFTL Contact Info', object: 'Account', namespace: null },
    { name: 'SFTL_Widget_Summary', label: 'Widget Summary', object: 'SFTL_Widget__c', namespace: null },
    { name: 'Map_Fields', label: 'Map Fields', object: 'Contact', namespace: 'acme' },
  ]);
  assert.deepEqual(first.warnings, []);
  assert.ok(Date.now() - first.at < 5000);

  calls = [];
  const second = await loadOrgIndex(session);
  assert.deepEqual(calls, [], 'second lookup in the same org does not read again');
  assert.equal(second.at, first.at);
});

test('loadOrgIndex: a new browser session reads the stored copy, refresh reads again', async () => {
  const first = await loadOrgIndex(session);
  clearOrgIndexMemory();
  calls = [];
  const stored = await loadOrgIndex(session);
  assert.deepEqual(calls, []);
  assert.equal(stored.at, first.at);

  const refreshed = await loadOrgIndex(session, { refresh: true });
  assert.deepEqual(calls.sort(), ['buttons', 'fieldSets', 'flows', 'listLayouts', 'listSharingReasons', 'listWorkflowTasks', 'readFlow:2', 'readLayout:10', 'readLayout:3', 'readSharingReason:2', 'readWorkflowTask:2']);
  assert.equal(refreshed.layouts.length, 1);
});

test('loadOrgIndex: a copy older than 24 hours is read again', async () => {
  store['sftl:orgIndex:' + session.host] = { at: Date.now() - 25 * 3600 * 1000, layouts: [], flows: [], buttons: [], warnings: [] };
  await loadOrgIndex(session);
  assert.ok(calls.includes('listLayouts'));
});

test('loadOrgIndex: without metadata access, buttons still load and the read is not stored', async () => {
  retrieveFails = true;
  const index = await loadOrgIndex(session);
  assert.equal(index.layouts, null);
  assert.equal(index.flows.length, 2, 'flows are read on their own');
  assert.equal(index.buttons.length, 1);
  assert.match(index.warnings[0], /^Page layout sections not searched org-wide: readMetadata Layout failed/);
  assert.deepEqual(store, {});
  calls = [];
  await loadOrgIndex(session);
  assert.deepEqual(calls, [], 'kept in memory for a few minutes');
});

test('loadOrgIndex shares one read between lookups that start together', async () => {
  const [a, b] = await Promise.all([loadOrgIndex(session), loadOrgIndex(session)]);
  assert.equal(calls.filter((c) => c === 'listLayouts').length, 1);
  assert.equal(a.at, b.at);
});

test('loadOrgIndex: one failed readMetadata call makes the read partial, not stored', async () => {
  failOneBatch = true;
  const index = await loadOrgIndex(session);
  assert.equal(index.layouts.length, 1);
  assert.deepEqual(index.warnings, ['Page layout sections partly searched org-wide: 1 of 2 readMetadata Layout calls failed']);
  assert.deepEqual(store, {});
});

test('loadOrgIndex: a refresh that fails keeps the copy read earlier', async () => {
  const first = await loadOrgIndex(session);
  retrieveFails = true;
  const refreshed = await loadOrgIndex(session, { refresh: true });
  assert.deepEqual(refreshed.layouts, first.layouts);
  assert.match(refreshed.warnings[0], /^Page layout sections not searched org-wide: .*\(searched the copy read earlier\)$/);
  assert.equal(store['sftl:orgIndex:' + session.host].at, first.at, 'the stored copy stays');
});

test('loadOrgIndex: a lookup waiting on a read that fails fails too, with no read of its own', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (...a) => (String(a[0]).includes('WebLink') ? { ok: false, status: 401, text: async () => '' } : realFetch(...a));
  const results = await Promise.allSettled([loadOrgIndex(session), loadOrgIndex(session)]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected']);
  assert.equal(calls.filter((c) => c === 'listLayouts').length, 1);
});

// ---------- #34: pseudo-object layouts, standard section names, footer buttons, access errors ----------

test('layoutName: a pseudo-object layout is named by the object Translation Workbench lists it under', () => {
  // Dev org, Nov 2026: Close Case Layout under Case, Community Member Layout under User.
  assert.deepEqual(layoutName('CaseClose-Close Case Layout'), { object: 'Case', layout: 'Close Case Layout' });
  assert.deepEqual(layoutName('CommunityMemberLayout-Community Member Layout'), { object: 'User', layout: 'Community Member Layout' });
  assert.equal(layoutName('LiveChatTranscriptActive-Chat Transcript %28In Progress%29 Layout').object, 'LiveChatTranscript');
});

test('layoutSections: Salesforce standard names (customLabel false) apart from the names an admin typed', () => {
  const xml = '<layoutSections><customLabel>false</customLabel><label>Account Information</label><layoutColumns><label>x</label></layoutColumns></layoutSections><layoutSections><customLabel>true</customLabel><label>SFTL Partner Info</label></layoutSections>';
  assert.deepEqual(layoutSections(xml), { sections: ['SFTL Partner Info'], standardSections: ['Account Information'] });
  assert.deepEqual(parseLayoutSections(xml), ['SFTL Partner Info']);
});

test('parseFlow: footer button labels, the version read and what else is known of the flow', () => {
  const flow = parseFlow('SFTL_Widget_Intake', FLOW, 'SFTL Widget Intake', 2, { id: '300000000000001AAA', processType: 'Flow', active: true, newest: true });
  assert.deepEqual([flow.name, flow.label, flow.version, flow.id, flow.active, flow.newest], ['SFTL_Widget_Intake', 'SFTL Widget Intake', 2, '300000000000001AAA', true, true]);
  assert.deepEqual([flow.screens[0].nextOrFinishButtonLabel, flow.screens[0].backButtonLabel], ['Send it', null]);
});

test('loadOrgIndex: an access error is shown once and that source is not read again until a refresh', async () => {
  listDenied = true;
  const first = await loadOrgIndex(session);
  assert.equal(first.layouts, null);
  assert.equal(first.buttons.length, 1);
  assert.deepEqual(first.warnings, []);
  // Flows too: a refused listMetadata means every Metadata API call is refused (issue #86).
  assert.equal(first.notices.length, 4);
  assert.match(first.notices[0], /^Page layout sections not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  assert.match(first.notices[1], /^Flows not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  assert.match(first.notices[2], /^Apex sharing reasons not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  assert.match(first.notices[3], /^Workflow task subjects not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  assert.equal(first.sharingReasons, null);
  assert.equal(first.workflowTasks, null);
  assert.ok(store['sftl:orgIndex:' + session.host], 'the rest is kept 24 hours');
  assert.deepEqual(store['sftl:orgIndex:' + session.host].notices || [], []);

  calls = [];
  const second = await loadOrgIndex(session);
  assert.deepEqual(calls, []);
  assert.deepEqual(second.notices, [], 'the next lookup does not repeat it');

  // A day later the other sources are read again; layouts are not, and nothing is shown.
  clearOrgIndexMemory();
  store['sftl:orgIndex:' + session.host].at -= 25 * 3600 * 1000;
  calls = [];
  const later = await loadOrgIndex(session);
  assert.ok(calls.includes('buttons'));
  assert.ok(!calls.includes('listLayouts'));
  assert.ok(!calls.includes('listSharingReasons'));
  assert.ok(!calls.includes('listWorkflowTasks'));
  assert.equal(later.layouts, null);
  assert.deepEqual([later.warnings, later.notices || []], [[], []]);

  calls = [];
  const refreshed = await loadOrgIndex(session, { refresh: true });
  assert.ok(calls.includes('listLayouts'), 'Refresh org data asks again');
  assert.equal(refreshed.notices.length, 4);
  listDenied = false;
  const allowed = await loadOrgIndex(session, { refresh: true });
  assert.equal(allowed.layouts.length, 1);
  assert.deepEqual(allowed.denied, {});
});

test('loadOrgIndex: a copy stored in the older shape is read again', async () => {
  const first = await loadOrgIndex(session);
  clearOrgIndexMemory();
  delete store['sftl:orgIndex:' + session.host].v;
  calls = [];
  await loadOrgIndex(session);
  assert.ok(calls.includes('listLayouts'));
  assert.ok(first.at);
});

test('loadOrgSectionTranslations reads the objects with custom-named sections, once per language', async () => {
  const index = { at: 1, layouts: [{ object: 'SFTL_Widget__c', layout: 'Widget Layout', sections: ['Widget Basics'], standardSections: [] }, { object: 'Account', layout: 'Account Layout', sections: [], standardSections: ['Account Information'] }] };
  const tr = await loadOrgSectionTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:1'], 'Account has standard names only');
  assert.deepEqual(tr, { list: [{ object: 'SFTL_Widget__c', layout: 'Widget Layout', section: 'Widget Basics', label: 'Bases du widget' }], warning: null });
  calls = [];
  await loadOrgSectionTranslations(session, index, 'fr');
  assert.deepEqual(calls, []);
  assert.deepEqual(await loadOrgSectionTranslations(session, index, 'not a language'), { list: [], warning: null });
});

test('loadOrgSectionTranslations: an access error is warned once and not read again', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => (String(opts.body || '').includes('CustomObjectTranslation') ? { ok: false, status: 500, text: async () => ACCESS_FAULT } : realFetch(url, opts));
  const index = { at: 2, layouts: [{ object: 'SFTL_Widget__c', layout: 'Widget Layout', sections: ['Widget Basics'], standardSections: [] }] };
  const first = await loadOrgSectionTranslations(session, index, 'fr');
  assert.deepEqual(first.list, []);
  assert.match(first.warning, /^Page layout section translations not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  let reads = 0;
  globalThis.fetch = async () => {
    reads++;
    throw new Error('read again');
  };
  const second = await loadOrgSectionTranslations(session, index, 'fr');
  assert.deepEqual([second.list, second.warning, reads], [[], null, 0]);
  globalThis.fetch = realFetch;
});

test('loadOrgFieldSetTranslations reads the objects with a field set, once per language, apart from the sections (issue #18)', async () => {
  const index = { at: 3, layouts: [{ object: 'SFTL_Widget__c', layout: 'Widget Layout', sections: ['Widget Basics'], standardSections: [] }], fieldSets: [{ object: 'SFTL_Widget__c', name: 'SFTL_Widget_Summary', label: 'Widget Summary', namespace: null }, { object: 'Account', name: 'SFTL_Contact_Info', label: 'SFTL Contact Info', namespace: null }] };
  const tr = await loadOrgFieldSetTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:2']);
  // Account's file holds no translation (empty record): only the widget's field set is translated.
  assert.deepEqual(tr, { list: [{ object: 'SFTL_Widget__c', name: 'SFTL_Widget_Summary', label: 'Résumé du widget' }], warning: null });
  calls = [];
  await loadOrgFieldSetTranslations(session, index, 'fr');
  assert.deepEqual(calls, [], 'kept in memory');
  // The section translations are a copy of their own.
  const sections = await loadOrgSectionTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:1']);
  assert.equal(sections.list[0].label, 'Bases du widget');
  // A save drops both copies of that language.
  forgetSectionTranslations(session.host, 'fr');
  calls = [];
  await loadOrgFieldSetTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:2']);
  assert.deepEqual(await loadOrgFieldSetTranslations(session, { at: 4 }, 'fr'), { list: [], warning: null }, 'no field sets: nothing read');
});

test('loadOrgFieldSetTranslations: a failed read is warned with its own name (issue #18)', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => (String(opts.body || '').includes('CustomObjectTranslation') ? { ok: false, status: 500, text: async () => ACCESS_FAULT } : realFetch(url, opts));
  const first = await loadOrgFieldSetTranslations(session, { at: 5, fieldSets: [{ object: 'Account', name: 'X', label: 'X' }] }, 'fr');
  assert.match(first.warning, /^Field set translations not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  globalThis.fetch = realFetch;
});

test('sharingReasonOf: object, name without "__c" (as the translation file names it), and label (issue #19)', () => {
  assert.deepEqual(sharingReasonOf('SFTL_Widget__c.SFTL_Partner_Access__c', '<label>SFTL Partner Access</label>'), { object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'SFTL Partner Access' });
  assert.deepEqual(sharingReasonOf('Demo__c.A__c', '<label>Audit &amp; Review</label>'), { object: 'Demo__c', name: 'A', label: 'Audit & Review' });
  assert.equal(sharingReasonOf('Account.Reason__c', '<label>X</label>'), null, 'only custom objects have Apex sharing reasons');
  assert.equal(sharingReasonOf('Demo__c.Reason__c', '<label> </label>'), null);
  assert.equal(sharingReasonOf('Demo__c.Reason__c', ''), null);
  assert.equal(sharingReasonOf(null, '<label>X</label>'), null);
});

test('loadOrgIndex reads the Apex sharing reasons: listMetadata, then readMetadata for their labels (issue #19)', async () => {
  const index = await loadOrgIndex(session);
  assert.deepEqual(index.sharingReasons, [
    { object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'SFTL Partner Access' },
    { object: 'SFTL_Widget__c', name: 'SFTL_Audit', label: 'Audit & Review' },
  ]);
});

test('loadOrgSharingReasonTranslations reads the objects with a reason, translated ones only, dropped by a save (issue #19)', async () => {
  const index = { at: 7, sharingReasons: [{ object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'SFTL Partner Access' }, { object: 'SFTL_Widget__c', name: 'SFTL_Audit', label: 'Audit & Review' }] };
  const tr = await loadOrgSharingReasonTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:1'], 'one file per object');
  assert.deepEqual(tr, { list: [{ object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'Accès partenaire SFTL' }], warning: null });
  calls = [];
  await loadOrgSharingReasonTranslations(session, index, 'fr');
  assert.deepEqual(calls, [], 'kept in memory');
  forgetSectionTranslations(session.host, 'fr');
  await loadOrgSharingReasonTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:1']);
  assert.deepEqual(await loadOrgSharingReasonTranslations(session, { at: 8 }, 'fr'), { list: [], warning: null }, 'no reasons: nothing read');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => (String(opts.body || '').includes('CustomObjectTranslation') ? { ok: false, status: 500, text: async () => ACCESS_FAULT } : realFetch(url, opts));
  const failed = await loadOrgSharingReasonTranslations(session, { at: 9, sharingReasons: index.sharingReasons }, 'de');
  assert.match(failed.warning, /^Apex sharing reason translations not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  globalThis.fetch = realFetch;
});

test('workflowTaskOf: object, name and subject of a WorkflowTask record (issue #20)', () => {
  assert.deepEqual(workflowTaskOf('SFTL_Widget__c.SFTL_Review_Widget', '<priority>Normal</priority><subject>SFTL Review the widget</subject>'), { object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Review the widget' });
  assert.deepEqual(workflowTaskOf('Account.Call_Back', '<subject>Call &amp; confirm</subject>'), { object: 'Account', name: 'Call_Back', subject: 'Call & confirm' }, 'standard objects have workflow tasks too');
  assert.equal(workflowTaskOf('Account.Call_Back', '<subject> </subject>'), null);
  assert.equal(workflowTaskOf('Account.Call_Back', ''), null);
  assert.equal(workflowTaskOf('Call_Back', '<subject>X</subject>'), null);
  assert.equal(workflowTaskOf(null, '<subject>X</subject>'), null);
});

test('loadOrgIndex reads the workflow tasks: listMetadata, then readMetadata for their subjects (issue #20)', async () => {
  const index = await loadOrgIndex(session);
  assert.deepEqual(index.workflowTasks, [
    { object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Review the widget' },
    { object: 'Account', name: 'Call_Back', subject: 'Call & confirm' },
  ]);
});

test('loadOrgWorkflowTaskTranslations reads one file per object, translated subjects only, dropped by a save (issue #20)', async () => {
  const index = { at: 11, workflowTasks: [{ object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Review the widget' }, { object: 'Account', name: 'Call_Back', subject: 'Call & confirm' }] };
  const tr = await loadOrgWorkflowTaskTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:2'], 'one file per object');
  assert.deepEqual(tr, { list: [{ object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'Vérifier le widget' }], warning: null });
  calls = [];
  await loadOrgWorkflowTaskTranslations(session, index, 'fr');
  assert.deepEqual(calls, [], 'kept in memory');
  forgetSectionTranslations(session.host, 'fr');
  await loadOrgWorkflowTaskTranslations(session, index, 'fr');
  assert.deepEqual(calls, ['readCustomObjectTranslation:2']);
  assert.deepEqual(await loadOrgWorkflowTaskTranslations(session, { at: 12 }, 'fr'), { list: [], warning: null }, 'no tasks: nothing read');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => (String(opts.body || '').includes('CustomObjectTranslation') ? { ok: false, status: 500, text: async () => ACCESS_FAULT } : realFetch(url, opts));
  const failed = await loadOrgWorkflowTaskTranslations(session, { at: 13, workflowTasks: index.workflowTasks }, 'de');
  assert.match(failed.warning, /^Workflow task subject translations not searched org-wide: this needs the Modify Metadata Through Metadata API Functions permission \(or Modify All Data\)\.$/);
  globalThis.fetch = realFetch;
});

test('loadOrgWorkflowTaskTranslationsAll: every active language but the org default, each match with its language (issue #20 review)', async () => {
  const index = { at: 21, workflowTasks: [{ object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Review the widget' }] };
  const realFetch = globalThis.fetch;
  let languageQueries = 0;
  const withLanguages = (rows) => async (url, opts = {}) => {
    if (/query/.test(decodeURIComponent(url)) && /FROM Translation/.test(decodeURIComponent(url))) {
      languageQueries++;
      if (!rows) return { ok: false, status: 403, json: async () => [{ errorCode: 'INSUFFICIENT_ACCESS', message: 'no' }], text: async () => '[{"errorCode":"INSUFFICIENT_ACCESS","message":"no"}]' };
      return { ok: true, json: async () => ({ done: true, records: rows }), text: async () => JSON.stringify({ done: true, records: rows }) };
    }
    return realFetch(url, opts);
  };
  globalThis.fetch = withLanguages([{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }, { Language: 'it', IsActive: false }, { Language: 'en_US', IsActive: true }]);
  const all = await loadOrgWorkflowTaskTranslationsAll(session, index, 'en_US', 'en_US');
  assert.deepEqual(calls.filter((c) => c.startsWith('read')).sort(), ['readCustomObjectTranslation:1', 'readCustomObjectTranslation:1'], 'fr and de, not it (inactive) or en_US (org default)');
  assert.deepEqual(all, { list: [{ object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'Vérifier le widget', language: 'fr' }], warning: null });
  await loadOrgWorkflowTaskTranslationsAll(session, index, 'en_US', 'en_US');
  assert.equal(languageQueries, 1, 'the languages are read once per read of the org data');
  // Languages not readable: the viewer's language only.
  clearOrgIndexMemory();
  calls = [];
  globalThis.fetch = withLanguages(null);
  const fr = await loadOrgWorkflowTaskTranslationsAll(session, { ...index, at: 22 }, 'en_US', 'fr');
  assert.deepEqual(fr.list.map((t) => t.language), ['fr']);
  assert.deepEqual(await loadOrgWorkflowTaskTranslationsAll(session, { at: 23 }, 'en_US', 'fr'), { list: [], warning: null }, 'no tasks: nothing read');
  globalThis.fetch = realFetch;
});
