// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// What the users of a language can see (issue #65): their profiles, permission sets and permission set groups,
// combined. Read-only: queries only. The report uses it to hide rows nobody of that language sees; other scopes
// (record types, layout sections, buttons, quick actions) can reuse loadLanguageAccess and add rules to itemScope.
//
// Checked live on the dev org: a permission set group has a PermissionSet of its own (Type 'Group',
// PermissionSetGroupId set) whose ObjectPermissions, FieldPermissions and PermissionSetTabSetting rows are the
// group's combined permissions with its muting permission set applied. A profile's permissions are in the
// PermissionSet it owns (IsOwnedByProfile), and every one of these reaches the user as a PermissionSetAssignment.

import { queryAll } from './sfApi.js';
import { ITEM_TYPE } from './report.js';

const ID = /^[a-zA-Z0-9]{15,18}$/;
const API_NAME = /^[A-Za-z0-9_]+$/;
const LANGUAGE = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;
const IN_CHUNK = 100; // names or ids per IN list: keeps the query URL short
const VISIBLE_TABS = new Set(['DefaultOn', 'DefaultOff', 'Visible', 'Available']);
// Activities have no object permissions; their fields are set on Task and on Event.
const ACTIVITY = { Activity: ['Task', 'Event'] };

export const PART = { OBJECTS: 'objects', FIELDS: 'fields', TABS: 'tabs' };

const quote = (list) => list.map((s) => `'${s}'`).join(',');
const chunks = (list, size = IN_CHUNK) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};
/** `soql(a, b)` for every chunk of `list` (and of `list2`, when given): the rows of all of them. */
async function queryIn(session, soql, list, list2 = null, size = IN_CHUNK) {
  const out = [];
  for (const a of chunks(list, size)) {
    for (const b of list2 ? chunks(list2, size) : [null]) out.push(...(await queryAll(session, soql(quote(a), b && quote(b)))));
  }
  return out;
}

/**
 * Combined access of a set of permission sets (profile-owned, regular and group ones).
 * `objects`: ObjectPermissions rows { SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsViewAllFields };
 * `fields`: FieldPermissions rows { Field: 'Object.Field', PermissionsRead }; `tabs`: PermissionSetTabSetting rows { Name, Visibility }.
 * A part that could not be read is null. Returns { objects: Map name → { read, create, edit, viewAllFields }, fields: Set, tabs: Set }.
 */
export function combineAccess({ objects = [], fields = [], tabs = [] } = {}) {
  const obj = objects == null ? null : new Map();
  for (const r of objects || []) {
    if (!r?.SobjectType) continue;
    const o = obj.get(r.SobjectType) || { read: false, create: false, edit: false, viewAllFields: false };
    o.read ||= !!r.PermissionsRead;
    o.create ||= !!r.PermissionsCreate;
    o.edit ||= !!r.PermissionsEdit;
    o.viewAllFields ||= !!r.PermissionsViewAllFields;
    obj.set(r.SobjectType, o);
  }
  return {
    objects: obj,
    fields: fields == null ? null : new Set(fields.filter((r) => r?.Field && r.PermissionsRead).map((r) => r.Field)),
    tabs: tabs == null ? null : new Set(tabs.filter((r) => r?.Name && VISIBLE_TABS.has(r.Visibility)).map((r) => r.Name)),
  };
}

/**
 * What the org puts under permissions at all: objects with object permissions, fields with field-level security,
 * tabs with a visibility setting. Anything else everybody sees (Account.Name, an Activity), so it is never hidden.
 * Each is a Set, or null when it could not be read (then nothing of that kind is hidden).
 */
export function orgScope({ objects = [], fields = [], tabs = [] } = {}) {
  return {
    objects: objects == null ? null : new Set(objects),
    fields: fields == null ? null : new Set(fields),
    tabs: tabs == null ? null : new Set(tabs),
  };
}

const field = (item) => {
  const m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)(?::|$)/.exec(item.name || '');
  return m && m[1] === item.object ? { object: m[1], field: m[2] } : null;
};

