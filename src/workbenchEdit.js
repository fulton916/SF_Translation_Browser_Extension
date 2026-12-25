// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Edit a Translation Workbench translation from the panel (issue #29, README Roadmap Phase 3 part 2).
// The save itself is sfApi.saveWorkbenchTranslation (Metadata API upsertMetadata with one entry).
// Saving needs "Modify Metadata Through Metadata API Functions" (or Modify All Data); field items also need
// read access to the field (dev org test user, Dec 2026).

import { SfError, askMetadataAgain, loadOwnNamespace, queryAll, soapCall, standardValueSetName, escapeXml, xmlBlocks, xmlValue, dropBlocks, loadWorkbenchTranslations, saveWorkbenchTranslation, plainWorkbenchError, forgetOrgCaches, PROMPT_TAGS } from './sfApi.js';
import { SOURCE, buildGotoUrl, personContactField } from './locator.js';
import { forgetSectionTranslations, forgetFlowTranslations } from './orgIndex.js';
import { workbenchLimit } from './workbenchLimits.js';
import { ITEM_TYPE, activeLanguages, parseObjectTranslation, renamedFieldKeys, renameKeyField, grammarLine } from './report.js';
import { workbenchSaveTarget } from './reportSave.js';
import { forgetChatCaches } from './chatApi.js';
import { inNamespace, isPackaged, ownWhere, plainName } from './ownNamespace.js';

const API = /^[A-Za-z][A-Za-z0-9_]*$/;
const BOT_WHAT = { bot: 'bot', template: 'bot template', block: 'bot block' };
const CUSTOM_FIELD = /__c$/;
// Kinds whose translations the org-wide search keeps per language (orgIndex.js): a save drops that copy.
export const ORG_WIDE_KINDS = new Set(['layoutSection', 'fieldSet', 'sharingReason', 'workflowTask']);
// WebLink.PageOrSobjectType values the panel does not save button labels for (issue #13): CustomPageItem is the
// home page (no CustomObjectTranslation), and Activity, Task and Event buttons may be kept on Activity's file.
// Bot and messaging component texts (issue #16): read by chatApi.js, cached there.
const CHAT_KINDS = new Set(['botText', 'messagingComponent']);
const LINK_PAGES_NOT_SAVED = new Set(['CustomPageItem', 'Activity', 'Task', 'Event']);

/**
 * The save target of one locator result, or null when the panel cannot save it (Override page, package
 * items, standard fields, standard apps). Pure, unit tested.
 * Result keys: field:Obj.Field, help:Obj.Field, rellist:Obj.Field (a related list title, issue #90),
 * picklist:Obj.Field.Value, rt:Obj.Name, qa:Name, vr:Id, tab:Name, app:Name, section:Obj.Name, area:layoutSection,
 * lf:Obj.Field.error / lf:Obj.Field.info (a lookup filter message), fs:Obj.Name (a field set label),
 * sr:Obj.Name (an Apex sharing reason label, Name without "__c", issue #19),
 * wft:Obj.Name (a workflow task's subject, issue #20),
 * btn:Obj.Name (a custom button or link label, issue #13),
 * reportType:Name__c (a custom report type's name, issue #14),
 * prompt:<PromptVersion Id>.<part> (an In-App Guidance prompt or walkthrough step text, issue #15: saved from the
 * card's `prompt` { name, version, step, tag }, as the report saves it),
 * flow:<flow>.<element path>: <kind> (a flow text, issue #12: the report's row name, saved as the report saves it),
 * msgcomp:<component>.name / msgcomp:<component>.<constant> (a messaging component's name or constant, issue #16: saved
 * from the card's `messaging`). A bot's, bot template's or bot block's text card (Bot Builder, issue #16): botTarget.
 * `own`: the org's own namespace, or null (issue #116): an item with that prefix is the org's own, and is saved by it.
 */
