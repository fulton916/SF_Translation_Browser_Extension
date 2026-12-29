// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Record alert categories and templates (issue #28): Financial Services Cloud and other Industries clouds, Setup →
// Record Alert Category and Record Alert Template. Translation Workbench lists both, each with aspects: a category's
// label (Field Label) and description; a template's label, description and subject (aspect "Body"). Read-only.
//
// Health Cloud org, Dec 2026: the Localization objects (RecordAlertCategoryLocalization,
// RecordAlertTemplateLocalization) hold one row per translated text, with no field to say which aspect it is (a
// template with three French texts has three rows). The Metadata API Translations file names each one
// (recordAlertCategories: label, description; recordAlertTemplates: label, description, subject), so the aspect of a
// translation comes from a retrieve of that file.

import { asOwn, featureList, noTranslations, queryAll } from './sfApi.js';
import { retrieveFiles } from './metadataRetrieve.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const LANGUAGE = /^[a-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;

/** The texts of each kind, as the Translations file names them, and their Workbench aspect. */
export const RECORD_ALERT_FIELDS = {
  category: [
    { field: 'label', master: 'MasterLabel', aspect: 'Field Label', what: 'label' },
    { field: 'description', master: 'Description', aspect: 'Description', what: 'description' },
  ],
  template: [
    { field: 'label', master: 'MasterLabel', aspect: 'Field Label', what: 'label' },
    { field: 'subject', master: 'Subject', aspect: 'Body', what: 'subject' },
    { field: 'description', master: 'Description', aspect: 'Description', what: 'description' },
  ],
};

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) =>
  String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return XML_ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
