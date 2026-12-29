// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Metadata API readMetadata, also for an org with its own namespace (issue #194). There, readMetadata of a translation
// file by its usual name ("Account-fr", "LeadSource-fr", "fr") lists the org's items with every translation empty.
// Measured in a Developer Edition org with a namespace, API 67.0, Dec 2026 (acme: the org's namespace):
// - CustomObjectTranslation "Account-acme__fr" has the same items with their translations, every part of the file.
// - StandardValueSetTranslation "acme__LeadSource-fr" has them too. GlobalValueSetTranslation "acme__Region-fr" always did.
// - Translations has no such name: only a retrieve gives them, of the items its package names. Its files name an own
//   item without the namespace.

import { SfError, cached, escapeXml, hostCache, knownNamespace, soapCall } from './sfApi.js';
import { retrievePartFiles, retrieveParts } from './metadataRetrieve.js';
import { plainName, translationReadName, withOwnNames } from './ownNamespace.js';

const TRANSLATION_TYPES = new Set(['CustomObjectTranslation', 'Translations', 'GlobalValueSetTranslation', 'StandardValueSetTranslation']);
const POLL_MS = 1000;
// A retrieve of one item takes 3 s, or over a minute when the org's queue is busy (Dec 2026). Two of them (a read before
// a save, and the read-back) stay under the 5 minutes Chrome gives the background for one message.
const MAX_WAIT_MS = 2 * 60 * 1000;
const FILES_TTL_MS = 10 * 1000;
const SLOW = 'Salesforce is slow to send the translations now. Try again in a few minutes.';

/** The panel's editor is opened or reloaded: its next read asks Salesforce. */
export function forgetTranslationFiles(host) {
  for (const k of [...(filesCache?.keys() || [])]) if (k.startsWith(`${host}|`)) filesCache.delete(k);
}

let filesCache = null; // made at the first read: sfApi.js and this file import each other
/**
 * The files of a retrieve of `items` and the Translations files of `languages`: Map path → XML. Kept 10 seconds, until
 * the next save (forgetOrgCaches): the editor reads again what the save has just read back. Throws when a part failed.
 */
function translationsRetrieve(session, items, languages, maxWaitMs) {
  // Every language, so the reads of a save and its editor are one; not with every flow of the org. Several packages name
  // their languages: a file that one of them did not get is then left out, and said (retrievePartFiles).
  const every = !Object.values(items).some((names) => names.includes('*')) && retrieveParts({ ...items, Translations: ['*'] }, ['*']).length === 1;
  const all = every ? ['*'] : languages;
  const types = { ...items, Translations: all };
  return cached((filesCache ||= hostCache()), `${session.host}|${JSON.stringify(types)}`, false, async () => {
    let failed = null;
    const files = await retrievePartFiles(session, retrieveParts(types, all), { pollMs: POLL_MS, maxWaitMs, onFailed: (e) => (failed ||= e) }).catch((e) => {
      throw e?.status === 408 ? new SfError(408, SLOW) : e;
    });
    if (failed) throw failed.status === 408 ? new SfError(408, SLOW) : failed;
    return files;
  }, { ttl: FILES_TTL_MS, fromEnd: true });
}

/**
 * The readMetadata response XML of `names` of `type` (at most 10): a <records> each, named as asked for. `items`:
 * { metadata type → [name] }, what a Translations file is read for (translationItems); only an org with a namespace
 * needs it, with `maxWaitMs` for its retrieve. The namespace is read when it is not known yet: a failure is an error,
 * as the plain names would show every translation as missing. A Translations file that did not come is an error too.
 * Other metadata types, and an org without a namespace: the plain readMetadata call.
 */
export async function readMetadataXml(session, type, names, { items = {}, maxWaitMs = MAX_WAIT_MS } = {}) {
  const ns = TRANSLATION_TYPES.has(type) ? await knownNamespace(session) : null;
  if (ns && type === 'Translations') {
    const plain = Object.fromEntries(Object.entries(items).map(([t, list]) => [t, [...new Set(list)].map((n) => escapeXml(plainName(n, ns)))]));
    const files = await translationsRetrieve(session, plain, names, maxWaitMs);
    const file = (l) => files.get(`translations/${l}.translation`);
    const absent = names.filter((l) => file(l) == null);
    if (absent.length) throw new SfError(500, `Salesforce left the translations in ${absent.join(', ')} out of the files it sent.`);
    return names.map((l) => `<records><fullName>${l}</fullName>${withOwnNames(file(l), ns)}</records>`).join('');
  }
  const asked = names.map((n) => translationReadName(type, n, ns));
  const xml = await soapCall(session, 'metadata', '', `<s:readMetadata><s:type>${type}</s:type>${asked.map((n) => `<s:fullNames>${escapeXml(n)}</s:fullNames>`).join('')}</s:readMetadata>`);
  return asked.reduce((x, n, i) => (n === names[i] ? x : x.replace(`>${n}</`, () => `>${names[i]}</`)), xml);
}

const BOT_TYPES = { bot: 'Bot', template: 'BotTemplate', block: 'BotBlock' };

/** The metadata type and name of the item a save target's text belongs to in a Translations file, or null (another file). */
function translationItem(t) {
  switch (t?.kind) {
    case 'globalQuickAction': return ['QuickAction', t.name];
    case 'customTab': return ['CustomTab', t.name];
    case 'customApplication': return ['CustomApplication', t.name];
    case 'reportType': return ['ReportType', t.name];
    case 'prompt': return ['Prompt', t.name];
    case 'flowText': return ['Flow', t.flow];
    case 'botText': return [BOT_TYPES[t.botKind], t.name];
    case 'messagingComponent': return ['ConversationMessageDefinition', t.name];
    default: return null;
  }
}

/** The `items` of readMetadataXml for save targets (sfApi.js workbenchEntry). Pure. */
export function translationItems(targets) {
  const out = {};
  for (const [type, name] of targets.map(translationItem).filter(Boolean)) out[type] = [...new Set([...(out[type] || []), name])];
  return out;
}