export function workbenchTarget(r, own = null) {
  const g = r?.goto;
  if (g?.page === 'rename' && r.source === SOURCE.RENAME_TABS) return renameTarget(r, own);
  if (g?.page === 'botTranslations' && r.source === SOURCE.BOT_BUILDER) return botTarget(r, own);
  if (!g || g.page !== 'workbench' || r.source !== SOURCE.WORKBENCH || typeof r.key !== 'string') return null;
  const [kind, rest = ''] = [r.key.slice(0, r.key.indexOf(':')), r.key.slice(r.key.indexOf(':') + 1)];
  const dot = rest.indexOf('.');
  let object = dot > 0 ? rest.slice(0, dot) : null;
  let after = dot > 0 ? rest.slice(dot + 1) : '';
  // A person account's Contact field (Account.Color__pc) is saved on the Contact field Color__c (#136), where its
  // card points (goto.object Contact). Only field, help text and picklist keys name a field there.
  const onContact = ['field', 'help', 'picklist'].includes(kind) ? personContactField(object, after.split('.')[0]) : null;
  if (onContact) {
    if (g.object !== 'Contact') return null;
    [object, after] = ['Contact', onContact + after.slice(after.split('.')[0].length)];
  }
  const ok = (t) => (Object.entries(t).every(([k, v]) => k === 'kind' || k === 'value' || k === 'section' || (typeof v === 'string' && API.test(v))) ? t : null);
  switch (kind) {
    case 'field':
      if (g.componentLabel !== 'Custom Field' || !CUSTOM_FIELD.test(after)) return null;
      return ok({ kind: g.aspect === 'relationshiplabel' ? 'relationshipLabel' : 'fieldLabel', object, field: after });
    case 'help':
      return g.componentLabel === 'Custom Field' && CUSTOM_FIELD.test(after) ? ok({ kind: 'fieldHelp', object, field: after }) : null;
    case 'rellist':
      // The lookup field on the child object holds the title of the list on the parent.
      return g.componentLabel === 'Custom Field' && CUSTOM_FIELD.test(after) ? ok({ kind: 'relationshipLabel', object, field: after }) : null;
    case 'picklist': {
      // The Workbench row (rows[0]) is the value's master label.
      const value = g.rows?.[0];
      if (!value) return null;
      // A global value set's value (issue #103): `valueSet` is the set's API name; a package's set has a prefix.
      if (g.componentLabel === 'Global Value Set') return typeof r.valueSet === 'string' && !isPackaged(r.valueSet, own) ? ok({ kind: 'globalValueSetValue', valueSet: r.valueSet, value }) : null;
      if (g.componentLabel !== 'Picklist Value') return null;
      const field = after.slice(0, after.indexOf('.') > 0 ? after.indexOf('.') : undefined);
      if (CUSTOM_FIELD.test(field)) return ok({ kind: 'picklistValue', object, field, value });
      // Forecast Category (issue #137, scratch org Dec 2026): a Metadata API save of its value set translation is
      // stored, but users kept seeing the old text for over 90 minutes, until someone saved any value on the
      // Workbench page. A save on that page shows at once. So the panel does not offer the edit: the card's
      // Go to translation opens the Workbench row.
      if (object === 'Opportunity' && field === 'ForecastCategoryName') return null;
      // A standard picklist's value lives in its standard value set: loadWorkbenchEditor finds the set's name.
      return field && !field.includes('__') && !object?.includes('__') ? ok({ kind: 'standardValueSetValue', object, field, value }) : null;
    }
    case 'rt':
      // In an org with a namespace, only a record type known to be the org's own (locator.js recordTypeResult): a
      // package's can have the same name, and the save would change the org's.
      if (own && !r.ownRecordType) return null;
      return g.componentLabel === 'Record Type' ? ok({ kind: 'recordType', object, name: inNamespace(after, own) }) : null;
    case 'qa': {
      if (g.componentLabel !== 'Action') return null;
      const name = rest.split('.').pop();
      return !g.object || g.object === 'Global' ? ok({ kind: 'globalQuickAction', name }) : ok({ kind: 'quickAction', object: g.object, name });
    }
    case 'vr':
      return g.componentLabel === 'Validation Error Message' && g.object ? ok({ kind: 'validationRule', object: g.object, name: g.rows?.[0] || '' }) : null;
    case 'lf': {
      // A lookup filter message (issue #17): lf:Obj.Field.error or lf:Obj.Field.info.
      const [field, part] = after.split('.');
      const tag = { error: 'errorMessage', info: 'informationalMessage' }[part];
      return g.componentLabel === 'Lookup Filter' && tag && g.object === object ? ok({ kind: 'lookupFilter', object, field, tag }) : null;
    }
    case 'fs':
      // A field set label (issue #18). A package's field set keeps Go to translation only.
      return g.componentLabel === 'Field Set' && g.object === object && !isPackaged(after, own) ? ok({ kind: 'fieldSet', object, name: after }) : null;
    case 'sr':
      // An Apex sharing reason label (issue #19), named as its translation file names it (no "__c").
      return g.componentLabel === 'Apex Sharing Reason' && g.object === object && !isPackaged(after, own) ? ok({ kind: 'sharingReason', object, name: after }) : null;
    case 'wft':
      // A workflow task's subject (issue #20). A package's task keeps Go to translation only.
      return g.componentLabel === 'Workflow Task' && g.object === object && !isPackaged(after, own) ? ok({ kind: 'workflowTask', object, name: after }) : null;
    case 'flow': {
      // The Translations file holds a flow's newest version only: a card of an older version (a newer one is not
      // active yet) keeps Go to translation, so the save never lands on a version the card does not name.
      // `version`: the version the card names, checked against the org again before the editor reads and each save
      // (flowVersionProblem): what the card was read from can be kept for hours.
      if (g.componentLabel !== 'Flow' || r.flowNewest !== true) return null;
      const t = workbenchSaveTarget({ type: ITEM_TYPE.FLOW, name: rest, goto: g }, own);
      return t && Number.isInteger(r.flowVersion) ? { ...t, version: r.flowVersion } : t;
    }
    case 'btn':
      // A custom button or link label (issue #13): btn:Obj.Name, from page metadata or the org-wide search.
      // A package's button keeps Go to translation, and so do the WebLink pages that are not an object with its own
      // translation file (WebLink.PageOrSobjectType: home page links, activity buttons).
      return g.componentLabel === 'Button and Link Label' && g.object === object && !isPackaged(after, own) && !LINK_PAGES_NOT_SAVED.has(object) ? ok({ kind: 'webLink', object, name: after }) : null;
    case 'reportType': {
      // A custom report type's name (issue #14): reportType:<type>, the analytics API's type ("Name__c"). Translations
      // names the report type without "__c" (report.js reportTypeItems). A package's report type keeps Go to translation.
      const name = rest.replace(/__c$/, '');
      return g.componentLabel === 'Custom Report Type' && g.crtEntity === 'CustomReportType' && /__c$/.test(rest) && !isPackaged(name, own) ? ok({ kind: 'reportType', name, part: 'label' }) : null;
    }
    case 'prompt': {
      // An In-App Guidance text (issue #15): locator.js promptResult's `prompt`, only for a known part of the org's own
      // prompt. The version's name is its label, not an API name; a walkthrough step is a whole number.
      const p = r.prompt;
      if (!p || g.componentLabel !== 'Prompt Version' || typeof p.name !== 'string' || isPackaged(p.name, own)) return null;
      if (typeof p.version !== 'string' || !p.version.trim() || !(p.step == null || (Number.isInteger(p.step) && p.step > 0))) return null;
      const t = ok({ kind: 'prompt', name: p.name, tag: p.tag });
      return t && PROMPT_TAGS.has(p.tag) ? { ...t, version: p.version, step: p.step ?? null } : null;
    }
    case 'msgcomp': {
      // A messaging component's name or constant (issue #16): locator.js messagingComponentResult's `messaging`. A
      // package's component keeps Go to translation.
      const m = r.messaging;
      if (!m || g.componentLabel !== 'Messaging Component' || !API.test(m.name || '') || isPackaged(m.name, own) || typeof m.master !== 'string') return null;
      const t = { kind: 'messagingComponent', name: inNamespace(m.name, own), master: m.master };
      if (m.part === 'label') return { ...t, part: 'label' };
      return m.part === 'constant' && /^Constants(\.[A-Za-z0-9_]+)+$/.test(m.constant || '') ? { ...t, part: 'constant', constant: m.constant } : null;
    }
    case 'tab':
      return g.componentLabel === 'Web Tab' ? ok({ kind: 'customTab', name: inNamespace(rest, own) }) : null;
    case 'app':
      // Standard and package apps carry a prefix in Translations that the key leaves out: only "App <Name>".
      return g.componentLabel === 'App' && r.title === `App ${rest}` ? ok({ kind: 'customApplication', name: rest }) : null;
    case 'section':
      return g.componentLabel === 'Layout Section' && after ? ok({ kind: 'layoutSection', object, section: after }) : null;
    case 'area': {
      if (rest !== 'layoutSection' || !g.object || !g.rows?.length) return null;
      return ok({ kind: 'layoutSection', object: g.object, section: g.rows[0] });
    }
    default:
      return null;
  }
}

