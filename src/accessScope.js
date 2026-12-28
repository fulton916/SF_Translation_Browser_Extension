// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// What the users of a language can see (issues #65, #66): their profiles, permission sets and permission set
// groups, combined, and the page layouts their profiles give them. Read-only: queries, listMetadata and readMetadata.
// The report uses it to hide rows nobody of that language sees.
//
// Checked live on the dev org: a permission set group has a PermissionSet of its own (Type 'Group',
// PermissionSetGroupId set) whose ObjectPermissions, FieldPermissions and PermissionSetTabSetting rows are the
// group's combined permissions with its muting permission set applied. A profile's permissions are in the
// PermissionSet it owns (IsOwnedByProfile), and every one of these reaches the user as a PermissionSetAssignment.
//
// Page layouts: ProfileLayout (Tooling) assigns one layout per profile, object and record type (RecordTypeId null:
// the master record type). The record type of the record a user opens picks the layout, and a user reads records of
// record types they cannot create with, so every layout the profile assigns for the object counts. For the same
// reason a record type's name shows to everyone who can read the object. Permission sets assign no layouts.

import { loadOwnNamespace, queryAll, soapCall, escapeXml, xmlBlocks, xmlValue, dropBlocks } from './sfApi.js';
import { plainReadError } from './readErrors.js';
import { ownRows, ownWhere, plainName, qualify, qualifyFullName } from './ownNamespace.js';
import { ITEM_TYPE, metadataRecords } from './report.js';
import { layoutName, LAYOUT_OBJECTS } from './orgIndex.js';

const ID = /^[a-zA-Z0-9]{15,18}$/;
const API_NAME = /^[A-Za-z0-9_]+$/;
const LANGUAGE = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;
const IN_CHUNK = 100; // names or ids per IN list: keeps the query URL short
const VISIBLE_TABS = new Set(['DefaultOn', 'DefaultOff', 'Visible', 'Available']);
// Activities have no object permissions; their fields are set on Task and on Event.
const ACTIVITY = { Activity: ['Task', 'Event'] };
const LAYOUT_BATCH = 10; // readMetadata reads at most 10 names per call
const PARALLEL = 5; // queries and readMetadata calls of all the access reads together (issue #144)

const quote = (list) => list.map((s) => `'${s}'`).join(',');
const chunks = (list, size = IN_CHUNK) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};
const id15 = (id) => String(id || '').slice(0, 15);
// Layout tables listed under another object: orgIndex.js LAYOUT_OBJECTS, and person account layouts under Account.
const TABLE_OBJECTS = { ...LAYOUT_OBJECTS, PersonAccount: 'Account' };
/** A Layout fullName → { object, layout }, with the tables above under their object, and an own layout without the org's namespace. */
const layoutKey = (fullName, own) => {
  const n = layoutName(fullName);
  return n && { object: TABLE_OBJECTS[n.object] || n.object, layout: plainName(n.layout, own) };
};
/**
 * Runs `work()` when fewer than `max` others run. One limit for all the access reads: Salesforce keeps about 10 query
 * cursors open per user (a later page of an older one then fails), and limits the long calls running at once.
 */