const NOT_SCOPED = {
  [ITEM_TYPE.CUSTOM_LABEL]: 'Code and flows decide where a custom label shows',
  [ITEM_TYPE.RECORD_TYPE]: 'Record types are not scoped yet',
  [ITEM_TYPE.LAYOUT_SECTION]: 'Layout sections are not scoped yet',
  [ITEM_TYPE.QUICK_ACTION]: 'Quick actions are not scoped yet',
  [ITEM_TYPE.BUTTON_LINK]: 'Buttons and links are not scoped yet',
};

/**
 * Does someone with `access` (combineAccess) see `item` (a report row)? `scope`: orgScope.
 * Returns { keep, scoped, why }: scoped false means the rules do not decide this row (it is kept, with `why`);
 * keep false means none of the access shows it.
 */
export function itemScope(item, access, scope) {
  const kept = (why) => ({ keep: true, scoped: false, why });
  if (NOT_SCOPED[item.type]) return kept(NOT_SCOPED[item.type]);
  const objectOf = (name) => {
    if (!scope.objects || !access.objects) return { unknown: true };
    if (!scope.objects.has(name)) return { free: true };
    return access.objects.get(name) || { read: false, create: false, edit: false, viewAllFields: false };
  };
  const result = (keep) => ({ keep, scoped: true, why: null });

  if (item.type === ITEM_TYPE.TAB) {
    const tabName = item.object || item.name;
    if (!scope.tabs || !access.tabs) return kept('Tab visibility could not be read');
    const visible = !scope.tabs.has(tabName) || access.tabs.has(tabName);
    if (!item.object) return scope.tabs.has(tabName) ? result(visible) : kept('No user setting decides this tab');
    const o = objectOf(item.object);
    if (o.unknown) return kept('Object permissions could not be read');
    if (o.free && !scope.tabs.has(tabName)) return kept('No permission decides this tab');
    return result((o.free || o.read) && visible);
  }

  if (item.type === ITEM_TYPE.VALIDATION_MESSAGE) {
    const o = objectOf(item.object);
    if (o.unknown) return kept('Object permissions could not be read');
    if (o.free) return kept('No object permission decides this object');
    // A rule runs when a record is saved: a new one (Create) or a changed one (Edit).
    return result(o.create || o.edit);
  }

  if ([ITEM_TYPE.FIELD_LABEL, ITEM_TYPE.HELP_TEXT, ITEM_TYPE.PICKLIST_VALUE, ITEM_TYPE.RELATED_LIST_LABEL].includes(item.type)) {
    const f = field(item);
    if (!f) return kept('Global value set values: the fields that use them are not checked');
    const objects = ACTIVITY[f.object] || [f.object];
    if (!scope.fields || !access.fields) return kept('Field permissions could not be read');
    let decided = false;
    for (const name of objects) {
      const o = objectOf(name);
      if (o.unknown) return kept('Object permissions could not be read');
      const fieldScoped = scope.fields.has(`${name}.${f.field}`);
      if (o.free && !fieldScoped) continue;
      decided = true;
      if ((o.free || o.read) && (!fieldScoped || o.viewAllFields || access.fields.has(`${name}.${f.field}`))) return result(true);
    }
    return decided ? result(false) : kept('No permission decides this field');
  }

  return kept('Not scoped');
}

/**
 * Rows of `items` the users of their language can see. `byLanguage`: Map code → loadLanguageAccess entry
 * ({ users, access, scope, unchecked }). A language with no users, or whose access could not be read, keeps every
 * row (their `scope` is null); a part that could not be read (null in access or scope) keeps the rows it decides. Returns { items: kept rows, each with `scope` ({ scoped, why }), hidden: Map code → count }.
 */