const BOT_STEP_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;

/**
 * A bot's, bot template's or bot block's text card (issue #16): its dialog name or a message, saved in the
 * Translations file (locator.js botTextResult's `chat`). A package's bot, a message whose place in the dialog is
 * unknown, and a bot that talks in one language only keep Go to translation. `languages`: every language the bot
 * talks in, its primary one too (the file's order does not say which is primary; the editor leaves out the org default
 * language anyway); [] when the bot names none.
 */
function botTarget(r, own) {
  const c = r.chat;
  const api = (v) => typeof v === 'string' && API.test(v) && !isPackaged(v, own);
  if (!c || !['bot', 'template', 'block'].includes(c.kind) || !api(c.name) || !api(c.dialog)) return null;
  if (c.kind !== 'template' && !api(c.version)) return null;
  const langs = Array.isArray(c.languages) ? c.languages.filter((l) => typeof l === 'string') : [];
  if (langs.length === 1) return null;
  const base = { kind: 'botText', botKind: c.kind, name: inNamespace(c.name, own), version: c.kind === 'template' ? null : c.version, dialog: c.dialog, languages: langs };
  if (c.part === 'label') return { ...base, part: 'label' };
  const p = c.path;
  if (c.part !== 'message' || typeof c.messageId !== 'string' || !BOT_STEP_ID.test(c.messageId) || !p || !Array.isArray(p.steps) || !p.steps.length) return null;
  const okStep = (s) => BOT_STEP_ID.test(s?.stepIdentifier || '') && API.test(s?.type || '');
  if (!p.steps.every(okStep)) return null;
  const op = p.operation ? { type: p.operation.type, variableOperationIdentifier: p.operation.variableOperationIdentifier } : null;
  if (op && !(API.test(op.type || '') && BOT_STEP_ID.test(op.variableOperationIdentifier || ''))) return null;
  return { ...base, part: 'message', messageId: c.messageId, steps: p.steps.map((s) => ({ stepIdentifier: s.stepIdentifier, type: s.type })), operation: op };
}

