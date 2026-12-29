// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Org reads for the missing-translations report (issue #14). Read-only: only queries, readMetadata, listMetadata
// and retrieve, never a create, update or delete.

import { API_VERSION, askMetadataAgain, queryAll, soapCall, sfFetch, sessionEnded, loadOrgData, loadOwnNamespace, loadTimelines, loadPipelineMetrics, loadPrompts, loadSpecTypes, loadVerificationFields, loadExplanationTemplates, loadLookupFilters, readPathStepTranslations, SfError, xmlBlocks, xmlValue } from './sfApi.js';
import { retrievePartFiles, retrieveParts } from './metadataRetrieve.js';
import { loadRecordAlerts, loadRecordAlertFields, ownRecordAlertNames } from './recordAlerts.js';
import { loadDataConnectors, loadDataConnectorFiles, ownConnectorNames, withDataConnectorTranslations } from './dataConnectors.js';
import { layoutName, loadButtons, loadFieldSets } from './orgIndex.js';
import { loadLanguageAccess } from './accessScope.js';
import {
  ITEM_TYPE,
  activeLanguages,
  metadataRecords,
  parseObjectTranslation,
  parseTranslations,
  parseValueSetTranslation,
  labelItems,
  timelineItems,
  pipelineMetricItems,
  specTypeItems,
  recordAlertItems,
  dataConnectorItems,
  explanationItems,
  verificationItems,
  botItems,
  componentItems,
  objectItems,
  recordNameMaster,
  tabItems,
  appItems,
  globalActionItems,
  reportTypeItems,
  parseReportType,
  promptItems,
  parsePathStages,
  pathGuidanceItems,
  GLOBAL_ACTION_OBJECT,
  homeLinkItems,
  HOME_PAGE_OBJECT,
  valueSetItems,
  STANDARD_VALUE_SETS,
  standardValueSetField,
  standardValueSetUses,
  standardValueSetItems,
  isOwnItem,
  summarize,
  renamedItems,
  renamedFieldKeys,
  renameKeyField,
} from './report.js';
import { flowItems, flowsToCheck, parseFlowTranslations, parseFlowVersion } from './reportFlows.js';
import { loadReportChat } from './chatApi.js';
import { plainReadError } from './readErrors.js';
import { inNamespace, ownColumn, ownRows, ownWhere, plainName, qualify } from './ownNamespace.js';
import { readMetadataXml } from './translationRead.js';

/**
 * The org default language and the active Translation Workbench languages besides it.
 * The Translation object holds one row per Workbench language with IsActive (dev org, checked live).
 * Returns { orgId, orgDefault, languages: [{ code, name }] }. Throws an SfError when the languages cannot be read.
 */
export async function loadActiveLanguages(session) {
  const [org, rows] = await Promise.all([
    queryAll(session, 'SELECT Id, LanguageLocaleKey FROM Organization'),
    queryAll(session, 'SELECT Language, IsActive FROM Translation').catch((e) => {
      if (e?.status === 401) throw e;
      // The Translation object exists only while Translation Workbench is on.
      throw new SfError(e?.status || 400, `Translation Workbench languages not read: ${String(e?.message || e).replace(/\.$/, '')}. The report needs Translation Workbench on (Setup → Translation Language Settings).`);
    }),
  ]);
  const orgDefault = org[0]?.LanguageLocaleKey || null;
  return { orgId: org[0]?.Id || null, orgDefault, languages: activeLanguages(rows, orgDefault) };
}

const API_NAME = /^[A-Za-z0-9_]+$/;
const API_VERSION_NUMBER = API_VERSION.slice(1);
const LANGUAGE = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;
const NO_FIELDS = 'on standard objects without custom fields';
const READ_BATCH = 10; // readMetadata reads at most 10 names per call
const PARALLEL = 6; // as the panel's read (orgIndex.js), issue #144
// A whole Translations file can take 40 s to read, and Salesforce limits the long calls running at once.
const PARALLEL_FILES = 3;
/** flowAndTabStage's rows when there are none. */
const NO_FILE_ROWS = { tabs: [], apps: [], homeLinks: [], metrics: [], globalActions: [], reportTypes: [], prompts: [], flows: [] };

/**
 * readMetadata of `type` for many names: { fullName → record XML }, `batch` names per call (at most 10),
 * `parallel` calls at a time. With `onUnread`, a call that fails leaves its names out and the other calls are kept (issue
 * #105): onUnread([{ names, error }]) is then told once. Throws when there is no `onUnread`, when the session ended
 * or the read was cancelled, and when every call failed, unless `othersRead` (the caller has other files to keep).
 */
export async function readMetadata(session, type, fullNames, onProgress, { batch = READ_BATCH, parallel = PARALLEL, onUnread, othersRead = false } = {}) {
  const size = Math.max(1, Math.min(batch, READ_BATCH));
  const chunks = [];
  for (let i = 0; i < fullNames.length; i += size) chunks.push(fullNames.slice(i, i + size));
  const out = {};
  const failed = [];
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++];
      try {
        Object.assign(out, metadataRecords(await readMetadataXml(session, type, chunk)));
      } catch (e) {
        if (sessionEnded(e) || session.signal?.aborted) throw e;
        failed.push({ names: chunk, error: e });
      }
      onProgress?.(++done, chunks.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, chunks.length) }, worker));
  if (failed.length && (!onUnread || (failed.length === chunks.length && !othersRead))) throw failed[0].error;
  if (failed.length) onUnread(failed);
  return out;
}

/**
 * Names readMetadata did not read, by item: "Account (de, fr), Case" from "<item>-<language or version>". An item is
 * named alone when its `master` file or every one of the `codes` is among them. A name without "-" stays. Pure.
 */
export function unreadNames(names, { codes = [], master = null } = {}) {
  const items = new Map();
  for (const n of names) {
    const [, item, key] = /^(.*)-([^-]+)$/.exec(n) || [null, n, null];
    items.set(item, [...(items.get(item) || []), ...(key ? [key] : [])]);
  }
  return [...items]
    .map(([item, keys]) => (keys.includes(master) || codes.every((c) => keys.includes(c)) ? item : `${item} (${keys.sort().join(', ')})`))
    .sort()
    .join(', ');
}

/**
 * The full names of every `type` file the org holds (Metadata API listMetadata). For CustomObjectTranslation it
 * lists only the object and language files that hold something of the org's own (dev org, Dec 2026: the org
 * default file of a standard object only when the object or one of its fields is renamed).
 */
export async function listMetadataNames(session, type) {
  const v = API_VERSION_NUMBER;
  const xml = await soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>${type}</s:type></s:queries><s:asOfVersion>${v}</s:asOfVersion></s:listMetadata>`);
  return [...String(xml).matchAll(/<(?:[\w-]+:)?fullName>([^<]+)<\/(?:[\w-]+:)?fullName>/g)].map((m) => m[1].trim());
}

/**
 * Custom report types of the org's own (issue #7), from a listMetadata answer: { names, salesforce }. Package ones are
 * left out. `salesforce`: the ones Salesforce made and no one changed since, created and last changed by an Automated
 * Process user (`automated`: their Ids). Dev org, Dec 2026: 16 of 17 (flow orchestration, Program_*, AP_* activity
 * report types), made when the org was set up. `own`: the org's own namespace, or null; listMetadata names its items
 * without it, the answer has it (issue #116). Pure.
 */
export function ownReportTypes(listXml, automated = new Set(), own = null) {
  const names = [];
  const salesforce = [];
  for (const b of xmlBlocks(listXml, 'result')) {
    const name = xmlValue(b, 'fullName');
    const isOwn = !!own && xmlValue(b, 'namespacePrefix') === own;
    if (!name || !isOwnItem(name, own) || (xmlValue(b, 'namespacePrefix') && !isOwn) || /^(installed|deprecated|deleted)/.test(xmlValue(b, 'manageableState') || '')) continue;
    const id15 = (id) => String(id || '').slice(0, 15);
    const byAutomated = [xmlValue(b, 'createdById'), xmlValue(b, 'lastModifiedById')].every((id) => automated.has(id15(id)));
    (byAutomated ? salesforce : names).push(isOwn ? qualify(name, own) : name);
  }
  return { names: names.sort(), salesforce: salesforce.sort() };
}

/** The org's own custom report types (ownReportTypes): listMetadata, and the Automated Process users that made Salesforce's. */
async function loadOwnReportTypes(session, own) {
  const v = API_VERSION_NUMBER;
  const [xml, automated] = await Promise.all([
    soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>ReportType</s:type></s:queries><s:asOfVersion>${v}</s:asOfVersion></s:listMetadata>`),
    // Not read: every report type is kept.
    queryAll(session, "SELECT Id FROM User WHERE UserType = 'AutomatedProcess'")
      .then((r) => new Set(r.map((u) => String(u.Id).slice(0, 15))))
      .catch((e) => {
        if (e?.status === 401 || session.signal?.aborted) throw e;
        return new Set();
      }),
  ]);
  return ownReportTypes(xml, automated, own);
}

