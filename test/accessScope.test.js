// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineAccess, orgScope, itemScope, scopeItems, loadLanguageAccess, userLanguages, layoutContents, profileLayoutSets, recordPageValues } from '../src/accessScope.js';
import { scopeTargets } from '../src/reportApi.js';
import { ITEM_TYPE } from '../src/report.js';

const session = { host: 'scope.my.salesforce.com', sid: 's' };
const reply = (records) => ({ ok: true, json: async () => ({ records, done: true }) });
const fail = (status, message) => ({ ok: false, status, text: async () => JSON.stringify([{ message, errorCode: 'X' }]) });

const row = (type, object, name, language = 'fr') => ({ language, type, object, objectLabel: object, name, master: 'm', translated: false, translation: null });
const field = (object, f, type = ITEM_TYPE.FIELD_LABEL) => row(type, object, `${object}.${f}`);

// The dev org's fixtures in short: Widget readable through a group, Color granted, Notes muted, the tab visible.
const SCOPE = orgScope({
  objects: ['SFTL_Widget__c', 'Account'],
  fields: ['SFTL_Widget__c.SFTL_Color__c', 'SFTL_Widget__c.SFTL_Notes__c', 'SFTL_Widget__c.SFTL_Status__c', 'Task.Kind__c', 'Event.Kind__c'],
  tabs: ['SFTL_Widget__c', 'Web_Home'],
});
const FRENCH = combineAccess({
  objects: [{ SobjectType: 'SFTL_Widget__c', PermissionsRead: true }],
  fields: [{ Field: 'SFTL_Widget__c.SFTL_Color__c', PermissionsRead: true }],
  tabs: [{ Name: 'SFTL_Widget__c', Visibility: 'DefaultOn' }],
});

test('combine access: any permission set that grants it counts; hidden tabs and unread fields do not', () => {
  const a = combineAccess({
    objects: [
      { SobjectType: 'A__c', PermissionsRead: true },
      { SobjectType: 'A__c', PermissionsEdit: true },
      { SobjectType: 'B__c', PermissionsRead: false },
    ],
    fields: [{ Field: 'A__c.X__c', PermissionsRead: true }, { Field: 'A__c.Y__c', PermissionsRead: false }],
    tabs: [{ Name: 'A__c', Visibility: 'DefaultOff' }, { Name: 'B__c', Visibility: 'Hidden' }],
  });
  assert.deepEqual(a.objects.get('A__c'), { read: true, create: false, edit: true, viewAllFields: false });
  assert.equal(a.objects.get('B__c').read, false);
  assert.deepEqual([...a.fields], ['A__c.X__c']);
  assert.deepEqual([...a.tabs], ['A__c']);
  assert.equal(combineAccess({ objects: null }).objects, null, 'a part that could not be read stays null');
});

