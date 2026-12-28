// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// What an Experience Cloud site page says about itself (issue #94): its language, its object and record, and the
// fields its record forms show. Checked live on an LWR and an Aura site, Dec 2026. Pure or DOM-only, unit tested.

import { displayLabels } from './locator.js';

// Salesforce language codes that differ from the page's lang attribute, and languages Salesforce only has with a country.
const LANGUAGE = { he: 'iw', id: 'in', nb: 'no', en: 'en_US', pt: 'pt_BR', zh: 'zh_CN', nl: 'nl_NL' };
// Languages with a country that have their own translations; any other country uses the plain language (es-AR: es).
const WITH_COUNTRY = new Set(['en_US', 'en_GB', 'en_AU', 'en_CA', 'fr_BE', 'fr_CA', 'de_AT', 'de_CH', 'es_MX', 'pt_BR', 'pt_PT', 'zh_CN', 'zh_TW', 'nl_NL']);

/**
 * The Salesforce language of a page: <html lang="en-US"> is en_US, "fr" and "fr-FR" are fr. Null when it names none.
 * `known`: the languages this org uses (the admin's, the org default, the active ones). A country in it is kept: es-AR is
 * es_AR there, and es elsewhere.
 */
export function siteLanguage(lang, known = []) {
  const m = /^([a-z]{2,3})(?:[-_]([a-z]{2}))?$/i.exec(String(lang || '').trim());
  if (!m) return null;
  const base = m[1].toLowerCase();
  const full = m[2] ? `${base}_${m[2].toUpperCase()}` : null;
  return full && (WITH_COUNTRY.has(full) || known.includes(full)) ? full : LANGUAGE[base] || base;
}

/**
 * The object and record in a site address, or null. Aura: /s/detail/<Id>, /s/case/<Id>/title, /s/recordlist/Case/Default.
 * LWR: /account/<Id>/title. The path names an object only on a list; a record's object is told by its Id's first 3
 * characters. `objects`: org.objects, with their keyPrefix.
 */
export function siteRecord(url, objects) {
  let parts;
  try {
    parts = new URL(url || '').pathname.split('/').filter(Boolean);
  } catch {
    return null;
  }
  for (const p of parts) {
    // A page name can have 15 letters too: a record Id has a digit.
    if (!/^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(p) || !/\d/.test(p)) continue;
    const hits = (objects || []).filter((o) => o.keyPrefix && p.startsWith(o.keyPrefix));
    if (hits.length === 1) return { object: hits[0].name, id: p }; // a few prefixes belong to more than one object
  }
  const list = (objects || []).find((o) => parts.includes(o.name));
  return list ? { object: list.name, id: null } : null;
}

/**
 * A describe with its field labels in the site's language (`shown`, from sfApi.loadMasterDescribe). A copy. The object's
 * own name stays in the admin's language: the cards name rows of Setup, which the admin sees in it.
 */
export function inSiteLanguage(d, shown) {
  if (!d || !shown) return d;
  const fields = new Map(shown.fields.map((f) => [f.name, f]));
  return {
    ...d,
    fields: (d.fields || []).map((f) => {
      const s = fields.get(f.name);
      if (!s?.label) return f;
      const values = new Map((s.picklistValues || []).map((v) => [v.value, v.label]));
      // The other labels a page shows ("Phone" for "Account Phone", "Account Owner") are built from the object's name:
      // here the site's name for it, since `d` keeps the admin's.
      const layoutLabels = displayLabels({ label: shown.label || d.label }, { ...f, label: s.label, layoutLabels: null }).filter((l) => l !== s.label);
      return { ...f, label: s.label, ...(layoutLabels.length ? { layoutLabels } : {}), picklistValues: (f.picklistValues || []).map((v) => ({ ...v, label: values.get(v.value) || v.label })) };
    }),
  };
}

/**
 * Runs in the page itself (chrome.scripting, world MAIN), so it must not use anything outside it. A record form on a
 * site (lightning-record-view-form, lightning-output-field) has no field name in its markup: only the page's own
 * scripts can read the elements' properties. Writes "Object.Field" on each field element, for targetCapture.js to read.
 */
export function markSiteFields(root = document) {
  const NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
  // A schema import is an object: { fieldApiName, objectApiName }.
  const read = (el, prop) => {
    try {
      return el[prop];
    } catch {
      return null;
    }
  };
  const stack = [[root.body || root, null]];
  for (let n = 0; stack.length && n < 50000; n++) {
    let [el, object] = stack.pop();
    const tag = el.tagName || '';
    if (/^LIGHTNING-RECORD-((VIEW|EDIT)-)?FORM$/.test(tag)) {
      const o = read(el, 'objectApiName');
      object = o?.objectApiName || o || null;
    } else if (/^LIGHTNING-(OUTPUT|INPUT)-FIELD$/.test(tag)) {
      const f = read(el, 'fieldName');
      const field = f?.fieldApiName || f;
      if (NAME.test(object || '') && NAME.test(field || '')) el.setAttribute('data-sftl-field', `${object}.${field}`);
      else el.removeAttribute('data-sftl-field');
    }
    for (const kid of [...(el.shadowRoot?.children || []), ...(el.children || [])]) stack.push([kid, object]);
  }
}
