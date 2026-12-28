// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Keeps the report's runs for "What changed since the last run" (issue #76) small enough for extension storage
// (10 MB): in a large org one language's item names are about 1 MB, and the same in every language (issue #128).
//
// What is kept, all under `sftl:report-runs:<org Id>:`
// - `list:<id>`: the item keys of a run, once for all its languages, as compressed text. `id` is a hash of them.
// - `<language>`: { options key → { at, options, notChecked, list: <id>, states } }. `states`: one character per
//   item of the list, compressed: TRANSLATED, MISSING or ABSENT (the language's run did not have the item).
// Before v0.3.50 a language's run held its own keys: { at, options, notChecked, t: [keys], m: [keys] }, the form
// compareRun uses. Those are still read, and change to the new form the next time a run of the org is kept.
// `store`: chrome.storage.local, or a stand-in in tests.

import { RUNS_PREFIX, keepSnapshot, runsKey } from './reportCompare.js';

const ABSENT = '0';
const TRANSLATED = '1';
const MISSING = '2';

async function through(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Text → gzip → base64, as extension storage keeps text only. */
export async function pack(text) {
  const bytes = await through(new TextEncoder().encode(text), new CompressionStream('gzip'));
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

export async function unpack(packed) {
  return new TextDecoder().decode(await through(Uint8Array.from(atob(packed), (c) => c.charCodeAt(0)), new DecompressionStream('gzip')));
}

const orgPrefix = (orgId) => `${RUNS_PREFIX}${orgId}:`;
const listKey = (orgId, id) => `${orgPrefix(orgId)}list:${id}`;
const isList = (key, orgId) => key.startsWith(listKey(orgId, ''));
/** A run that holds its own keys: one just made, or one kept before v0.3.50. */
const isPlain = (snapshot) => Array.isArray(snapshot?.t) || Array.isArray(snapshot?.m);

/** The storage keys of an org's kept runs: every language and every list. */
export async function keptRunKeys(store, orgId) {
  const names = store.getKeys ? await store.getKeys() : Object.keys(await store.get(null)); // getKeys: Chrome 130+
  return names.filter((k) => k.startsWith(orgPrefix(orgId)));
}

/** A kept run in the form compareRun uses ({ at, options, notChecked, t, m }), or null when it or its list is gone or damaged. */
async function toPlain(snapshot, keysOf) {
  if (isPlain(snapshot)) return snapshot;
  try {
    const [keys, states] = [await keysOf(snapshot.list), await unpack(snapshot.states)];
    if (keys.length !== states.length) return null;
    const { at, options, notChecked } = snapshot;
    return { at, options, notChecked, t: keys.filter((_, i) => states[i] === TRANSLATED), m: keys.filter((_, i) => states[i] === MISSING) };
  } catch {
    return null; // as if this run was never kept
  }
}

/**
 * The runs this computer kept of an org. Returns { orgId, entries, stored }: `entries` { code → { options key → run } }
 * of the languages in `codes`, for compareRun; `stored` the same for every language of the org, as kept, for writeRuns.
 */
export async function readRuns(store, orgId, codes) {
  const prefix = orgPrefix(orgId);
  // Languages and lists in one read, so another report tab cannot remove a list in between. A read that fails throws:
  // the page says so and keeps nothing, instead of taking the earlier runs for none.
  const names = await keptRunKeys(store, orgId);
  const got = names.length ? await store.get(names) : {};
  const stored = Object.fromEntries(Object.entries(got).filter(([k]) => !isList(k, orgId)).map(([k, entry]) => [k.slice(prefix.length), entry]));
  const lists = new Map(); // id → promise of its keys: the languages of a run share one
  const keysOf = (id) => {
    if (!lists.has(id)) lists.set(id, unpack(got[listKey(orgId, id)]).then(JSON.parse));
    return lists.get(id);
  };
  const entries = {};
  for (const code of codes) {
    const runs = await Promise.all(Object.entries(stored[code] || {}).map(async ([options, s]) => [options, await toPlain(s, keysOf)]));
    const readable = runs.filter(([, s]) => s);
    if (readable.length) entries[code] = Object.fromEntries(readable);
  }
  return { orgId, entries, stored };
}

async function hashOf(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes.subarray(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The list of `snapshots`' item keys: { id, keys, packed }. */
async function makeList(snapshots) {
  const all = new Set();
  for (const s of snapshots) for (const k of [...(s.t || []), ...(s.m || [])]) all.add(k);
  const keys = [...all].sort();
  const text = JSON.stringify(keys);
  return { id: await hashOf(text), keys, has: all, packed: await pack(text) };
}

/** A run with its own keys → its kept form over `list`, which has them all. */
async function toKept(snapshot, list) {
  const translated = new Set(snapshot.t);
  const missing = new Set(snapshot.m);
  // Two items of one key, one of them missing: missing, as diffSnapshot reads them.
  const states = list.keys.map((k) => (missing.has(k) ? MISSING : translated.has(k) ? TRANSLATED : ABSENT)).join('');
  const { at, options, notChecked } = snapshot;
  return { at, options, notChecked, list: list.id, states: await pack(states) };
}

/**
 * Keeps `snapshots` ({ code → run with its own keys }, compareRun) as the latest run of their options, and changes the
 * org's runs of the form before v0.3.50. `runs`: what readRuns returned; it is updated, so a second call in the same run
 * of the report (its rows scoped to what users can see) adds to the first. Returns the storage keys written.
 */
export async function writeRuns(store, runs, snapshots) {
  const next = { ...runs.stored };
  for (const [code, s] of Object.entries(snapshots)) next[code] = keepSnapshot(next[code], s);
  const changed = Object.entries(next).filter(([, entry]) => Object.values(entry).some(isPlain));
  if (!changed.length) return [];
  const plain = changed.flatMap(([, entry]) => Object.values(entry).filter(isPlain));
  // The scoped rows are some of the rows kept just before: the same list does.
  const list = runs.list && plain.every((s) => [...(s.t || []), ...(s.m || [])].every((k) => runs.list.has.has(k))) ? runs.list : await makeList(plain);
  const save = { [listKey(runs.orgId, list.id)]: list.packed };
  for (const [code, entry] of changed) {
    next[code] = Object.fromEntries(await Promise.all(Object.entries(entry).map(async ([options, s]) => [options, isPlain(s) ? await toKept(s, list) : s])));
    save[runsKey(runs.orgId, code)] = next[code];
  }
  await store.set(save);
  runs.stored = next;
  runs.list = list;
  return Object.keys(save);
}

/**
 * Keeps a run of the report: writes it (writeRuns), then removes the lists no run uses any more. `forgotten`: true when
 * "Forget earlier runs" was clicked while it was being written; then what was written is removed and null is returned.
 * `dropFailed`: told when the unused lists could not be removed (the run is kept).
 */
export async function keepRun(store, runs, snapshots, { forgotten = () => false, dropFailed = () => {} } = {}) {
  const written = await writeRuns(store, runs, snapshots);
  if (forgotten()) {
    await store.remove(written);
    return null;
  }
  await dropUnusedLists(store, runs.orgId).catch(dropFailed);
  return written;
}

/** Removes the org's lists that no kept run uses. */
export async function dropUnusedLists(store, orgId) {
  const keys = await keptRunKeys(store, orgId);
  const lists = keys.filter((k) => isList(k, orgId));
  const entries = await store.get(keys.filter((k) => !isList(k, orgId)));
  const used = new Set(Object.values(entries).flatMap((entry) => Object.values(entry).map((s) => listKey(orgId, s.list))));
  const unused = lists.filter((k) => !used.has(k));
  if (unused.length) await store.remove(unused);
}
