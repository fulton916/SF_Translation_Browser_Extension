// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// An org with a registered namespace of its own (issue #116). Its own items carry that prefix, as a package's do:
// Account.acme__SLA__c is the org's own field when the org's namespace is acme. Pure, unit tested. `own` is always the
// org's namespace (sfApi.js loadOwnNamespace), or null: every function then changes nothing.
//
// How Salesforce names an own item there (Developer Edition org with a namespace, Dec 2026):
// - describe, readMetadata names and what they return: with the prefix (acme__SLA__c, "Account-acme__Account Layout").
//   readMetadata of the name without it returns nothing. Translation files have names of their own (translationRead.js).
// - SOQL and Tooling rows: NamespacePrefix 'acme' and a name without it (Name, DeveloperName, ApiName).
// - listMetadata: the name without it, and <namespacePrefix>acme</namespacePrefix>.
// - retrieve: asked for without it, and the files (their names, and the names in a Translations file) have none.
// The panel and the report name an own item with the prefix, as readMetadata and a save need it.

/**
 * Namespace of a packaged API name: "acme__Region__c" → "acme", "Region__c" and "Region__pc" (#136) → null. An item with
 * the org's own namespace (`own`) is no package item: null.
 */
export function namespaceOf(apiName, own = null) {
  const parts = String(apiName || '').split('.').pop().split('__');
  const custom = parts.length === 2 && parts[0] && !/^(c|pc|r|mdt|e|x|b|s|kav|share|history|feed|chn|dt)$/i.test(parts[1]);
  const ns = parts.length >= 3 || custom ? parts[0] : null;
  return ns && ns !== own ? ns : null;
}

/** An own item's name with the org's prefix: "SLA__c" → "acme__SLA__c". A name that has it stays as it is. */
export function qualify(name, own) {
  return !own || !name || String(name).startsWith(`${own}__`) ? name : `${own}__${name}`;
}

/** qualify, for an API name that may be a package's ("pkg__Region__c" stays as it is). */
export function inNamespace(name, own) {
  return namespaceOf(name) ? name : qualify(name, own);
}

/** A name without the org's own prefix: "acme__SLA__c" → "SLA__c". Any other name stays as it is. */
export function plainName(name, own) {
  return own && String(name ?? '').startsWith(`${own}__`) ? String(name).slice(own.length + 2) : name;
}

/** Whether an API name is a package's: a prefix that is not the org's own. */
export const isPackaged = (name, own = null) => String(plainName(name, own) ?? '').includes('__');

/** SOQL: the rows that are the org's own. Without a namespace, "NamespacePrefix = null". */
export function ownWhere(own, column = 'NamespacePrefix') {
  return own ? `(${column} = null OR ${column} = '${own}')` : `${column} = null`;
}

/** SOQL: the column ownRows needs, for a query that does not select it. Empty without a namespace. */
export const ownColumn = (own) => (own ? ', NamespacePrefix' : '');

/**
 * Query rows with the org's own ones as in an org without a namespace: NamespacePrefix null, and the API name in
 * column `name` with its prefix (left out: the name stays as it is). Package rows stay as they are.
 */
export function ownRows(rows, own, name = null) {
  if (!own) return rows;
  return (rows || []).map((r) => (r?.NamespacePrefix === own ? { ...r, NamespacePrefix: null, ...(name ? { [name]: qualify(r[name], own) } : {}) } : r));
}

/**
 * A listMetadata full name of an own item as readMetadata takes it: "Account-Account Layout" →
 * "Account-acme__Account Layout" (Layout), "Widget__c.Review" → "acme__Widget__c.acme__Review", "Review" → "acme__Review".
 */
export function qualifyFullName(type, fullName, own) {
  if (!own || !fullName) return fullName;
  const at = String(fullName).indexOf(type === 'Layout' ? '-' : '.');
  if (at < 0) return qualify(fullName, own);
  const parent = fullName.slice(0, at);
  return `${parent.includes('__') ? inNamespace(parent, own) : parent}${fullName[at]}${qualify(fullName.slice(at + 1), own)}`;
}

/**
 * The name readMetadata takes for a translation file with the org's translations in it (translationRead.js):
 * "Account-fr" → "Account-acme__fr", the standard value set file "LeadSource-fr" → "acme__LeadSource-fr".
 */
export function translationReadName(type, fullName, own) {
  if (type === 'StandardValueSetTranslation') return qualify(fullName, own);
  const at = type === 'CustomObjectTranslation' ? String(fullName).lastIndexOf('-') + 1 : 0;
  return at ? fullName.slice(0, at) + qualify(fullName.slice(at), own) : fullName;
}

/**
 * The name upsertMetadata takes for a translation file: an own object's without the prefix ("Widget__c-fr"). With it,
 * Salesforce takes the object for one named "c" and refuses the save. The items in the file keep theirs.
 */
export const translationSaveName = (type, fullName, own) => (type === 'CustomObjectTranslation' ? plainName(fullName, own) : fullName);

/** The inside of a retrieved Translations file with the org's prefix on each own item's name, as readMetadata names it. */
export function withOwnNames(xml, own) {
  let depth = 0; // 1: an item (<customTabs>), 2: its own elements; deeper names are parts of it (a flow's screen)
  return String(xml).replace(/<!--[\s\S]*?-->|<(\/?)([\w:-]+)[^>]*?(\/?)>([^<]*)/g, (all, close, tag, empty, text) => {
    if (!tag || empty) return all;
    depth += close ? -1 : 1;
    if (close || depth !== 2 || !/^(name|fullName)$/.test(tag) || !text.trim()) return all;
    return `<${tag}>${inNamespace(text.trim(), own)}`;
  });
}

/** Row and parent names to look for on the Workbench page, each own name also without its prefix. */
export function withPlainNames(names, own) {
  return own ? [...new Set((names || []).flatMap((n) => [n, plainName(n, own)]))] : names;
}