/**
 * Standard objects whose org default CustomObjectTranslation file is listed (listMetadataNames), so it may hold
 * a renamed object or field name (issue #83). `objects`: the org's object list; `skip`: objects read anyway.
 */
export function renameCandidates(objects, listed, orgDefault, skip = []) {
  const known = new Set((objects || []).map((o) => o.name));
  const suffix = `-${orgDefault}`;
  const out = new Set();
  for (const n of listed || []) {
    if (!n.endsWith(suffix)) continue;
    const o = n.slice(0, -suffix.length);
    if (known.has(o) && API_NAME.test(o) && !/__/.test(o) && !skip.includes(o)) out.add(o);
  }
  return [...out].sort();
}

/**
 * The objects whose translations the report reads: the org's own custom objects, and standard objects
 * with a custom field, a record type or another translatable item of the org's own: `itemObjects`, one list of
 * object names per item type (package items are left out, see isOwnItem).
 */
export function reportObjects(objects, ...itemObjects) {
  return objectsToCheck(null, objects, itemObjects);
}

/** reportObjects of an org whose own namespace is `own` (issue #116): objects with that prefix are its own. */
export function objectsToCheck(own, objects, itemObjects) {
  const known = new Set((objects || []).map((o) => o.name));
  const out = new Set();
  for (const o of objects || []) if (/__c$/.test(o.name) && isOwnItem(o.name, own)) out.add(o.name);
  for (const n of itemObjects.flatMap((list) => list || [])) {
    if (n && known.has(n) && API_NAME.test(n) && isOwnItem(n, own) && !/__(mdt|e|b|x|kav|share|history|feed)$/i.test(n)) out.add(n);
  }
  return [...out].sort();
}

/**
 * Objects with custom fields of the org's own that are not in the object list: newer than the API version, and
 * Activity (never listed; it owns the custom fields of events and tasks). Their
 * CustomObjectTranslation files can still be read by name. A field without an object name has the table's API name,
 * or an Id (it starts with a digit: Data Cloud objects, which Translation Workbench does not hold).
 */
export function unlistedObjects(objects, fieldObjects, own = null) {
  const known = new Set((objects || []).map((o) => o.name));
  return objectsToCheck(own, (fieldObjects || []).filter((n) => n && !known.has(n) && !/^\d/.test(n)).map((name) => ({ name })), [fieldObjects]);
}

/**
 * Objects of the page layouts an admin has changed since they were created (Layout rows). Only these can hold a
 * section name the org typed; Salesforce's own unchanged layouts (most objects of a large org) are left out.
 */
export function editedLayoutObjects(layouts) {
  const edited = (layouts || []).filter((l) => l.LastModifiedDate !== l.CreatedDate);
  return [...new Set(edited.map((l) => l.EntityDefinition?.QualifiedApiName || layoutName(`${l.TableEnumOrId}-`)?.object).filter(Boolean))];
}

/**
 * Every checked item of the active languages, and the summary (report.js summarize).
 * `only`: the language codes to check (issue #119); null checks every active language.
 * `onProgress(text)`: a short status line while it reads. Read-only. `pollMs`: how often a retrieve is asked for.
 * `onPartial(result)`: called once when every row but the retrieved ones (flow text, web tabs, apps, bots…) is read, with those
 * rows as below, if the retrieves still go on (issue #201).
 * A session with `signal` can be cancelled: the promise then rejects.
 * Returns { orgId, orgDefault, namespace, active, languages, items, missing, warnings, notes }; `namespace`: the org's
 * own, or null; `active`: every active language, chosen or not; `notes`: what the log should say and the user need not know.
 */
