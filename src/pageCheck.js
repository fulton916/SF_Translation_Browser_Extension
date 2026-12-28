// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "Check this page" (issue #82): the texts every frame of a page shows (src/pageTexts.js), looked up a few at a
// time with the same lookup as a right-click (background.js), one row per text. Pure, so it is unit tested.
import { normalize, dropCount, languageName, SOURCE, htmlLines, htmlToText } from './locator.js';
import { siteOrgHost } from './hosts.js';

/** Most texts one check looks up: a busy record page shows about 100, the busiest several hundred. */
export const CHECK_LIMIT = 500;
/** Lookups at the same time. Each is a few API calls, most of them cached after the first text. */
export const CHECK_CONCURRENCY = 6;
/** How long a text's result is reused by the next check of a page in the same place ("Check again" reads anew). */
export const CHECK_CACHE_MS = 5 * 60 * 1000;

const PICKLIST = /^(picklist|multipicklist)$/;

/**
 * One list of texts from every frame, top frame first, then page order. A field value is kept only when its
 * field is a picklist (`fieldType('Account.Industry')` gives the describe type, or null when unknown): every
 * other value is record data. A multi-select value ("A;B") becomes one text per value. One row per text (the
 * first one wins), at most `limit`.
 * frames: [{ frameId, url, texts: [{ text, kind, field, hints }] }].
 */
export function pageItems(frames, fieldType = () => null, { limit = CHECK_LIMIT } = {}) {
  const seen = new Set();
  const items = [];
  let duplicates = 0;
  let values = 0;
  const ordered = [...(frames || [])].sort((a, b) => Number(a.frameId !== 0) - Number(b.frameId !== 0));
  for (const frame of ordered) {
    for (const t of frame.texts || []) {
      let texts = [t.text];
      if (t.kind === 'value') {
        const type = t.field ? fieldType(t.field) : null;
        if (!PICKLIST.test(type || '')) {
          values++;
          continue;
        }
        if (type === 'multipicklist') texts = String(t.text).split(';');
      }
      for (const text of texts) {
        const key = normalize(text);
        if (!key) continue;
        if (seen.has(key)) {
          duplicates++;
          continue;
        }
        seen.add(key);
        items.push({ text: String(text).trim(), kind: t.kind === 'value' ? 'picklist value' : t.kind || 'text', field: t.field || null, hints: t.hints || {}, frameUrl: frame.url || null, valueField: t.kind === 'value' ? t.field : null });
      }
    }
  }
  return { items: items.slice(0, limit), found: items.length, overLimit: Math.max(0, items.length - limit), duplicates, values };
}

/**
 * The checked texts ([[item, result]]) without list-count twins (issue #188). The page lists "Contacts" and
 * "Contacts (3)" as two texts; the lookup drops a list count (`result.lookedUp`, locator.js pageText), so the two
 * are one text and the first one stays. "Tier (1)" and "Tier (2)" are labels of the org: each keeps its number
 * and its own row.
 */