test('fields: kept with field Read on a readable object, hidden without it', () => {
  assert.deepEqual(itemScope(field('SFTL_Widget__c', 'SFTL_Color__c'), FRENCH, SCOPE), { keep: true, scoped: true, why: null });
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Notes__c'), FRENCH, SCOPE).keep, false, 'muted by the group');
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Status__c', ITEM_TYPE.HELP_TEXT), FRENCH, SCOPE).keep, false);
  assert.equal(itemScope(row(ITEM_TYPE.PICKLIST_VALUE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Color__c: Red'), FRENCH, SCOPE).keep, true);
  assert.equal(itemScope(row(ITEM_TYPE.PICKLIST_VALUE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Notes__c: Red'), FRENCH, SCOPE).keep, false);
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Notes__c', ITEM_TYPE.RELATED_LIST_LABEL), FRENCH, SCOPE).keep, false);
});

test('fields: field Read without object Read hides; View All Fields shows every field', () => {
  const noObject = combineAccess({ objects: [], fields: [{ Field: 'SFTL_Widget__c.SFTL_Color__c', PermissionsRead: true }], tabs: [] });
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Color__c'), noObject, SCOPE).keep, false);
  const all = combineAccess({ objects: [{ SobjectType: 'SFTL_Widget__c', PermissionsRead: true, PermissionsViewAllFields: true }], fields: [], tabs: [] });
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Notes__c'), all, SCOPE).keep, true);
});

test('fields without field-level security (Account.Name) follow the object; objects without permissions are kept', () => {
  assert.equal(itemScope(field('SFTL_Widget__c', 'Name'), FRENCH, SCOPE).keep, true);
  assert.equal(itemScope(field('Account', 'Name'), FRENCH, SCOPE).keep, false, 'Account needs Read');
  assert.deepEqual(itemScope(field('Solution', 'Name'), FRENCH, SCOPE), { keep: true, scoped: false, why: 'No permission decides this field' });
});

test('activity fields: Read on the Task or the Event field keeps them', () => {
  const taskOnly = combineAccess({ objects: [], fields: [{ Field: 'Task.Kind__c', PermissionsRead: true }], tabs: [] });
  assert.equal(itemScope(field('Activity', 'Kind__c'), taskOnly, SCOPE).keep, true);
  assert.equal(itemScope(field('Activity', 'Kind__c'), FRENCH, SCOPE).keep, false);
  assert.equal(itemScope(row(ITEM_TYPE.PICKLIST_VALUE, 'Activity', 'Activity.Kind__c: Call'), taskOnly, SCOPE).keep, true);
});

// A standard value set row as report.js standardValueSetItems makes it (issue #141): named "<set>: <value>".
const LEAD_SOURCE = ['Lead.LeadSource', 'Account.AccountSource', 'Contact.LeadSource', 'Opportunity.LeadSource'];
const sourceRow = (usedBy = LEAD_SOURCE, language = 'fr') => ({ ...row(ITEM_TYPE.PICKLIST_VALUE, 'Lead', 'LeadSource: Web', language), valueSet: 'LeadSource', ...(usedBy ? { usedBy } : {}) });
const SOURCE_SCOPE = orgScope({ objects: ['Lead', 'Account', 'Contact', 'Opportunity'], fields: LEAD_SOURCE, tabs: [] });
const readers = (objects, fields) => combineAccess({ objects: objects.map((o) => ({ SobjectType: o, PermissionsRead: true })), fields: fields.map((f) => ({ Field: f, PermissionsRead: true })), tabs: [] });
const ALL_OBJECTS = ['Lead', 'Account', 'Contact', 'Opportunity'];

test('standard value set values: hidden only when no field that uses the set can be read', () => {
  assert.deepEqual(itemScope(sourceRow(), readers(ALL_OBJECTS, []), SOURCE_SCOPE), { keep: false, scoped: true, why: null }, 'no field Read');
  assert.equal(itemScope(sourceRow(), readers([], LEAD_SOURCE), SOURCE_SCOPE).keep, false, 'no object Read');
  for (const f of LEAD_SOURCE) assert.deepEqual(itemScope(sourceRow(), readers(ALL_OBJECTS, [f]), SOURCE_SCOPE), { keep: true, scoped: true, why: null }, f);
});

test('standard value set values: a required field follows its object; an undecided one keeps the row', () => {
  const stage = { ...row(ITEM_TYPE.PICKLIST_VALUE, 'Opportunity', 'OpportunityStage: Prospecting'), valueSet: 'OpportunityStage', usedBy: ['Opportunity.StageName'] };
  assert.equal(itemScope(stage, readers(['Opportunity'], []), SOURCE_SCOPE).keep, true, 'no field-level security: Read on the object');
  assert.equal(itemScope(stage, readers(['Lead'], []), SOURCE_SCOPE).keep, false);
  // Partner has no object permissions and Partner.Role no field-level security: who sees it is not known.
  assert.deepEqual(itemScope(sourceRow(['Lead.LeadSource', 'Partner.Role']), readers([], []), SOURCE_SCOPE), { keep: true, scoped: false, why: 'No permission decides this field' });
});

test('standard value set values: kept, not scoped, when their fields or the permissions could not be read', () => {
  const none = readers([], []);
  assert.deepEqual(itemScope(sourceRow(null), none, SOURCE_SCOPE), { keep: true, scoped: false, why: 'The fields that use this standard value set are not known' });
  assert.equal(itemScope(sourceRow(), { ...none, fields: null }, SOURCE_SCOPE).why, 'Field permissions could not be read');
  assert.equal(itemScope(sourceRow(), { ...none, objects: null }, SOURCE_SCOPE).why, 'Object permissions could not be read');
});

test('standard value set values: the report hides them per language and reads every object that uses the set', () => {
  assert.deepEqual(scopeTargets([sourceRow()]).objects, ['Account', 'Contact', 'Lead', 'Opportunity']);
  const byLanguage = new Map([
    ['fr', { users: 1, access: readers(ALL_OBJECTS, []), scope: SOURCE_SCOPE, unchecked: [] }],
    ['de', { users: 1, access: readers(ALL_OBJECTS, ['Contact.LeadSource']), scope: SOURCE_SCOPE, unchecked: [] }],
  ]);
  const out = scopeItems([sourceRow(), sourceRow(LEAD_SOURCE, 'de')], byLanguage);
  assert.deepEqual(out.items.map((i) => i.language), ['de']);
  assert.deepEqual([...out.hidden], [['fr', 1]]);
});

test('tabs: object Read and the tab not hidden; web tabs by their visibility', () => {
  const tab = row(ITEM_TYPE.TAB, 'SFTL_Widget__c', 'SFTL_Widget__c');
  assert.equal(itemScope(tab, FRENCH, SCOPE).keep, true);
  const readNoTab = combineAccess({ objects: [{ SobjectType: 'SFTL_Widget__c', PermissionsRead: true }], fields: [], tabs: [] });
  assert.equal(itemScope(tab, readNoTab, SCOPE).keep, false, 'tab hidden');
  const tabNoRead = combineAccess({ objects: [], fields: [], tabs: [{ Name: 'SFTL_Widget__c', Visibility: 'DefaultOn' }] });
  assert.equal(itemScope(tab, tabNoRead, SCOPE).keep, false, 'object not readable');
  const web = row(ITEM_TYPE.TAB, null, 'Web_Home');
  assert.equal(itemScope(web, FRENCH, SCOPE).keep, false);
  assert.equal(itemScope(web, combineAccess({ objects: [], fields: [], tabs: [{ Name: 'Web_Home', Visibility: 'DefaultOff' }] }), SCOPE).keep, true);
});

test('validation messages need Create or Edit on the object', () => {
  const vr = row(ITEM_TYPE.VALIDATION_MESSAGE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Color_Required');
  assert.equal(itemScope(vr, FRENCH, SCOPE).keep, false, 'Read only');
  for (const p of ['PermissionsEdit', 'PermissionsCreate']) {
    assert.equal(itemScope(vr, combineAccess({ objects: [{ SobjectType: 'SFTL_Widget__c', PermissionsRead: true, [p]: true }], fields: [], tabs: [] }), SCOPE).keep, true, p);
  }
});

test('custom labels and global value sets are kept, not scoped; so are record types and layout items nothing decides', () => {
  const none = combineAccess({ objects: [], fields: [], tabs: [] });
  for (const i of [
    row(ITEM_TYPE.CUSTOM_LABEL, null, 'Greeting'),
    row(ITEM_TYPE.RECORD_TYPE, 'Solution', 'Solution.Big'),
    { ...row(ITEM_TYPE.LAYOUT_SECTION, 'Solution', 'Solution.Solution Layout: Extra'), layout: 'Solution Layout' },
    row(ITEM_TYPE.QUICK_ACTION, 'Solution', 'Solution.New_Thing'),
    row(ITEM_TYPE.BUTTON_LINK, 'Solution', 'Solution.Do_It'),
    { ...row(ITEM_TYPE.PICKLIST_VALUE, null, 'Colors: Red'), objectLabel: 'Global value set Colors' },
  ]) {
    const s = itemScope(i, none, SCOPE);
    assert.equal(s.keep, true, i.type);
    assert.equal(s.scoped, false, i.type);
    assert.ok(s.why, i.type);
  }
  assert.match(itemScope(row(ITEM_TYPE.CUSTOM_LABEL, null, 'Greeting'), none, SCOPE).why, /Code and flows/);
});

test('a part of the access that could not be read never hides a row', () => {
  const vr = row(ITEM_TYPE.VALIDATION_MESSAGE, 'SFTL_Widget__c', 'SFTL_Widget__c.R');
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Notes__c'), { ...FRENCH, fields: null }, SCOPE).keep, true);
  assert.equal(itemScope(vr, { ...FRENCH, objects: null }, SCOPE).keep, true);
  assert.equal(itemScope(row(ITEM_TYPE.TAB, null, 'Web_Home'), FRENCH, { ...SCOPE, tabs: null }).keep, true);
});

test('scope items: hides per language; no users or access not read keeps every row of that language', () => {
  const notes = field('SFTL_Widget__c', 'SFTL_Notes__c');
  const vr = row(ITEM_TYPE.VALIDATION_MESSAGE, 'SFTL_Widget__c', 'SFTL_Widget__c.R');
  const items = [field('SFTL_Widget__c', 'SFTL_Color__c'), notes, { ...notes, language: 'de' }, { ...notes, language: 'es' }, { ...notes, language: 'it' }, { ...vr, language: 'it' }];
  const byLanguage = new Map([
    ['fr', { users: 2, access: FRENCH, scope: SCOPE, unchecked: [] }],
    ['de', { users: 0, access: null, scope: null, unchecked: [] }],
    ['es', { users: 1, access: null, scope: null, unchecked: ['Permission set group G (status Outdated: Salesforce is recalculating it)'] }],
    // Field permissions not read: field rows stay, the validation message is still decided.
    ['it', { users: 1, access: { ...FRENCH, fields: null }, scope: SCOPE, unchecked: ['Field permissions: no access'] }],
  ]);
  const out = scopeItems(items, byLanguage);
  assert.deepEqual(out.items.map((i) => `${i.language} ${i.name}`), ['fr SFTL_Widget__c.SFTL_Color__c', 'de SFTL_Widget__c.SFTL_Notes__c', 'es SFTL_Widget__c.SFTL_Notes__c', 'it SFTL_Widget__c.SFTL_Notes__c']);
  assert.deepEqual([...out.hidden], [['fr', 1], ['it', 1]]);
  assert.deepEqual(out.items[0].scope, { scoped: true, why: null });
  assert.equal(out.items[1].scope, null);
  assert.equal(out.items[3].scope.scoped, false);
  assert.equal(scopeItems(items, new Map()).items.length, 6);
});

test('user languages: the key itself and, for a regional variant, its base language', () => {
  assert.deepEqual(userLanguages('es_MX', ['es', 'fr']), ['es']);
  assert.deepEqual(userLanguages('es_MX', ['es', 'es_MX']), ['es_MX', 'es']);
  assert.deepEqual(userLanguages('fr', ['fr']), ['fr']);
  assert.deepEqual(userLanguages('zh_CN', ['zh_TW']), []);
  assert.deepEqual(userLanguages(null, ['fr']), []);
});

test('scope targets: the report objects and tab names', () => {
  assert.deepEqual(scopeTargets([field('B__c', 'X__c'), row(ITEM_TYPE.TAB, 'A__c', 'A__c'), row(ITEM_TYPE.TAB, null, 'Web_Home'), row(ITEM_TYPE.CUSTOM_LABEL, null, 'L')]), {
    objects: ['A__c', 'B__c'],
    tabs: ['A__c', 'Web_Home'],
    layouts: [],
    layoutContents: [],
  });
  const t = scopeTargets([
    row(ITEM_TYPE.RECORD_TYPE, 'A__c', 'A__c.Big'),
    { ...row(ITEM_TYPE.LAYOUT_SECTION, 'B__c', 'B__c.B Layout: Extra'), layout: 'B Layout' },
    row(ITEM_TYPE.BUTTON_LINK, 'C__c', 'C__c.Go'),
    row(ITEM_TYPE.QUICK_ACTION, 'D__c', 'D__c.Do'),
  ]);
  assert.deepEqual([t.objects, t.layouts, t.layoutContents], [['A__c', 'B__c', 'C__c', 'D__c'], ['B__c'], ['C__c', 'D__c']]);
});

// ---------- loadLanguageAccess (fetch mocked) ----------

const GROUP_SET = '0PS000000000002AAA'; // the group's own permission set: muting already applied
const PROFILE_SET = '0PS000000000001AAA';
const GERMAN_SET = '0PS000000000003AAA';
function org({ users, groupStatus = 'Updated', failOn = null } = {}) {
  const urls = [];
  globalThis.fetch = async (u) => {
    // The org's own namespace (issue #116): none.
    if (/NamespacePrefix FROM Organization$/.test(decodeURIComponent(u))) return { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) };
    const q = decodeURIComponent(u);
    urls.push(q);
    if (failOn && failOn.test(q)) return fail(403, 'insufficient access rights on cross-reference id');
    if (/FROM User /.test(q))
      return reply(users ?? [
        { Id: '005000000000001AAA', LanguageLocaleKey: 'fr' },
        { Id: '005000000000002AAA', LanguageLocaleKey: 'de' },
      ]);
    if (/FROM PermissionSetAssignment/.test(q))
      return reply([
        { AssigneeId: '005000000000001AAA', PermissionSetId: PROFILE_SET, PermissionSetGroupId: null },
        { AssigneeId: '005000000000001AAA', PermissionSetId: GROUP_SET, PermissionSetGroupId: '0PG000000000001AAA', PermissionSetGroup: { DeveloperName: 'Widget_Group', Status: groupStatus } },
        { AssigneeId: '005000000000002AAA', PermissionSetId: PROFILE_SET, PermissionSetGroupId: null },
        { AssigneeId: '005000000000002AAA', PermissionSetId: GERMAN_SET, PermissionSetGroupId: null },
      ]);
    if (/GROUP BY SobjectType/.test(q)) return reply([{ SobjectType: 'SFTL_Widget__c' }]);
    if (/FROM EntityParticle/.test(q))
      return reply(['SFTL_Color__c', 'SFTL_Notes__c', 'SFTL_Status__c'].map((f) => ({ EntityDefinition: { QualifiedApiName: 'SFTL_Widget__c' }, QualifiedApiName: f })));
    if (/GROUP BY Name/.test(q)) return reply([{ Name: 'SFTL_Widget__c' }]);
    if (/FROM ObjectPermissions/.test(q))
      return reply([
        { ParentId: GROUP_SET, SobjectType: 'SFTL_Widget__c', PermissionsRead: true, PermissionsEdit: false },
        { ParentId: GERMAN_SET, SobjectType: 'SFTL_Widget__c', PermissionsRead: true, PermissionsCreate: true, PermissionsEdit: true },
      ]);
    if (/FROM FieldPermissions/.test(q))
      return reply([
        { ParentId: GROUP_SET, Field: 'SFTL_Widget__c.SFTL_Color__c' },
        { ParentId: GERMAN_SET, Field: 'SFTL_Widget__c.SFTL_Status__c' },
      ]);
    if (/FROM PermissionSetTabSetting/.test(q)) return reply([{ ParentId: GROUP_SET, Name: 'SFTL_Widget__c', Visibility: 'DefaultOn' }]);
    throw new Error(`unexpected query ${q}`);
  };
  return urls;
}
const TARGETS = { objects: ['SFTL_Widget__c'], tabs: ['SFTL_Widget__c'] };

test('load: each language gets the combined access of its own users only', async () => {
  const urls = org();
  const out = await loadLanguageAccess(session, ['fr', 'de', 'it'], TARGETS);
  const fr = out.get('fr');
  const de = out.get('de');
  assert.equal(fr.users, 1);
  assert.deepEqual(fr.unchecked, []);
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Color__c'), fr.access, fr.scope).keep, true, 'granted only through the group');
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Notes__c'), fr.access, fr.scope).keep, false, 'muted in the group');
  assert.equal(itemScope(row(ITEM_TYPE.TAB, 'SFTL_Widget__c', 'SFTL_Widget__c'), fr.access, fr.scope).keep, true);
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Status__c'), de.access, de.scope).keep, true);
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Color__c'), de.access, de.scope).keep, false);
  assert.equal(itemScope(row(ITEM_TYPE.TAB, 'SFTL_Widget__c', 'SFTL_Widget__c'), de.access, de.scope).keep, false);
  assert.equal(itemScope(row(ITEM_TYPE.VALIDATION_MESSAGE, 'SFTL_Widget__c', 'SFTL_Widget__c.R'), de.access, de.scope).keep, true);
  assert.deepEqual(out.get('it'), { users: 0, access: null, scope: null, unchecked: [] });
  assert.ok(urls.some((u) => u.endsWith("FROM User WHERE IsActive = true AND (LanguageLocaleKey IN ('fr','de','it') OR LanguageLocaleKey LIKE 'fr\\_%' OR LanguageLocaleKey LIKE 'de\\_%' OR LanguageLocaleKey LIKE 'it\\_%')")));
  assert.ok(urls.every((u) => !/\/tooling\//.test(u)), 'REST queries, not Tooling');
});

test('load: a regional variant user counts for the base language', async () => {
  org({ users: [{ Id: '005000000000001AAA', LanguageLocaleKey: 'fr_CA' }] });
  const out = await loadLanguageAccess(session, ['fr'], TARGETS);
  assert.equal(out.get('fr').users, 1);
  assert.equal(itemScope(field('SFTL_Widget__c', 'SFTL_Color__c'), out.get('fr').access, out.get('fr').scope).keep, true);
});

test('load: no users with the language reads nothing else', async () => {
  const urls = org({ users: [] });
  const out = await loadLanguageAccess(session, ['fr'], TARGETS);
  assert.deepEqual(out.get('fr'), { users: 0, access: null, scope: null, unchecked: [] });
  assert.equal(urls.length, 1);
});

test('load: a group being recalculated leaves that language unchecked', async () => {
  org({ groupStatus: 'Outdated' });
  const out = await loadLanguageAccess(session, ['fr', 'de'], TARGETS);
  assert.deepEqual(out.get('fr').unchecked, ['Permission set group Widget_Group (status Outdated: Salesforce is recalculating it)']);
  assert.deepEqual(out.get('de').unchecked, []);
  assert.equal(out.get('fr').access, null);
  const { hidden } = scopeItems([field('SFTL_Widget__c', 'SFTL_Notes__c')], out);
  assert.equal(hidden.size, 0);
});

test('load: a query that fails says what could not be checked and hides nothing', async () => {
  org({ failOn: /FROM FieldPermissions/ });
  const out = await loadLanguageAccess(session, ['fr'], TARGETS);
  assert.deepEqual(out.get('fr').unchecked, ['Field permissions: insufficient access rights on cross-reference id']);
  assert.equal(scopeItems([field('SFTL_Widget__c', 'SFTL_Notes__c')], out).hidden.size, 0);

  org({ failOn: /FROM User / });
  const noUsers = await loadLanguageAccess(session, ['fr', 'de'], TARGETS);
  assert.deepEqual(noUsers.get('de').unchecked, ['Users: insufficient access rights on cross-reference id']);
});

test('load: an expired session is an error, not an unchecked part', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => '' });
  await assert.rejects(loadLanguageAccess(session, ['fr'], TARGETS), (e) => e.status === 401);
});

test('load: long id lists are split so the query URL stays short', async () => {
  const users = Array.from({ length: 150 }, (_, n) => ({ Id: `005${String(n).padStart(12, '0')}AAA`, LanguageLocaleKey: 'fr' }));
  const urls = org({ users });
  await loadLanguageAccess(session, ['fr'], TARGETS);
  assert.equal(urls.filter((u) => /FROM PermissionSetAssignment/.test(u)).length, 2);
  assert.ok(urls.every((u) => u.length < 8000));
});

// ---------- record types and page layouts (issue #66) ----------

test('layout contents: detail buttons, custom links, Lightning and Classic actions', () => {
  const c = layoutContents(
    '<customButtons>SFTL_Open_Docs</customButtons>' +
      '<layoutSections><layoutColumns><layoutItems><customLink>Billing</customLink></layoutItems></layoutColumns></layoutSections>' +
      '<platformActionList><platformActionListItems><actionName>SFTL_Widget__c.SFTL_Archive</actionName><actionType>QuickAction</actionType></platformActionListItems>' +
      '<platformActionListItems><actionName>SFTL_Test_Only_Docs</actionName><actionType>CustomButton</actionType></platformActionListItems>' +
      '<platformActionListItems><actionName>Edit</actionName><actionType>StandardButton</actionType></platformActionListItems></platformActionList>' +
      '<quickActionList><quickActionListItems><quickActionName>Case.LogACall</quickActionName></quickActionListItems></quickActionList>'
  );
  assert.deepEqual([...c.buttons].sort(), ['Billing', 'SFTL_Open_Docs', 'SFTL_Test_Only_Docs']);
  assert.deepEqual([...c.actions].sort(), ['Case.LogACall', 'SFTL_Widget__c.SFTL_Archive']);
});

test('record page values: the value lists of its components (Dynamic Actions)', () => {
  const xml =
    '<records><fullName>SFTL_Widget_Dynamic_Page</fullName><flexiPageRegions><itemInstances><componentInstance>' +
    '<componentInstanceProperties><name>actionNames</name><valueList><valueListItems><value>SFTL_Widget__c.SFTL_Flag</value></valueListItems>' +
    '<valueListItems><value>Edit</value><visibilityRule><criteria><value>Closed</value></criteria></visibilityRule></valueListItems></valueList></componentInstanceProperties>' +
    '<componentInstanceProperties><name>collapsed</name><value>false</value></componentInstanceProperties>' +
    '<componentName>force:highlightsPanel</componentName></componentInstance></itemInstances></flexiPageRegions></records>';
  assert.deepEqual([...recordPageValues(xml)], ['SFTL_Widget__c.SFTL_Flag', 'Edit']);
});

test('profile layouts: every layout the profile assigns, whatever the record type', () => {
  const sets = profileLayoutSets([
    { object: 'SFTL_Widget__c', layout: 'Widget Layout' },
    { object: 'SFTL_Widget__c', layout: 'Widget Layout' },
    { object: 'SFTL_Widget__c', layout: 'SFTL Widget (Test) Layout' },
    { object: 'Account', layout: 'Account Layout' },
  ]);
  assert.deepEqual(Object.fromEntries([...sets].map(([o, s]) => [o, [...s].sort()])), { SFTL_Widget__c: ['SFTL Widget (Test) Layout', 'Widget Layout'], Account: ['Account Layout'] });
  assert.equal(profileLayoutSets(undefined).size, 0);
});

const LAYOUT_SCOPE = {
  ...SCOPE,
  layoutContents: new Map([
    ['SFTL_Widget__c.Widget Layout', { buttons: new Set(['SFTL_Open_Docs']), actions: new Set(['SFTL_Widget__c.SFTL_Mark_Reviewed']) }],
    ['SFTL_Widget__c.SFTL Widget (Admin) Layout', { buttons: new Set(['SFTL_Admin_Docs']), actions: new Set(['SFTL_Widget__c.SFTL_Archive']) }],
  ]),
  listButtons: new Set(['SFTL_Widget__c.SFTL_Bulk_Tag']),
  recordPageActions: new Map([['SFTL_Widget__c', new Set(['SFTL_Widget__c.SFTL_Flag', 'Edit'])], ['Incident', new Set()], ['Account', new Set()]]),
};
const LAYOUT_FRENCH = { ...FRENCH, layouts: new Map([['SFTL_Widget__c', new Set(['Widget Layout'])], ['Account', new Set(['Account Layout'])]]) };
const section = (layout, name = 'Widget Basics', object = 'SFTL_Widget__c') => ({ ...row(ITEM_TYPE.LAYOUT_SECTION, object, `${object}.${layout}: ${name}`), layout });

test('record types: kept when one of the users can read the object (records of every type show its name)', () => {
  assert.deepEqual(itemScope(row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Premium_Widget'), FRENCH, SCOPE), { keep: true, scoped: true, why: null });
  assert.equal(itemScope(row(ITEM_TYPE.RECORD_TYPE, 'Account', 'Account.SFTL_Partner'), FRENCH, SCOPE).keep, false, 'Account not readable');
  assert.equal(itemScope(row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.X'), { ...FRENCH, objects: null }, SCOPE).why, 'Object permissions could not be read');
});

test('layout sections, buttons and quick actions: kept when on a layout the users\' profiles assign', () => {
  const keep = (i) => itemScope(i, LAYOUT_FRENCH, LAYOUT_SCOPE).keep;
  assert.equal(keep(section('Widget Layout')), true);
  assert.equal(keep(section('SFTL Widget (Admin) Layout')), false);
  assert.equal(keep(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Open_Docs')), true);
  assert.equal(keep(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Admin_Docs')), false);
  assert.equal(keep(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Mark_Reviewed')), true);
  assert.equal(keep(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive')), false);
  // On an assigned layout, but nobody of them can read the object.
  assert.equal(keep(section('Account Layout', 'SFTL Partner Info', 'Account')), false);
});

test('global quick actions, list buttons, Dynamic Actions and objects without a layout assignment stay, not scoped', () => {
  const why = (i, access = LAYOUT_FRENCH, scope = LAYOUT_SCOPE) => {
    const s = itemScope(i, access, scope);
    assert.deepEqual([s.keep, s.scoped], [true, false], i.name);
    return s.why;
  };
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, null, 'LogACall')), /Global quick action/);
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'Global', 'Global.New_Note')), /Global quick action/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Bulk_Tag')), /List button/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'Incident', 'Incident.IncidentSource')), /No page layout assignment/);
  assert.match(why({ ...section('Widget Layout'), layout: undefined }), /not known/);
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Flag')), /Dynamic Actions/);
});

test('layout access that could not be read never hides a row', () => {
  const why = (i, access, scope = LAYOUT_SCOPE) => {
    const s = itemScope(i, access, scope);
    assert.equal(s.keep, true, i.name);
    return s.why;
  };
  const noLayouts = { ...LAYOUT_FRENCH, layouts: null };
  assert.match(why(section('SFTL Widget (Admin) Layout'), noLayouts), /assignments could not be read/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Admin_Docs'), noLayouts, { ...LAYOUT_SCOPE, listButtons: null }), /assignments could not be read/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Admin_Docs'), LAYOUT_FRENCH, { ...LAYOUT_SCOPE, layoutContents: null }), /contents could not be read/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Admin_Docs'), LAYOUT_FRENCH, { ...LAYOUT_SCOPE, listButtons: null }), /Button types/);
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'), LAYOUT_FRENCH, { ...LAYOUT_SCOPE, recordPageActions: null }), /record pages could not be read/);
  assert.match(why(section('SFTL Widget (Admin) Layout'), { ...LAYOUT_FRENCH, objects: null }), /Object permissions could not be read/);
  // One of the users' layouts was not read (a managed package's layout): its buttons may be there.
  const partly = { ...LAYOUT_SCOPE, layoutContents: new Map([...LAYOUT_SCOPE.layoutContents].filter(([k]) => k !== 'SFTL_Widget__c.Widget Layout')) };
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'), LAYOUT_FRENCH, partly), /contents could not be read/);
});

// ---------- loadLanguageAccess with page layouts (fetch mocked) ----------

const IDS = { profile: '00e000000000001AAA', admin: '00e000000000002AAA' };
const soapReply = (body) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>` });
const METADATA = {
  Layout: {
    'SFTL_Widget__c-Widget Layout': '<records><fullName>SFTL_Widget__c-Widget Layout</fullName><customButtons>SFTL_Open_Docs</customButtons></records>',
    'SFTL_Widget__c-SFTL Widget %28Test%29 Layout':
      '<records><fullName>SFTL_Widget__c-SFTL Widget %28Test%29 Layout</fullName><platformActionList><platformActionListItems><actionName>SFTL_Widget__c.SFTL_Archive</actionName><actionType>QuickAction</actionType></platformActionListItems></platformActionList></records>',
  },
  FlexiPage: { SFTL_Widget_Dynamic_Page: '<records><fullName>SFTL_Widget_Dynamic_Page</fullName><valueList><valueListItems><value>SFTL_Widget__c.SFTL_Flag</value></valueListItems></valueList></records>' },
};
// The French and German users share a profile; the Test layout is assigned only to another profile.
const PROFILE_LAYOUT_ROWS = [
  { ProfileId: IDS.profile, Layout: { Name: 'Widget Layout' }, TableEnumOrId: '01I000000000001AAA' },
  { ProfileId: IDS.profile, Layout: { Name: 'Widget Layout' }, TableEnumOrId: '01I000000000001AAA' },
];
function layoutOrg({ failOn = null, failSoap = null, replies = [], soap = {} } = {}) {
  const urls = org({ failOn });
  const queries = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, opts = {}) => {
    // The org's own namespace (issue #116): none.
    if (/NamespacePrefix FROM Organization$/.test(decodeURIComponent(u))) return { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) };
    const q = decodeURIComponent(u);
    if (opts.method === 'POST') {
      const type = /<s:type>(\w+)<\/s:type>/.exec(opts.body)[1];
      calls.push(`${/listMetadata/.test(opts.body) ? 'list' : 'read'} ${type}`);
      if (failSoap && failSoap.test(type)) return { ok: false, status: 500, text: async () => '<faultstring>INSUFFICIENT_ACCESS: no</faultstring>' };
      if (/listMetadata/.test(opts.body)) return soapReply(Object.keys(METADATA.Layout).map((n) => `<result><fullName>${n}</fullName><id>00h</id></result>`).join(''));
      const names = [...opts.body.matchAll(/<s:fullNames>([^<]+)<\/s:fullNames>/g)].map((m) => m[1]);
      return soapReply(names.map((n) => soap[type]?.[n] ?? METADATA[type]?.[n] ?? '').join(''));
    }
    if (failOn && failOn.test(q)) return (urls.push(q), fail(403, 'insufficient access rights on cross-reference id'));
    for (const [re, rows] of replies) if (re.test(q)) return (urls.push(q), reply(rows));
    if (/FROM User /.test(q))
      return (urls.push(q), reply([
        { Id: '005000000000001AAA', LanguageLocaleKey: 'fr', ProfileId: IDS.profile },
        { Id: '005000000000002AAA', LanguageLocaleKey: 'de', ProfileId: IDS.profile },
      ]));
    if (/FROM EntityDefinition/.test(q)) return (urls.push(q), reply([{ DurableId: '01I000000000001', QualifiedApiName: 'SFTL_Widget__c' }]));
    if (/FROM ProfileLayout/.test(q)) return (urls.push(q), reply(PROFILE_LAYOUT_ROWS));
    if (/FROM WebLink/.test(q)) return (urls.push(q), reply([{ Name: 'SFTL_Bulk_Tag', PageOrSobjectType: 'SFTL_Widget__c' }]));
    if (/FROM FlexiPage/.test(q)) return (urls.push(q), reply([{ DeveloperName: 'SFTL_Widget_Dynamic_Page', EntityDefinitionId: '01I000000000001' }]));
    return queries(u, opts);
  };
  return { urls, calls };
}
const LAYOUT_TARGETS = { ...TARGETS, layouts: ['SFTL_Widget__c'], layoutContents: ['SFTL_Widget__c'] };
const ROWS = [
  row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Premium_Widget'),
  section('Widget Layout'),
  section('SFTL Widget (Test) Layout'),
  row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Open_Docs'),
  row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Bulk_Tag'),
  row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'),
  row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Flag'),
];
const kept = (out, language) => scopeItems(ROWS.map((r) => ({ ...r, language })), out).items.map((i) => i.name.replace('SFTL_Widget__c.', ''));

test('load: layouts from the users\' profiles; buttons and actions from those layouts and Dynamic Actions', async () => {
  const { urls, calls } = layoutOrg();
  const out = await loadLanguageAccess(session, ['fr', 'de'], LAYOUT_TARGETS);
  assert.deepEqual(out.get('fr').unchecked, []);
  for (const c of ['fr', 'de']) assert.deepEqual(kept(out, c), ['SFTL_Premium_Widget', 'Widget Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Flag'], c);
  assert.deepEqual(calls.sort(), ['list Layout', 'read FlexiPage', 'read Layout'], 'no profile or permission set metadata');
  assert.ok(urls.some((u) => /\/tooling\/.*FROM ProfileLayout WHERE ProfileId IN \('00e000000000001AAA'\) AND TableEnumOrId IN \('01I000000000001'\)/.test(u)));
  assert.ok(urls.some((u) => /FROM FlexiPage .*NamespacePrefix = null/.test(u)), 'managed record pages are not read');
  assert.equal(scopeItems([{ ...ROWS[6], language: 'fr' }], out).items[0].scope.why, 'A Lightning record page shows it with Dynamic Actions');
});

test('load: layouts are read only for the rows that need them', async () => {
  const { calls, urls } = layoutOrg();
  await loadLanguageAccess(session, ['fr'], TARGETS);
  assert.deepEqual(calls, []);
  assert.ok(urls.every((u) => !/ProfileLayout|WebLink|FlexiPage|RecordType/.test(u)));
  const only = layoutOrg();
  await loadLanguageAccess(session, ['fr'], { ...TARGETS, layouts: ['SFTL_Widget__c'] });
  assert.deepEqual(only.calls, [], 'sections need no layout contents');
});

test('load: layout assignments or contents that cannot be read keep their rows and say so', async () => {
  layoutOrg({ failOn: /FROM ProfileLayout/ });
  const noAssign = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(noAssign.get('fr').unchecked, ['Page layout assignments: insufficient access rights on cross-reference id']);
  assert.equal(kept(noAssign, 'fr').length, ROWS.length);

  layoutOrg({ failSoap: /Layout/ });
  const noContents = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(noContents.get('fr').unchecked, ['Page layout contents: your Salesforce user has no access to it']);
  assert.deepEqual(kept(noContents, 'fr'), ['SFTL_Premium_Widget', 'Widget Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Archive', 'SFTL_Flag']);
});

test('load: a section on a layout of its own table (Close Case) counts for the object it is listed under', async () => {
  const { urls } = layoutOrg({
    replies: [
      [/FROM EntityDefinition/, [{ DurableId: 'Case', QualifiedApiName: 'Case' }]],
      [/FROM ProfileLayout/, [
        { ProfileId: IDS.profile, Layout: { Name: 'Case Layout' }, TableEnumOrId: 'Case' },
        { ProfileId: IDS.profile, Layout: { Name: 'Close Case Layout' }, TableEnumOrId: 'CaseClose' },
      ]],
    ],
  });
  const out = await loadLanguageAccess(session, ['fr'], { ...TARGETS, layouts: ['Case'] });
  assert.deepEqual([...out.get('fr').access.layouts.get('Case')].sort(), ['Case Layout', 'Close Case Layout']);
  assert.ok(urls.some((u) => /FROM ProfileLayout .*TableEnumOrId IN \(.*'CaseClose'/.test(u)));
});

test('load: a record page that comes back empty leaves only its object unscoped', async () => {
  layoutOrg({ soap: { FlexiPage: { SFTL_Widget_Dynamic_Page: '' } } });
  const out = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(out.get('fr').unchecked, []);
  assert.equal(out.get('fr').scope.recordPageActions.has('SFTL_Widget__c'), false);
  assert.equal(scopeItems([{ ...ROWS[5], language: 'fr' }], out).items[0].scope.why, 'Lightning record pages could not be read');
});

test('layout contents: a related list\'s list buttons are not the object\'s buttons', () => {
  const c = layoutContents('<customButtons>Own_Button</customButtons><relatedLists><customButtons>Send_Mail</customButtons><relatedList>Contacts</relatedList></relatedLists>');
  assert.deepEqual([...c.buttons], ['Own_Button']);
});

test('load: person account layouts give Account buttons; a managed layout is never read as the org\'s same-named one', async () => {
  const { calls } = layoutOrg({
    replies: [
      [/FROM EntityDefinition/, [{ DurableId: 'Account', QualifiedApiName: 'Account' }]],
      [/FROM ProfileLayout/, [
        { ProfileId: IDS.profile, Layout: { Name: 'Person Account Layout', NamespacePrefix: null }, TableEnumOrId: 'PersonAccount' },
        { ProfileId: IDS.profile, Layout: { Name: 'Account Layout', NamespacePrefix: 'pkg' }, TableEnumOrId: 'Account' },
      ]],
      [/FROM FlexiPage/, []],
      [/FROM WebLink/, []],
    ],
  });
  METADATA.Layout['PersonAccount-Person Account Layout'] = '<records><fullName>PersonAccount-Person Account Layout</fullName><customButtons>Call_Home</customButtons></records>';
  METADATA.Layout['Account-Account Layout'] = '<records><fullName>Account-Account Layout</fullName></records>'; // the org's own, not assigned
  METADATA.Layout['Account-pkg__Account Layout'] = '<records><fullName>Account-pkg__Account Layout</fullName><customButtons>Pkg_Button</customButtons></records>';
  try {
    const out = await loadLanguageAccess(session, ['fr'], { objects: ['Account'], tabs: [], layoutContents: ['Account'] });
    const fr = out.get('fr');
    assert.deepEqual([...fr.access.layouts.get('Account')].sort(), ['Person Account Layout', 'pkg__Account Layout']);
    assert.deepEqual([...fr.scope.layoutContents.keys()].sort(), ['Account.Person Account Layout', 'Account.pkg__Account Layout']);
    const btn = (name) => itemScope(row(ITEM_TYPE.BUTTON_LINK, 'Account', `Account.${name}`), { ...fr.access, objects: new Map([['Account', { read: true }]]) }, fr.scope);
    assert.deepEqual(btn('Call_Home'), { keep: true, scoped: true, why: null });
    assert.deepEqual(btn('Pkg_Button'), { keep: true, scoped: true, why: null });
    assert.ok(calls.includes('read Layout'));
  } finally {
    for (const k of ['PersonAccount-Person Account Layout', 'Account-Account Layout', 'Account-pkg__Account Layout']) delete METADATA.Layout[k];
  }
});

// Issue #144: 1,200 users, each with a permission set of their own that reads one object: 12 queries of assignments.
function bigAccessOrg({ failAt = null } = {}) {
  const id = (prefix, i) => `${prefix}${String(i).padStart(15, '0')}`;
  const users = Array.from({ length: 1200 }, (_, i) => ({ Id: id('005', i), LanguageLocaleKey: 'fr', ProfileId: IDS.profile }));
  const seen = { max: 0, started: 0 };
  let now = 0;
  const permissions = { now: 0, max: 0 };
  seen.permissions = permissions;
  globalThis.fetch = async (u) => {
    const q = decodeURIComponent(u);
    if (/NamespacePrefix FROM Organization$/.test(q)) return reply([{ NamespacePrefix: null }]);
    if (/FROM (ObjectPermissions|FieldPermissions|EntityParticle|PermissionSetTabSetting)/.test(q)) {
      permissions.max = Math.max(permissions.max, ++permissions.now);
      await new Promise((r) => setTimeout(r, 2));
      permissions.now--;
    }
    if (/FROM User /.test(q)) return reply(users);
    if (/FROM PermissionSetAssignment/.test(q)) {
      const n = ++seen.started;
      seen.max = Math.max(seen.max, ++now);
      // The first chunk answers last: the rows still come in the order asked for.
      await new Promise((r) => setTimeout(r, n === 1 ? 20 : 2));
      now--;
      if (n === failAt) return fail(403, 'no');
      return reply([...q.matchAll(/'(005\d+)'/g)].map((m) => ({ AssigneeId: m[1], PermissionSetId: `0PS${m[1].slice(3)}`, PermissionSetGroupId: null })));
    }
    // Only the set of the last user reads the object.
    if (/FROM ObjectPermissions WHERE ParentId/.test(q))
      return reply(q.includes(id('0PS', 1199)) ? [{ ParentId: id('0PS', 1199), SobjectType: 'SFTL_Widget__c', PermissionsRead: true }] : []);
    return reply([]);
  };
  return seen;
}

test('#144: all access queries together run 5 at a time', async () => {
  const seen = bigAccessOrg();
  await loadLanguageAccess(session, ['fr'], { objects: ['SFTL_Widget__c'], tabs: ['SFTL_Widget__c'] });
  assert.equal(seen.permissions.max, 5);
});

test('#144: access queries run 5 at a time and every chunk counts', async () => {
  const seen = bigAccessOrg();
  const fr = (await loadLanguageAccess(session, ['fr'], { objects: ['SFTL_Widget__c'] })).get('fr');
  assert.equal(seen.started, 12);
  assert.equal(seen.max, 5);
  assert.deepEqual(fr.unchecked, []);
  assert.equal(fr.access.objects.get('SFTL_Widget__c').read, true);
});

test('#144: after a failed chunk no more queries start', async () => {
  const seen = bigAccessOrg({ failAt: 2 });
  const fr = (await loadLanguageAccess(session, ['fr'], { objects: ['SFTL_Widget__c'] })).get('fr');
  assert.deepEqual(fr.unchecked, ['Permission set assignments: no']);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(seen.started < 12, `${seen.started} started`);
});