/**
 * A Rename Tabs and Labels card's save target (issue #32), or null: an object's name (key object:Name; the form its
 * card matched, singular or plural) or a standard field's (key field:Obj.Field). The field's Rename Tabs key is
 * found when the editor loads (renameKeyOf): only a field renamed in the org default language has one. A custom
 * object's record name and a label borrowed from another object (Account Name on a Contact) keep Go to translation.
 */
function renameTarget(r, own) {
  const g = r.goto;
  const api = (v) => typeof v === 'string' && API.test(v) && !isPackaged(v.replace(/__c$/, ''), own); // no package prefix
  if (typeof r.key !== 'string' || !api(g.object)) return null;
  if (r.key === `object:${g.object}`) return { kind: 'renamedObject', object: g.object, form: g.plural ? 'plural' : 'singular' };
  if (g.recordName || !g.fieldName || g.custom || /__/.test(g.object) || r.key !== `field:${g.object}.${g.fieldName}`) return null;
  return api(g.fieldName) && !CUSTOM_FIELD.test(g.fieldName) ? { kind: 'renamedField', object: g.object, field: g.fieldName } : null;
}

/**
 * The Rename Tabs key (account_number) of standard field `field` of `object`, from the org default language's
 * CustomObjectTranslation (`xml`, readMetadata): the key of a renamed field that names it. Null when the org
 * did not rename it. Pure, unit tested.
 */