function limiter(max) {
  let free = max;
  const waiting = [];
  return async (work) => {
    if (free) free--;
    else await new Promise((start) => waiting.push(start));
    try {
      return await work();
    } finally {
      const start = waiting.shift();
      if (start) start();
      else free++;
    }
  };
}
const limited = limiter(PARALLEL);
/** `run(item)` for every item, as the limit allows: the results in the order of `list`. After a failure no more start. */
async function inPool(list, run) {
  const out = new Array(list.length);
  let next = 0;
  const one = async () => {
    if (next >= list.length) return;
    const i = next++;
    try {
      out[i] = await run(list[i]);
    } catch (e) {
      next = list.length;
      throw e;
    }
  };
  const worker = async () => {
    while (next < list.length) await limited(one);
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length) }, worker));
  return out;
}
/** `soql(a, b)` for every chunk of `list` (and of `list2`, when given): the rows of all of them. */
async function queryIn(session, soql, list, list2 = null, size = IN_CHUNK, options = {}) {
  const pairs = chunks(list, size).flatMap((a) => (list2 ? chunks(list2, size) : [null]).map((b) => [a, b]));
  return (await inPool(pairs, ([a, b]) => queryAll(session, soql(quote(a), b && quote(b)), options))).flat();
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

/**
 * A Layout readMetadata record → what it shows: `buttons` (custom detail page buttons and custom links, by API name,
 * as in the Lightning action bar and in Classic) and `actions` (quick actions, 'Object.Name' for an object's own).
 * Both action lists count: Lightning shows the "Mobile and Lightning actions" (platformActionList), or the Classic
 * publisher actions (quickActionList) when the layout does not set them, and Classic users see the publisher.
 */
export function layoutContents(xml) {
  const s = String(xml || '');
  // A related list's customButtons are the child object's list buttons, not this object's.
  const buttons = new Set(xmlBlocks(dropBlocks(s, ['relatedLists']), 'customButtons').map((b) => b.trim()).filter(Boolean));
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

/** The layouts a profile assigns: Map object → Set of layout names. `rows`: its ProfileLayout rows ({ object, layout }). */
export function profileLayoutSets(rows) {
  const out = new Map();
  for (const r of rows || []) {
    if (!out.has(r.object)) out.set(r.object, new Set());
    out.get(r.object).add(r.layout);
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
  // A field set's label shows only where custom code puts it (a Visualforce page, a component), issue #18.
  // App visibility on profiles and permission sets decides who sees an app's name (issue #4): not read here.
  [ITEM_TYPE.APP]: 'App visibility on profiles and permission sets decides who sees an app name',
  // Home page layouts and their profile assignments decide who sees a Classic home page custom link (issue #23).
  [ITEM_TYPE.HOME_LINK]: 'Home page layouts decide who sees a home page custom link',
  [ITEM_TYPE.FIELD_SET]: 'The custom pages and components that show a field set decide who sees its label',
  // An Apex sharing reason shows in a record's sharing details (Reason column), issue #19.
  [ITEM_TYPE.SHARING_REASON]: "Who may open a record's sharing details decides who sees its sharing reasons",
  // A workflow task's subject is copied into each task it creates (issue #20): who may see those tasks decides.
  [ITEM_TYPE.WORKFLOW_TASK]: 'Who may see the tasks a workflow task creates decides who sees its subject',
  // Who runs a flow: the Run Flows permission, the flow's own access setting, and the pages and buttons that start it.
  [ITEM_TYPE.FLOW]: 'Flow access, the Run Flows permission and the pages that start a flow decide who sees its text',
  // The record pages that hold an Industries Timeline component, and their assignments, decide who sees its name (issue #31).
  [ITEM_TYPE.TIMELINE]: 'The record pages that hold a Timeline decide who sees its name',
  // Pipeline Inspection access (its permission set and the Opportunity object) decides who sees a metric name (issue #8).
  [ITEM_TYPE.PIPELINE_METRIC]: 'Pipeline Inspection access decides who sees a metric name',
  // Product Catalog Management access decides who sees a product specification type's name (issue #27).
  [ITEM_TYPE.SPEC_TYPE]: 'Product Catalog Management access decides who sees a product specification type',
  // Data Cloud access and the connector setup pages decide who sees a data connector's texts (issue #24).
  [ITEM_TYPE.DATA_CONNECTOR]: "Data Cloud access decides who sees a data connector's texts",
  // Record Alerts access and the record pages that show alerts decide who sees a category or template (issue #28).
  [ITEM_TYPE.ALERT_CATEGORY]: 'Record Alerts access and the pages that show alerts decide who sees a record alert category',
  [ITEM_TYPE.ALERT_TEMPLATE]: 'Record Alerts access and the pages that show alerts decide who sees a record alert template',
  // The flows that hold an identity verification component, and who runs them, decide who sees its labels (issue #26).
  [ITEM_TYPE.VERIFICATION]: 'The flows that run an identity verification decide who sees its field labels',
  // The expression sets that use a template, and the apps that show their explanations, decide who sees a message (issue #25).
  [ITEM_TYPE.EXPLANATION]: 'The expression sets and apps that show explanations decide who sees a message',
  // Chat customers see a bot's and a messaging component's text, not Salesforce users (issue #10).
  // Report access (Run Reports, Create and Customize Reports) and the report type's objects decide who sees its texts (issue #7).
  [ITEM_TYPE.REPORT_TYPE]: "Report permissions and the report type's objects decide who sees its texts",
  // A prompt's own audience settings (profiles, permissions, the app and page it shows on) decide who sees it (issue #9).
  [ITEM_TYPE.PROMPT]: "The prompt's audience, app and page settings in In-App Guidance decide who sees its texts",
  [ITEM_TYPE.BOT]: 'The chat channels that use a bot decide who sees its text',
  [ITEM_TYPE.MESSAGING]: 'The bots and flows that send a messaging component decide who sees its text',
};

/**
 * Does someone with `access` (combineAccess, plus `layouts` from loadLanguageAccess) see `item`
 * (a report row)? `scope`: orgScope, plus `layoutContents`, `listButtons`, `recordPageActions` and `namespace` (the org's own) from loadLanguageAccess.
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
  // The org's own namespace (issue #116): a page or a layout can name an own item with it or without it.
  const named = (set, name) => set.has(name) || set.has(`${name.slice(0, name.lastIndexOf('.') + 1)}${plainName(name.slice(name.lastIndexOf('.') + 1), scope.namespace)}`);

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

  if (item.type === ITEM_TYPE.VALIDATION_MESSAGE || item.type === ITEM_TYPE.LOOKUP_FILTER) {
    const o = objectOf(item.object);
    if (o.unknown) return kept('Object permissions could not be read');
    if (o.free) return kept('No object permission decides this object');
    // A rule runs when a record is saved: a new one (Create) or a changed one (Edit). A lookup filter's
    // messages show the same way: on a record being created or edited.
    return result(o.create || o.edit);
  }

  // A record type's name shows on every record of that type, to whoever can read the record; so does a renamed
  // standard object's name (issue #83), and the guidance of the object's path (issue #146). A renamed field is scoped as
  // a field label, below.
  if (item.type === ITEM_TYPE.RECORD_TYPE || item.type === ITEM_TYPE.PATH_GUIDANCE || (item.type === ITEM_TYPE.RENAMED && !field(item))) {
    const o = objectOf(item.object);
    if (o.unknown) return kept('Object permissions could not be read');
    if (o.free) return kept('No object permission decides this object');
    return result(o.read);
  }

  if ([ITEM_TYPE.LAYOUT_SECTION, ITEM_TYPE.BUTTON_LINK, ITEM_TYPE.QUICK_ACTION].includes(item.type)) {
    if (item.type === ITEM_TYPE.QUICK_ACTION && (!item.object || item.object === 'Global')) return kept('Global quick action: the global publisher layout decides where it shows');
    const o = objectOf(item.object);
    if (o.unknown) return kept('Object permissions could not be read');
    if (!o.free && !o.read) return result(false); // nobody of them opens a record of the object
    if (!access.layouts) return kept('Page layout assignments could not be read');
    if (item.type === ITEM_TYPE.BUTTON_LINK) {
      if (!scope.listButtons) return kept('Button types could not be read');
      if (scope.listButtons.has(item.name)) return kept('List button: it shows on list views and related lists, not on page layouts');
    }
    if (item.type !== ITEM_TYPE.LAYOUT_SECTION) {
      if (!scope.recordPageActions) return kept('Lightning record pages could not be read');
      const onPage = scope.recordPageActions.get(item.object);
      if (!onPage) return kept('Lightning record pages could not be read');
      if (named(onPage, item.name) || named(onPage, item.name.slice(item.object.length + 1))) return kept('A Lightning record page shows it with Dynamic Actions');
    }
    const mine = access.layouts.get(item.object);
    if (!mine) return kept('No page layout assignment found for this object');
    if (item.type === ITEM_TYPE.LAYOUT_SECTION) return item.layout ? result(mine.has(plainName(item.layout, scope.namespace))) : kept('The layout of this section is not known');
    if (!scope.layoutContents) return kept('Page layout contents could not be read');
    const [part, key] = item.type === ITEM_TYPE.QUICK_ACTION ? ['actions', item.name] : ['buttons', item.name.slice(item.object.length + 1)];
    let unknown = false;
    for (const layout of mine) {
      const c = scope.layoutContents.get(`${item.object}.${layout}`);
      if (!c) unknown = true;
      else if (named(c[part], key)) return result(true);
    }
    return unknown ? kept('Page layout contents could not be read') : result(false);
  }

  // Read on one field: true, false, or null when no permission decides it; a string: why it cannot be told.
  const fieldRead = (object, name) => {
    if (!scope.fields || !access.fields) return 'Field permissions could not be read';
    const o = objectOf(object);
    if (o.unknown) return 'Object permissions could not be read';
    const fieldScoped = scope.fields.has(`${object}.${name}`);
    if (o.free && !fieldScoped) return null;
    return (o.free || o.read) && (!fieldScoped || o.viewAllFields || access.fields.has(`${object}.${name}`));
  };
  // Kept when one of the fields is readable. `everyOne`: hidden only when permissions decide all of them.
  const byFields = (list, everyOne = false) => {
    const reads = list.map(([object, name]) => fieldRead(object, name));
    const why = reads.find((r) => typeof r === 'string');
    if (why) return kept(why);
    if (reads.includes(true)) return result(true);
    const open = everyOne ? reads.includes(null) : !reads.includes(false);
    return open ? kept('No permission decides this field') : result(false);
  };

  // A standard value set's values (issue #141): every field of the org that uses the set (report.js `usedBy`).
  if (item.valueSet) {
    if (!item.usedBy?.length) return kept('The fields that use this standard value set are not known');
    return byFields(item.usedBy.map((f) => f.split('.')), true);
  }

  if ([ITEM_TYPE.FIELD_LABEL, ITEM_TYPE.HELP_TEXT, ITEM_TYPE.PICKLIST_VALUE, ITEM_TYPE.RELATED_LIST_LABEL, ITEM_TYPE.RENAMED].includes(item.type)) {
    const f = field(item);
    if (!f) return kept('Global value set values: the fields that use them are not checked');
    return byFields((ACTIVITY[f.object] || [f.object]).map((object) => [object, f.field]));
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

/** listMetadata of `type`: [{ fullName, id }], an own item (`own`: the org's namespace) named as readMetadata takes it. */
async function listMetadata(session, type, own) {
  const xml = await soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>${type}</s:type></s:queries></s:listMetadata>`);
  const nameOf = (b) => (own && xmlValue(b, 'namespacePrefix') === own ? qualifyFullName(type, xmlValue(b, 'fullName'), own) : xmlValue(b, 'fullName'));
  return xmlBlocks(xml, 'result').map((b) => ({ fullName: nameOf(b), id: xmlValue(b, 'id') })).filter((r) => r.fullName);
}

/** readMetadata of `type` for `names`, `batch` per call: { fullName → record XML }. */
async function readMetadata(session, type, names, batch) {
  const records = await inPool(chunks(names, batch), async (part) => {
    const body = `<s:readMetadata><s:type>${type}</s:type>${part.map((n) => `<s:fullNames>${escapeXml(n)}</s:fullNames>`).join('')}</s:readMetadata>`;
    return metadataRecords(await soapCall(session, 'metadata', '', body));
  });
  return Object.assign({}, ...records);
}

/** An error as an unchecked part ({ failed: text }); an expired session (401) is thrown. */
const failed = (what) => (e) => {
  if (e?.status === 401) throw e;
  return { failed: `${what}: ${plainReadError(e).replace(/\.$/, '')}` };
};

/**
 * Page layouts of each language's users (issue #66). `users`: [{ id, profileId, languages }]; `layoutObjects`:
 * objects whose layouts matter; `contentObjects`: objects whose layouts' buttons and actions matter. Returns
 * { scope: { layoutContents, listButtons, recordPageActions }, byLanguage: Map code → layouts (Map object → Set of
 * layout names), problems: [what could not be read] }; null values: not read.
 */
async function loadLayoutAccess(session, users, { layoutObjects, contentObjects, say, own }) {
  const problems = [];
  const scope = { layoutContents: null, listButtons: null, recordPageActions: null };

  // Page layouts: ProfileLayout of the users' profiles, for the report's objects.
  let profileLayouts = null; // Map profile id → [{ object, layout }]
  // A custom object's layouts and record pages name it by its id (TableEnumOrId, EntityDefinitionId), a standard
  // object's by its name.
  const entities = layoutObjects.length
    ? await queryIn(session, (names) => `SELECT DurableId, QualifiedApiName FROM EntityDefinition WHERE QualifiedApiName IN (${names})`, layoutObjects, null, 50, { tooling: true }).catch(failed('Page layout assignments'))
    : [];
  // Some layouts belong to a table of their own that Translation Workbench lists under the object (CaseClose under
  // Case, see orgIndex.js LAYOUT_OBJECTS); person account layouts are assigned under PersonAccount.
  const aliases = Object.entries(TABLE_OBJECTS).map(([table, object]) => ({ DurableId: table, QualifiedApiName: object }));
  const known = entities.failed ? [] : [...entities, ...aliases.filter((a) => entities.some((e) => e.QualifiedApiName === a.QualifiedApiName))];
  const objectOf = new Map(known.flatMap((e) => [[e.DurableId, e.QualifiedApiName], [id15(e.DurableId), e.QualifiedApiName]]));
  const tablesOf = (list) => [...new Set(known.filter((e) => list.includes(e.QualifiedApiName)).map((e) => e.DurableId).filter((d) => API_NAME.test(d || '')))];
  if (layoutObjects.length) {
    say('Reading page layout assignments…');
    const profileIds = [...new Set(users.map((u) => u.profileId).filter((id) => ID.test(id || '')))];
    const read = entities.failed ? entities : await (async () => {
      const tables = tablesOf(layoutObjects);
      if (!tables.length || !profileIds.length) return new Map();
      const rows = await queryIn(session, (ids, names) => `SELECT ProfileId, Layout.Name, Layout.NamespacePrefix, TableEnumOrId FROM ProfileLayout WHERE ProfileId IN (${ids}) AND TableEnumOrId IN (${names})`, profileIds, tables, IN_CHUNK, { tooling: true });
      const m = new Map();
      for (const r of rows) {
        const object = objectOf.get(r.TableEnumOrId) || objectOf.get(id15(r.TableEnumOrId));
        if (!object || !r.Layout?.Name) continue;
        if (!m.has(r.ProfileId)) m.set(r.ProfileId, []);
        // A managed package's layout is named with its namespace, as listMetadata names it: never the org's own same-named layout.
        m.get(r.ProfileId).push({ object, layout: r.Layout.NamespacePrefix && r.Layout.NamespacePrefix !== own ? `${r.Layout.NamespacePrefix}__${r.Layout.Name}` : r.Layout.Name });
      }
      return m;
    })().catch(failed('Page layout assignments'));
    if (read.failed) problems.push(read.failed);
    else profileLayouts = read;
  }

  const byLanguage = new Map();
  const langs = [...new Set(users.flatMap((u) => u.languages))];
  for (const c of langs) {
    let layouts = null;
    if (profileLayouts) {
      layouts = new Map();
      for (const u of users.filter((x) => x.languages.includes(c))) {
        for (const [object, names] of profileLayoutSets(profileLayouts.get(u.profileId))) {
          if (!layouts.has(object)) layouts.set(object, new Set());
          for (const n of names) layouts.get(object).add(n);
        }
      }
    }
    byLanguage.set(c, layouts);
  }

  // What the layouts the users get show: only the layouts of objects with buttons or actions in the report.
  if (contentObjects.length && profileLayouts) {
    const wanted = new Set();
    for (const layouts of byLanguage.values()) for (const o of contentObjects) for (const n of layouts?.get(o) || []) wanted.add(`${o}.${n}`);
    say('Reading the buttons and actions of their page layouts…');
    const [contents, listButtons, pageValues] = await Promise.all([
      (async () => {
        const out = new Map();
        if (!wanted.size) return out;
        const full = (await listMetadata(session, 'Layout', own)).filter((l) => {
          const n = layoutKey(l.fullName, own);
          return n && wanted.has(`${n.object}.${n.layout}`);
        });
        const xml = await readMetadata(session, 'Layout', full.map((l) => l.fullName), LAYOUT_BATCH);
        for (const l of full) {
          const n = layoutKey(l.fullName, own);
          // A managed package's layout comes back empty: its contents stay unknown.
          if (xml[l.fullName]) out.set(`${n.object}.${n.layout}`, layoutContents(xml[l.fullName]));
        }
        return out;
      })().catch(failed('Page layout contents')),
      queryIn(session, (names) => `SELECT Name, PageOrSobjectType${own ? ', NamespacePrefix' : ''} FROM WebLink WHERE DisplayType = 'M' AND PageOrSobjectType IN (${names})`, contentObjects)
        .then((r) => new Set(r.map((b) => `${b.PageOrSobjectType}.${own && b.NamespacePrefix === own ? qualify(b.Name, own) : b.Name}`)))
        .catch(failed('Button types')),
      // Dynamic Actions: a Lightning record page lists its own actions and buttons, whatever the layout holds.
      (async () => {
        const out = new Map(contentObjects.map((o) => [o, new Set()]));
        const tables = tablesOf(contentObjects);
        if (!tables.length) return out;
        // A managed package's record page cannot list the org's own actions and buttons.
        const pages = await queryIn(session, (ids) => `SELECT DeveloperName, EntityDefinitionId${own ? ', NamespacePrefix' : ''} FROM FlexiPage WHERE Type = 'RecordPage' AND ${ownWhere(own)} AND EntityDefinitionId IN (${ids})`, tables, null, IN_CHUNK, { tooling: true }).then((r) => ownRows(r, own, 'DeveloperName'));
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
 * object's tab has the object's name); `layouts`: objects whose layout sections matter; `layoutContents`: objects whose
 * buttons and quick actions matter. Nothing else is read.
 * Returns Map code → { users: count, access: combineAccess (+ layouts) | null, scope: orgScope (+ layoutContents,
 * listButtons, recordPageActions), unchecked: [what could not be read] }; access is null when it could
 * not be read at all. Never throws for a missing permission or an API error: what failed is in `unchecked` (a 401 is thrown).
 */
export async function loadLanguageAccess(session, codes, { objects = [], tabs = [], layouts = [], layoutContents: contentObjects = [], onProgress } = {}) {
  const say = (t) => onProgress?.(t);
  const langs = [...new Set(codes || [])].filter((c) => LANGUAGE.test(c));
  const names = (list) => [...new Set(list || [])].filter((o) => API_NAME.test(o));
  const objectNames = names((objects || []).flatMap((o) => ACTIVITY[o] || [o]));
  const tabNames = names(tabs);
  const layoutObjects = names([...(layouts || []), ...(contentObjects || [])]);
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

  const own = await loadOwnNamespace(session).catch(failed('Org namespace'));
  if (own?.failed) return allUnchecked(own.failed);
  say('Reading their profiles, permission sets and permission set groups…');
  const assignments = await queryIn(
    session,
    (ids) =>
      `SELECT AssigneeId, PermissionSetId, PermissionSetGroupId, PermissionSetGroup.DeveloperName, PermissionSetGroup.Status FROM PermissionSetAssignment WHERE AssigneeId IN (${ids})`,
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
  const scope = { ...orgScope({ objects: ok(scopedObjects), fields: ok(scopedFields), tabs: ok(scopedTabs) }), ...(own ? { namespace: own } : {}) };
  const problems = [objRows, fieldRows, tabRows, scopedObjects, scopedFields, scopedTabs].filter((r) => r?.failed).map((r) => r.failed);

  // Page layouts, from each user's profile.
  let layoutAccess = null;
  if (layoutObjects.length) {
    const scopedLangs = langs.filter((c) => out.get(c).users && !blocked.has(c));
    const layoutUsers = users
      .filter((u) => ID.test(u.Id) && (langOf.get(u.Id) || []).some((c) => scopedLangs.includes(c)))
      .map((u) => ({
        id: u.Id,
        profileId: u.ProfileId,
        languages: (langOf.get(u.Id) || []).filter((c) => scopedLangs.includes(c)),
      }));
    if (layoutUsers.length) {
      layoutAccess = await loadLayoutAccess(session, layoutUsers, { layoutObjects, contentObjects: contentNames, say, own });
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
    entry.access.layouts = layoutAccess?.byLanguage.get(c) ?? null;
    entry.scope = scope;
  }
  return out;
}