export function mergeCounted(checked) {
  const seen = new Set();
  return (checked || []).filter(([item, result]) => {
    const key = normalize(result?.lookedUp ?? item.text);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What the lookups of a check could not read (their warnings), each once, in the order met (issue #188). */
export function checkWarnings(results) {
  return [...new Set((results || []).flatMap((r) => r?.warnings || []))];
}

/** Objects of the record fields with a value on the page (their describes say which fields are picklists). */
export function valueObjects(frames) {
  const fields = (frames || []).flatMap((f) => f.texts || []).filter((t) => t.kind === 'value' && t.field).map((t) => t.field.split('.')[0]);
  return [...new Set(fields)];
}

/**
 * Runs `worker(item, i)` on every item, `concurrency` at a time, in page order. Stops starting new ones once
 * `isCancelled()` is true: their slots stay undefined. A worker that throws gives { error }.
 */
export async function runPool(items, worker, { concurrency = CHECK_CONCURRENCY, isCancelled = () => false, onDone = () => {} } = {}) {
  const out = new Array(items.length);
  let next = 0;
  async function lane() {
    while (next < items.length && !isCancelled()) {
      const i = next++;
      try {
        out[i] = await worker(items[i], i);
      } catch (e) {
        out[i] = { error: e?.message || String(e) };
      }
      onDone(i, out[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane));
  return out;
}

/**
 * Lookup results by text, for `ttl` ms. The key holds the org, the page's place (record page of an object, a
 * Setup page), the language and, for a picklist value, its field: the same text elsewhere can mean another thing.
 */
export function textCache({ ttl = CHECK_CACHE_MS, max = 3000, now = () => Date.now() } = {}) {
  const map = new Map();
  return {
    key: (scope, language, item) => `${scope}|${language || ''}|${item.valueField ? `value:${item.valueField}` : 'text'}|${normalize(item.text)}`,
    get(k) {
      const hit = map.get(k);
      if (!hit) return null;
      if (now() - hit.at > ttl) {
        map.delete(k);
        return null;
      }
      return hit.value;
    },
    set(k, value) {
      map.set(k, { at: now(), value });
      if (map.size > max) map.delete(map.keys().next().value);
    },
    /** Forget one org's results (prefix: its scope's host), or all. */
    clear(prefix = '') {
      for (const k of [...map.keys()]) if (k.startsWith(prefix)) map.delete(k);
    },
    get size() {
      return map.size;
    },
  };
}

/** Where a page is, for the cache: host plus the path without record Ids (/lightning/r/Account/view). */
export function pageScope(url) {
  try {
    const u = new URL(url);
    // A site's record address names no object (/s/detail/<Id>, issue #94): the Id's first 3 characters tell it.
    const kept = siteOrgHost(u.host) ? '/$1' : '';
    return u.host + u.pathname.replace(/\/([a-zA-Z0-9]{3})[a-zA-Z0-9]{12}([a-zA-Z0-9]{3})?(?=\/|$)/g, kept);
  } catch {
    return String(url || '');
  }
}

const isCustom = (api) => /__p?c$/.test(api || ''); // __pc: a Contact field on a person account (#136)

/** A flow text as the page can show it: rich text as a whole and line by line. */
const flowShown = (s) => (!s ? [] : /</.test(s) ? [htmlToText(s), ...htmlLines(s)] : [s]);

/**
 * The master (org default language) texts of a card's item, from the master describes: custom fields, custom
 * objects, record types and the values of custom picklists. Salesforce translates its own standard items itself.
 * A flow text card (#88) holds its own master text.
 */
export function masterTexts(card, masters = {}) {
  const key = String(card?.key || '');
  if (card?.flowText) return flowShown(card.flowText.master);
  let m;
  if ((m = /^field:([^.]+)\.(.+)$/.exec(key)) && isCustom(m[2])) {
    return [masters[m[1]]?.fields?.find((f) => f.name === m[2])?.label].filter(Boolean);
  }
  if ((m = /^picklist:([^.]+)\.([^.]+)\.(.+)$/.exec(key)) && isCustom(m[2])) {
    const f = masters[m[1]]?.fields?.find((x) => x.name === m[2]);
    return [f?.picklistValues?.find((pv) => pv.value === m[3])?.label].filter(Boolean);
  }
  if ((m = /^object:(.+)$/.exec(key)) && isCustom(m[1])) return [masters[m[1]]?.label, masters[m[1]]?.labelPlural].filter(Boolean);
  if ((m = /^rt:([^.]+)\.(.+)$/.exec(key))) return [masters[m[1]]?.recordTypeInfos?.find((r) => r.developerName === m[2])?.name].filter(Boolean);
  return [];
}

/** Objects whose master describe can show a card's master text (see masterTexts). */
export function masterObjects(cards) {
  const out = new Set();
  for (const c of cards || []) {
    const m = /^(?:field|picklist|object|rt):([A-Za-z0-9_]+)/.exec(String(c?.key || ''));
    if (m && (c.key.startsWith('rt:') || /__p?c(\.|$)/.test(c.key.slice(c.key.indexOf(':') + 1)))) out.add(m[1]);
  }
  return [...out];
}

/**
 * Why the text has no translation in the language it is viewed in, or null. Only when that language is not
 * the org default: a custom label with no translation in it, or a text that equals its item's master text.
 */
export function languageGap(text, card, language = {}, masters = {}) {
  const { user, orgDefault } = language || {};
  if (!card || !user || !orgDefault || user === orgDefault) return null;
  if (card.goto?.page === 'label') {
    if (card.goto.masterLanguage === user || card.goto.existing?.[user]) return null;
    return card.goto.unread ? `${languageName(user)} translation not read` : `No ${languageName(user)} translation`;
  }
  // With its number in brackets first; without it (a list count) when nothing has the number.
  const shown = [normalize(text), normalize(dropCount(text))];
  // A flow text whose translation is the same words as its master text is translated.
  if (flowShown(card.flowText?.translation).some((t) => shown.includes(normalize(t)))) return null;
  if (masterTexts(card, masters).some((t) => shown.includes(normalize(t)))) return `Shows the ${languageName(orgDefault)} text`;
  return null;
}

/** A card that says where the text is: confirmed, or the exact text of one item. */
const isFound = (r) => r.confidence === 'confirmed' || r.confidence === 'exact';

/**
 * One row of the check: the text, its top card and a status.
 * status: 'admin' (Admin work required), 'missing' (no translation in the language viewed; note says which),
 * 'nomatch' (no card found it), 'error' (lookup failed), 'salesforce' (Owned by Salesforce) or 'ok'.
 */
export function rowFor(item, result, masters = {}) {
  const base = { text: item.text, kind: item.kind, field: item.field || null };
  if (!result || result.error) return { ...base, status: 'error', note: result?.error || 'Not checked', card: null, more: 0 };
  const results = result.results || [];
  const card = results[0] || null;
  const more = Math.max(0, results.length - 1) + (result.overflow || []).reduce((n, k) => n + k.cards.length, 0);
  if (!card) return { ...base, status: 'nomatch', note: null, card: null, more };
  // Admin work and Salesforce's own text: what the top card says, however it was found (a Setup page is
  // Salesforce text from the page area alone).
  if (card.source === SOURCE.NOT_TRANSLATABLE) return { ...base, status: 'admin', note: null, card, more };
  const gap = languageGap(item.text, card, result.language, masters);
  // A translation that was not read (issue #138) is "Not checked", not counted as untranslated.
  if (gap) return { ...base, status: card.goto?.unread ? 'error' : 'missing', note: gap, card, more };
  if (card.source === SOURCE.SALESFORCE) return { ...base, status: 'salesforce', note: null, card, more };
  if (!isFound(card)) return { ...base, status: 'nomatch', note: null, card, more };
  return { ...base, status: 'ok', note: null, card, more };
}

const STATUS_RANK = { admin: 0, missing: 0, nomatch: 1, error: 1, ok: 2, salesforce: 3 };

/** Rows that need work first (Admin work required, no translation in the language viewed), then page order. */
export function orderRows(rows) {
  return (rows || [])
    .map((r, i) => [r, i])
    .sort(([a, i], [b, j]) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || i - j)
    .map(([r]) => r);
}

/** How many rows have each status. */
export function countRows(rows) {
  const out = { admin: 0, missing: 0, nomatch: 0, error: 0, ok: 0, salesforce: 0 };
  for (const r of rows || []) out[r.status] = (out[r.status] || 0) + 1;
  return out;
}
