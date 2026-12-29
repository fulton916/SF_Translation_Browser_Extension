// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { LOOKUP_WAIT_MS, askMetadataAgain, asOwn, connectionLost, knownNamespace, loadOwnNamespace, queryAll, soapCall, xmlBlocks, xmlValue, dropBlocks, parseSectionTranslations, parseFieldSetTranslations, parseSharingReasonTranslations, parseWorkflowTaskTranslations } from './sfApi.js';
import { parseFlowVersion, parseFlowTranslations } from './reportFlows.js';
import { parseTranslations } from './report.js';
import { isMetadataRefusal, plainReadError } from './readErrors.js';
import { readMetadataXml } from './translationRead.js';
import { ownColumn, ownRows, ownWhere, qualify, qualifyFullName } from './ownNamespace.js';

// Org-wide search data (#24): page layout section names, screen flow text and button labels of the whole
// org, not only the object on the current page. Metadata API listMetadata + readMetadata, 10 names per call,
// 6 calls at a time: seconds in a large test sandbox (one Metadata API retrieve took minutes there;
// Tooling reads layout metadata one row per call). Buttons come from one WebLink query. Kept per org in
// chrome.storage.local, so a new browser session does not read it again.

export const ORG_INDEX_TTL_MS = 24 * 60 * 60 * 1000;
// A read with a missing source (no metadata access, an error) is kept 5 minutes, in memory only.
const PARTIAL_TTL_MS = 5 * 60 * 1000;
// The shape of the stored copy: 2 = sections split from standardSections, flow versions and footer buttons;
// 3 = each flow's active version with every text Translation Workbench translates (reportFlows.js), and its Id;
// 4 = field sets (issue #18); 5 = Apex sharing reasons (issue #19); 6 = workflow task subjects (issue #20);
// 7 = own items of an org with a namespace, named with it (issue #116).
const INDEX_VERSION = 7;
const READ_BATCH = 10; // readMetadata reads at most 10 names per call
const PARALLEL = 6;
const STORAGE_PREFIX = 'sftl:orgIndex:';
const memory = new Map();

// ---------- metadata parsing (pure, unit tested) ----------

const decodeName = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * Layout fullName prefixes that are not an object name, and the object Translation Workbench → Layout Section
 * lists their layouts under. Seen in the dev org (Nov 2026): CommunityMemberLayout under User, CaseClose under
 * Case. The others follow the same naming (the object the layout belongs to). Global (the global publisher
 * layout) has no sections.
 */
export const LAYOUT_OBJECTS = {
  CaseClose: 'Case',
  CaseInteraction: 'Case',
  CommunityMemberLayout: 'User',
  UserAlt: 'User',
  LiveChatTranscriptActive: 'LiveChatTranscript',
  LiveChatTranscriptWaiting: 'LiveChatTranscript',
};

/** "Account-Account %28Sales%29 Layout" (a Layout fullName) → { object: 'Account', layout: 'Account (Sales) Layout' }. */
export function layoutName(fullName) {
  const full = decodeName(String(fullName || ''));
  const dash = full.indexOf('-');
  if (dash <= 0) return null;
  const prefix = full.slice(0, dash);
  return { object: LAYOUT_OBJECTS[prefix] || prefix, layout: full.slice(dash + 1) };
}

/**
 * A page layout's section names, in page order: `sections` the names an admin typed (customLabel true), which
 * Translation Workbench → Layout Section lists; `standardSections` Salesforce's own names (customLabel false,
 * e.g. "Account Information"), which it does not list (dev org, Nov 2026: Account shows only the one layout
 * with a custom-named section, and only that section).
 */
export function layoutSections(xml) {
  const custom = [];
  const standard = [];
  for (const b of xmlBlocks(xml, 'layoutSections')) {
    const own = dropBlocks(b, ['layoutColumns']);
    const label = xmlValue(own, 'label');
    if (!label || !label.trim()) continue;
    (xmlValue(own, 'customLabel') === 'false' ? standard : custom).push(label);
  }
  return { sections: custom, standardSections: standard };
}

