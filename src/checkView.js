// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "Check this page" results in their own tab (issue #116): what background.js keeps of a finished check, and the
// filter, sort and CSV of that tab (checkTab.js). Pure (the store is passed in), so it is unit tested.
import './panelText.js';
import { buildGotoUrl } from './locator.js';
import { csvCell } from './report.js';

const { KIND_TEXT, statusText } = globalThis.sftlPanelText;

export const CHECK_PREFIX = 'check:';
/** Checks kept in chrome.storage.session (10 MB in all, gone when the browser closes), so a results tab can be reloaded. */
export const CHECKS_KEPT = 5;

/** The results tab's address for a kept check. */
export const checkPath = (id) => `src/check.html?id=${encodeURIComponent(id)}`;

/** What the results tab shows of a card, without the lookup's own data. */
const slimCard = ({ source, title, subtitle, steps, notes, goto, linkText, url, copy }) => ({ source, title, subtitle, steps, notes, goto, linkText, url, copy });

/** One finished check as it is kept. page: { url, title, tabId }; result: what the panel shows of it. */
export function checkSnapshot(page, result, at = Date.now()) {
  return { ...result, id: `${at}-${page.tabId}`, at, page, rows: result.rows.map((r) => ({ ...r, card: r.card && slimCard(r.card) })) };
}

/** Keeps `snapshot` in `store` with the newest others, CHECKS_KEPT in all. No room: it alone is kept. Returns its id. */
export async function keepCheck(store, snapshot) {
  const others = Object.entries(await store.get(null))
    .filter(([k]) => k.startsWith(CHECK_PREFIX))
    .sort(([, a], [, b]) => b.at - a.at)
    .map(([k]) => k);
  const old = others.slice(CHECKS_KEPT - 1);
  if (old.length) await store.remove(old);
  const entry = { [CHECK_PREFIX + snapshot.id]: snapshot };
  try {
    await store.set(entry);
  } catch {
    await store.remove(others);
    await store.set(entry);
  }
  return snapshot.id;
}

/** The kept check `id`, or null. */
export async function loadCheck(store, id) {
  const key = CHECK_PREFIX + id;
  return (id && (await store.get(key))[key]) || null;
}

export const kindText = (row) => KIND_TEXT[row.kind] || 'Text';

/** Where a row is translated: its card's place. A "No match found" row names the closest text. */
export const placeText = (row) => (row.card ? `${row.status === 'nomatch' ? 'Closest text: ' : ''}${row.card.source}` : '');

/** Rows with `status` ('' is every one) that hold `search` in any column. */
export function filterRows(rows, { status = '', search = '' } = {}) {
  const q = search.trim().toLowerCase();
  const texts = (r) => [r.text, kindText(r), statusText(r), r.card?.source, r.card?.title, r.card?.subtitle, r.card?.copy];
  return rows.filter((r) => (!status || r.status === status) && (!q || texts(r).some((v) => String(v || '').toLowerCase().includes(q))));
}

const SORT_VALUE = { text: (r) => r.text, kind: kindText, status: statusText, place: (r) => `${placeText(r)} ${r.card?.title || ''}` };

/** Rows by one column, or in the check's own order (work first) when `key` is null. */
export function sortRows(rows, key, dir = 'asc') {
  const value = SORT_VALUE[key];
  if (!value) return rows;
  const sign = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => sign * String(value(a) || '').localeCompare(String(value(b) || ''), undefined, { numeric: true, sensitivity: 'base' }));
}

/** The row's translation page in `lang`, else its own page, or ''. A "No match found" row has none: its card is another text. */
export function rowPage(row, origin, lang, orgDefault) {
  const c = row.card;
  if (!c || row.status === 'nomatch') return '';
  const path = (c.goto && buildGotoUrl(c.goto, lang, orgDefault)?.path) || (c.linkText && c.url);
  return path ? new URL(path, origin).href : '';
}

/** Rows as CSV, in the form of the missing translations report: CRLF, and a BOM so Excel reads accents. */
export function checkCsv(rows, { pageOf = () => '', separator = ',' } = {}) {
  const lines = [
    ['Text', 'Kind', 'Status', 'Where it is translated', 'Item', 'API name', 'Page'],
    ...rows.map((r) => [r.text, kindText(r), statusText(r), placeText(r), r.card?.title, r.card?.copy, pageOf(r)]),
  ];
  return '﻿' + lines.map((cells) => cells.map(csvCell).join(separator)).join('\r\n') + '\r\n';
}