export function renameKeyOf(xml, field) {
  const master = parseObjectTranslation(xmlBlocks(xml, 'records')[0] || '');
  return renamedFieldKeys(master).find((k) => renameKeyField(k, [field]) === field) || null;
}

/** The page layouts of `object` that hold a section named `section` (master name), read from a CustomObjectTranslation. */
export function layoutsWithSection(xml, section) {
  return xmlBlocks(xml, 'layouts')
    .filter((b) => xmlBlocks(b, 'sections').some((s) => xmlValue(s, 'section') === section))
    .map((b) => xmlValue(dropBlocks(b, ['sections']), 'layout'))
    .filter(Boolean);
}

/**
 * The version of prompt `target.name` as Translations records (`records`, readMetadata) name it: { version, step }
 * from the first record whose entry has the card's step, or the entry's only version when the prompt is not a
 * walkthrough there (no <stepNumber>). Null when no record lists the prompt. Pure, unit tested (issue #15).
 */
export function promptFileVersion(records, target) {
  for (const r of records || []) {
    const entry = xmlBlocks(r, 'prompts').find((b) => xmlValue(dropBlocks(b, ['promptVersions']), 'name') === target.name);
    if (entry == null) continue;
    const versions = xmlBlocks(entry, 'promptVersions').map((v) => ({ version: xmlValue(v, 'name'), step: xmlValue(v, 'stepNumber') ? Number(xmlValue(v, 'stepNumber')) : null }));
    const hit = versions.find((v) => v.step === (target.step ?? null)) || (versions.length === 1 && versions[0].step == null ? versions[0] : null);
    if (hit?.version) return hit;
  }
  return null;
}

const asPlain = (e) => (e?.status === 401 || !(e instanceof SfError) ? e : new SfError(e.status, plainWorkbenchError(e), e.code));

/**
 * Everything the panel editor shows, read fresh: the languages to offer (active, not the org default) and,
 * for each place the text lives, its translation in each language. A layout section can be in several page
 * layouts, each with its own translation: one item per layout.
 * Returns { languages: [{ code, name }], items: [{ layout, target, values: { [code]: value or null } }] }.
 */
/**
 * Why a flow text save would not change the version its card names, or null. `def`: the flow's FlowDefinition row
 * (Tooling: ActiveVersionId, LatestVersionId, LatestVersion.VersionNumber), read just now. The Translations file
 * holds the newest version only: it must be the card's version (`target.version`, when the card knows it) and, for a
 * flow with an active version, the active one. Pure, unit tested.
 */
export function flowVersionProblem(def, target) {
  const flow = target?.flow;
  if (!def) return `The flow ${flow} is not in this org any more. Click Refresh org data.`;
  const newest = def.LatestVersion?.VersionNumber;
  const changed = `The flow ${flow} has a newer version now${Number.isInteger(newest) ? ` (version ${newest})` : ''}, and Salesforce keeps translations for the newest version only, so a save would not change the version this card names. Look up the text again, or use Go to translation.`;
  if (Number.isInteger(target.version) && newest !== target.version) return changed;
  if (def.ActiveVersionId && def.LatestVersionId && def.ActiveVersionId !== def.LatestVersionId) return changed;
  return null;
}

/** Reads the flow's versions again and refuses a flow text target whose version is no longer the newest. */
async function checkFlowVersion(session, target) {
  if (target?.kind !== 'flowText') return;
  const own = await loadOwnNamespace(session).catch((e) => {
    throw asPlain(e);
  });
  if (!API.test(target.flow || '') || isPackaged(target.flow, own)) throw new Error('Unexpected flow for a flow translation.');
  const [def] = await queryAll(session, `SELECT ActiveVersionId, LatestVersionId, LatestVersion.VersionNumber FROM FlowDefinition WHERE DeveloperName = '${plainName(target.flow, own)}' AND ${ownWhere(own)} LIMIT 1`, { tooling: true }).catch((e) => {
    throw asPlain(e);
  });
  const problem = flowVersionProblem(def, target);
  if (problem) throw new SfError(409, problem);
}