export function scopeItems(items, byLanguage) {
  const hidden = new Map();
  const out = [];
  for (const i of items || []) {
    const lang = byLanguage?.get(i.language);
    if (!lang || !lang.users || !lang.access) {
      out.push({ ...i, scope: null }); // the language is not scoped: every row stays, unmarked
      continue;
    }
    const s = itemScope(i, lang.access, lang.scope);
    if (s.keep) out.push({ ...i, scope: { scoped: s.scoped, why: s.why } });
    else hidden.set(i.language, (hidden.get(i.language) || 0) + 1);
  }
  return { items: out, hidden };
}

/** The report languages a user with LanguageLocaleKey `key` reads: the key itself and, for a regional variant
 * (es_MX), the base language (es), which Salesforce shows where the variant has no translation. */
export function userLanguages(key, codes) {
  const base = String(key || '').split('_')[0];
  return [...new Set([key, base])].filter((c) => codes.includes(c));
}

/**
 * Combined access of the active users of each language in `codes` (their LanguageLocaleKey, or a regional variant of it). `objects`: the object
 * names whose permissions and fields matter (the report's objects); `tabs`: the tab names that matter (a custom
 * object's tab has the object's name). Nothing else is read.
 * Returns Map code → { users: count, access: combineAccess | null, scope: orgScope, unchecked: [what could not be
 * read] }; access is null when it could not be read at all. Never throws for a missing permission or an API error: what failed is in `unchecked` (a 401 is thrown).
 */
