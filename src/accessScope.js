// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// What the users of a language can see (issues #65, #66): their profiles, permission sets and permission set
// groups, combined, and the record types and page layouts these give them. Read-only: queries, listMetadata and
// readMetadata. The report uses it to hide rows nobody of that language sees.
//
// Checked live on the dev org: a permission set group has a PermissionSet of its own (Type 'Group',
// PermissionSetGroupId set) whose ObjectPermissions, FieldPermissions and PermissionSetTabSetting rows are the
// group's combined permissions with its muting permission set applied. A profile's permissions are in the
// PermissionSet it owns (IsOwnedByProfile), and every one of these reaches the user as a PermissionSetAssignment.
//
// Record types (dev org, checked live): no query reads who has one. A profile's and a permission set's
// recordTypeVisibilities are in their metadata (readMetadata Profile / PermissionSet). A group's own permission set
// cannot be read that way, so a group gives the record types of the permission sets in it (PermissionSetGroupComponent;
// a muting permission set has no record type settings). Page layouts: ProfileLayout (Tooling) assigns one layout per
// profile, object and record type (RecordTypeId null: the master record type, the only one of an object without
// record types). Permission sets assign no layouts.

import { queryAll, soapCall, escapeXml, xmlBlocks, xmlValue } from './sfApi.js';
import { ITEM_TYPE, metadataRecords } from './report.js';
import { layoutName, LAYOUT_OBJECTS } from './orgIndex.js';

const ID = /^[a-zA-Z0-9]{15,18}$/;
const API_NAME = /^[A-Za-z0-9_]+$/;
const LANGUAGE = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;
const IN_CHUNK = 100; // names or ids per IN list: keeps the query URL short
const VISIBLE_TABS = new Set(['DefaultOn', 'DefaultOff', 'Visible', 'Available']);
// Activities have no object permissions; their fields are set on Task and on Event.
const ACTIVITY = { Activity: ['Task', 'Event'] };
const MASTER_RECORD_TYPE = '012000000000000'; // how some orgs name the master record type instead of null
const PROFILE_BATCH = 2; // a profile's metadata holds every permission of the org: few per call
const SET_BATCH = 5;
const LAYOUT_BATCH = 10; // readMetadata reads at most 10 names per call
const PARALLEL = 3;