export async function loadWorkbenchEditor(session, target) {
  askMetadataAgain(session);
  await checkFlowVersion(session, target);
  const [[org], rows] = await Promise.all([queryAll(session, 'SELECT LanguageLocaleKey FROM Organization'), queryAll(session, 'SELECT Language, IsActive FROM Translation')]).catch((e) => {
    if (e?.code === 'INVALID_TYPE') throw new SfError(400, 'Translation Workbench is off in this org, so there are no translation languages.');
    throw e;
  });
  let languages = activeLanguages(rows, org?.LanguageLocaleKey);
  // A bot's text is translated only into the languages the bot talks in (issue #16).
  if (target.kind === 'botText' && target.languages?.length) {
    languages = languages.filter((l) => target.languages.includes(l.code));
    if (!languages.length) throw new SfError(404, `This ${BOT_WHAT[target.botKind] || 'bot'} talks in ${target.languages.join(', ')}, and Translation Workbench has none of them active. Setup → Translation Language Settings activates a language.`);
  }
  if (!languages.length) return { languages, items: [] };
  let targets = [target];
  if (target.kind === 'standardValueSetValue' && !target.valueSet) {
    const valueSet = await standardValueSetName(session, target.object, target.field).catch((e) => {
      throw asPlain(e);
    });
    if (!valueSet) throw new SfError(404, `${target.object}.${target.field} has no standard value set, so the panel cannot save its values. Use Go to translation.`);
    targets = [{ ...target, valueSet }];
  }
  if (target.kind === 'layoutSection' && !target.layout) {
    if (!API.test(target.object || '')) throw new Error('Unexpected object for a Workbench translation.');
    const xml = await soapCall(session, 'metadata', '', `<s:readMetadata><s:type>CustomObjectTranslation</s:type><s:fullNames>${escapeXml(`${target.object}-${languages[0].code}`)}</s:fullNames></s:readMetadata>`).catch((e) => {
      throw asPlain(e);
    });
    targets = layoutsWithSection(xml, target.section).map((layout) => ({ ...target, layout }));
    if (!targets.length) throw new SfError(404, `No page layout of ${target.object} has a section named "${target.section}". Click Refresh org data.`);
  }
  if (target.kind === 'renamedField' && !target.renameKey) {
    if (!API.test(target.object || '') || !API.test(target.field || '')) throw new Error('Unexpected field for a Rename Tabs and Labels name.');
    const xml = await soapCall(session, 'metadata', '', `<s:readMetadata><s:type>CustomObjectTranslation</s:type><s:fullNames>${escapeXml(`${target.object}-${org?.LanguageLocaleKey}`)}</s:fullNames></s:readMetadata>`).catch((e) => {
      throw asPlain(e);
    });
    const renameKey = renameKeyOf(xml, target.field);
    if (!renameKey) throw new SfError(404, `${target.object}.${target.field} has Salesforce's own name in this org (Rename Tabs and Labels did not rename it), so the panel does not save it. Use Go to translation.`);
    targets = [{ ...target, renameKey }];
  }
  if (target.kind === 'prompt') {
    // The card names the version by PromptVersion's label and step; the Translations file is what a save must match
    // (issue #15). Its entry for the prompt, in any language that has one, gives the version's name and step.
    const names = languages.slice(0, 10).map((l) => `<s:fullNames>${escapeXml(l.code)}</s:fullNames>`).join('');
    const xml = await soapCall(session, 'metadata', '', `<s:readMetadata><s:type>Translations</s:type>${names}</s:readMetadata>`).catch((e) => {
      throw asPlain(e);
    });
    const own = promptFileVersion(xmlBlocks(xml, 'records'), target);
    if (own) targets = [{ ...target, ...own }];
  }
  const codes = languages.map((l) => l.code);
  const items = [];
  for (const t of targets) {
    const grammar = {};
    const values = await loadWorkbenchTranslations(session, t, codes, grammar);
    const limit = workbenchLimit(t);
    if (!limit) throw new Error('This kind of translation cannot be saved from the panel.');
    const item = { layout: t.layout || null, target: t, max: limit.max, tooLong: limit.message, values: Object.fromEntries(codes.map((c) => [c, values[c] ?? null])) };
    // A Rename Tabs name (issue #21): each translated language's gender and starts-with (grammarLine).
    if (Object.keys(grammar).length) item.grammar = Object.fromEntries(codes.filter((c) => item.values[c] != null).map((c) => [c, grammarLine(c, grammar[c])]));
    items.push(item);
  }
  return { languages, items };
}

