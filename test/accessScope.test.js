// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineAccess, orgScope, itemScope, scopeItems, loadLanguageAccess, userLanguages } from '../src/accessScope.js';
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

test('custom labels, record types, layout sections, quick actions, buttons and global value sets are kept, not scoped', () => {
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
  });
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