export async function loadMissingTranslations(session, { only = null, onProgress, onPartial, pollMs } = {}) {
  const say = (t) => onProgress?.(t);
  const notes = [];
  askMetadataAgain(session);
  say('Reading the active languages…');
  // The org's own namespace (issue #116): items with it are the org's own, not a package's.
  let unread = null;
  const namespace = loadOwnNamespace(session, { refresh: true }).catch((e) => {
    if (e?.status === 401 || session.signal?.aborted) throw e;
    unread = e;
    return null;
  });
  const [{ orgId, orgDefault, languages: active }, own] = await Promise.all([loadActiveLanguages(session), namespace]);
  const languages = only ? active.filter((l) => only.includes(l.code)) : active;
  const inactive = (only || []).filter((c) => !active.some((l) => l.code === c));
  const warnings = inactive.length ? [`Languages no longer active, left out: ${inactive.join(', ')}.`] : [];
  if (unread) warnings.push(`Items with your org's own namespace not checked: ${plainReadError(unread)}`);
  if (!languages.length) return { orgId, orgDefault, namespace: own, active, ...summarize([], []), warnings, notes };
  const codes = languages.map((l) => l.code).filter((c) => LANGUAGE.test(c));
  if (!LANGUAGE.test(orgDefault || '')) throw new SfError(400, `Org default language not read (${orgDefault || 'empty'}).`);
  const soft = (what) => (e) => {
    if (sessionEnded(e) || session.signal?.aborted) throw e;
    warnings.push(`${what} not checked: ${plainReadError(e)}`);
    return null;
  };
  // Some calls of a read failed and the others answered (issue #105): a warning per reason names what was not read.
  const partly = (what, how) => (failed) => {
    const reasons = new Map();
    for (const { names, error } of failed) {
      const reason = plainReadError(error);
      reasons.set(reason, [...(reasons.get(reason) || []), ...names]);
    }
    for (const [reason, names] of reasons) warnings.push(`${what(unreadNames(names, how))} not checked: ${reason}`);
  };

  // Own rows are named with the org's namespace, as the translation files name them.
  const named = (column) => (rows) => ownRows(rows, own, column);
  let listsRead = 0;
  const lists = (reads) => {
    const sayLists = () => say(`Reading custom labels, objects, tabs and apps… ${listsRead} of ${reads.length}`);
    sayLists();
    return Promise.all(reads.map((r) => r.then((v) => (listsRead++, sayLists(), v))));
  };
  const [org, localizations, fieldObjects, rtObjects, valueSets, quickActions, buttons, layouts, flowDefs, objectFiles, customTabs, apps, timelines, verificationFields, specTypes, explanationTemplates, fieldSets, standardSetFiles, recordAlerts, workflowTaskObjects, dataConnectors, pipelineMetrics, reportTypes, prompts] = await lists([
    // Read again, not from the 5-minute cache: "Run again" shows what changed, and a read that timed out is tried again.
    loadOrgData(session, { refresh: true }),
    // The org's own labels only: a large org can hold 100 times as many translations of package labels, which labelItems leaves out.
    queryAll(session, `SELECT Id, ExternalStringId, Language, Value FROM ExternalStringLocalization WHERE ${ownWhere(own, 'ExternalString.NamespacePrefix')} AND Language IN ('${codes.join("','")}')`, { tooling: true }).catch(soft('Custom labels')),
    queryAll(session, `SELECT TableEnumOrId, EntityDefinition.QualifiedApiName FROM CustomField WHERE ${ownWhere(own)}`, { tooling: true })
      .then((r) => r.map((f) => f.EntityDefinition?.QualifiedApiName || f.TableEnumOrId))
      .catch(soft('Field labels on standard objects')),
    queryAll(session, `SELECT SobjectType FROM RecordType WHERE ${ownWhere(own)}`)
      .then((r) => r.map((x) => x.SobjectType))
      .catch(soft('Record types on standard objects')),
    queryAll(session, `SELECT DeveloperName, MasterLabel${ownColumn(own)} FROM GlobalValueSet WHERE ${ownWhere(own)}`, { tooling: true }).then(named('DeveloperName')).catch(soft('Global value sets')),
    // StandardLabel: the action shows a Salesforce label (LogACall, NewChild…), which Translation Workbench does not list.
    queryAll(session, `SELECT DeveloperName, MasterLabel, SobjectType${ownColumn(own)} FROM QuickActionDefinition WHERE ${ownWhere(own)} AND StandardLabel = null`, { tooling: true }).then(named('DeveloperName')).catch(soft('Quick actions')),
    loadButtons(session).catch(soft(`Buttons and links ${NO_FIELDS}`)),
    queryAll(session, `SELECT Name, TableEnumOrId, EntityDefinition.QualifiedApiName, CreatedDate, LastModifiedDate FROM Layout WHERE ${ownWhere(own)}`, { tooling: true }).catch(
      soft(`Layout sections ${NO_FIELDS}`)
    ),
    // Flows of the org's own; VersionNumber is the active version's (dev org, Dec 2026). Inactive flows are left out later.
    queryAll(session, `SELECT ApiName, DurableId, Label, ActiveVersionId, LatestVersionId, ProcessType, VersionNumber${ownColumn(own)} FROM FlowDefinitionView WHERE ${ownWhere(own)}`).then(named('ApiName')).catch(soft('Flow text')),
    listMetadataNames(session, 'CustomObjectTranslation').catch(soft(`Renamed standard objects and fields ${NO_FIELDS}`)),
    // Every tab of no object, hidden ones too: TabDefinition lists only the tabs the user can see (dev org, Dec 2026,
    // issue #2). Null when not read: the web tabs are then taken from TabDefinition.
    queryAll(session, "SELECT DeveloperName, NamespacePrefix FROM CustomTab WHERE Type != 'customObject'", { tooling: true })
      .then((r) => r.map((t) => (t.NamespacePrefix ? `${t.NamespacePrefix}__${t.DeveloperName}` : t.DeveloperName)))
      .catch((e) => {
        if (e?.status === 401 || session.signal?.aborted) throw e;
        return null;
      }),
    // The org's own Lightning and Classic apps (issue #4): their names are in the Translations file, and a retrieve
    // holds only the apps it names. Salesforce's standard apps have the namespace "standard".
    queryAll(session, `SELECT DeveloperName${ownColumn(own)} FROM CustomApplication WHERE ${ownWhere(own)}`, { tooling: true })
      .then(named('DeveloperName'))
      .then((r) => r.map((a) => a.DeveloperName))
      .catch(soft('App names')),
    // Industries Timeline setup names (issue #31). An org without an Industries cloud has none: an empty list (featureList).
    loadTimelines(session, { refresh: true }).catch(soft('Timeline names')),
    // Identity verification field labels (issue #26). An org without the feature has none: an empty list (featureList).
    loadVerificationFields(session, { refresh: true }).catch(soft('Identity verification fields')),
    // Product specification type names (issue #27). An org without Product Catalog Management has none: an empty list (featureList).
    loadSpecTypes(session, { refresh: true }).catch(soft('Product specification types')),
    // Decision Explainer message templates (issue #25). An org without Business Rules Engine has none: an empty list (featureList).
    loadExplanationTemplates(session, { refresh: true }).catch(soft('Explanation message templates')),
    // Field sets (issue #18): their objects. A custom object's file is read anyway; a standard object's only with one.
    loadFieldSets(session).catch(soft(`Field set labels ${NO_FIELDS}`)),
    // Standard value sets that hold a translation (issue #6): checked even when their object is not in the list.
    // Not read: the sets are still checked by their objects.
    listMetadataNames(session, 'StandardValueSetTranslation').catch((e) => {
      if (e?.status === 401 || session.signal?.aborted) throw e;
      return null;
    }),
    // Record alert categories and templates (issue #28). An org without Record Alerts has none: empty lists (featureList).
    loadRecordAlerts(session, { refresh: true }).catch(soft('Record alert categories and templates')),
    // Workflow tasks (issue #20): their objects. A custom object's file is read anyway; a standard object's only with one.
    queryAll(session, `SELECT EntityDefinition.QualifiedApiName FROM WorkflowTask WHERE ${ownWhere(own)}`, { tooling: true })
      .then((r) => r.map((t) => t.EntityDefinition?.QualifiedApiName))
      .catch(soft(`Workflow task subjects ${NO_FIELDS}`)),
    // Data Cloud data connectors (issue #24). An org without them has none: an empty list (featureList).
    // The LocalizedValue rows are not read: each connector's file gives every translation (and a refused read of them
    // would lose every row).
    loadDataConnectors(session, { refresh: true, localized: false }).catch(soft('Data connector texts')),
    // Renamed Pipeline Inspection metrics (issue #8). An org without Pipeline Inspection has none: an empty list (featureList).
    loadPipelineMetrics(session, { refresh: true }).catch(soft('Pipeline Inspection metric names')),
    // Custom report types of the org's own (issue #7): their texts are in the Translations files.
    loadOwnReportTypes(session, own).catch(soft('Report type texts')),
    // In-App Guidance prompts and walkthroughs (issue #9): master texts here, translations in the Translations files.
    // An org without In-App Guidance has none: an empty list (featureList).
    loadPrompts(session, { refresh: true }).catch(soft('In-App Guidance texts')),
  ]);
  const unreadSources = (org.warnings || [])
    .filter((w) => /^(Custom labels|Object names|Tabs|Validation messages|Path guidance|Paths) not searched/.test(w))
    // The paths were read and none is the org's own and active: there is no guidance to check.
    .filter((w) => !w.startsWith('Path guidance') || !org.paths || ownActivePaths(org.paths, own).length)
    .map((w) => w.replace('Validation messages', `Validation messages ${NO_FIELDS}`).replace(/^Paths /, 'Path guidance ').replace(' not searched', ' not checked'));
  // Paths and their guidance are two reads: refused for one reason, they are named once.
  warnings.push(...new Set(unreadSources));

  // The object files, the flow text and web tabs, and the global value sets are read at the same time: one status line
  // says how far each of them is.
  const parts = { objects: '', files: '', sets: '', chat: '', standard: '', alerts: '', connectors: '', paths: '' };
  const part = (key, text) => {
    parts[key] = text;
    const now = Object.values(parts).filter(Boolean);
    if (now.length) say(`Reading ${now.join(', ')}`);
  };
  const stages = { session, org, own, codes, orgDefault, soft, partly, warnings, notes, part, pollMs };
  // What a retrieve gives takes longest (issue #201): Salesforce makes a zip file first. The other rows do not wait for it.
  const quick = Promise.all([
    objectStage(stages, { fieldObjects, rtObjects, quickActions, buttons, layouts, objectFiles, fieldSets, workflowTaskObjects }),
    valueSetStage(stages, valueSets),
    standardValueSetStage(stages, standardSetFiles),
    pathGuidanceStage(stages),
  ]);
  const retrieved = Promise.all([
    flowAndTabStage(stages, flowDefs, customTabs, apps, buttons, pipelineMetrics, quickActions, reportTypes?.names || null, prompts),
    chatStage(stages),
    recordAlertStage(stages, recordAlerts),
    dataConnectorStage(stages, dataConnectors),
  ]);
  const labelRows = org.customLabels && localizations ? codes.flatMap((c) => labelItems(org.customLabels, localizations, c)) : [];
  // concat, not push(...rows): many languages give hundreds of thousands of rows, more than a call takes as arguments.
  const timelineRows = timelines ? codes.flatMap((c) => timelineItems(timelines, c)) : [];
  const verificationRows = verificationFields ? codes.flatMap((c) => verificationItems(verificationFields, c)) : [];
  const specTypeRows = specTypes ? codes.flatMap((c) => specTypeItems(specTypes, c)) : [];
  const explanationRows = explanationTemplates ? codes.flatMap((c) => explanationItems(explanationTemplates, c)) : [];
  if (reportTypes?.salesforce.length) notes.push(`Report types Salesforce made and no one changed, left out: ${reportTypes.salesforce.length} (${reportTypes.salesforce.join(', ')}).`);
  const result = ([objectRows, setRows, standardRows, pathRows], [fileRows, chatRows, alertRows, connectorRows]) => {
    const items = labelRows.concat(objectRows, fileRows.tabs, fileRows.apps, fileRows.homeLinks, fileRows.metrics, fileRows.globalActions, fileRows.reportTypes, fileRows.prompts, setRows, standardRows, fileRows.flows, timelineRows, verificationRows, specTypeRows, alertRows, connectorRows, explanationRows, pathRows, chatRows);
    // Go to translation then looks for an own name without the namespace too (locator.js withOwnNames).
    const shown = own ? items.map((i) => (i.goto?.page === 'workbench' ? { ...i, goto: { ...i.goto, ownNamespace: own } } : i)) : items;
    return { orgId, orgDefault, namespace: own, active, ...summarize(languages, shown), warnings, notes };
  };
  if (onPartial) {
    let all = false;
    const over = () => void (all = true);
    retrieved.then(over, over);
    // Its failure is this run's failure, below.
    quick.then((rows) => all || onPartial(result(rows, [NO_FILE_ROWS, [], [], []])), () => {});
  }
  const [quickRows, retrievedRows] = await Promise.all([quick, retrieved]);
  return result(quickRows, retrievedRows);
}

