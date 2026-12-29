// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Metadata API readMetadata, also for an org with its own namespace (issue #194). There, readMetadata of a translation
// file by its usual name ("Account-fr", "LeadSource-fr", "fr") lists the org's items with every translation empty.
// Measured in a Developer Edition org with a namespace, API 67.0, Dec 2026 (acme: the org's namespace):
// - CustomObjectTranslation "Account-acme__fr" has the same items with their translations, every part of the file.
// - StandardValueSetTranslation "acme__LeadSource-fr" has them too. GlobalValueSetTranslation "acme__Region-fr" always did.
// - Translations has no such name: only a retrieve gives them, of the items its package names. Its files name an own
//   item without the namespace.

import { escapeXml, knownNamespace, soapCall } from './sfApi.js';
import { retrieveFiles } from './metadataRetrieve.js';
import { plainName, translationReadName, withOwnNames } from './ownNamespace.js';

const TRANSLATION_TYPES = new Set(['CustomObjectTranslation', 'Translations', 'GlobalValueSetTranslation', 'StandardValueSetTranslation']);
const POLL_MS = 1000; // a retrieve of one item is ready in seconds

/**
 * The readMetadata response XML of `names` of `type` (at most 10): a <records> each, named as asked for. `items`:
 * { metadata type → [name] }, what a Translations file is read for (translationItems); only an org with a namespace
 * needs it. `own`: the org's namespace or null; left out, it is read when it is not known yet.
 * Other metadata types, and an org without a namespace: the plain readMetadata call.
 */
export async function readMetadataXml(session, type, names, { items = {}, own, ...options } = {}) {
  const ns = !TRANSLATION_TYPES.has(type) ? null : own === undefined ? await knownNamespace(session) : own;
  if (ns && type === 'Translations') {
    const plain = Object.fromEntries(Object.entries(items).map(([t, list]) => [t, [...new Set(list)].map((n) => escapeXml(plainName(n, ns)))]));
    const files = await retrieveFiles(session, { ...plain, Translations: names }, { pollMs: POLL_MS, ...options });
    const file = (l) => files.get(`translations/${l}.translation`);
    return names.filter((l) => file(l) != null).map((l) => `<records><fullName>${l}</fullName>${withOwnNames(file(l), ns)}</records>`).join('');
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