/** The section names Translation Workbench → Layout Section lists for a page layout, in page order. */
export function parseLayoutSections(xml) {
  return layoutSections(xml).sections;
}

/** The spans of the top-level <tag>…</tag> blocks of `xml`, nested blocks of the same tag kept whole. */
function blockSpans(xml, tag) {
  const re = new RegExp(`<(/?)(?:[\\w-]+:)?${tag}(?:\\s[^>]*?)?(/?)>`, 'g');
  const spans = [];
  let depth = 0;
  let open = null;
  for (const m of xml.matchAll(re)) {
    if (m[2]) continue; // <tag/>
    if (!m[1]) {
      if (depth++ === 0) open = m;
    } else if (depth > 0 && --depth === 0) spans.push({ start: open.index, inner: open.index + open[0].length, end: m.index, close: m.index + m[0].length });
  }
  return spans;
}

/** The direct children <tag>…</tag> of a block (their inner XML), nested blocks of the same tag kept whole. */
export function childBlocks(xml, tag) {
  const s = String(xml || '');
  return blockSpans(s, tag).map((b) => s.slice(b.inner, b.end));
}

/**
 * A Flow version (readMetadata record) → every text Translation Workbench → Flow translates (parseFlowVersion in
 * reportFlows.js, the shape the report reads), with `name` the flow's API name, `label` its FlowDefinition label
 * (the Flow XML has many <label>s, one per element), `versionLabel` the version's own label and `version` the number of the version read. `extra`: more
 * about the flow ({ id, processType, active, newest }). Null when the record holds nothing.
 */
export function parseFlow(name, xml, label = null, version = null, extra = {}) {
  const v = parseFlowVersion(xml);
  if (!v) return null;
  // `versionLabel`: the version's own label (Translation Workbench → Version Name), apart from the flow's.
  return { ...v, ...extra, name, label: label || name, versionLabel: v.label, version };
}

/** A readMetadata response → its records: [{ fullName, xml }]. Names that do not exist are left out by Salesforce. */
export function readMetadataRecords(xml) {
  return childBlocks(xml, 'records').map((r) => ({ fullName: xmlValue(r, 'fullName'), xml: r }));
}

// ---------- Salesforce calls ----------

/**
 * Metadata API listMetadata: the fullNames of one metadata type. Managed-package items are left out:
 * readMetadata returns them empty (checked live: their layouts come back as <records xsi:nil="true"/>).
 * Their states: installed, installedEditable, deprecated, deprecatedEditable, deleted.
 * An own item of an org with a namespace is listed without it, and readMetadata takes the name with it (issue #116).
 */