/** The rows of the object files (CustomObjectTranslation): fields, record types, layouts, buttons, renamed names… */
async function objectStage({ session, org, own, codes, orgDefault, soft, partly, notes, part }, { fieldObjects, rtObjects, quickActions, buttons, layouts, objectFiles, fieldSets, workflowTaskObjects }) {
  const items = [];
  part('objects', 'the list of objects to check');
  // Objects: "<object>-<language>" per language, and "<object>-<org default>" for the master texts.
  const ownButtons = (buttons || []).filter((b) => !b.namespace);
  const rules = (org.validationRules || []).filter((v) => !v.NamespacePrefix); // active ones only
  const ruleObjects = rules.map((v) => v.EntityDefinition?.QualifiedApiName);
  // An own rule's name with the org's namespace, and without it.
  const activeRules = org.validationRules ? new Set(rules.flatMap((v) => [v.ValidationName, plainName(v.ValidationName, own)].map((n) => `${v.EntityDefinition?.QualifiedApiName}.${n}`))) : null;
  const actions = new Map((quickActions || []).map((a) => [`${a.SobjectType}.${a.DeveloperName}`, a.MasterLabel]));
  const buttonLabels = new Map(ownButtons.map((b) => [`${b.object}.${b.name}`, b.label]));
  const ownLayouts = new Set((layouts || []).map((l) => l.Name));
  const withItems = objectsToCheck(own, org.objects, [fieldObjects, rtObjects, ruleObjects, (quickActions || []).map((a) => a.SobjectType), ownButtons.map((b) => b.object), (fieldSets || []).filter((f) => !f.namespace).map((f) => f.object), workflowTaskObjects]);
  // Objects that can only have a layout section: the org default file first, so each language is read only for
  // those that have one (few objects, even in a large org).
  const layoutOnly = objectsToCheck(own, org.objects, [editedLayoutObjects(layouts)]).filter((o) => !withItems.includes(o));
  const probeObjects = (names, what) => readMetadata(session, 'CustomObjectTranslation', names.map((o) => `${o}-${orgDefault}`), undefined, { onUnread: partly(what, { master: orgDefault }) });
  const probe = await probeObjects(layoutOnly, (n) => `Layout sections of ${n}`).catch(soft(`Layout sections ${NO_FIELDS}`));
  // A switched-off feature leaves fields on an object the org does not have: its file is empty.
  const unlisted = org.objects ? unlistedObjects(org.objects, fieldObjects, own) : [];
  const unlistedXml = await probeObjects(unlisted, (n) => `Field labels of ${n}`).catch(soft(unlisted.join(', ')));
  // Standard objects with a renamed name or field and nothing else of the org's own (issue #83): the org default
  // file first, as for layout sections.
  const renameOnly = renameCandidates(org.objects, objectFiles, orgDefault, [...withItems, ...layoutOnly]);
  const renameProbe = await probeObjects(renameOnly, (n) => `Renamed names and fields of ${n}`).catch(soft(`Renamed standard objects and fields ${NO_FIELDS}`));
  // Renamed by the same rule as the rows: a name saved unchanged is no rename.
  const isRenamed = (o, t) => renamedItems({ object: o, language: orgDefault, translation: t, master: t }).length > 0;
  const renamedOnly = new Set(renameOnly.filter((o) => isRenamed(o, parseObjectTranslation(renameProbe?.[`${o}-${orgDefault}`]))));
  const objects = [
    ...withItems,
    ...layoutOnly.filter((o) => parseObjectTranslation(probe?.[`${o}-${orgDefault}`])?.sections.length),
    ...unlisted.filter((o) => parseObjectTranslation(unlistedXml?.[`${o}-${orgDefault}`])?.fields.length),
    ...renamedOnly,
  ].sort();
  const withTab = new Set((org.tabs || []).filter((t) => t.IsCustom && t.SobjectName).map((t) => t.SobjectName));
  const labelOf = new Map((org.objects || []).map((o) => [o.name, o.label]));
  const pluralOf = new Map((org.objects || []).map((o) => [o.name, o.labelPlural]));
  // The org default file of a rename-only object was read by the probe already.
  const objectNames = objects.flatMap((o) => [...(renamedOnly.has(o) ? [] : [orgDefault]), ...codes].map((c) => `${o}-${c}`));
  // An object whose org default file was not read has no rows: its master texts and lookup filters are not known.
  const noMaster = new Set();
  const objectsUnread = partly((n) => `Field labels, picklist values and other texts of ${n}`, { codes, master: orgDefault });
  const onUnread = (failed) => {
    for (const n of failed.flatMap((f) => f.names)) if (n.endsWith(`-${orgDefault}`)) noMaster.add(n.slice(0, -orgDefault.length - 1));
    objectsUnread(failed);
  };
  const objectXml = await readMetadata(session, 'CustomObjectTranslation', objectNames, (d, n) => part('objects', `object translations ${d} of ${n}`), { onUnread }).catch(
    soft('Field labels, help texts, picklist values, related list labels, record types, validation messages, layout sections, quick actions, buttons and links, field sets, workflow task subjects, object tabs, and renamed standard objects and fields')
  );
  if (objectXml) {
    for (const o of renamedOnly) objectXml[`${o}-${orgDefault}`] = renameProbe[`${o}-${orgDefault}`];
    const masters = new Map(objects.map((o) => [o, parseObjectTranslation(objectXml[`${o}-${orgDefault}`])]));
    // Lookup filters that are turned off (issue #17): their messages never show, and the translation file does not
    // say so. The filter's own metadata does (readMetadata CustomField); a field that cannot be read counts as active.
    const filtered = objects.flatMap((o) => (masters.get(o)?.fields || []).filter((f) => f.lookupFilter && f.name).map((f) => `${o}.${f.name}`));
    const inactiveFilters = new Set((filtered.length ? await loadLookupFilters(session, filtered) : []).filter((f) => !f.active).map((f) => `${f.object}.${f.field}`));
    // Renamed standard fields are named by Rename Tabs and Labels' key: their API names come from the describe.
    const fieldNames = new Map();
    await Promise.all(
      objects
        .filter((o) => !/__/.test(o) && renamedFieldKeys(masters.get(o)).length)
        .map(async (o) => {
          // Not read: the rows keep the Rename Tabs and Labels key, and the object is named (issue #105). A user with no
          // access to the object gets the same answer on every run, and every row is still checked: the log only.
          const describe = await sfFetch(session, `/services/data/${API_VERSION}/sobjects/${o}/describe`).catch((e) => {
            if (e?.status !== 404 && !/^INSUFFICIENT_ACCESS/.test(e?.code || '')) return soft(`API names of renamed fields on ${o}`)(e);
            notes.push(`API names of renamed fields on ${o} not read: ${plainReadError(e)}`);
            return null;
          });
          const names = (describe?.fields || []).map((f) => f.name);
          fieldNames.set(o, new Map(renamedFieldKeys(masters.get(o)).map((k) => [k, renameKeyField(k, names)]).filter(([, api]) => api)));
        })
    );
    for (const o of objects) {
      if (noMaster.has(o)) continue;
      const master = masters.get(o);
      const translations = new Map(codes.map((c) => [c, parseObjectTranslation(objectXml[`${o}-${c}`])]));
      const nameLabel = recordNameMaster([...translations.values()]);
      for (const c of codes) {
        const translation = translations.get(c);
        items.push(...objectItems({ object: o, objectLabel: labelOf.get(o), language: c, translation, master, hasTab: withTab.has(o), actions, buttonLabels, activeRules, inactiveFilters, ownLayouts, nameLabel, labelPlural: pluralOf.get(o), own }));
        items.push(...renamedItems({ object: o, objectLabel: labelOf.get(o), language: c, translation, master, fieldNames: fieldNames.get(o) }));
      }
    }
  }

  part('objects', '');
  return items;
}