export async function loadLanguageAccess(session, codes, { objects = [], tabs = [], onProgress } = {}) {
  const say = (t) => onProgress?.(t);
  const langs = [...new Set(codes || [])].filter((c) => LANGUAGE.test(c));
  const objectNames = [...new Set((objects || []).flatMap((o) => ACTIVITY[o] || [o]))].filter((o) => API_NAME.test(o));
  const tabNames = [...new Set(tabs || [])].filter((t) => API_NAME.test(t));
  const out = new Map(langs.map((c) => [c, { users: 0, access: null, scope: null, unchecked: [] }]));
  if (!langs.length) return out;
  const failed = (what) => (e) => {
    if (e?.status === 401) throw e;
    return { failed: `${what}: ${String(e?.message || e).replace(/\.$/, '')}` };
  };
  const allUnchecked = (what) => {
    for (const v of out.values()) v.unchecked.push(what);
    return out;
  };

  say('Reading the users of each language…');
  const variants = langs.filter((c) => !c.includes('_')).map((c) => ` OR LanguageLocaleKey LIKE '${c}\\_%'`).join('');
  const users = await queryAll(session, `SELECT Id, LanguageLocaleKey FROM User WHERE IsActive = true AND (LanguageLocaleKey IN (${quote(langs)})${variants})`).catch(failed('Users'));
  if (users.failed) return allUnchecked(users.failed);
  const langOf = new Map(users.map((u) => [u.Id, userLanguages(u.LanguageLocaleKey, langs)]));
  for (const codesOfUser of langOf.values()) for (const c of codesOfUser) out.get(c).users++;
  const userIds = users.map((u) => u.Id).filter((id) => ID.test(id));
  if (!userIds.length) return out;

  say('Reading their profiles, permission sets and permission set groups…');
  const assignments = await queryIn(
    session,
    (ids) => `SELECT AssigneeId, PermissionSetId, PermissionSetGroupId, PermissionSetGroup.DeveloperName, PermissionSetGroup.Status FROM PermissionSetAssignment WHERE AssigneeId IN (${ids})`,
    userIds
  ).catch(failed('Permission set assignments'));
  if (assignments.failed) return allUnchecked(assignments.failed);
  const setsOf = new Map(langs.map((c) => [c, new Set()]));
  const blocked = new Set(); // languages with a group being recalculated: their access is not read
  for (const a of assignments) {
    if (!ID.test(a.PermissionSetId || '')) continue;
    for (const c of langOf.get(a.AssigneeId) || []) {
      setsOf.get(c).add(a.PermissionSetId);
      // A group whose permissions are being recalculated (Outdated, Updating, Failed) has no reliable combined set.
      const st = a.PermissionSetGroupId && a.PermissionSetGroup?.Status;
      if (st && st !== 'Updated') {
        const what = `Permission set group ${a.PermissionSetGroup.DeveloperName || a.PermissionSetGroupId} (status ${st}: Salesforce is recalculating it)`;
        if (!out.get(c).unchecked.includes(what)) out.get(c).unchecked.push(what);
        blocked.add(c);
      }
    }
  }
  const setIds = [...new Set([...setsOf.values()].flatMap((s) => [...s]))];

  say('Reading object, field and tab permissions…');
  const [objRows, fieldRows, tabRows, scopedObjects, scopedFields, scopedTabs] = await Promise.all([
    objectNames.length
      ? queryIn(session, (ids, names) => `SELECT ParentId, SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsViewAllFields FROM ObjectPermissions WHERE ParentId IN (${ids}) AND SobjectType IN (${names})`, setIds, objectNames).catch(failed('Object permissions'))
      : [],
    objectNames.length
      ? queryIn(session, (ids, names) => `SELECT ParentId, Field FROM FieldPermissions WHERE PermissionsRead = true AND ParentId IN (${ids}) AND SobjectType IN (${names})`, setIds, objectNames).catch(failed('Field permissions'))
      : [],
    tabNames.length
      ? queryIn(session, (ids, names) => `SELECT ParentId, Name, Visibility FROM PermissionSetTabSetting WHERE ParentId IN (${ids}) AND Name IN (${names})`, setIds, tabNames).catch(failed('Tab visibility'))
      : [],
    objectNames.length
      ? queryIn(session, (names) => `SELECT SobjectType FROM ObjectPermissions WHERE SobjectType IN (${names}) GROUP BY SobjectType`, objectNames).then((r) => r.map((x) => x.SobjectType)).catch(failed('Object permissions'))
      : [],
    objectNames.length
      ? queryIn(
          session,
          (names) => `SELECT EntityDefinition.QualifiedApiName, QualifiedApiName FROM EntityParticle WHERE IsPermissionable = true AND EntityDefinition.QualifiedApiName IN (${names})`,
          objectNames,
          null,
          20 // EntityParticle is slow to read: few objects per query
        )
          .then((r) => r.map((x) => `${x.EntityDefinition?.QualifiedApiName}.${x.QualifiedApiName}`))
          .catch(failed('Field-level security of the fields'))
      : [],
    tabNames.length
      ? queryIn(session, (names) => `SELECT Name FROM PermissionSetTabSetting WHERE Name IN (${names}) GROUP BY Name`, tabNames).then((r) => r.map((x) => x.Name)).catch(failed('Tab visibility'))
      : [],
  ]);
  const ok = (r) => (r?.failed ? null : r);
  const scope = orgScope({ objects: ok(scopedObjects), fields: ok(scopedFields), tabs: ok(scopedTabs) });
  const problems = [objRows, fieldRows, tabRows, scopedObjects, scopedFields, scopedTabs].filter((r) => r?.failed).map((r) => r.failed);
  const byParent = (rows) => {
    const m = new Map();
    for (const r of ok(rows) || []) {
      if (!m.has(r.ParentId)) m.set(r.ParentId, []);
      m.get(r.ParentId).push(r);
    }
    return m;
  };
  const [objBy, fieldBy, tabBy] = [byParent(objRows), byParent(fieldRows), byParent(tabRows)];
  for (const [c, sets] of setsOf) {
    const entry = out.get(c);
    if (!entry.users || blocked.has(c)) continue;
    for (const p of problems) if (!entry.unchecked.includes(p)) entry.unchecked.push(p);
    const pick = (rows, by) => (ok(rows) ? [...sets].flatMap((id) => by.get(id) || []) : null);
    entry.access = combineAccess({
      objects: pick(objRows, objBy),
      fields: ok(fieldRows) ? pick(fieldRows, fieldBy).map((r) => ({ ...r, PermissionsRead: true })) : null,
      tabs: pick(tabRows, tabBy),
    });
    entry.scope = scope;
  }
  return out;
}