const blocks = (xml, tag) => [...String(xml || '').matchAll(new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'g'))].map((m) => m[1]);
/** A child's text; a comment-only element (the master text of an untranslated slot) or an absent one is null. */
function slotText(xml, tag) {
  const m = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`).exec(String(xml || ''));
  if (!m) return null;
  const t = decode(m[1].replace(/<!--[\s\S]*?-->/g, '')).trim();
  return t || null;
}

/**
 * One language's Translations file → { categories: { DeveloperName → { label, description } }, templates: {
 * DeveloperName → { label, description, subject } } }. An untranslated text is absent or null (Health Cloud org, Dec
 * 2026: an untranslated category has only its name). Null for no file. Pure.
 */
export function parseRecordAlertTranslations(xml) {
  if (xml == null) return null;
  const read = (tag, kind) =>
    Object.fromEntries(
      blocks(xml, tag)
        .map((b) => [slotText(b, 'name'), Object.fromEntries(RECORD_ALERT_FIELDS[kind].map((f) => [f.field, slotText(b, f.field)]))])
        .filter(([name]) => name)
    );
  return { categories: read('recordAlertCategories', 'category'), templates: read('recordAlertTemplates', 'template') };
}

/**
 * RecordAlertCategory and RecordAlertTemplate rows + their Localization rows → { categories, templates }, each item
 * with `local`: [{ Language, Value }] (a translated text of any aspect) and `fields`: { language → { label, … } },
 * empty until withRecordAlertFields fills it. Pure.
 */
export function groupRecordAlerts(categories, templates, categoryLocal = [], templateLocal = []) {
  const withLocal = (rows, local) => (rows || []).map((r) => ({ ...r, local: (local || []).filter((l) => l.ParentId === r.Id && l.Value).map((l) => ({ Language: l.Language, Value: l.Value })), fields: {} }));
  return { categories: withLocal(categories, categoryLocal), templates: withLocal(templates, templateLocal) };
}

/**
 * The setup with each language's parsed Translations file (`byLanguage`: { language → parseRecordAlertTranslations }).
 * Only the org's own items: a package item is not in the retrieve (ownRecordAlertNames), and its API name without the
 * namespace can be an own item's. Pure.
 */
export function withRecordAlertFields(setup, byLanguage) {
  if (!setup) return setup;
  const fill = (items, key) =>
    items.map((it) => {
      if (it.NamespacePrefix) return it;
      const fields = { ...it.fields };
      for (const [lang, parsed] of Object.entries(byLanguage || {})) if (parsed) fields[lang] = parsed[key][it.DeveloperName] || {};
      return { ...it, fields };
    });
  return { categories: fill(setup.categories, 'categories'), templates: fill(setup.templates, 'templates') };
}

/** API names to retrieve: own items only (a package's need its namespace, and the report leaves them out). */
export function ownRecordAlertNames(setup) {
  const own = (items) => (items || []).filter((i) => !i.NamespacePrefix && /^[A-Za-z][A-Za-z0-9_]*$/.test(i.DeveloperName || '')).map((i) => i.DeveloperName);
  return { RecordAlertCategory: own(setup?.categories), RecordAlertTemplate: own(setup?.templates) };
}

const setupCache = new Map();
const fieldCache = new Map();
function cached(cache, key, refresh, load) {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = load();
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** Forget what was read for an org ("Refresh org data"). */
export function forgetRecordAlerts(host) {
  for (const cache of [setupCache, fieldCache]) for (const k of [...cache.keys()]) if (k === host || k.startsWith(`${host}|`)) cache.delete(k);
}

/**
 * The org's record alert categories and templates, with their Localization rows. An org without Record Alerts has no
 * such objects (Developer Edition: "not supported"): { categories: [], templates: [] } (featureList). A user who cannot
 * read them gets an error, so the caller's note says so. Both are kept 5 minutes: the org-wide search asks often.
 */
export function loadRecordAlerts(session, { refresh = false } = {}) {
  return featureList(setupCache, session, refresh, 'RecordAlertCategory', async (none) => {
    // Own items keep the name without the org's own namespace: a retrieve is asked by it, and its files have it.
    const [categories, templates] = await Promise.all([
      asOwn(session, queryAll(session, 'SELECT Id, DeveloperName, MasterLabel, Description, NamespacePrefix FROM RecordAlertCategory').catch(none)),
      asOwn(session, queryAll(session, 'SELECT Id, DeveloperName, MasterLabel, Subject, Description, RecordAlertCategoryId, NamespacePrefix FROM RecordAlertTemplate').catch(none)),
    ]);
    if (!categories.length && !templates.length) return groupRecordAlerts([], []);
    // Hidden translations: Translation Workbench is off. Another failure is an error (the caller warns), not every text untranslated.
    const [categoryLocal, templateLocal] = await Promise.all([
      categories.length ? queryAll(session, 'SELECT ParentId, Language, Value FROM RecordAlertCategoryLocalization').catch(noTranslations) : [],
      templates.length ? queryAll(session, 'SELECT ParentId, Language, Value FROM RecordAlertTemplateLocalization').catch(noTranslations) : [],
    ]);
    return groupRecordAlerts(categories, templates, categoryLocal, templateLocal);
  });
}

/**
 * The Translations files of `languages`, cut to the org's own record alert categories and templates (one retrieve):
 * { language → parseRecordAlertTranslations }. A language Salesforce leaves out is null. Kept 5 minutes per language set.
 */
export function loadRecordAlertFields(session, setup, languages, { refresh = false, pollMs } = {}) {
  const codes = [...new Set((languages || []).filter((c) => LANGUAGE.test(c || '')))].sort();
  const names = ownRecordAlertNames(setup);
  if (!codes.length || (!names.RecordAlertCategory.length && !names.RecordAlertTemplate.length)) return Promise.resolve({});
  const key = `${session.host}|${codes.join(',')}|${names.RecordAlertCategory.join(',')}|${names.RecordAlertTemplate.join(',')}`;
  return cached(fieldCache, key, refresh, async () => {
    const files = await retrieveFiles(session, { ...names, Translations: codes }, pollMs ? { pollMs } : {});
    return Object.fromEntries(codes.map((c) => [c, parseRecordAlertTranslations(files.get(`translations/${c}.translation`) ?? null)]));
  });
}