/**
 * A parsed Translations file (parseTranslations) with own items named with the org's namespace `own` (issue #116).
 * `names`: the own items' names, with it. A retrieved file (`plainFile`) names them without it; a file read with
 * readMetadata has it. Renamed metrics stay without it, as loadPipelineMetrics names them. Pure.
 */
export function withOwnNamespace(translation, own, names, plainFile) {
  if (!translation || !own) return translation;
  const rename = (list) => (list || []).map((x) => (names.has(qualify(x.name, own)) ? { ...x, name: qualify(x.name, own) } : x));
  const out = { ...translation, pipelineInspMetricConfigs: (translation.pipelineInspMetricConfigs || []).map((x) => ({ ...x, name: plainName(x.name, own) })) };
  if (plainFile) for (const k of ['customTabs', 'customApplications', 'customPageWebLinks', 'quickActions', 'reportTypes', 'prompts']) out[k] = rename(translation[k]);
  return out;
}

/**
 * The rows of web tabs, apps, Classic home page custom links (issue #23), renamed Pipeline Inspection metrics (issue #8),
 * global quick actions (issue #5), custom report types (issue #7), In-App Guidance prompts (issue #9) and flow text:
 * { tabs, apps, homeLinks, metrics, globalActions, reportTypes, prompts, flows }.
 * All are in the Translations file of each language, read only when the org has a web tab, an app, a home page link or
 * an active flow of its own; the org default's file only for web tabs, apps and home page links (their master text). A
 * retrieve gives all languages at once, and each flow's own text; many flows are shared out over a few retrieves
 * (retrieveParts, issue #201). When one fails twice, or a language is left out, that
 * language's file is read with readMetadata, one per call: slow, as the file holds every custom label
 * and report type too. Not in an org with its own namespace: readMetadata shows every translation there as missing
 * (translationRead.js), so a warning names the language instead.
 */