/**
 * What the panel says after a save instead of its usual "after a reload" note, or null. A standard picklist value
 * (issue #54) saved through the Metadata API is stored, but users see it only after a translation is changed and
 * saved on the Translation Workbench page: then the values of that picklist saved before show at once (dev org,
 * Dec 2026: French Lead Source, twice; saving unchanged text there does not count). The report says the same (#6).
 * Pure, unit tested.
 */
export function workbenchSavedNote(target) {
  if (target?.kind !== 'standardValueSetValue') return null;
  return `Users see standard picklist values saved here after the next translation changed and saved on the Translation Workbench page. To show it now, translate your next value of this picklist on that page: click Go to translation on this card, double-click that value's translation there, type it, and click Save. The values of this picklist saved here show then too.`;
}

/** Saves one language's translation, then reads the editor back. Returns { editor, language, saved, readBack, note }. */
export async function saveWorkbenchEdit(session, target, language, value) {
  await checkFlowVersion(session, target);
  const res = await saveWorkbenchTranslation(session, target, language, value);
  if (ORG_WIDE_KINDS.has(target.kind)) forgetSectionTranslations(session.host, language);
  // The next lookup in that language finds the flow text by its new translation.
  if (target.kind === 'flowText') forgetFlowTranslations(session.host, language);
  // The next lookup reads the bot or messaging component again, with the new text (issue #16).
  if (CHAT_KINDS.has(target.kind)) forgetChatCaches(session.host);
  const editor = await loadWorkbenchEditor(session, target.layout ? { ...target, layout: undefined } : target).catch(() => null);
  return { ...res, editor, note: workbenchSavedNote(target) };
}

// ---------- guided Remove (issue #102) ----------
// The Metadata API cannot clear a Workbench translation (dev org, Dec 2026): upsertMetadata with an empty, nil,
// blank or left-out value, and a deploy of the translation file with an empty entry or without it, all keep the
// value. Only the Translate page clears one, so Remove opens it at that one value and the panel reads it again.

const LANGUAGE = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;

/**
 * The Translate page that clears one language's translation of a Workbench card: Go to translation's page with
 * its filters (language, setup component, object, aspect) and `remove` for the steps it shows. A layout
 * section is in each layout that has it: `layout` picks the one row to clear. Null when there is no such page.
 * Pure, unit tested.
 */
export function workbenchRemoveLink(goto, language, layout = null) {
  if (goto?.page !== 'workbench' || !LANGUAGE.test(language || '')) return null;
  // The layout goes in before buildGotoUrl, which adds its name without the org's own namespace (issue #116).
  const { parents, ...single } = goto;
  const built = buildGotoUrl(layout ? { ...single, parent: layout } : goto, language);
  if (!built?.autofill) return null;
  return { path: built.path, autofill: { ...built.autofill, remove: true } };
}

/** After a guided Remove: forgets what was read of the org's texts, then reads the editor again. */
export async function rereadAfterRemove(session, target, language) {
  forgetOrgCaches(session.host);
  if (ORG_WIDE_KINDS.has(target?.kind) && LANGUAGE.test(language || '')) forgetSectionTranslations(session.host, language);
  if (target?.kind === 'flowText' && LANGUAGE.test(language || '')) forgetFlowTranslations(session.host, language);
  if (CHAT_KINDS.has(target?.kind)) forgetChatCaches(session.host);
  return loadWorkbenchEditor(session, target);
}
