// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineAccess, orgScope, itemScope, scopeItems, loadLanguageAccess, userLanguages, visibleRecordTypes, layoutContents, userLayouts, recordPageValues } from '../src/accessScope.js';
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

test('custom labels and global value sets are kept, not scoped; so are record types and layout items without their access', () => {
  const none = combineAccess({ objects: [], fields: [], tabs: [] });
  for (const i of [
    row(ITEM_TYPE.CUSTOM_LABEL, null, 'Greeting'),
    row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.Big'),
    row(ITEM_TYPE.LAYOUT_SECTION, 'SFTL_Widget__c', 'SFTL_Widget__c.Widget Layout: Extra'),
    row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.New_Thing'),
    row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.Do_It'),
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
    recordTypes: [],
    layouts: [],
    layoutContents: [],
  });
  const t = scopeTargets([
    row(ITEM_TYPE.RECORD_TYPE, 'A__c', 'A__c.Big'),
    { ...row(ITEM_TYPE.LAYOUT_SECTION, 'B__c', 'B__c.B Layout: Extra'), layout: 'B Layout' },
    row(ITEM_TYPE.BUTTON_LINK, 'C__c', 'C__c.Go'),
    row(ITEM_TYPE.QUICK_ACTION, 'D__c', 'D__c.Do'),
  ]);
  assert.deepEqual([t.recordTypes, t.layouts, t.layoutContents], [['A__c'], ['B__c'], ['C__c', 'D__c']]);
});

// ---------- loadLanguageAccess (fetch mocked) ----------