const quote = (list) => list.map((s) => `'${s}'`).join(',');
const chunks = (list, size = IN_CHUNK) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};
const id15 = (id) => String(id || '').slice(0, 15);
/** `soql(a, b)` for every chunk of `list` (and of `list2`, when given): the rows of all of them. */
async function queryIn(session, soql, list, list2 = null, size = IN_CHUNK, options = {}) {
  const out = [];
  for (const a of chunks(list, size)) {
    for (const b of list2 ? chunks(list2, size) : [null]) out.push(...(await queryAll(session, soql(quote(a), b && quote(b)), options)));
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

// ---------- record types and page layouts: metadata parsing (pure) ----------

/** A Profile or PermissionSet readMetadata record → Set of the record types it makes available ('Object.DeveloperName'). */
export function visibleRecordTypes(xml) {
  const out = new Set();
  for (const b of xmlBlocks(xml, 'recordTypeVisibilities')) {
    const rt = xmlValue(b, 'recordType');
    if (rt && xmlValue(b, 'visible') === 'true') out.add(rt);
  }
  return out;
}

/**
 * A Layout readMetadata record → what it shows: `buttons` (custom detail page buttons and custom links, by API name,
 * as in the Lightning action bar and in Classic) and `actions` (quick actions, 'Object.Name' for an object's own).
 * Both action lists count: Lightning shows the "Mobile and Lightning actions" (platformActionList), or the Classic
 * publisher actions (quickActionList) when the layout does not set them, and Classic users see the publisher.
 */
export function layoutContents(xml) {
  const s = String(xml || '');
  const buttons = new Set(xmlBlocks(s, 'customButtons').map((b) => b.trim()).filter(Boolean));
  for (const l of xmlBlocks(s, 'customLink')) if (l.trim()) buttons.add(l.trim());
  const actions = new Set(xmlBlocks(s, 'quickActionName').map((a) => a.trim()).filter(Boolean));
  for (const b of xmlBlocks(s, 'platformActionListItems')) {
    const name = xmlValue(b, 'actionName');
    const type = xmlValue(b, 'actionType');
    if (!name) continue;
    if (type === 'QuickAction') actions.add(name);
    else if (type === 'CustomButton') buttons.add(name);
  }
  return { buttons, actions };
}

/**
 * A Lightning record page (FlexiPage readMetadata record) → Set of every value in its components' value lists. With
 * Dynamic Actions the highlights panel lists its actions and buttons there ('Object.Action'), so a button or action
 * named in it can show whatever the page layout holds. Other list values only make a row "not scoped", never hidden.
 */
export function recordPageValues(xml) {
  return new Set(xmlBlocks(xml, 'valueListItems').map((b) => xmlValue(b, 'value')).filter(Boolean).map((v) => v.trim()));
}

/**
 * The layouts one user gets: Map object → Set of layout names. `rows`: the ProfileLayout rows of the user's profile
 * ({ object, layout, recordTypeId }); `available`: Set of the record type ids (15 characters) the user has, or null
 * when not known (then every layout assigned to the profile counts); `recordTypesOf`: Map object → Set of its active
 * record type ids. An object without a record type the user has gives the master record type's layout.
 */
export function userLayouts(rows, available, recordTypesOf) {
  const out = new Map();
  const byObject = new Map();
  for (const r of rows || []) {
    if (!byObject.has(r.object)) byObject.set(r.object, []);
    byObject.get(r.object).push(r);
  }
  for (const [object, list] of byObject) {
    const mine = available ? [...(recordTypesOf.get(object) || [])].filter((id) => available.has(id)) : null;
    const isMaster = (id) => !id || id15(id) === MASTER_RECORD_TYPE;
    const pick = !mine ? list : mine.length ? list.filter((r) => !isMaster(r.recordTypeId) && mine.includes(id15(r.recordTypeId))) : list.filter((r) => isMaster(r.recordTypeId));
    out.set(object, new Set(pick.map((r) => r.layout)));
  }
  return out;
}

// ---------- which rows the access decides ----------

const field = (item) => {
  const m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)(?::|$)/.exec(item.name || '');
  return m && m[1] === item.object ? { object: m[1], field: m[2] } : null;
};

const NOT_SCOPED = {
  [ITEM_TYPE.CUSTOM_LABEL]: 'Code and flows decide where a custom label shows',
};

/**
 * Does someone with `access` (combineAccess, plus `recordTypes` and `layouts` from loadLanguageAccess) see `item`
 * (a report row)? `scope`: orgScope, plus `recordTypes`, `layoutContents`, `listButtons` and `recordPageActions` from loadLanguageAccess.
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

  if (item.type === ITEM_TYPE.RECORD_TYPE) {
    if (!scope.recordTypes || !access.recordTypes) return kept('Record type access could not be read');
    if (!scope.recordTypes.has(item.name)) return kept('Inactive record type: records that have it still show its name');
    return result(access.recordTypes.has(item.name));
  }

  if ([ITEM_TYPE.LAYOUT_SECTION, ITEM_TYPE.BUTTON_LINK, ITEM_TYPE.QUICK_ACTION].includes(item.type)) {
    if (item.type === ITEM_TYPE.QUICK_ACTION && (!item.object || item.object === 'Global')) return kept('Global quick action: the global publisher layout decides where it shows');
    if (!access.layouts) return kept('Page layout assignments could not be read');
    if (item.type === ITEM_TYPE.BUTTON_LINK) {
      if (!scope.listButtons) return kept('Button types could not be read');
      if (scope.listButtons.has(item.name)) return kept('List button: it shows on list views and related lists, not on page layouts');
    }
    if (item.type !== ITEM_TYPE.LAYOUT_SECTION) {
      if (!scope.recordPageActions) return kept('Lightning record pages could not be read');
      const onPage = scope.recordPageActions.get(item.object);
      if (!onPage) return kept('Lightning record pages could not be read');
      if (onPage.has(item.name) || onPage.has(item.name.slice(item.object.length + 1))) return kept('A Lightning record page shows it with Dynamic Actions');
    }
    const mine = access.layouts.get(item.object);
    if (!mine) return kept('No page layout assignment found for this object');
    if (item.type === ITEM_TYPE.LAYOUT_SECTION) return item.layout ? result(mine.has(item.layout)) : kept('The layout of this section is not known');
    if (!scope.layoutContents) return kept('Page layout contents could not be read');
    const [part, key] = item.type === ITEM_TYPE.QUICK_ACTION ? ['actions', item.name] : ['buttons', item.name.slice(item.object.length + 1)];
    let unknown = false;
    for (const layout of mine) {
      const c = scope.layoutContents.get(`${item.object}.${layout}`);
      if (!c) unknown = true;
      else if (c[part].has(key)) return result(true);
    }
    return unknown ? kept('Page layout contents could not be read') : result(false);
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

// ---------- reading the org ----------

/** listMetadata of `type`: [{ fullName, id }]. */
async function listMetadata(session, type) {
  const xml = await soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>${type}</s:type></s:queries></s:listMetadata>`);
  return xmlBlocks(xml, 'result').map((b) => ({ fullName: xmlValue(b, 'fullName'), id: xmlValue(b, 'id') })).filter((r) => r.fullName);
}

/** readMetadata of `type` for `names`, `batch` per call, 3 calls at a time: { fullName → record XML }. */
async function readMetadata(session, type, names, batch) {
  const list = chunks(names, batch);
  const out = {};
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const part = list[next++];
      const body = `<s:readMetadata><s:type>${type}</s:type>${part.map((n) => `<s:fullNames>${escapeXml(n)}</s:fullNames>`).join('')}</s:readMetadata>`;
      Object.assign(out, metadataRecords(await soapCall(session, 'metadata', '', body)));
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, worker));
  return out;
}

/** An error as an unchecked part ({ failed: text }); an expired session (401) is thrown. */
const failed = (what) => (e) => {
  if (e?.status === 401) throw e;
  return { failed: `${what}: ${String(e?.message || e).replace(/\.$/, '')}` };
};

/**
 * Record types each user has: Map user id → Set of record type ids (15 characters), from their profile and their
 * own permission sets (directly or in a group). Only the org's own permission sets: Salesforce's and managed
 * packages' sets cannot give the org's own record types. `users`: [{ id, profileId, sets: [{ name, namespace, type,
 * groupId }] }]; `activeIds`: Map 'Object.DeveloperName' → id of the active record types that matter.
 * Returns the Map, or { failed } when something could not be read.
 */
async function loadUserRecordTypes(session, users, activeIds, say) {
  const own = (s) => !s.namespace && s.name && (s.type === 'Regular' || s.type === 'Session');
  const groupIds = [...new Set(users.flatMap((u) => u.sets.map((s) => s.groupId)).filter((id) => ID.test(id || '')))];
  say('Reading record types of their profiles and permission sets…');
  const components = groupIds.length
    ? await queryIn(session, (ids) => `SELECT PermissionSetGroupId, PermissionSet.Name, PermissionSet.NamespacePrefix, PermissionSet.Type FROM PermissionSetGroupComponent WHERE PermissionSetGroupId IN (${ids})`, groupIds).catch(failed('Record type access (permission set groups)'))
    : [];
  if (components.failed) return components;
  const inGroup = new Map();
  for (const c of components) {
    const ps = c.PermissionSet; // null: the group's muting permission set
    if (!ps) continue;
    if (!inGroup.has(c.PermissionSetGroupId)) inGroup.set(c.PermissionSetGroupId, []);
    inGroup.get(c.PermissionSetGroupId).push({ name: ps.Name, namespace: ps.NamespacePrefix, type: ps.Type });
  }
  const setsOf = new Map(users.map((u) => [u.id, [...new Set(u.sets.flatMap((s) => (s.groupId ? inGroup.get(s.groupId) || [] : [s])).filter(own).map((s) => s.name))]]));
  const setNames = [...new Set([...setsOf.values()].flat())];
  const profileIds = new Set(users.map((u) => u.profileId).filter(Boolean));
  const profiles = await listMetadata(session, 'Profile').catch(failed('Record type access (profiles)'));
  if (profiles.failed) return profiles;
  const profileName = new Map(profiles.filter((p) => profileIds.has(p.id)).map((p) => [p.id, p.fullName]));
  const missing = [...profileIds].filter((id) => !profileName.has(id));
  if (missing.length) return { failed: `Record type access (profiles): ${missing.length} ${missing.length === 1 ? 'profile' : 'profiles'} not listed by the Metadata API` };
  const [profileXml, setXml] = await Promise.all([
    readMetadata(session, 'Profile', [...profileName.values()], PROFILE_BATCH).catch(failed('Record type access (profiles)')),
    setNames.length ? readMetadata(session, 'PermissionSet', setNames, SET_BATCH).catch(failed('Record type access (permission sets)')) : {},
  ]);
  for (const r of [profileXml, setXml]) if (r.failed) return r;
  const unread = [...[...profileName.values()].filter((n) => !profileXml[n]), ...setNames.filter((n) => !setXml[n])];
  if (unread.length) return { failed: `Record type access: not read for ${unread.join(', ')}` };
  // Metadata names a person account record type 'PersonAccount.X'; the RecordType row has SobjectType Account.
  const idsOf = (xml) => [...visibleRecordTypes(xml)].map((n) => activeIds.get(n) || activeIds.get(n.replace(/^PersonAccount\./, 'Account.'))).filter(Boolean);
  return new Map(users.map((u) => [u.id, new Set([...idsOf(profileXml[profileName.get(u.profileId)]), ...setsOf.get(u.id).flatMap((n) => idsOf(setXml[n]))])]));
}

/**
 * Record types and page layouts of each language's users (issue #66). `users`: [{ id, profileId, sets, languages }];
 * `rtObjects`: objects whose record types matter; `layoutObjects`: objects whose layouts matter; `contentObjects`:
 * objects whose layouts' buttons and actions matter. Returns { scope: { recordTypes, layoutContents, listButtons, recordPageActions },
 * byLanguage: Map code → { recordTypes, layouts }, problems: [what could not be read] }; null values: not read.
 */
async function loadLayoutAccess(session, users, { rtObjects, layoutObjects, contentObjects, say }) {
  const problems = [];
  const scope = { recordTypes: null, layoutContents: null, listButtons: null, recordPageActions: null };
  const objects = [...new Set([...rtObjects, ...layoutObjects])];
  const rtRows = objects.length
    ? await queryIn(session, (names) => `SELECT Id, SobjectType, DeveloperName FROM RecordType WHERE IsActive = true AND SobjectType IN (${names})`, objects).catch(failed('Record types'))
    : [];
  let userRts = null; // Map user id → Set of record type ids; null: not known
  const recordTypesOf = new Map(); // object → Set of active record type ids
  if (rtRows.failed) problems.push(rtRows.failed);
  else {
    const activeIds = new Map(rtRows.map((r) => [`${r.SobjectType}.${r.DeveloperName}`, id15(r.Id)]));
    for (const r of rtRows) {
      if (!recordTypesOf.has(r.SobjectType)) recordTypesOf.set(r.SobjectType, new Set());
      recordTypesOf.get(r.SobjectType).add(id15(r.Id));
    }
    scope.recordTypes = new Set(activeIds.keys());
    // No active record type on these objects: nobody has one, and every layout is the master record type's.
    const read = activeIds.size ? await loadUserRecordTypes(session, users, activeIds, say) : new Map(users.map((u) => [u.id, new Set()]));
    if (read.failed) problems.push(read.failed);
    else userRts = read;
  }

  // Page layouts: ProfileLayout of the users' profiles, for the report's objects.
  let profileLayouts = null; // Map profile id → [{ object, layout, recordTypeId }]
  // A custom object's layouts and record pages name it by its id (TableEnumOrId, EntityDefinitionId), a standard
  // object's by its name.
  const entities = layoutObjects.length
    ? await queryIn(session, (names) => `SELECT DurableId, QualifiedApiName FROM EntityDefinition WHERE QualifiedApiName IN (${names})`, layoutObjects, null, 50, { tooling: true }).catch(failed('Page layout assignments'))
    : [];
  // Some layouts belong to a table of their own that Translation Workbench lists under the object (CaseClose under
  // Case, see orgIndex.js LAYOUT_OBJECTS); person account layouts are assigned under PersonAccount.
  const aliases = Object.entries({ ...LAYOUT_OBJECTS, PersonAccount: 'Account' }).map(([table, object]) => ({ DurableId: table, QualifiedApiName: object }));
  const known = entities.failed ? [] : [...entities, ...aliases.filter((a) => entities.some((e) => e.QualifiedApiName === a.QualifiedApiName))];
  const objectOf = new Map(known.flatMap((e) => [[e.DurableId, e.QualifiedApiName], [id15(e.DurableId), e.QualifiedApiName]]));
  const tablesOf = (list) => [...new Set(known.filter((e) => list.includes(e.QualifiedApiName)).map((e) => e.DurableId).filter((d) => API_NAME.test(d || '')))];
  if (layoutObjects.length) {
    say('Reading page layout assignments…');
    const profileIds = [...new Set(users.map((u) => u.profileId).filter((id) => ID.test(id || '')))];
    const read = entities.failed ? entities : await (async () => {
      const tables = tablesOf(layoutObjects);
      if (!tables.length || !profileIds.length) return new Map();
      const rows = await queryIn(session, (ids, names) => `SELECT ProfileId, Layout.Name, RecordTypeId, TableEnumOrId FROM ProfileLayout WHERE ProfileId IN (${ids}) AND TableEnumOrId IN (${names})`, profileIds, tables, IN_CHUNK, { tooling: true });
      const m = new Map();
      for (const r of rows) {
        const object = objectOf.get(r.TableEnumOrId) || objectOf.get(id15(r.TableEnumOrId));
        if (!object || !r.Layout?.Name) continue;
        if (!m.has(r.ProfileId)) m.set(r.ProfileId, []);
        m.get(r.ProfileId).push({ object, layout: r.Layout.Name, recordTypeId: r.RecordTypeId });
      }
      return m;
    })().catch(failed('Page layout assignments'));
    if (read.failed) problems.push(read.failed);
    else profileLayouts = read;
  }

  const byLanguage = new Map();
  const langs = [...new Set(users.flatMap((u) => u.languages))];
  for (const c of langs) {
    const mine = users.filter((u) => u.languages.includes(c));
    const recordTypes = userRts && scope.recordTypes ? new Set() : null;
    if (recordTypes) {
      const nameOf = new Map(rtRows.map((r) => [id15(r.Id), `${r.SobjectType}.${r.DeveloperName}`]));
      for (const u of mine) for (const id of userRts.get(u.id) || []) recordTypes.add(nameOf.get(id));
    }
    let layouts = null;
    if (profileLayouts) {
      layouts = new Map();
      for (const u of mine) {
        for (const [object, names] of userLayouts(profileLayouts.get(u.profileId), userRts ? userRts.get(u.id) : null, recordTypesOf)) {
          if (!layouts.has(object)) layouts.set(object, new Set());
          for (const n of names) layouts.get(object).add(n);
        }
      }
    }
    byLanguage.set(c, { recordTypes, layouts });
  }

  // What the layouts the users get show: only the layouts of objects with buttons or actions in the report.
  if (contentObjects.length && profileLayouts) {
    const wanted = new Set();
    for (const { layouts } of byLanguage.values()) for (const o of contentObjects) for (const n of layouts?.get(o) || []) wanted.add(`${o}.${n}`);
    say('Reading the buttons and actions of their page layouts…');
    const [contents, listButtons, pageValues] = await Promise.all([
      (async () => {
        const out = new Map();
        if (!wanted.size) return out;
        const full = (await listMetadata(session, 'Layout')).filter((l) => {
          const n = layoutName(l.fullName);
          return n && wanted.has(`${n.object}.${n.layout}`);
        });
        const xml = await readMetadata(session, 'Layout', full.map((l) => l.fullName), LAYOUT_BATCH);
        for (const l of full) {
          const n = layoutName(l.fullName);
          // A managed package's layout comes back empty: its contents stay unknown.
          if (xml[l.fullName]) out.set(`${n.object}.${n.layout}`, layoutContents(xml[l.fullName]));
        }
        return out;
      })().catch(failed('Page layout contents')),
      queryIn(session, (names) => `SELECT Name, PageOrSobjectType FROM WebLink WHERE DisplayType = 'M' AND PageOrSobjectType IN (${names})`, contentObjects)
        .then((r) => new Set(r.map((b) => `${b.PageOrSobjectType}.${b.Name}`)))
        .catch(failed('Button types')),
      // Dynamic Actions: a Lightning record page lists its own actions and buttons, whatever the layout holds.
      (async () => {
        const out = new Map(contentObjects.map((o) => [o, new Set()]));
        const tables = tablesOf(contentObjects);
        if (!tables.length) return out;
        // A managed package's record page cannot list the org's own actions and buttons.
        const pages = await queryIn(session, (ids) => `SELECT DeveloperName, EntityDefinitionId FROM FlexiPage WHERE Type = 'RecordPage' AND NamespacePrefix = null AND EntityDefinitionId IN (${ids})`, tables, null, IN_CHUNK, { tooling: true });
        const xml = pages.length ? await readMetadata(session, 'FlexiPage', pages.map((p) => p.DeveloperName), LAYOUT_BATCH) : {};
        for (const p of pages) {
          const object = objectOf.get(p.EntityDefinitionId) || objectOf.get(id15(p.EntityDefinitionId));
          if (!out.has(object)) continue;
          // A page that came back empty: that object's buttons and actions stay unknown (not scoped).
          if (!xml[p.DeveloperName]) out.delete(object);
          else for (const v of recordPageValues(xml[p.DeveloperName])) out.get(object).add(v);
        }
        return out;
      })().catch(failed('Lightning record pages')),
    ]);
    if (contents.failed) problems.push(contents.failed);
    else scope.layoutContents = contents;
    if (listButtons.failed) problems.push(listButtons.failed);
    else scope.listButtons = listButtons;
    if (pageValues.failed) problems.push(pageValues.failed);
    else scope.recordPageActions = pageValues;
  }
  return { scope, byLanguage, problems };
}

/**
 * Combined access of the active users of each language in `codes` (their LanguageLocaleKey, or a regional variant of it). `objects`: the object
 * names whose permissions and fields matter (the report's objects); `tabs`: the tab names that matter (a custom
 * object's tab has the object's name); `recordTypes`: objects whose record types matter; `layouts`: objects whose
 * layout sections matter; `layoutContents`: objects whose buttons and quick actions matter. Nothing else is read.
 * Returns Map code → { users: count, access: combineAccess (+ recordTypes, layouts) | null, scope: orgScope (+
 * recordTypes, layoutContents, listButtons, recordPageActions), unchecked: [what could not be read] }; access is null when it could
 * not be read at all. Never throws for a missing permission or an API error: what failed is in `unchecked` (a 401 is thrown).
 */
export async function loadLanguageAccess(session, codes, { objects = [], tabs = [], recordTypes = [], layouts = [], layoutContents: contentObjects = [], onProgress } = {}) {
  const say = (t) => onProgress?.(t);
  const langs = [...new Set(codes || [])].filter((c) => LANGUAGE.test(c));
  const names = (list) => [...new Set(list || [])].filter((o) => API_NAME.test(o));
  const objectNames = names((objects || []).flatMap((o) => ACTIVITY[o] || [o]));
  const tabNames = names(tabs);
  const [rtObjects, layoutObjects] = [names(recordTypes), names([...(layouts || []), ...(contentObjects || [])])];
  const contentNames = names(contentObjects);
  const out = new Map(langs.map((c) => [c, { users: 0, access: null, scope: null, unchecked: [] }]));
  if (!langs.length) return out;
  const allUnchecked = (what) => {
    for (const v of out.values()) v.unchecked.push(what);
    return out;
  };

  say('Reading the users of each language…');
  const variants = langs.filter((c) => !c.includes('_')).map((c) => ` OR LanguageLocaleKey LIKE '${c}\\_%'`).join('');
  const users = await queryAll(session, `SELECT Id, LanguageLocaleKey, ProfileId FROM User WHERE IsActive = true AND (LanguageLocaleKey IN (${quote(langs)})${variants})`).catch(failed('Users'));
  if (users.failed) return allUnchecked(users.failed);
  const langOf = new Map(users.map((u) => [u.Id, userLanguages(u.LanguageLocaleKey, langs)]));
  for (const codesOfUser of langOf.values()) for (const c of codesOfUser) out.get(c).users++;
  const userIds = users.map((u) => u.Id).filter((id) => ID.test(id));
  if (!userIds.length) return out;

  say('Reading their profiles, permission sets and permission set groups…');
  const assignments = await queryIn(
    session,
    (ids) =>
      `SELECT AssigneeId, PermissionSetId, PermissionSet.Name, PermissionSet.NamespacePrefix, PermissionSet.Type, PermissionSetGroupId, PermissionSetGroup.DeveloperName, PermissionSetGroup.Status FROM PermissionSetAssignment WHERE AssigneeId IN (${ids})`,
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

  // Record types and page layouts, per user (a layout comes with the user's profile and record types together).
  let layoutAccess = null;
  if (rtObjects.length || layoutObjects.length) {
    const scopedLangs = langs.filter((c) => out.get(c).users && !blocked.has(c));
    const layoutUsers = users
      .filter((u) => ID.test(u.Id) && (langOf.get(u.Id) || []).some((c) => scopedLangs.includes(c)))
      .map((u) => ({
        id: u.Id,
        profileId: u.ProfileId,
        languages: (langOf.get(u.Id) || []).filter((c) => scopedLangs.includes(c)),
        sets: assignments
          .filter((a) => a.AssigneeId === u.Id)
          .map((a) => ({ name: a.PermissionSet?.Name, namespace: a.PermissionSet?.NamespacePrefix || null, type: a.PermissionSet?.Type, groupId: a.PermissionSetGroupId || null })),
      }));
    if (layoutUsers.length) {
      layoutAccess = await loadLayoutAccess(session, layoutUsers, { rtObjects, layoutObjects, contentObjects: contentNames, say });
      Object.assign(scope, layoutAccess.scope);
      problems.push(...layoutAccess.problems);
    }
  }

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
    const extra = layoutAccess?.byLanguage.get(c);
    entry.access.recordTypes = extra?.recordTypes ?? null;
    entry.access.layouts = extra?.layouts ?? null;
    entry.scope = scope;
  }
  return out;
}
