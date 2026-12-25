// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Data Cloud data connectors (issue #24): white-labeled connectors (Metadata API DataConnector, API 64.0+). Translation
// Workbench lists four components: Data Connector (aspects Field Label, Description, Help Text), Data Connector
// Attribute (Field Label, Error Message, Informational Message, Input Label; its Object list is the connector), Data
// Connector Attribute Option (no aspect; its Object list is the attribute) and Data Connector Error. Read-only.
//
// Dev org, Dec 2026:
// - The Tooling API lists the texts as typed (DataConnector, DataConnectorAttribute, DataConnectorAttributeOpt,
//   DataConnectorError). LocalizedValue holds one row per translated text, with no field to say which text it is.
// - A DataConnector file names each translation's aspect (Master, Description, Help, InputLabel, InfoMessage,
//   ErrorMessage), so one retrieve of the org's own connectors gives every text in every language.
// - The Translations file is not used: it gave an attribute's Input Label translation as its label too, while
//   Translation Workbench and the DataConnector file had both right.
// - Only connectors that override a Salesforce connector can be made (Override feature), so an attribute, option or
//   error re-labels the parent connector's.

import { asOwn, queryAll } from './sfApi.js';
import { retrieveFiles } from './metadataRetrieve.js';
import { DATA_CONNECTOR_TEXTS, DATA_CONNECTOR_COMPONENT } from './locator.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

export { DATA_CONNECTOR_TEXTS, DATA_CONNECTOR_COMPONENT };

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) =>
  String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return XML_ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
const TAG = (tag) => new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'g');
const blocks = (xml, tag) => [...String(xml || '').matchAll(TAG(tag))].map((m) => m[1]);
const without = (xml, tag) => String(xml || '').replace(TAG(tag), '');
function value(xml, tag) {
  const m = TAG(tag).exec(String(xml || ''));
  if (!m) return null;
  const t = decode(m[1].replace(/<!--[\s\S]*?-->/g, '')).trim();
  return t || null;
}

/** The `<translations>` of one part (its children already cut out) → { field → { language → text } }. */
function translationsOf(xml, kind) {
  const out = {};
  for (const b of blocks(xml, 'translations')) {
    const t = DATA_CONNECTOR_TEXTS[kind].find((x) => x.fileAspect === value(b, 'aspect'));
    const lang = value(b, 'language');
    const text = value(b, 'value');
    if (t && lang && text) (out[t.field] ||= {})[lang] = text;
  }
  return out;
}

/**
 * One DataConnector file (the inside of its root element, as retrieveFiles gives it) → { connector: { field → {
 * language → text } }, parts: { fullName → { field → { language → text } } } } for its attributes, options and
 * errors. Null for no file. Pure.
 */
export function parseDataConnectorFile(xml) {
  if (xml == null) return null;
  const parts = {};
  for (const a of blocks(xml, 'attributes')) {
    for (const o of blocks(a, 'options')) {
      const name = value(o, 'fullName');
      if (name) parts[name] = translationsOf(o, 'option');
    }
    const name = value(without(a, 'options'), 'fullName');
    if (name) parts[name] = translationsOf(without(a, 'options'), 'attribute');
  }
  for (const e of blocks(xml, 'errors')) {
    const name = value(e, 'fullName');
    if (name) parts[name] = translationsOf(e, 'error');
  }
  return { connector: translationsOf(without(without(xml, 'attributes'), 'errors'), 'connector'), parts };
}

/**
 * Tooling rows → one list of parts, each { kind, Id, DeveloperName, NamespacePrefix, texts: { field → text as typed },
 * connector: { Id, DeveloperName, MasterLabel, NamespacePrefix }, attribute (an option's: { Id, MasterLabel }), local:
 * [{ Language, Value }] (LocalizedValue rows: a translated text, its aspect unknown), tr: null (filled by
 * withDataConnectorTranslations: { field → { language → text } }) }. Parts of an unlisted connector are left out. Pure.
 */
export function groupDataConnectors({ connectors = [], attributes = [], options = [], errors = [], localized = [] } = {}) {
  const local = new Map();
  for (const l of localized || []) if (l?.ParentId && l.Value) (local.get(l.ParentId) || local.set(l.ParentId, []).get(l.ParentId)).push({ Language: l.Language, Value: l.Value });
  const conn = new Map((connectors || []).map((c) => [c.Id, c]));
  const attr = new Map((attributes || []).filter((a) => conn.has(a.DataConnectorId)).map((a) => [a.Id, a]));
  const part = (kind, row, connector, extra = {}) => ({
    kind,
    Id: row.Id,
    DeveloperName: row.DeveloperName,
    NamespacePrefix: row.NamespacePrefix || null,
    texts: Object.fromEntries(DATA_CONNECTOR_TEXTS[kind].map((t) => [t.field, row[t.master] || null])),
    connector: { Id: connector.Id, DeveloperName: connector.DeveloperName, MasterLabel: connector.MasterLabel, NamespacePrefix: connector.NamespacePrefix || null },
    ...extra,
    local: local.get(row.Id) || [],
    tr: null,
  });
  const items = [];
  for (const c of conn.values()) items.push(part('connector', c, c));
  for (const a of attr.values()) items.push(part('attribute', a, conn.get(a.DataConnectorId)));
  for (const o of options || []) {
    const a = attr.get(o.DataConnectorAttributeId);
    if (a) items.push(part('option', o, conn.get(a.DataConnectorId), { attribute: { Id: a.Id, MasterLabel: a.MasterLabel } }));
  }
  for (const e of errors || []) if (conn.has(e.DataConnectorId)) items.push(part('error', e, conn.get(e.DataConnectorId)));
  return { items };
}