async function flowAndTabStage({ session, org, own, codes, orgDefault, soft, partly, warnings, notes, part, pollMs }, flowDefs, customTabs = null, apps = null, buttons = null, pipelineMetrics = null, quickActions = null, reportTypeNames = null, prompts = null) {
  const webTabs = (customTabs || (org.tabs || []).filter((t) => t.IsCustom && !t.SobjectName).map((t) => t.Name)).filter((t) => t && isOwnItem(t, own));
  const ownApps = (apps || []).filter((a) => API_NAME.test(a || '') && isOwnItem(a, own));
  // Home page custom links (loadButtons: WebLink rows of the page CustomPageItem), package ones left out.
  const homeLinks = (buttons || []).filter((b) => b.object === HOME_PAGE_OBJECT && !b.namespace && API_NAME.test(b.name || '') && isOwnItem(b.name, own)).map((b) => b.name);
  const activeFlows = (flowDefs || []).filter((d) => d?.ActiveVersionId);
  // Renamed Pipeline Inspection metrics (issue #8): their master text is MasterLabel, so only the languages' files.
  // A retrieve puts a metric in the Translations files only when it names the metric too.
  const metrics = (pipelineMetrics || []).filter((m) => API_NAME.test(m?.DeveloperName || '') && m.MasterLabel);
  // Global quick actions (issue #5): their labels are in the Translations files, their master text is MasterLabel.
  const globalActions = new Map(
    (quickActions || []).filter((a) => a?.SobjectType === GLOBAL_ACTION_OBJECT && API_NAME.test(a.DeveloperName || '') && isOwnItem(a.DeveloperName, own)).map((a) => [a.DeveloperName, a.MasterLabel])
  );
  // Custom report types (issue #7): a retrieve puts them in the Translations files only when it names them too, and
  // sends each ReportType file, which holds the master texts.
  const ownReportTypes = (reportTypeNames || []).filter((n) => API_NAME.test(n || '') && isOwnItem(n, own));
  // In-App Guidance prompts (issue #9): as report types, in the Translations files only when the retrieve names them.
  const ownPrompts = (prompts || []).filter((p) => API_NAME.test(p?.DeveloperName || '') && !p.NamespacePrefix && isOwnItem(p.DeveloperName, own));
  const withMaster = webTabs.length || ownApps.length || homeLinks.length;
  const trNames = withMaster ? [orgDefault, ...codes] : activeFlows.length || metrics.length || globalActions.size || ownReportTypes.length || ownPrompts.length ? codes : [];
  const what = [webTabs.length && 'web tabs', ownApps.length && 'app names', homeLinks.length && 'home page custom links', metrics.length && 'Pipeline Inspection metric names', globalActions.size && 'global quick actions', ownReportTypes.length && 'report type texts', ownPrompts.length && 'In-App Guidance texts', activeFlows.length && 'flow text'].filter(Boolean);
  const trWhat = what.join(', ').replace(/, ([^,]*)$/, ' and $1').replace(/^./, (c) => c.toUpperCase());
  if (!trNames.length) return NO_FILE_ROWS;
  const label = [webTabs.length && 'tab', ownApps.length && 'app', homeLinks.length && 'home page link', metrics.length && 'metric', globalActions.size && 'global action', ownReportTypes.length && 'report type', ownPrompts.length && 'prompt', activeFlows.length && 'flow'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
  part('files', `${label} translations`);
  const flowNames = activeFlows.map((d) => d.ApiName).filter((f) => API_NAME.test(f || '') && isOwnItem(f, own));
  // A retrieve names an own item without the org's namespace, in its files too; readMetadata names it with it.
  const plain = (names) => names.map((n) => plainName(n, own));
  const types = { CustomTab: plain(webTabs.filter((t) => API_NAME.test(t))), CustomApplication: plain(ownApps), CustomPageWebLink: plain(homeLinks), PipelineInspMetricConfig: metrics.map((m) => m.DeveloperName), QuickAction: plain([...globalActions.keys()]), ReportType: plain(ownReportTypes), Prompt: plain(ownPrompts.map((p) => p.DeveloperName)), Flow: plain(flowNames), Translations: trNames };
  let refused = null;
  const lost = []; // the packages that failed twice, in an org with a namespace: [{ error, types }]
  const files = await retrievePartFiles(session, retrieveParts(types, codes), {
    pollMs,
    onProgress: (d, n) => n > 1 && part('files', `${label} translations ${d} of ${n}`),
    keepLanguages: !!own,
    onFailed: (e, failedTypes) => {
      if (own) lost.push({ error: e, types: failedTypes });
      else notes.push(`A part of the retrieve of ${label} translations failed, its texts read on their own: ${e?.message || e}`);
    },
  }).catch((e) => {
    if (e?.status === 401 || session.signal?.aborted) throw e;
    refused = e;
    notes.push(`Retrieve of ${label} translations failed${own ? '' : ', each language read on its own'}: ${e?.message || e}`);
    return new Map();
  });
  // What a failed package asked for is not checked: its items are named, and the other packages' items keep their rows.
  const lostFlows = new Set();
  for (const { error, types: { Flow: flows, Translations, ...others } } of lost) {
    for (const f of flows || []) lostFlows.add(f);
    if (flows) warnings.push(`Flow text of ${flows.map((f) => inNamespace(f, own)).join(', ')} not checked: ${plainReadError(error)}`);
    if (!Object.values(others).some((n) => n.length)) continue;
    warnings.push(`${what.filter((w) => w !== 'flow text').join(', ').replace(/, ([^,]*)$/, ' and $1').replace(/^./, (c) => c.toUpperCase())} not checked: ${plainReadError(error)}`);
    for (const list of [webTabs, ownApps, homeLinks, metrics, ownReportTypes, ownPrompts]) list.length = 0;
    globalActions.clear();
  }
  const flowsRead = activeFlows.filter((d) => !lostFlows.has(plainName(d.ApiName, own)));
  const xml = Object.fromEntries(trNames.filter((c) => files.has(`translations/${c}.translation`)).map((c) => [c, files.get(`translations/${c}.translation`)]));
  // The org default file holds the master texts of the package with the tabs and apps only.
  const left = trNames.filter((c) => !(c in xml) && (c !== orgDefault || !lost.length || webTabs.length || ownApps.length || homeLinks.length));
  if (left.length) {
    const inLanguages = partly((n) => `${trWhat} in ${n}`);
    const onUnread = (failed) => {
      // The org default file holds master texts only: every language is still checked, so this is not "not checked".
      const masterTexts = [webTabs.length && 'web tabs', ownApps.length && 'apps', homeLinks.length && 'home page custom links'].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');
      for (const f of failed) if (f.names.includes(orgDefault)) warnings.push(`Master texts of ${masterTexts} not read: ${plainReadError(f.error)}`);
      inLanguages(failed.filter((f) => !f.names.includes(orgDefault)));
    };
    // The files the retrieve gave are kept, even when every language left fails.
    const othersRead = Object.keys(xml).length > 0;
    const readLeft = async () => {
      if (!own) return readMetadata(session, 'Translations', left, (d, n) => part('files', `${label} translations ${d} of ${n}`), { batch: 1, parallel: PARALLEL_FILES, onUnread, othersRead });
      const error = refused || new SfError(500, 'Salesforce left the language out of the files it sent.');
      if (!othersRead) throw error;
      onUnread(left.map((c) => ({ names: [c], error })));
      return {};
    };
    const read = await readLeft().catch(soft(trWhat));
    if (!read) return (part('files', ''), NO_FILE_ROWS);
    Object.assign(xml, read);
  }
  const fromZip = new Set(trNames.filter((c) => files.has(`translations/${c}.translation`)));
  const ownNames = new Set([...webTabs, ...ownApps, ...homeLinks, ...globalActions.keys(), ...ownReportTypes, ...ownPrompts.map((p) => p.DeveloperName)]);
  const parsed = new Map();
  const parse = (c) => {
    if (!parsed.has(c)) parsed.set(c, own ? withOwnNamespace(parseTranslations(xml[c]), own, ownNames, fromZip.has(c)) : parseTranslations(xml[c]));
    return parsed.get(c);
  };
  // A flow Salesforce could not put in the zip has no entry in the retrieved Translations files: say so.
  // With no language file read, the warnings above already name every language.
  const absent = files.size && codes.some((c) => xml[c] != null) ? flowNames.filter((f) => !lostFlows.has(plainName(f, own)) && !files.has(`flows/${plainName(f, own)}.flow`) && !Object.values(xml).some((x) => [f, plainName(f, own)].some((n) => x.includes(`<fullName>${n}</fullName>`)))) : [];
  if (absent.length) warnings.push(`Flow text of ${absent.join(', ')} not checked: Salesforce left ${absent.length > 1 ? 'them' : 'it'} out of the files it sent.`);
  const tabs = [];
  const appRows = [];
  const homeLinkRows = [];
  const metricRows = metrics.length ? codes.flatMap((c) => pipelineMetricItems({ language: c, translation: parse(c), metrics })) : [];
  // Each language's file only: the master text is MasterLabel. A file read with readMetadata lists every action; the
  // rows keep only the org's own (globalActions).
  const globalActionRows = globalActions.size ? codes.flatMap((c) => globalActionItems({ language: c, translation: parse(c), actions: globalActions, own })) : [];
  // A report type's master texts are in its ReportType file; without it (Translations read with readMetadata), in each
  // language's file, without the description.
  const reportTypeMasters = new Map(ownReportTypes.map((n) => [n, parseReportType(files.get(`reportTypes/${plainName(n, own)}.reportType`))]).filter(([, m]) => m));
  const reportTypeRows = ownReportTypes.length ? codes.flatMap((c) => reportTypeItems({ language: c, translation: parse(c), names: ownReportTypes, masters: reportTypeMasters, own })) : [];
  const promptRows = ownPrompts.length ? codes.flatMap((c) => promptItems({ language: c, translation: parse(c), prompts: ownPrompts, own })) : [];
  const master = withMaster ? parse(orgDefault) : null;
  for (const c of withMaster ? codes : []) {
    const translation = parse(c);
    if (webTabs.length) tabs.push(...tabItems({ language: c, translation, master, own }));
    // Only the apps the org has now: a Translations file read with readMetadata lists them all anyway.
    if (ownApps.length) appRows.push(...appItems({ language: c, translation, master, own }).filter((r) => ownApps.includes(r.name)));
    // Only the links the org has now, as for apps.
    if (homeLinks.length) homeLinkRows.push(...homeLinkItems({ language: c, translation, master, own }).filter((r) => homeLinks.includes(r.name)));
  }
  // An app the org has that a language's file leaves out has no row: name it, as flows left out are named.
  const appsIn = (t) => new Set((t?.customApplications || []).map((a) => a.name));
  const filesRead = codes.filter((c) => xml[c] != null).map((c) => appsIn(parse(c)));
  const appsAbsent = filesRead.length ? ownApps.filter((a) => filesRead.some((names) => !names.has(a))) : [];
  if (appsAbsent.length) warnings.push(`App names of ${appsAbsent.join(', ')} not checked: Salesforce left ${appsAbsent.length > 1 ? 'them' : 'it'} out of the translation files it sent.`);
  const linksIn = (t) => new Set((t?.customPageWebLinks || []).map((l) => l.name));
  const linkFiles = codes.filter((c) => xml[c] != null).map((c) => linksIn(parse(c)));
  const linksAbsent = linkFiles.length ? homeLinks.filter((l) => linkFiles.some((names) => !names.has(l))) : [];
  if (linksAbsent.length) warnings.push(`Home page custom links ${linksAbsent.join(', ')} not checked: Salesforce left ${linksAbsent.length > 1 ? 'them' : 'it'} out of the translation files it sent.`);
  const actionsIn = (t) => new Set((t?.quickActions || []).map((a) => a.name));
  const actionFiles = codes.filter((c) => xml[c] != null).map((c) => actionsIn(parse(c)));
  const actionsAbsent = actionFiles.length ? [...globalActions.keys()].filter((a) => actionFiles.some((names) => !names.has(a))) : [];
  if (actionsAbsent.length) warnings.push(`Global quick actions ${actionsAbsent.join(', ')} not checked: Salesforce left ${actionsAbsent.length > 1 ? 'them' : 'it'} out of the translation files it sent.`);
  const typesIn = (t) => new Set((t?.reportTypes || []).map((r) => r.name));
  const typeFiles = codes.filter((c) => xml[c] != null).map((c) => typesIn(parse(c)));
  const typesAbsent = typeFiles.length ? ownReportTypes.filter((n) => typeFiles.some((names) => !names.has(n))) : [];
  const promptsIn = (t) => new Set((t?.prompts || []).map((p) => p.name));
  const promptFiles = codes.filter((c) => xml[c] != null).map((c) => promptsIn(parse(c)));
  const promptsAbsent = promptFiles.length ? ownPrompts.map((p) => p.DeveloperName).filter((n) => promptFiles.some((names) => !names.has(n))) : [];
  if (promptsAbsent.length) warnings.push(`In-App Guidance prompts ${promptsAbsent.join(', ')} not checked: Salesforce left ${promptsAbsent.length > 1 ? 'them' : 'it'} out of the translation files it sent.`);
  if (typesAbsent.length) warnings.push(`Report types ${typesAbsent.join(', ')} not checked: Salesforce left ${typesAbsent.length > 1 ? 'them' : 'it'} out of the translation files it sent.`);
  const flows = flowsRead.length ? await flowTextItems(session, { codes, translations: xml, definitions: flowsRead, files, part, soft, partly, warnings, own }) : [];
  part('files', '');
  return { tabs, apps: appRows, homeLinks: homeLinkRows, metrics: metricRows, globalActions: globalActionRows, reportTypes: reportTypeRows, prompts: promptRows, flows };
}

/**
 * The rows of chatbot and messaging text (issue #10): every bot's, bot template's and bot block's dialog names and
 * messages, and every messaging component's texts, of the org's own. One retrieve; an org without them reads only
 * four short lists.
 */
async function chatStage({ session, codes, soft, warnings, part, pollMs }) {
  part('chat', 'bot and messaging component translations');
  const chat = await loadReportChat(session, codes, { pollMs }).catch(soft('Bot and messaging component text'));
  part('chat', '');
  if (!chat) return [];
  if (chat.botsUnread) warnings.push(`Bot text not checked: ${chat.botsUnread}`);
  return codes.flatMap((c) => [...chat.bots.flatMap((b) => botItems(b, c)), ...chat.components.flatMap((m) => componentItems(m, c))]);
}

/**
 * The rows of record alert categories and templates (issue #28). Each text's translation is read from the
 * Translations file, cut to the org's own categories and templates by one retrieve: the Localization rows do not say
 * which text (label, subject, description) a translation is.
 */
async function recordAlertStage({ session, codes, soft, warnings, part, pollMs }, setup) {
  const names = ownRecordAlertNames(setup);
  if (!names.RecordAlertCategory.length && !names.RecordAlertTemplate.length) return [];
  part('alerts', 'record alert translations');
  const byLanguage = await loadRecordAlertFields(session, setup, codes, { refresh: true, pollMs }).catch(soft('Record alert categories and templates'));
  part('alerts', '');
  if (!byLanguage) return [];
  const left = codes.filter((c) => !byLanguage[c]);
  if (left.length) warnings.push(`Record alert categories and templates not checked in ${left.join(', ')}: Salesforce left ${left.length > 1 ? 'those languages' : 'that language'} out of the files it sent.`);
  return codes.flatMap((c) => recordAlertItems(setup, byLanguage[c], c));
}

/**
 * The rows of Data Cloud data connectors (issue #24). Each text's translations are read from the org's own connector
 * files (one retrieve, every language): the LocalizedValue rows do not say which text a translation is.
 */
async function dataConnectorStage({ session, codes, soft, part, pollMs }, setup) {
  if (!ownConnectorNames(setup).length) return [];
  part('connectors', 'data connector translations');
  const files = await loadDataConnectorFiles(session, setup, { refresh: true, pollMs }).catch(soft('Data connector texts'));
  part('connectors', '');
  if (!files) return [];
  const read = withDataConnectorTranslations(setup, files);
  return codes.flatMap((c) => dataConnectorItems(read, c));
}

/** The org's own active paths (PathAssistant rows), named with its namespace `own`. */
const ownActivePaths = (paths, own) => (ownRows(paths, own, 'DeveloperName') || []).filter((p) => p.IsActive && !p.NamespacePrefix && API_NAME.test(p.DeveloperName || ''));

/**
 * The rows of path guidance (issue #146). The steps and paths come with the org data; an org without an active path of
 * its own reads nothing more. LocalizedValue holds the translations, in one read for every language.
 */
async function pathGuidanceStage({ session, org, own, codes, soft, partly, part }) {
  const paths = ownActivePaths(org.paths, own);
  if (!paths.length || !org.pathSteps?.length) return [];
  part('paths', 'path guidance');
  const links = await queryAll(session, "SELECT PathAssistantId, ItemId FROM PathAssistantStepItem WHERE Type = 'Information'", { tooling: true }).catch(soft('Path guidance'));
  const mine = new Set(paths.map((p) => p.Id));
  const ownLinks = (links || []).filter((l) => mine.has(l.PathAssistantId));
  const withText = new Set(ownLinks.map((l) => l.PathAssistantId));
  const names = paths.filter((p) => withText.has(p.Id)).map((p) => p.DeveloperName);
  const what = 'Stage names of path guidance';
  const [translations, xml] = names.length
    ? await Promise.all([
        readPathStepTranslations(session, ownLinks.map((l) => l.ItemId), codes).catch(soft('Path guidance')),
        // Not read: the rows stay, named by the step's Id.
        readMetadata(session, 'PathAssistant', names, undefined, { onUnread: partly((n) => `${what} ${n}`) }).catch(soft(what)),
      ])
    : [null, null];
  part('paths', '');
  if (!translations) return [];
  const stages = new Map(names.map((n) => [n, parsePathStages(xml?.[n])]));
  const objectLabels = new Map((org.objects || []).map((o) => [o.name, o.label]));
  return codes.flatMap((language) => pathGuidanceItems({ language, steps: org.pathSteps, paths, links: ownLinks, stages, translations, objectLabels }));
}

/** The rows of the org's own global value sets. */
async function valueSetStage({ session, codes, soft, partly, part }, valueSets) {
  const sets = (valueSets || []).filter((v) => API_NAME.test(v.DeveloperName || ''));
  if (!sets.length) return [];
  const names = sets.flatMap((v) => codes.map((c) => `${v.DeveloperName}-${c}`));
  const onUnread = partly((n) => `Values of global value sets ${n}`, { codes });
  const setXml = await readMetadata(session, 'GlobalValueSetTranslation', names, (d, n) => part('sets', `global value sets ${d} of ${n}`), { onUnread }).catch(soft('Global value set values'));
  part('sets', '');
  if (!setXml) return [];
  return sets.flatMap((v) =>
    codes.flatMap((c) => valueSetItems({ language: c, valueSet: { name: v.DeveloperName, label: v.MasterLabel }, values: parseValueSetTranslation(setXml[`${v.DeveloperName}-${c}`]) }))
  );
}

/**
 * The rows of standard value sets (issue #6): Lead Source, Opportunity Stage… A set is checked when its object is in
 * the org, or when `files` (listMetadata StandardValueSetTranslation "<set>-<language>") shows it holds a translation.
 * State and country picklists (AddressCountryCode, AddressStateCode) are not standard value sets: Salesforce ships
 * their translations, and Workbench lists them under Address Country and Address State.
 */
async function standardValueSetStage({ session, org, codes, soft, partly, notes, part }, files) {
  const objects = (org.objects || []).map((o) => o.name);
  const labelOf = new Map((org.objects || []).map((o) => [o.name, o.label]));
  const translated = new Set((files || []).map((f) => String(f).replace(/-[^-]+$/, '')));
  const known = new Set(STANDARD_VALUE_SETS);
  const sets = [...STANDARD_VALUE_SETS, ...[...translated].filter((n) => !known.has(n) && !/^Address(Country|State)Code$/.test(n))]
    .filter((n) => API_NAME.test(n))
    .map((name) => ({ name, ...(standardValueSetField(name, objects) || { object: null, field: null }), uses: standardValueSetUses(name, objects) }))
    .filter((s) => s.object || translated.has(s.name));
  if (!sets.length) return [];
  part('standard', 'standard picklist values');
  // FieldDefinition: whether the field is there (a wrong split such as IdeaThemeStatus, which is IdeaTheme.Status, has
  // no Idea.ThemeStatus), and its label in the user's language, as the Workbench tree names it: "Lead Status" or
  // "Statut de la piste" for Lead.Status, whose describe label is "Status" (dev org, Dec 2026). Not read: every set
  // with an object is checked, and its rows name the field by the set.
  // It also says which of a set's other fields are there (issue #141: they decide who sees its values).
  const used = sets.flatMap((s) => s.uses.map((f) => f.split('.')));
  const objectNames = [...new Set(used.map(([object]) => object))];
  // FieldDefinition leaves out the parts of a name (Salutation): the object's Name field says whether it is there, and
  // its label is the one the Workbench tree files the Salutation values under (Contact → Name; test org, Dec 2026).
  const existsAs = (f) => f.replace(/\.Salutation$/, '.Name');
  const fieldNames = [...new Set(used.flatMap(([, field]) => (field === 'Salutation' ? [field, 'Name'] : [field])))];
  const defs = objectNames.length
    ? await queryAll(session, `SELECT EntityDefinition.QualifiedApiName, QualifiedApiName, Label FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName IN ('${objectNames.join("','")}') AND QualifiedApiName IN ('${fieldNames.join("','")}')`, { tooling: true }).catch((e) => {
        if (e?.status === 401 || session.signal?.aborted) throw e;
        notes.push(`Standard picklist fields not read: ${e?.message || e}`);
        return null;
      })
    : [];
  const treeLabel = new Map((defs || []).map((d) => [`${d.EntityDefinition?.QualifiedApiName}.${d.QualifiedApiName}`, d.Label || d.QualifiedApiName]));
  const fieldOf = (s) => {
    const label = treeLabel.get(existsAs(`${s.object}.${s.field}`));
    return label ? [{ label }] : [];
  };
  const checked = sets.filter((s) => translated.has(s.name) || (s.object && (!defs || fieldOf(s).length)));
  // A set named "<Object><Field>" whose field is not there is another object's (IdeaThemeStatus) or not "<Object><Field>"
  // at all (WorkTypeDefApptType): the log names it, so a set that should be checked can be added to report.js.
  const dropped = sets.filter((s) => !checked.includes(s)).map((s) => s.name);
  if (dropped.length) notes.push(`Standard value sets not checked, their field was not found: ${dropped.join(', ')}.`);
  if (!checked.length) return part('standard', ''), [];
  const names = checked.flatMap((s) => codes.map((c) => `${s.name}-${c}`));
  const onUnread = partly((n) => `Values of standard value sets ${n}`, { codes });
  const xml = await readMetadata(session, 'StandardValueSetTranslation', names, (d, n) => part('standard', `standard picklist values ${d} of ${n}`), { onUnread }).catch(soft('Standard picklist values'));
  part('standard', '');
  if (!xml) return [];
  return checked.flatMap((s) => {
    // A translated set whose field was not found is named by its set, not by a guessed object.
    const fields = fieldOf(s);
    const object = fields.length || !defs ? s.object : null;
    const usedBy = s.uses.filter((f) => treeLabel.has(existsAs(f)));
    const valueSet = { name: s.name, object, objectLabel: labelOf.get(object), fieldLabels: fields.map((f) => f.label), usedBy };
    return codes.flatMap((c) => standardValueSetItems({ language: c, valueSet, values: parseValueSetTranslation(xml[`${s.name}-${c}`]) }));
  });
}

/**
 * Flow text rows (issue #75, reportFlows.js) of the active flows whose Translations entry lists text. A flow with a
 * version newer than its active one is named in a warning: the Translations file holds the newest version only.
 * `translations`: { language → Translations XML }; `definitions`: FlowDefinitionView rows of active flows; `files`: the
 * retrieved files. A retrieve gives a flow's active version, the one to check; a flow not in it is read by version.
 */
async function flowTextItems(session, { codes, translations, definitions, files, part, soft, partly, warnings, own }) {
  // An own flow is named with the org's namespace; a retrieved file names it without (issue #116).
  const ownFlows = new Set((own ? definitions : []).map((d) => d.ApiName));
  const entriesOf = (c) => new Map([...parseFlowTranslations(translations[c])].map(([n, entry]) => [ownFlows.has(qualify(n, own)) ? qualify(n, own) : n, entry]));
  const byLanguage = new Map(codes.filter((c) => translations[c] != null).map((c) => [c, entriesOf(c)]));
  const listed = new Set([...byLanguage.values()].flatMap((m) => [...m.keys()]));
  const { check, newer } = flowsToCheck(definitions, listed, own);
  if (newer.length) {
    warnings.push(
      `Flow text of ${newer.join(', ')} not checked: each has a version newer than its active one, and Salesforce's Translations metadata holds only a flow's newest version. Check ${newer.length > 1 ? 'them' : 'it'} in Translation Workbench (Flow Version: the active one), or activate or delete the newer version.`
    );
  }
  const retrieved = (f) => files.get(`flows/${plainName(f.name, own)}.flow`);
  const toRead = check.filter((f) => !retrieved(f));
  const failedVersions = new Set(); // named with their reason already
  const onUnread = (failed) => {
    for (const n of failed.flatMap((f) => f.names)) failedVersions.add(n);
    partly((n) => `Flow text of ${n}`)(failed);
  };
  const xml = toRead.length ? await readMetadata(session, 'Flow', toRead.map((f) => `${f.name}-${f.version}`), (d, n) => part('files', `flow text ${d} of ${n}`), { onUnread }).catch(soft('Flow text')) : {};
  const items = [];
  const unread = [];
  for (const f of check) {
    const body = retrieved(f) || xml?.[`${f.name}-${f.version}`] || xml?.[`${plainName(f.name, own)}-${f.version}`];
    const master = parseFlowVersion(body);
    if (!master && xml && !failedVersions.has(`${f.name}-${f.version}`)) unread.push(f.name);
    for (const [c, entries] of byLanguage) items.push(...flowItems({ language: c, flow: f, master, translation: entries.get(f.name) }));
  }
  // readMetadata leaves out a name it cannot read (a version deleted while the report ran).
  if (unread.length) warnings.push(`Flow text of ${unread.join(', ')} not checked: the active version was not read.`);
  return items;
}

/**
 * What decides the report's rows: the objects and tab names whose permissions matter (a custom object's tab has its
 * name), the objects of layout section rows, and of button and quick action rows (their layouts' contents).
 */
export function scopeTargets(items) {
  const objects = new Set();
  const tabs = new Set();
  const layouts = new Set();
  const layoutContents = new Set();
  for (const i of items || []) {
    // A global quick action has no object (its object is "Global"): the global publisher layout decides where it shows.
    const global = i.type === ITEM_TYPE.QUICK_ACTION && i.object === GLOBAL_ACTION_OBJECT;
    if (i.object && !global) objects.add(i.object);
    for (const f of i.usedBy || []) objects.add(f.split('.')[0]);
    if (i.type === ITEM_TYPE.TAB) tabs.add(i.object || i.name);
    if (!i.object || global) continue;
    if (i.type === ITEM_TYPE.LAYOUT_SECTION) layouts.add(i.object);
    if (i.type === ITEM_TYPE.BUTTON_LINK || i.type === ITEM_TYPE.QUICK_ACTION) layoutContents.add(i.object);
  }
  const sorted = (s) => [...s].sort();
  return { objects: sorted(objects), tabs: sorted(tabs), layouts: sorted(layouts), layoutContents: sorted(layoutContents) };
}

/**
 * What the active users of each report language can see (accessScope.js loadLanguageAccess), for the
 * "Only what … users can see" option. Read-only. Returns Map code → { users, access, scope, unchecked }.
 */
export function loadReportScope(session, report, { onProgress } = {}) {
  askMetadataAgain(session);
  return loadLanguageAccess(session, (report?.languages || []).map((l) => l.code), { ...scopeTargets(report?.items), onProgress });
}