export async function listMetadataNames(session, type) {
  const xml = await soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>${type}</s:type></s:queries></s:listMetadata>`);
  const own = /namespacePrefix>[^<]/.test(xml) ? await loadOwnNamespace(session) : null;
  return xmlBlocks(xml, 'result')
    .filter((b) => !/^(installed|deprecated|deleted)/.test(xmlValue(b, 'manageableState') || ''))
    .map((b) => (own && xmlValue(b, 'namespacePrefix') === own ? qualifyFullName(type, xmlValue(b, 'fullName'), own) : xmlValue(b, 'fullName')))
    .filter(Boolean);
}

/**
 * readMetadata for many names: 10 per call, 6 calls at a time. A call that fails leaves its names out and
 * calls `warn` (the read then counts as partial: not stored, read again soon); an expired session (401)
 * stops the read. Returns [{ fullName, xml }]. `options`: readMetadataXml's.
 */
export async function readMetadataAll(session, type, names, warn = () => {}, options = {}) {
  const batches = [];
  for (let i = 0; i < names.length; i += READ_BATCH) batches.push(names.slice(i, i + READ_BATCH));
  const records = [];
  let failed = 0;
  let lastError = null;
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      try {
        records.push(...readMetadataRecords(await readMetadataXml(session, type, batch, options)));
      } catch (e) {
        if (e?.status === 401) throw e;
        failed++;
        lastError = e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, batches.length) }, worker));
  // Every call failed: the error keeps Salesforce's code, so an access error is told apart.
  if (batches.length && failed === batches.length) {
    if (isMetadataRefusal(lastError)) throw lastError; // no Modify Metadata: the note names it
    throw Object.assign(new Error(`readMetadata ${type} failed`, { cause: lastError }), { code: lastError?.code ?? null });
  }
  if (failed) warn(`${failed} of ${batches.length} readMetadata ${type} calls failed`);
  return records;
}

/**
 * Every page layout's section names: [{ object, layout, sections, standardSections }] (layouts without a named
 * section left out). A layout with standard names only stays: it shows which objects' layouts were read.
 */
export async function loadLayoutSections(session, warn) {
  const records = await readMetadataAll(session, 'Layout', await listMetadataNames(session, 'Layout'), warn);
  return records
    .map((r) => ({ ...layoutName(r.fullName), ...layoutSections(r.xml) }))
    .filter((l) => l.object && (l.sections.length || l.standardSections.length));
}

/**
 * The org's own screen flows (not managed-package ones), each its active version (the one users run; FlowDefinitionView
 * VersionNumber is the active version's, dev org Dec 2026) read with readMetadata Flow "<ApiName>-<version>". A
 * flow with no active version: its newest version ("<ApiName>"). Translation Workbench → Flow asks for the Flow
 * Version and starts at version 1. `newest`: no newer version than the one read (the Translations file of a
 * language holds a flow's newest version only).
 */
export async function loadScreenFlows(session, warn) {
  const own = await loadOwnNamespace(session);
  const rows = ownRows(await queryAll(session, `SELECT ApiName, Label, DurableId, ActiveVersionId, LatestVersionId, VersionNumber${ownColumn(own)} FROM FlowDefinitionView WHERE ProcessType = 'Flow' AND ${ownWhere(own)}`), own, 'ApiName');
  const byRead = new Map();
  for (const r of rows) {
    if (!/^[A-Za-z0-9_]+$/.test(r.ApiName || '')) continue;
    const active = !!r.ActiveVersionId && Number.isInteger(r.VersionNumber);
    byRead.set(active ? `${r.ApiName}-${r.VersionNumber}` : r.ApiName, r);
  }
  const records = await readMetadataAll(session, 'Flow', [...byRead.keys()], warn);
  return records
    .map((rec) => {
      const fullName = byRead.has(rec.fullName) ? rec.fullName : qualify(rec.fullName, own);
      const r = byRead.get(fullName);
      if (!r) return null;
      const active = !!r.ActiveVersionId && fullName !== r.ApiName;
      const extra = { id: r.DurableId || null, processType: 'Flow', active, newest: !active || !r.LatestVersionId || r.LatestVersionId === r.ActiveVersionId };
      return parseFlow(r.ApiName, rec.xml, r.Label, active ? r.VersionNumber : null, extra);
    })
    .filter((f) => f?.screens.length);
}

/** Custom buttons and links (Translation Workbench → Button and Link Label), every object. */
export async function loadButtons(session) {
  const rows = await asOwn(session, queryAll(session, 'SELECT Name, MasterLabel, NamespacePrefix, PageOrSobjectType FROM WebLink'), 'Name');
  return rows.filter((r) => r.MasterLabel && r.PageOrSobjectType).map((r) => ({ name: r.Name, label: r.MasterLabel, object: r.PageOrSobjectType, namespace: r.NamespacePrefix || null }));
}

/**
 * Field sets (Translation Workbench → Field Set, issue #18), every object: one Tooling FieldSet query (dev org, Dec
 * 2026: DeveloperName, MasterLabel, EntityDefinition.QualifiedApiName; EntityDefinitionId is the object's name for
 * a standard object, an Id for a custom one). [{ object, name, label, namespace }].
 */
export async function loadFieldSets(session) {
  const rows = await asOwn(session, queryAll(session, 'SELECT DeveloperName, MasterLabel, NamespacePrefix, EntityDefinitionId, EntityDefinition.QualifiedApiName FROM FieldSet', { tooling: true }), 'DeveloperName');
  return rows
    .map((r) => ({ name: r.DeveloperName, label: r.MasterLabel, object: r.EntityDefinition?.QualifiedApiName || (/^[A-Za-z][A-Za-z0-9_]*$/.test(r.EntityDefinitionId || '') && !/^01I/.test(r.EntityDefinitionId) ? r.EntityDefinitionId : null), namespace: r.NamespacePrefix || null }))
    .filter((f) => f.name && f.label && f.object);
}

/**
 * A SharingReason readMetadata record → { object, name, label }: `name` as the translation file names it, without
 * "__c" (fullName SFTL_Widget__c.SFTL_Partner_Access__c → SFTL_Partner_Access). Null when it is not one. Pure, unit tested.
 */
export function sharingReasonOf(fullName, xml) {
  const m = /^([A-Za-z][A-Za-z0-9_]*__c)\.([A-Za-z][A-Za-z0-9_]*?)__c$/.exec(String(fullName || ''));
  const label = xmlValue(xml || '', 'label');
  return m && label && label.trim() ? { object: m[1], name: m[2], label } : null;
}

/**
 * Apex sharing reasons (Translation Workbench → Apex Sharing Reason, issue #19), every custom object: listMetadata
 * SharingReason, then readMetadata for their labels (the Tooling API has no such object: "CustomShareRowCause is not
 * supported", dev org Dec 2026). Package reasons are left out, as listMetadataNames leaves them. [{ object, name, label }].
 */
export async function loadSharingReasons(session, warn) {
  const names = await listMetadataNames(session, 'SharingReason');
  if (!names.length) return [];
  const records = await readMetadataAll(session, 'SharingReason', names, warn);
  return records.map((r) => sharingReasonOf(r.fullName, r.xml)).filter(Boolean);
}

/**
 * A WorkflowTask readMetadata record → { object, name, subject } (fullName SFTL_Widget__c.SFTL_Review_Widget). Null
 * when it is not one. Pure, unit tested.
 */
export function workflowTaskOf(fullName, xml) {
  const m = /^([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/.exec(String(fullName || ''));
  const subject = xmlValue(xml || '', 'subject');
  return m && subject && subject.trim() ? { object: m[1], name: m[2], subject } : null;
}

/**
 * Workflow tasks (Translation Workbench → Workflow Task, issue #20), every object: listMetadata WorkflowTask, then
 * readMetadata for their subjects (the Tooling WorkflowTask has Subject but no developer name, and FullName only
 * one row at a time, dev org Dec 2026). Package tasks are left out, as listMetadataNames leaves them.
 * [{ object, name, subject }].
 */
export async function loadWorkflowTasks(session, warn) {
  const names = await listMetadataNames(session, 'WorkflowTask');
  if (!names.length) return [];
  const records = await readMetadataAll(session, 'WorkflowTask', names, warn);
  return records.map((r) => workflowTaskOf(r.fullName, r.xml)).filter(Boolean);
}

const SOURCES = [
  ['layouts', 'Page layout sections', loadLayoutSections],
  ['flows', 'Flows', loadScreenFlows],
  ['buttons', 'Buttons', loadButtons],
  ['fieldSets', 'Field sets', loadFieldSets],
  ['sharingReasons', 'Apex sharing reasons', loadSharingReasons],
  ['workflowTasks', 'Workflow task subjects', loadWorkflowTasks],
];

// Errors that mean this user may not read the source (no Modify Metadata, no View Setup): reading it again
// gives the same answer until an admin changes the user's permissions.
const ACCESS_CODES = new Set(['INSUFFICIENT_ACCESS', 'INSUFFICIENT_ACCESS_OR_READONLY', 'API_DISABLED_FOR_ORG', 'API_CURRENTLY_DISABLED', 'INVALID_TYPE']);
export const isAccessError = (e) => e?.status === 403 || ACCESS_CODES.has(e?.code) || /^INSUFFICIENT_ACCESS\b/.test(e?.message || '');

/**
 * Reads every source. `previous`: the full copy read before (expired, or the one a refresh replaces): a
 * source that fails now keeps its earlier data, so a failed refresh does not hide what was found before.
 * `denied`: sources an earlier read was refused with an access error ({ key: message }). They are not read
 * again (and not warned about again) until "Refresh org data", which passes none.
 */
async function buildOrgIndex(session, previous = null, denied = {}) {
  const index = { v: INDEX_VERSION, at: Date.now(), warnings: [], denied: {} };
  const settled = await Promise.allSettled(
    SOURCES.map(([key, what, load]) => (denied[key] ? Promise.reject(Object.assign(new Error(denied[key]), { carried: true })) : load(session, (w) => index.warnings.push(`${what} partly searched org-wide: ${w}`))))
  );
  settled.forEach((r, i) => {
    const [key, what] = SOURCES[i];
    if (r.status === 'fulfilled') index[key] = r.value;
    else {
      if (r.reason?.status === 401) throw r.reason;
      const kept = previous?.[key] ?? null;
      index[key] = kept;
      const message = `${what} not searched org-wide: ${kept ? `${plainReadError(r.reason).replace(/\.$/, '')} (searched the copy read earlier)` : plainReadError(r.reason)}`;
      if (r.reason?.carried || isAccessError(r.reason)) index.denied[key] = r.reason?.message || String(r.reason);
      // An access error is shown once, by the read that met it; the copy kept for 24 hours does not repeat it.
      if (r.reason?.carried) return;
      if (isAccessError(r.reason)) index.notices = [...(index.notices || []), message];
      else index.warnings.push(message);
    }
  });
  return index;
}

const storage = () => globalThis.chrome?.storage?.local || null;

async function readStored(host) {
  try {
    return (await storage()?.get(STORAGE_PREFIX + host))?.[STORAGE_PREFIX + host] || null;
  } catch {
    return null;
  }
}

async function writeStored(host, index) {
  try {
    await storage()?.set({ [STORAGE_PREFIX + host]: index });
  } catch {
    // Storage full or not available: the copy in memory still serves this browser session.
  }
}

// A copy of an older shape (before INDEX_VERSION) is read again: v1 kept Salesforce's standard section names.
const current = (index) => !!index && index.v === INDEX_VERSION;
const fresh = (index) => current(index) && Date.now() - index.at < (index.warnings?.length ? PARTIAL_TTL_MS : ORG_INDEX_TTL_MS);
// A copy served again: its access notices were shown by the lookup that read it.
const served = (index) => (index.notices?.length ? { ...index, notices: [] } : index);

/**
 * The org-wide search data, read once per org and kept 24 hours (memory, then chrome.storage.local).
 * `refresh`: read it again now. Returns { at, layouts, flows, buttons, warnings, notices, denied }; `at` is when
 * it was read. A source that could not be read is null (or its earlier copy), with a warning. A failed read is
 * not kept. A source refused with an access error is a notice, shown by this lookup only, and that source is
 * not read again until a refresh (`denied`); the rest of the copy is kept 24 hours as usual.
 */
export function loadOrgIndex(session, { refresh = false } = {}) {
  const host = session.host;
  if (refresh) askMetadataAgain(session);
  const hit = memory.get(host);
  const promise = (async () => {
    // A read still running that fails makes this lookup fail too (no second read of its own).
    const before = hit ? await hit.promise : null;
    if (!refresh && fresh(before)) return served(before);
    const stored = await readStored(host);
    if (!refresh && fresh(stored)) return served(stored);
    const copies = [before, stored].filter(current).sort((a, b) => b.at - a.at);
    const previous = copies.find((x) => !x.warnings?.length) || null;
    const index = await buildOrgIndex(session, previous, refresh ? {} : copies[0]?.denied || {});
    if (!index.warnings.length) await writeStored(host, served(index));
    return index;
  })();
  // A read still running is shared: a second lookup waits for it (above) and stores nothing.
  if (refresh || !hit || hit.settled) {
    const entry = { promise, settled: false };
    memory.set(host, entry);
    promise.then(
      () => (entry.settled = true),
      () => memory.get(host) === entry && memory.delete(host)
    );
  }
  return promise;
}

const translationMemory = new Map();

/**
 * Viewing another language, a section header shows its translation, not the master name the org-wide data
 * holds. The section translations of every object whose layouts have custom-named sections, in `language`:
 * readMetadata CustomObjectTranslation "<Object>-<language>", 10 per call (as the layouts). Kept in memory per
 * org, language and read of the org-wide data (a refresh reads them again): 24 hours, or 5 minutes when part of
 * the read failed. A read refused with an access error is kept 24 hours too, as no translations.
 * Returns { list: [{ object, layout, section (master name), label (translation) }], warning }: `warning` is set
 * for the first lookup that gets a failed or partial read only, so it shows once.
 */
export function loadOrgSectionTranslations(session, index, language) {
  const objects = (index?.layouts || []).filter((l) => l.sections?.length).map((l) => l.object);
  return orgObjectTranslations(session, index, language, { kind: 'sections', what: 'Page layout section translations', objects, parse: parseSectionTranslations });
}

/**
 * Viewing another language, a field set's label shows its translation (issue #18). The field set labels of every
 * object with a field set (index.fieldSets), in `language`: read and kept as loadOrgSectionTranslations does.
 * Returns { list: [{ object, name, label (translation) }], warning }.
 */
export function loadOrgFieldSetTranslations(session, index, language) {
  const objects = (index?.fieldSets || []).map((f) => f.object);
  return orgObjectTranslations(session, index, language, { kind: 'fieldSets', what: 'Field set translations', objects, parse: parseFieldSetTranslations });
}

/**
 * Viewing another language, a record's sharing details show an Apex sharing reason's translation (issue #19). The
 * sharing reason labels of every object with one (index.sharingReasons), in `language`: read and kept as
 * loadOrgSectionTranslations does. Returns { list: [{ object, name (no "__c"), label (translation) }], warning }.
 */
export function loadOrgSharingReasonTranslations(session, index, language) {
  const objects = (index?.sharingReasons || []).map((s) => s.object);
  return orgObjectTranslations(session, index, language, { kind: 'sharingReasons', what: 'Apex sharing reason translations', objects, parse: parseSharingReasonTranslations });
}

/**
 * Viewing another language, a task assigned to this user shows its workflow task's translated subject (issue #20). The subjects of
 * every object with a workflow task (index.workflowTasks), in `language`: read and kept as
 * loadOrgSectionTranslations does. Returns { list: [{ object, name, subject (translation) }], warning }.
 */
export function loadOrgWorkflowTaskTranslations(session, index, language) {
  const objects = (index?.workflowTasks || []).map((w) => w.object);
  return orgObjectTranslations(session, index, language, { kind: 'workflowTasks', what: 'Workflow task subject translations', objects, parse: parseWorkflowTaskTranslations });
}

const languageMemory = new Map();

/**
 * A task shows its workflow task's subject in the language of the user it is assigned to, whatever the viewer's
 * language (dev org, Dec 2026). So a subject that is no master subject is looked for in every active Translation
 * Workbench language besides the org default (`orgDefault`), the viewer's first. The languages are read once per
 * read of the org-wide data (Translation, IsActive); without them (Workbench off, no access) the viewer's
 * language only. Returns { list: [{ object, name, subject, language }], warning }.
 */
export async function loadOrgWorkflowTaskTranslationsAll(session, index, orgDefault, userLanguage) {
  if (!index?.workflowTasks?.length) return { list: [], warning: null };
  const key = `${session.host}|${index.at}`;
  if (!languageMemory.has(key)) {
    languageMemory.set(
      key,
      queryAll(session, 'SELECT Language, IsActive FROM Translation').then(
        (rows) => [...new Set((rows || []).filter((r) => r?.IsActive === true && r.Language).map((r) => r.Language))],
        (e) => {
          if (connectionLost(e)) languageMemory.delete(key);
          if (e?.status === 401) throw e;
          return null;
        }
      )
    );
  }
  const active = await languageMemory.get(key);
  const languages = [...new Set([userLanguage, ...(active || [])])].filter((l) => l && l !== orgDefault);
  const read = await Promise.all(languages.map((l) => loadOrgWorkflowTaskTranslations(session, index, l).then((r) => ({ ...r, language: l }))));
  return {
    list: read.flatMap((r) => r.list.map((t) => ({ ...t, language: r.language }))),
    warning: read.find((r) => r.warning)?.warning || null,
  };
}

/** The CustomObjectTranslation entries of `objects` in `language`, parsed by `parse` (see loadOrgSectionTranslations). */
function orgObjectTranslations(session, index, language, { kind, what, objects: names, parse }) {
  if (!/^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(language || '')) return Promise.resolve({ list: [], warning: null });
  const objects = [...new Set(names.filter((o) => /^[A-Za-z0-9_]+$/.test(o || '')))].sort();
  // forgetSectionTranslations clears every kind of one language: keys start with host|language|.
  const key = `${session.host}|${language}|${kind}|${index?.at}`;
  let entry = translationMemory.get(key);
  if (!entry || Date.now() - entry.at >= entry.ttl) {
    const partial = [];
    entry = { at: Date.now(), ttl: ORG_INDEX_TTL_MS, warned: false };
    const e2 = entry;
    entry.promise = readMetadataAll(session, 'CustomObjectTranslation', objects.map((o) => `${o}-${language}`), (w) => partial.push(w)).then(
      (records) => {
        if (partial.length) e2.ttl = PARTIAL_TTL_MS;
        const list = records.flatMap((r) => {
          const object = (r.fullName || '').slice(0, (r.fullName || '').lastIndexOf('-'));
          return object ? parse(r.xml).map((t) => ({ object, ...t })) : [];
        });
        return { list, warning: partial.length ? `${what} partly searched org-wide: ${partial.join('; ')}` : null };
      },
      (e) => {
        if (connectionLost(e)) translationMemory.delete(key);
        if (e?.status === 401) throw e;
        if (!isAccessError(e)) e2.ttl = PARTIAL_TTL_MS;
        return { list: [], warning: `${what} not searched org-wide: ${plainReadError(e)}` };
      }
    );
    translationMemory.set(key, entry);
  }
  const e3 = entry;
  return entry.promise.then((r) => {
    const warning = e3.warned ? null : r.warning;
    e3.warned = true;
    return { list: r.list, warning };
  });
}

const flowTranslationMemory = new Map();

/**
 * The Translations file of one language (readMetadata, one call; it also holds every custom label and report type,
 * so it is kept 5 minutes in memory, per org and language). Read by loadFlowTranslations and
 * loadHomeLinkTranslations, which share one read. Returns { xml, error, warned: Set }; a refused read is kept 5
 * minutes too, so the lookups of one Check this page do not each read it again. `refresh`: read it again.
 */
function translationsFile(session, language, refresh) {
  const key = `${session.host}|${language}`;
  let entry = flowTranslationMemory.get(key);
  if (refresh || !entry || Date.now() - entry.at >= PARTIAL_TTL_MS) {
    entry = { at: Date.now(), warned: new Set() };
    entry.promise = readTranslationsFile(session, language).then(
      (xml) => ({ xml, error: null }),
      (e) => {
        if (connectionLost(e)) flowTranslationMemory.delete(key);
        if (e?.status === 401) throw e;
        return { xml: null, error: e };
      }
    );
    flowTranslationMemory.set(key, entry);
  }
  return entry;
}

/**
 * The Translations file of `language`, or null. An org with its own namespace: a retrieve of its flows and home page links,
 * which can take minutes, after what readMetadata has (a package's items; own ones have no translation there).
 */
async function readTranslationsFile(session, language) {
  if (!(await knownNamespace(session))) return (await readMetadataAll(session, 'Translations', [language]))[0]?.xml || null;
  const [listed, retrieved] = await Promise.all([
    soapCall(session, 'metadata', '', `<s:readMetadata><s:type>Translations</s:type><s:fullNames>${language}</s:fullNames></s:readMetadata>`),
    readMetadataAll(session, 'Translations', [language], undefined, { items: { Flow: ['*'], CustomPageWebLink: ['*'] }, maxWaitMs: 5 * 60 * 1000 }),
  ]);
  return (readMetadataRecords(listed)[0]?.xml || '') + (retrieved[0]?.xml || '');
}

/** `promise`, or `late` when the org has its own namespace and its retrieve is not ready after LOOKUP_WAIT_MS. The read goes on. */
async function inLookupTime(session, promise, late) {
  if (!(await knownNamespace(session).catch(() => null))) return promise;
  let timer;
  const limit = new Promise((resolve) => (timer = setTimeout(resolve, LOOKUP_WAIT_MS, late)));
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** A Translations file read (translationsFile) as `parse` gives it, with `what`'s warning given by the first lookup only. */
function fromTranslationsFile(session, language, refresh, what, parse) {
  if (!/^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(language || '')) return Promise.resolve({ value: null, warning: null });
  const entry = translationsFile(session, language, refresh);
  return inLookupTime(session, entry.promise, { late: true }).then((r) => {
    // Said each time: the next lookup can have them.
    if (r.late) return { value: null, warning: `${what} not searched: Salesforce is still preparing them. Look up the text again in a minute.` };
    const warning = r.error && !entry.warned.has(what) ? `${what} not searched: ${plainReadError(r.error)}` : null;
    entry.warned.add(what);
    return { value: r.error ? null : parse(r.xml), warning };
  });
}

/**
 * Viewing another language than the org default: the flows' translated texts in it (issue #88), so a translated
 * flow text finds its flow card. Returns { map: Map flow API name → parseFlowTranslations entry, warning }; on an
 * error the map is null and the warning is given once. `refresh`: read it again.
 */
export function loadFlowTranslations(session, language, { refresh = false } = {}) {
  return fromTranslationsFile(session, language, refresh, 'Flow translations', parseFlowTranslations).then((r) => ({ map: r.value, warning: r.warning }));
}

/**
 * Viewing another language: the translations of the Classic home page custom links (Translations
 * "customPageWebLinks", issue #23), so a translated link finds its card. Same read as loadFlowTranslations.
 * Returns { list: [{ name, label }] (translated ones only), warning }; on an error the list is null.
 */
export function loadHomeLinkTranslations(session, language, { refresh = false } = {}) {
  return fromTranslationsFile(session, language, refresh, 'Home page custom link translations', homeLinkTranslations).then((r) => ({ list: r.value, warning: r.warning }));
}

/** A Translations file's translated home page custom links: [{ name, label }]. Pure, unit tested. */
export function homeLinkTranslations(xml) {
  return (parseTranslations(xml)?.customPageWebLinks || []).filter((l) => l.name && l.label?.translation).map((l) => ({ name: l.name, label: l.label.translation }));
}

/**
 * A flow (loadFlowScreens, loadScreenFlows) with its texts in `language` (`map`: loadFlowTranslations), or the flow as
 * it is. A flow the Translations file does not list has none: { language, entry: null }.
 */
export const withFlowTranslations = (flow, language, map) => (flow && map ? { ...flow, translations: { language, entry: map.get(flow.name) || null } } : flow);

/** Forget one org's section, field set, sharing reason and workflow task translations in `language`, after a save changed them (issue #29). */
export function forgetSectionTranslations(host, language) {
  for (const k of translationMemory.keys()) if (k.startsWith(`${host}|${language}|`)) translationMemory.delete(k);
}

/** Forget one org's flow translations in `language`, after a save changed one (issue #12). */
export function forgetFlowTranslations(host, language) {
  flowTranslationMemory.delete(`${host}|${language}`);
}

/** Forget the copies in memory (tests). */
export function clearOrgIndexMemory() {
  memory.clear();
  translationMemory.clear();
  languageMemory.clear();
  flowTranslationMemory.clear();
}