/** API names of the org's own connectors, to retrieve (a package's is not retrieved: the report leaves them out). */
export function ownConnectorNames(setup) {
  return (setup?.items || []).filter((i) => i.kind === 'connector' && !i.NamespacePrefix && API_NAME.test(i.DeveloperName || '')).map((i) => i.DeveloperName).sort();
}

/**
 * The setup with each own connector's parsed file (`files`: { connector API name → parseDataConnectorFile }): every
 * part of a connector that was read gets `tr` ({} when it has no translation). Pure.
 */
export function withDataConnectorTranslations(setup, files) {
  if (!setup) return setup;
  return {
    items: setup.items.map((it) => {
      const file = it.connector.NamespacePrefix ? null : files?.[it.connector.DeveloperName];
      if (!file) return it;
      return { ...it, tr: (it.kind === 'connector' ? file.connector : file.parts[it.DeveloperName]) || {} };
    }),
  };
}

const setupCache = new Map();
const fileCache = new Map();
function cached(cache, key, refresh, load) {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = load();
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** Forget what was read for an org ("Refresh org data"). */
export function forgetDataConnectors(host) {
  for (const cache of [setupCache, fileCache]) for (const k of [...cache.keys()]) if (k === host || k.startsWith(`${host}|`)) cache.delete(k);
}

/**
 * The org's data connectors with their attributes, options and errors, and their LocalizedValue rows (`localized`
 * false: none, for the report, which reads every translation from the connector files). An org on an API version or
 * edition without them answers INVALID_TYPE or "not supported": { items: [] }. Kept 5 minutes.
 */
export function loadDataConnectors(session, { refresh = false, localized = true } = {}) {
  // A type the org does not have is no connectors. A missing field is an error (the caller warns), not every part gone.
  const none = (e) => {
    if (e?.status === 401) throw e;
    if (/not supported|INVALID_TYPE/i.test(e?.message || '')) return [];
    throw e;
  };
  // Own items keep the name without the org's own namespace: a retrieve is asked by it, and its files have it.
  const q = (soql) => asOwn(session, queryAll(session, soql, { tooling: true }).catch(none));
  return cached(setupCache, localized ? session.host : `${session.host}|nolocal`, refresh, async () => {
    const connectors = await q('SELECT Id, DeveloperName, MasterLabel, Description, SupportMessage, NamespacePrefix FROM DataConnector');
    if (!connectors.length) return groupDataConnectors({});
    const [attributes, options, errors] = await Promise.all([
      q('SELECT Id, DeveloperName, MasterLabel, Placeholder, Tooltip, ValidationMessageError, DataConnectorId, NamespacePrefix FROM DataConnectorAttribute'),
      q('SELECT Id, DeveloperName, MasterLabel, DataConnectorAttributeId, NamespacePrefix FROM DataConnectorAttributeOpt'),
      q('SELECT Id, DeveloperName, MasterLabel, DataConnectorId, NamespacePrefix FROM DataConnectorError'),
    ]);
    // Parts read but their translations refused: an error (the caller warns), not every text untranslated.
    const ids = [...connectors, ...attributes, ...options, ...errors].map((r) => r.Id).filter((id) => /^[A-Za-z0-9]{15,18}$/.test(id || ''));
    const rows = [];
    for (let i = 0; localized && i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200).map((id) => `'${id}'`).join(',');
      rows.push(...(await queryAll(session, `SELECT ParentId, Language, Value FROM LocalizedValue WHERE ParentId IN (${chunk})`, { tooling: true })));
    }
    return groupDataConnectors({ connectors, attributes, options, errors, localized: rows });
  });
}

/**
 * The org's own connector files (one retrieve): { API name → parseDataConnectorFile }. A connector Salesforce leaves
 * out is absent. Kept 5 minutes.
 */
export function loadDataConnectorFiles(session, setup, { refresh = false, pollMs } = {}) {
  const names = ownConnectorNames(setup);
  if (!names.length) return Promise.resolve({});
  return cached(fileCache, `${session.host}|${names.join(',')}`, refresh, async () => {
    const files = await retrieveFiles(session, { DataConnector: names }, pollMs ? { pollMs } : {});
    const out = {};
    for (const n of names) {
      const parsed = parseDataConnectorFile(files.get(`dataconnectors/${n}.dataconnector`) ?? null);
      if (parsed) out[n] = parsed;
    }
    return out;
  });
}