const GROUP_SET = '0PS000000000002AAA'; // the group's own permission set: muting already applied
const PROFILE_SET = '0PS000000000001AAA';
const GERMAN_SET = '0PS000000000003AAA';
function org({ users, groupStatus = 'Updated', failOn = null } = {}) {
  const urls = [];
  globalThis.fetch = async (u) => {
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

test('record types in profile and permission set metadata: only the visible ones', () => {
  const xml =
    '<records><fullName>StandardAul</fullName>' +
    '<recordTypeVisibilities><default>true</default><recordType>SFTL_Widget__c.SFTL_Standard_Widget</recordType><visible>true</visible></recordTypeVisibilities>' +
    '<recordTypeVisibilities><default>false</default><recordType>SFTL_Widget__c.SFTL_Premium_Widget</recordType><visible>false</visible></recordTypeVisibilities>' +
    '<recordTypeVisibilities><recordType>SFTL_Widget__c.SFTL_Deluxe_Widget</recordType><visible>true</visible></recordTypeVisibilities></records>';
  assert.deepEqual([...visibleRecordTypes(xml)], ['SFTL_Widget__c.SFTL_Standard_Widget', 'SFTL_Widget__c.SFTL_Deluxe_Widget']);
  assert.equal(visibleRecordTypes('').size, 0);
});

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

const STANDARD_RT = '012000000000001';
const PREMIUM_RT = '012000000000002';
const PROFILE_ROWS = [
  { object: 'SFTL_Widget__c', layout: 'Widget Layout', recordTypeId: null },
  { object: 'SFTL_Widget__c', layout: 'Widget Layout', recordTypeId: `${STANDARD_RT}AAA` },
  { object: 'SFTL_Widget__c', layout: 'SFTL Widget (Test) Layout', recordTypeId: `${PREMIUM_RT}AAA` },
  { object: 'Account', layout: 'Account Layout', recordTypeId: null },
];
const RT_OF = new Map([['SFTL_Widget__c', new Set([STANDARD_RT, PREMIUM_RT])]]);

test('user layouts: the layouts of the record types the user has; the master layout without one', () => {
  const layoutsOf = (available) => Object.fromEntries([...userLayouts(PROFILE_ROWS, available, RT_OF)].map(([o, s]) => [o, [...s].sort()]));
  assert.deepEqual(layoutsOf(new Set([STANDARD_RT])), { SFTL_Widget__c: ['Widget Layout'], Account: ['Account Layout'] });
  assert.deepEqual(layoutsOf(new Set([STANDARD_RT, PREMIUM_RT])), { SFTL_Widget__c: ['SFTL Widget (Test) Layout', 'Widget Layout'], Account: ['Account Layout'] });
  assert.deepEqual(layoutsOf(new Set()), { SFTL_Widget__c: ['Widget Layout'], Account: ['Account Layout'] }, 'no record type: master');
  assert.deepEqual(layoutsOf(null), { SFTL_Widget__c: ['SFTL Widget (Test) Layout', 'Widget Layout'], Account: ['Account Layout'] }, 'record types not known: every assigned layout');
  const masterId = userLayouts([{ object: 'X__c', layout: 'M', recordTypeId: '012000000000000AAA' }], new Set(), new Map());
  assert.deepEqual([...masterId.get('X__c')], ['M'], 'the master record type by its id');
});

const LAYOUT_SCOPE = {
  ...SCOPE,
  recordTypes: new Set(['SFTL_Widget__c.SFTL_Standard_Widget', 'SFTL_Widget__c.SFTL_Premium_Widget']),
  layoutContents: new Map([
    ['SFTL_Widget__c.Widget Layout', { buttons: new Set(['SFTL_Open_Docs']), actions: new Set(['SFTL_Widget__c.SFTL_Mark_Reviewed']) }],
    ['SFTL_Widget__c.SFTL Widget (Test) Layout', { buttons: new Set(['SFTL_Test_Only_Docs']), actions: new Set(['SFTL_Widget__c.SFTL_Archive']) }],
  ]),
  listButtons: new Set(['SFTL_Widget__c.SFTL_Bulk_Tag']),
  recordPageActions: new Map([['SFTL_Widget__c', new Set(['SFTL_Widget__c.SFTL_Flag', 'Edit'])], ['Incident', new Set()]]),
};
const LAYOUT_FRENCH = { ...FRENCH, recordTypes: new Set(['SFTL_Widget__c.SFTL_Standard_Widget']), layouts: new Map([['SFTL_Widget__c', new Set(['Widget Layout'])]]) };
const section = (layout, name = 'Widget Basics') => ({ ...row(ITEM_TYPE.LAYOUT_SECTION, 'SFTL_Widget__c', `SFTL_Widget__c.${layout}: ${name}`), layout });

test('record types: kept when one of the users has it; an inactive one is not scoped', () => {
  assert.deepEqual(itemScope(row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Standard_Widget'), LAYOUT_FRENCH, LAYOUT_SCOPE), { keep: true, scoped: true, why: null });
  assert.equal(itemScope(row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Premium_Widget'), LAYOUT_FRENCH, LAYOUT_SCOPE).keep, false);
  const old = itemScope(row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Old_Widget'), LAYOUT_FRENCH, LAYOUT_SCOPE);
  assert.deepEqual([old.keep, old.scoped], [true, false]);
  assert.match(old.why, /Inactive/);
  assert.deepEqual(itemScope(row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Premium_Widget'), { ...LAYOUT_FRENCH, recordTypes: null }, LAYOUT_SCOPE), {
    keep: true,
    scoped: false,
    why: 'Record type access could not be read',
  });
});

test('layout sections, buttons and quick actions: kept when on a layout the users get', () => {
  const keep = (i) => itemScope(i, LAYOUT_FRENCH, LAYOUT_SCOPE).keep;
  assert.equal(keep(section('Widget Layout')), true);
  assert.equal(keep(section('SFTL Widget (Test) Layout')), false);
  assert.equal(keep(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Open_Docs')), true);
  assert.equal(keep(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Test_Only_Docs')), false);
  assert.equal(keep(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Mark_Reviewed')), true);
  assert.equal(keep(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive')), false);
});

test('global quick actions, list buttons and objects without a layout assignment stay, not scoped', () => {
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

test('record page values: the value lists of its components (Dynamic Actions)', () => {
  const xml =
    '<records><fullName>SFTL_Widget_Dynamic_Page</fullName><flexiPageRegions><itemInstances><componentInstance>' +
    '<componentInstanceProperties><name>actionNames</name><valueList><valueListItems><value>SFTL_Widget__c.SFTL_Flag</value></valueListItems>' +
    '<valueListItems><value>Edit</value><visibilityRule><criteria><value>Closed</value></criteria></visibilityRule></valueListItems></valueList></componentInstanceProperties>' +
    '<componentInstanceProperties><name>collapsed</name><value>false</value></componentInstanceProperties>' +
    '<componentName>force:highlightsPanel</componentName></componentInstance></itemInstances></flexiPageRegions></records>';
  assert.deepEqual([...recordPageValues(xml)], ['SFTL_Widget__c.SFTL_Flag', 'Edit']);
});

test('layout access that could not be read never hides a row', () => {
  const why = (i, access, scope = LAYOUT_SCOPE) => {
    const s = itemScope(i, access, scope);
    assert.equal(s.keep, true, i.name);
    return s.why;
  };
  const noLayouts = { ...LAYOUT_FRENCH, layouts: null };
  assert.match(why(section('SFTL Widget (Test) Layout'), noLayouts), /assignments could not be read/);
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'), noLayouts), /assignments could not be read/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Test_Only_Docs'), LAYOUT_FRENCH, { ...LAYOUT_SCOPE, layoutContents: null }), /contents could not be read/);
  assert.match(why(row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Test_Only_Docs'), LAYOUT_FRENCH, { ...LAYOUT_SCOPE, listButtons: null }), /Button types/);
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'), LAYOUT_FRENCH, { ...LAYOUT_SCOPE, recordPageActions: null }), /record pages could not be read/);
  // One of the users' layouts was not read (a managed package's layout): its buttons may be there.
  const partly = { ...LAYOUT_SCOPE, layoutContents: new Map([...LAYOUT_SCOPE.layoutContents].filter(([k]) => k !== 'SFTL_Widget__c.Widget Layout')) };
  assert.match(why(row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'), LAYOUT_FRENCH, partly), /contents could not be read/);
});

// ---------- loadLanguageAccess with record types and layouts (fetch mocked) ----------

const IDS = { standard: `${STANDARD_RT}AAA`, premium: `${PREMIUM_RT}AAA`, profile: '00e000000000001AAA' };
const soapReply = (body) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>` });
const rtXml = (name, ...visible) => `<records><fullName>${name}</fullName>${visible.map((rt) => `<recordTypeVisibilities><recordType>SFTL_Widget__c.${rt}</recordType><visible>true</visible></recordTypeVisibilities>`).join('')}</records>`;
const METADATA = {
  Profile: { StandardAul: rtXml('StandardAul', 'SFTL_Standard_Widget') },
  PermissionSet: { SFTL_Scope_German: rtXml('SFTL_Scope_German', 'SFTL_Premium_Widget'), SFTL_Scope_Widget_A: rtXml('SFTL_Scope_Widget_A') },
  Layout: {
    'SFTL_Widget__c-Widget Layout': '<records><fullName>SFTL_Widget__c-Widget Layout</fullName><customButtons>SFTL_Open_Docs</customButtons></records>',
    'SFTL_Widget__c-SFTL Widget %28Test%29 Layout':
      '<records><fullName>SFTL_Widget__c-SFTL Widget %28Test%29 Layout</fullName><platformActionList><platformActionListItems><actionName>SFTL_Widget__c.SFTL_Archive</actionName><actionType>QuickAction</actionType></platformActionListItems></platformActionList></records>',
  },
  FlexiPage: { SFTL_Widget_Dynamic_Page: '<records><fullName>SFTL_Widget_Dynamic_Page</fullName><valueList><valueListItems><value>SFTL_Widget__c.SFTL_Flag</value></valueListItems></valueList></records>' },
};
function layoutOrg({ failOn = null, failSoap = null } = {}) {
  const base = org({ failOn });
  const queries = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (u, opts = {}) => {
    const q = decodeURIComponent(u);
    if (opts.method === 'POST') {
      const type = /<s:type>(\w+)<\/s:type>/.exec(opts.body)[1];
      calls.push(`${/listMetadata/.test(opts.body) ? 'list' : 'read'} ${type}`);
      if (failSoap && failSoap.test(type)) return { ok: false, status: 500, text: async () => '<faultstring>INSUFFICIENT_ACCESS: no</faultstring>' };
      if (/listMetadata/.test(opts.body)) {
        const list = type === 'Profile' ? [{ fullName: 'StandardAul', id: IDS.profile }] : Object.keys(METADATA.Layout).map((fullName) => ({ fullName, id: '00h' }));
        return soapReply(list.map((r) => `<result><fullName>${r.fullName}</fullName><id>${r.id}</id></result>`).join(''));
      }
      const names = [...opts.body.matchAll(/<s:fullNames>([^<]+)<\/s:fullNames>/g)].map((m) => m[1]);
      return soapReply(names.map((n) => METADATA[type][n] || '').join(''));
    }
    base.push(q);
    if (failOn && failOn.test(q)) return fail(403, 'insufficient access rights on cross-reference id');
    if (/FROM User /.test(q))
      return reply([
        { Id: '005000000000001AAA', LanguageLocaleKey: 'fr', ProfileId: IDS.profile },
        { Id: '005000000000002AAA', LanguageLocaleKey: 'de', ProfileId: IDS.profile },
      ]);
    if (/FROM PermissionSetAssignment/.test(q))
      return reply([
        { AssigneeId: '005000000000001AAA', PermissionSetId: PROFILE_SET, PermissionSet: { Name: 'X00e', Type: 'Profile' }, PermissionSetGroupId: null },
        { AssigneeId: '005000000000001AAA', PermissionSetId: GROUP_SET, PermissionSet: { Name: 'Widget_Group', Type: 'Group' }, PermissionSetGroupId: '0PG000000000001AAA', PermissionSetGroup: { DeveloperName: 'Widget_Group', Status: 'Updated' } },
        { AssigneeId: '005000000000002AAA', PermissionSetId: PROFILE_SET, PermissionSet: { Name: 'X00e', Type: 'Profile' }, PermissionSetGroupId: null },
        { AssigneeId: '005000000000002AAA', PermissionSetId: GERMAN_SET, PermissionSet: { Name: 'SFTL_Scope_German', Type: 'Regular' }, PermissionSetGroupId: null },
        { AssigneeId: '005000000000002AAA', PermissionSetId: '0PS000000000009AAA', PermissionSet: { Name: 'EnablementUser', NamespacePrefix: 'force', Type: 'Standard' }, PermissionSetGroupId: null },
      ]);
    if (/FROM PermissionSetGroupComponent/.test(q))
      return reply([
        { PermissionSetGroupId: '0PG000000000001AAA', PermissionSet: { Name: 'SFTL_Scope_Widget_A', NamespacePrefix: null, Type: 'Regular' } },
        { PermissionSetGroupId: '0PG000000000001AAA', PermissionSet: null },
      ]);
    if (/FROM RecordType /.test(q))
      return reply([
        { Id: IDS.standard, SobjectType: 'SFTL_Widget__c', DeveloperName: 'SFTL_Standard_Widget' },
        { Id: IDS.premium, SobjectType: 'SFTL_Widget__c', DeveloperName: 'SFTL_Premium_Widget' },
      ]);
    if (/FROM EntityDefinition/.test(q)) return reply([{ DurableId: '01I000000000001', QualifiedApiName: 'SFTL_Widget__c' }]);
    if (/FROM ProfileLayout/.test(q))
      return reply([
        { ProfileId: IDS.profile, Layout: { Name: 'Widget Layout' }, RecordTypeId: null, TableEnumOrId: '01I000000000001AAA' },
        { ProfileId: IDS.profile, Layout: { Name: 'Widget Layout' }, RecordTypeId: IDS.standard, TableEnumOrId: '01I000000000001AAA' },
        { ProfileId: IDS.profile, Layout: { Name: 'SFTL Widget (Test) Layout' }, RecordTypeId: IDS.premium, TableEnumOrId: '01I000000000001AAA' },
      ]);
    if (/FROM WebLink/.test(q)) return reply([{ Name: 'SFTL_Bulk_Tag', PageOrSobjectType: 'SFTL_Widget__c' }]);
    if (/FROM FlexiPage/.test(q)) return reply([{ DeveloperName: 'SFTL_Widget_Dynamic_Page', NamespacePrefix: null, EntityDefinitionId: '01I000000000001' }]);
    return queries(u, opts);
  };
  return { urls: base, calls };
}
const LAYOUT_TARGETS = { ...TARGETS, recordTypes: ['SFTL_Widget__c'], layouts: ['SFTL_Widget__c'], layoutContents: ['SFTL_Widget__c'] };
const ROWS = [
  row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Standard_Widget'),
  row(ITEM_TYPE.RECORD_TYPE, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Premium_Widget'),
  section('Widget Layout'),
  section('SFTL Widget (Test) Layout'),
  row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Open_Docs'),
  row(ITEM_TYPE.BUTTON_LINK, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Bulk_Tag'),
  row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Archive'),
  row(ITEM_TYPE.QUICK_ACTION, 'SFTL_Widget__c', 'SFTL_Widget__c.SFTL_Flag'),
];
const kept = (out, language) => scopeItems(ROWS.map((r) => ({ ...r, language })), out).items.map((i) => i.name.replace('SFTL_Widget__c.', ''));

test('load: record types from the profile, permission sets and groups; layouts for the record types each user has', async () => {
  const { urls, calls } = layoutOrg();
  const out = await loadLanguageAccess(session, ['fr', 'de'], LAYOUT_TARGETS);
  assert.deepEqual(out.get('fr').unchecked, []);
  assert.deepEqual(kept(out, 'fr'), ['SFTL_Standard_Widget', 'Widget Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Flag']);
  assert.deepEqual(kept(out, 'de'), ['SFTL_Standard_Widget', 'SFTL_Premium_Widget', 'Widget Layout: Widget Basics', 'SFTL Widget (Test) Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Archive', 'SFTL_Flag']);
  assert.ok(calls.includes('read Profile') && calls.includes('read PermissionSet') && calls.includes('read Layout') && calls.includes('read FlexiPage'));
  assert.equal(scopeItems([{ ...ROWS[7], language: 'fr' }], out).items[0].scope.why, 'A Lightning record page shows it with Dynamic Actions');
  assert.ok(urls.some((u) => /\/tooling\/.*FROM ProfileLayout WHERE ProfileId IN \('00e000000000001AAA'\) AND TableEnumOrId IN \('01I000000000001'\)/.test(u)));
  assert.ok(urls.every((u) => !/EnablementUser/.test(u)), 'Salesforce permission sets are not read');
});

test('load: record types and layouts are read only for the rows that need them', async () => {
  const { calls, urls } = layoutOrg();
  await loadLanguageAccess(session, ['fr'], TARGETS);
  assert.deepEqual(calls, []);
  assert.ok(urls.every((u) => !/RecordType|ProfileLayout|WebLink/.test(u)));
  const only = layoutOrg();
  await loadLanguageAccess(session, ['fr'], { ...TARGETS, layouts: ['SFTL_Widget__c'] });
  assert.ok(!only.calls.includes('read Layout'), 'sections need no layout contents');
});

test('load: record type metadata that cannot be read keeps record types and counts every assigned layout', async () => {
  layoutOrg({ failSoap: /Profile/ });
  const out = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(out.get('fr').unchecked, ['Record type access (profiles): INSUFFICIENT_ACCESS: no']);
  assert.deepEqual(kept(out, 'fr'), ['SFTL_Standard_Widget', 'SFTL_Premium_Widget', 'Widget Layout: Widget Basics', 'SFTL Widget (Test) Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Archive', 'SFTL_Flag']);
});

test('load: layout assignments or contents that cannot be read keep their rows and say so', async () => {
  layoutOrg({ failOn: /FROM ProfileLayout/ });
  const noAssign = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(noAssign.get('fr').unchecked, ['Page layout assignments: insufficient access rights on cross-reference id']);
  assert.deepEqual(kept(noAssign, 'fr'), ['SFTL_Standard_Widget', 'Widget Layout: Widget Basics', 'SFTL Widget (Test) Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Archive', 'SFTL_Flag']);

  layoutOrg({ failSoap: /Layout/ });
  const noContents = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(noContents.get('fr').unchecked, ['Page layout contents: INSUFFICIENT_ACCESS: no']);
  assert.deepEqual(kept(noContents, 'fr'), ['SFTL_Standard_Widget', 'Widget Layout: Widget Basics', 'SFTL_Open_Docs', 'SFTL_Bulk_Tag', 'SFTL_Archive', 'SFTL_Flag']);
});

/** layoutOrg with some replies replaced: { pattern → rows } for queries, or { soap: { type → { name → xml } } }. */
function layoutOrgWith(replies, soap = {}) {
  const r = layoutOrg();
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, opts = {}) => {
    if (opts.method === 'POST') {
      const type = /<s:type>(\w+)<\/s:type>/.exec(opts.body)[1];
      if (soap[type] && /readMetadata/.test(opts.body)) {
        const names = [...opts.body.matchAll(/<s:fullNames>([^<]+)<\/s:fullNames>/g)].map((m) => m[1]);
        return soapReply(names.map((n) => soap[type][n] ?? METADATA[type]?.[n] ?? '').join(''));
      }
      return inner(u, opts);
    }
    const q = decodeURIComponent(u);
    for (const [re, rows] of replies) if (re.test(q)) return (r.urls.push(q), reply(rows));
    return inner(u, opts);
  };
  return r;
}

test('load: a section on a layout of its own table (Close Case) counts for the object it is listed under', async () => {
  const { urls } = layoutOrgWith([
    [/FROM EntityDefinition/, [{ DurableId: 'Case', QualifiedApiName: 'Case' }]],
    [/FROM RecordType /, []],
    [/FROM ProfileLayout/, [
      { ProfileId: IDS.profile, Layout: { Name: 'Case Layout' }, RecordTypeId: null, TableEnumOrId: 'Case' },
      { ProfileId: IDS.profile, Layout: { Name: 'Close Case Layout' }, RecordTypeId: null, TableEnumOrId: 'CaseClose' },
    ]],
  ]);
  const out = await loadLanguageAccess(session, ['fr'], { ...TARGETS, layouts: ['Case'] });
  assert.deepEqual([...out.get('fr').access.layouts.get('Case')].sort(), ['Case Layout', 'Close Case Layout']);
  assert.ok(urls.some((u) => /FROM ProfileLayout .*TableEnumOrId IN \(.*'CaseClose'/.test(u)));
});

test('load: a person account record type in metadata (PersonAccount.X) is the Account record type', async () => {
  layoutOrgWith(
    [[/FROM RecordType /, [{ Id: IDS.standard, SobjectType: 'Account', DeveloperName: 'Consumer' }]]],
    { Profile: { StandardAul: '<records><fullName>StandardAul</fullName><recordTypeVisibilities><recordType>PersonAccount.Consumer</recordType><visible>true</visible></recordTypeVisibilities></records>' } }
  );
  const out = await loadLanguageAccess(session, ['fr'], { ...TARGETS, recordTypes: ['Account'] });
  assert.deepEqual([...out.get('fr').access.recordTypes], ['Account.Consumer']);
});

test('load: a record page that comes back empty leaves only its object unscoped', async () => {
  layoutOrgWith([], { FlexiPage: { SFTL_Widget_Dynamic_Page: '' } });
  const out = await loadLanguageAccess(session, ['fr'], LAYOUT_TARGETS);
  assert.deepEqual(out.get('fr').unchecked, []);
  assert.equal(out.get('fr').scope.recordPageActions.has('SFTL_Widget__c'), false);
  assert.equal(scopeItems([{ ...ROWS[6], language: 'fr' }], out).items[0].scope.why, 'Lightning record pages could not be read');
});
