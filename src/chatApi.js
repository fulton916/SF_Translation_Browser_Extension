// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Chatbot and messaging text (issue #140): an Einstein bot's dialogs and messages, and the org's messaging
// components, with their translations. The panel's Edit saves them through sfApi.js workbenchEntry (issue #16). Bot text is translated in the bot builder itself (language list
// → Dialog Translations tab); Translation Workbench has no bot component (scratch org with Chatbot + LiveMessage,
// Dec 2026). Messaging components are translated in Translation Workbench → Messaging Component.
// Neither is readable with SOQL (bot messages are not on BotVersion; ConversationMessageDefinition is "not
// supported"), so both come from one Metadata API retrieve: a Translations file holds only the parts of the
// package asked for, so the bot (or the components) and every language's translations of them come together.

import { loadOwnNamespace, metadataTypes, queryAll, soapCall, xmlBlocks, xmlValue } from './sfApi.js';
import { childBlocks } from './orgIndex.js';
import { retrieveFiles } from './metadataRetrieve.js';
import { plainReadError } from './readErrors.js';

const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * The value of the shallowest <tag> in a block: its own <label>, not one of a nested block (a step's, a context
 * variable's, the ML domain's), whatever nested blocks the type has. Text-only elements; null when there is none.
 */
function ownValue(xml, tag) {
  const s = String(xml || '');
  const re = /<(\/?)((?:[\w-]+:)?[\w-]+)(?:\s[^>]*?)?(\/?)>/g;
  const local = (n) => n.replace(/^[\w-]+:/, '');
  let depth = 0;
  let best = null;
  const open = [];
  for (let m; (m = re.exec(s)); ) {
    const [whole, close, name, self] = m;
    if (self) continue;
    if (!close) {
      open.push({ name, depth, start: m.index + whole.length });
      depth++;
      continue;
    }
    depth--;
    const o = open.pop();
    if (o && local(o.name) === tag && (!best || o.depth < best.depth)) {
      const inner = s.slice(o.start, m.index);
      if (!inner.includes('<')) best = { depth: o.depth, inner };
    }
  }
  return best ? xmlValue(`<${tag}>${best.inner}</${tag}>`, tag) : null;
}

/**
 * The texts of one dialog, in the order the builder shows them: [{ id (messageIdentifier), text }]. Every
 * <botMessages> of the dialog, steps inside conditions too; a question's prompt is a botMessages as well.
 */
export function dialogMessages(dialogXml) {
  return xmlBlocks(dialogXml, 'botMessages')
    .map((m) => ({ id: xmlValue(m, 'messageIdentifier'), text: xmlValue(m, 'message') }))
    .filter((m) => m.text);
}

/**
 * Where a message sits in its dialog, as its Translations entry must name it (issue #16): the steps around it, the
 * outermost first, each { stepIdentifier, type }, and for a question's prompt its variable operation { type,
 * variableOperationIdentifier } (`operation`). A step inside a Group step is inside that step's <botSteps>. Null when
 * the dialog has no <botMessages> with that identifier, or a step on the way has no identifier. Pure.
 */
export function messagePath(dialogXml, messageId) {
  const s = String(dialogXml || '');
  const re = /<(\/?)((?:[\w-]+:)?[\w-]+)(?:\s[^>]*?)?(\/?)>/g;
  const open = [];
  for (let m; (m = re.exec(s)); ) {
    const [whole, close, rawName, self] = m;
    if (self) continue;
    const name = rawName.replace(/^[\w-]+:/, '');
    if (!close) {
      open.push({ name, start: m.index + whole.length });
      continue;
    }
    const o = open.pop();
    if (!o || o.name !== 'botMessages' || xmlValue(s.slice(o.start, m.index), 'messageIdentifier') !== messageId) continue;
    // The elements around this message: its steps and its question, read from each one's own text.
    const blockOf = (e) => {
      const end = closeOf(s, e);
      return end < 0 ? '' : s.slice(e.start, end);
    };
    const steps = [];
    let operation = null;
    for (const e of open) {
      if (e.name === 'botSteps') {
        const b = blockOf(e);
        const step = { stepIdentifier: ownValue(b, 'stepIdentifier'), type: ownValue(b, 'type') };
        if (!step.stepIdentifier || !step.type) return null;
        steps.push(step);
      } else if (e.name === 'botVariableOperation') {
        const b = blockOf(e);
        operation = { type: ownValue(b, 'type'), variableOperationIdentifier: ownValue(b, 'variableOperationIdentifier') };
        if (!operation.type || !operation.variableOperationIdentifier) return null;
      } else if (e.name !== 'botDialogs') return null; // a message elsewhere (a retry, a condition) is not saved here
    }
    return steps.length ? { steps, operation } : null;
  }
  return null;
}

/** The index where the element opened at `e.start` closes (its own </name>, nested ones skipped), or -1. */
function closeOf(s, e) {
  const re = new RegExp(`<(/?)(?:[\\w-]+:)?${e.name}(?:\\s[^>]*?)?(/?)>`, 'g');
  re.lastIndex = e.start;
  let depth = 1;
  for (let m; (m = re.exec(s)); ) {
    if (m[2]) continue;
    depth += m[1] ? -1 : 1;
    if (!depth) return m.index;
  }
  return -1;
}

/**
 * The rows of a dialog on the builder's Dialog Translations tab after its Dialog row, in the tab's order (issue #2):
 * each message; for a question its prompt ("Question Bot Asks"), then its retry messages ("Retry #1"), then its
 * static choices ("Choice #1"). Ids: a message's messageIdentifier, a choice's "choice:" + its identifier. Seen live
 * (scratch org, Dec 2026): Message, Question, Message gives 7 rows with a retry and two choices.
 */
export function dialogGridRows(dialogXml) {
  const s = String(dialogXml || '');
  const ops = [...s.matchAll(/<botVariableOperation>[\s\S]*?<\/botVariableOperation>/g)].map((m) => [m.index, m.index + m[0].length]);
  const GROUP = { botMessages: 0, retryMessages: 1, botQuickReplyOptions: 2 };
  const rows = [];
  for (const m of s.matchAll(/<(botMessages|retryMessages|botQuickReplyOptions)>([\s\S]*?)<\/\1>/g)) {
    const choice = m[1] === 'botQuickReplyOptions';
    if (!xmlValue(m[2], choice ? 'literalValue' : 'message')) continue;
    const op = ops.find(([a, b]) => m.index > a && m.index < b);
    rows.push({ id: choice ? `choice:${xmlValue(m[2], 'quickReplyOptionIdentifier') || m.index}` : xmlValue(m[2], 'messageIdentifier'), key: op ? [op[0], GROUP[m[1]], m.index] : [m.index, 0, 0] });
  }
  rows.sort((x, y) => x.key[0] - y.key[0] || x.key[1] - y.key[1] || x.key[2] - y.key[2]);
  return rows.map((r) => r.id);
}

/** The dialogs directly in a block of XML (a bot version, a template, a block version): [{ name, label, messages, rows }]. */
const dialogsOf = (xml) =>
  childBlocks(xml, 'botDialogs').map((d) => ({
    name: ownValue(d, 'developerName'),
    label: ownValue(d, 'label'),
    // path: where the panel's Edit saves the message's translation (issue #16).
    messages: dialogMessages(d).map((m) => ({ ...m, path: messagePath(d, m.id) })),
    rows: dialogGridRows(d),
  }));

/**
 * A Bot file (retrieve or readMetadata) → { label, versions: [{ name: 'v1', languages: ['en_US', 'fr'], dialogs:
 * [{ name, label, messages }] }] }. A version's languages (bot builder → Overview → Languages) are its nlpProviders
 * (scratch org, Dec 2026: one per language, the primary one first). Pure.
 */
export function parseBot(xml) {
  return {
    label: ownValue(xml, 'label'),
    versions: childBlocks(xml, 'botVersions').map((v) => ({
      name: ownValue(v, 'fullName'),
      languages: childBlocks(v, 'nlpProviders').map((p) => ownValue(p, 'language')).filter(Boolean),
      dialogs: dialogsOf(v),
    })),
  };
}

/** "en_US,fr" (a template's or block's conversationLanguages) → ['en_US', 'fr']. */
const languageList = (s) => String(s || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean);

/** One language's texts of the dialogs in a Translations block: { Dialog_Name: { label, messages: { messageIdentifier: text } } }. */
function dialogTranslations(xml) {
  const dialogs = {};
  for (const d of childBlocks(xml, 'botDialogs')) {
    dialogs[ownValue(d, 'developerName')] = { label: ownValue(d, 'label'), messages: Object.fromEntries(dialogMessages(d).map((m) => [m.id, m.text])) };
  }
  return dialogs;
}

/**
 * A Translations file → one bot's translations in that language: { versions: { v1: { Dialog_Name: { label,
 * messages: { messageIdentifier: text } } } } }, or null when the file has none of this bot. Pure.
 */
export function parseBotTranslation(xml, botName) {
  const bot = childBlocks(xml, 'bots').find((b) => ownValue(b, 'fullName') === botName);
  if (!bot) return null;
  const versions = {};
  for (const v of childBlocks(bot, 'botVersions')) versions[ownValue(v, 'fullName')] = dialogTranslations(v);
  return { versions };
}

/** Language code of a retrieved Translations file path ("translations/fr.translation" → "fr"). */
const fileLanguage = (path) => /^translations\/(.+)\.translation$/.exec(path)?.[1] || null;

/**
 * One bot's text and translations: { id, name, label, versionId, version: 'v1', dialogs: [{ id, name, label,
 * messages: [{ id, text }], translations: { fr: { label, messages: { id: text } } } }], languages: ['fr'] }.
 * `files`: the retrieve's Map path → XML. `dialogRows`: ConversationDefinitionDialog rows of the version. Pure.
 */
export function buildBot({ id, name, versionId, versionNumber }, files, dialogRows = []) {
  const botXml = [...files].find(([p]) => p === `bots/${name}.bot`)?.[1];
  if (botXml == null) return null;
  const bot = parseBot(botXml);
  const version = `v${versionNumber}`;
  const v = bot.versions.find((x) => x.name === version) || bot.versions[bot.versions.length - 1] || { dialogs: [] };
  const translations = [];
  for (const [path, xml] of files) {
    const lang = fileLanguage(path);
    const t = lang && parseBotTranslation(xml, name);
    if (t?.versions[v.name]) translations.push([lang, t.versions[v.name]]);
  }
  const idOf = new Map(dialogRows.map((r) => [r.DeveloperName, r.Id]));
  return {
    id,
    name,
    label: bot.label || name,
    versionId,
    version: v.name || version,
    languages: translations.map(([l]) => l),
    // The languages the bot talks in (its primary one too); [] when the file names none.
    conversationLanguages: v.languages || [],
    dialogs: v.dialogs.map((d) => ({
      ...d,
      id: idOf.get(d.name) || null,
      translations: Object.fromEntries(translations.filter(([, t]) => t[d.name]).map(([l, t]) => [l, t[d.name]])),
    })),
  };
}

// ---------- bot templates and bot blocks (issue #145) ----------
// Setup → Einstein Bots → Bot Templates / Bot Blocks → the org's own one opens in the same bot builder, with the same
// language list and Dialog Translations tab once a language is added in its Overview → Conversation Languages
// (scratch org, Dec 2026). Salesforce's own templates and blocks there do not open. A template holds its dialogs
// itself; a block holds them in a version (its fullName is its status, "Published"). Neither is in SOQL, so the
// API name comes from listMetadata (its Id is the one in the builder's address); a dialog's Id is its
// ConversationDefinitionDialog row, whose ParentId is the template, or the block's version.

/** Metadata type, file path and Translations element of each part. */
export const BOT_PARTS = {
  template: { type: 'BotTemplate', file: (n) => `botTemplates/${n}.botTemplate`, translations: 'botTemplates' },
  block: { type: 'BotBlock', file: (n) => `botBlocks/${n}.botBlock`, translations: 'botBlocks' },
};

/**
 * A BotTemplate file → { label, versions: [{ name: null, languages, dialogs }] }; a BotBlock file → one version per
 * botBlockVersions. languages: its conversationLanguages ("en_US,fr", Overview → Conversation Languages). Pure.
 */
export function parseBotPart(kind, xml) {
  const label = ownValue(xml, 'masterLabel');
  if (kind === 'template') return { label, versions: [{ name: null, languages: languageList(ownValue(xml, 'conversationLanguages')), dialogs: dialogsOf(xml) }] };
  return {
    label,
    versions: childBlocks(xml, 'botBlockVersions').map((v) => ({ name: ownValue(v, 'fullName'), languages: languageList(ownValue(v, 'conversationLanguages')), dialogs: dialogsOf(v) })),
  };
}

/** A Translations file → one template's or block's dialogs in that language, by version name (a template: ''), or null. Pure. */
export function parseBotPartTranslation(kind, xml, name) {
  const part = childBlocks(xml, BOT_PARTS[kind].translations).find((b) => ownValue(b, 'fullName') === name);
  if (!part) return null;
  if (kind === 'template') return { versions: { '': dialogTranslations(part) } };
  const versions = {};
  for (const v of childBlocks(part, 'botBlockVersions')) versions[ownValue(v, 'fullName')] = dialogTranslations(v);
  return { versions };
}

/**
 * A template or block: the same shape as buildBot, with `kind`. A block's version is the one whose dialogs are
 * the dialog rows of the version in the address (a block has one, "Published", in the scratch org). Pure.
 */
export function buildBotPart({ kind, id, name, versionId }, files, dialogRows = []) {
  const xml = [...files].find(([p]) => p === BOT_PARTS[kind].file(name))?.[1];
  if (xml == null) return null;
  const parsed = parseBotPart(kind, xml);
  const rowNames = new Set(dialogRows.map((r) => r.DeveloperName));
  const overlap = (v) => v.dialogs.filter((d) => rowNames.has(d.name)).length;
  const v = parsed.versions.reduce((best, x) => (!best || overlap(x) > overlap(best) ? x : best), null) || { name: null, dialogs: [] };
  const key = v.name || '';
  const translations = [];
  for (const [path, t] of files) {
    const lang = fileLanguage(path);
    const tr = lang && parseBotPartTranslation(kind, t, name);
    if (tr?.versions[key]) translations.push([lang, tr.versions[key]]);
  }
  const idOf = new Map(dialogRows.map((r) => [r.DeveloperName, r.Id]));
  return {
    kind,
    id,
    name,
    label: parsed.label || name,
    versionId: versionId || null,
    version: v.name,
    languages: translations.map(([l]) => l),
    conversationLanguages: v.languages || [],
    dialogs: v.dialogs.map((d) => ({
      ...d,
      id: idOf.get(d.name) || null,
      translations: Object.fromEntries(translations.filter(([, t]) => t[d.name]).map(([l, t]) => [l, t[d.name]])),
    })),
  };
}

const partListCache = new Map();

/**
 * Forgets what was read of the org's bots, bot templates, bot blocks and messaging components: after a save from
 * the panel (issue #16) the next lookup reads their translations again.
 */
export function forgetChatCaches(host) {
  for (const cache of [partCache, botCache]) for (const k of [...cache.keys()]) if (k.startsWith(`${host}|`)) cache.delete(k);
  componentCache.delete(host);
}

/** listMetadata of a template or block type: [{ fullName, id }]. Cached 5 minutes. */
function listBotParts(session, type, refresh) {
  const key = `${session.host}|${type}`;
  const hit = partListCache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>${type}</s:type></s:queries></s:listMetadata>`).then((xml) =>
    xmlBlocks(xml, 'result').map((b) => ({ fullName: xmlValue(b, 'fullName'), id: xmlValue(b, 'id') })).filter((r) => r.fullName && r.id)
  );
  partListCache.set(key, { at: Date.now(), promise });
  promise.catch(() => partListCache.delete(key));
  return promise;
}

const partCache = new Map();

/**
 * The template or block open in the bot builder, by the Ids in its address (a template: templateId; a block:
 * blockId and versionId). Cached 5 minutes. Null when the org has none with that Id.
 */
export function loadBotPart(session, kind, id, versionId, { refresh = false } = {}) {
  const key = `${session.host}|${kind}|${id}|${versionId || ''}`;
  const hit = partCache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = (async () => {
    const { type } = BOT_PARTS[kind];
    const id15 = String(id).slice(0, 15);
    const find = (list) => list.find((r) => r.id.slice(0, 15) === id15);
    // A template or block made after the list was cached: list once more before calling it missing.
    const entry = find(await listBotParts(session, type, refresh)) || (refresh ? null : find(await listBotParts(session, type, true)));
    if (!entry) return null;
    const parent = String(kind === 'block' ? versionId || '' : id).replace(/[^A-Za-z0-9]/g, '');
    const [files, dialogRows] = await Promise.all([
      retrieveFiles(session, { [type]: [entry.fullName], Translations: ['*'] }),
      parent ? queryAll(session, `SELECT Id, DeveloperName FROM ConversationDefinitionDialog WHERE ParentId = '${parent}'`).catch(() => []) : [],
    ]);
    return buildBotPart({ kind, id: entry.id, name: entry.fullName, versionId }, files, dialogRows);
  })();
  partCache.set(key, { at: Date.now(), promise });
  promise.catch(() => partCache.delete(key));
  return promise;
}

const botListCache = new Map();

/** The org's bots: [{ Id, DeveloperName, MasterLabel }]. Cached 5 minutes. */
export function loadBotList(session, { refresh = false } = {}) {
  const hit = botListCache.get(session.host);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = queryAll(session, 'SELECT Id, DeveloperName, MasterLabel FROM BotDefinition');
  botListCache.set(session.host, { at: Date.now(), promise });
  promise.catch(() => botListCache.delete(session.host));
  return promise;
}

/** True when a user of the org has this name (an agent's message carries the user's name; an auto-response does not). */
export async function isUserName(session, name) {
  const n = String(name || '').trim();
  if (!n) return false;
  const q = n.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return (await queryAll(session, `SELECT Id FROM User WHERE Name = '${q}' LIMIT 1`)).length > 0;
}

/**
 * The bot version to read (BotVersion rows by VersionNumber): the one in the builder's address; else (a
 * conversation) the active one, the one customers talk to; else the newest. Pure.
 */
export function pickBotVersion(versions, versionId) {
  return (
    (versionId && versions.find((v) => v.Id.slice(0, 15) === String(versionId).slice(0, 15))) ||
    versions.filter((v) => v.Status === 'Active').pop() ||
    versions[versions.length - 1] ||
    null
  );
}

const botCache = new Map();

/**
 * The bot open in the builder, by its BotDefinition Id and BotVersion Id (both in the builder's address). Cached
 * 5 minutes per bot version. Null when the org has no such bot.
 */
export function loadBot(session, botId, versionId, { refresh = false } = {}) {
  const key = `${session.host}|${botId}|${versionId || ''}`;
  const hit = botCache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = (async () => {
    const id = String(botId).replace(/[^A-Za-z0-9]/g, '');
    const [def] = await queryAll(session, `SELECT Id, DeveloperName FROM BotDefinition WHERE Id = '${id}'`);
    if (!def) return null;
    const versions = await queryAll(session, `SELECT Id, VersionNumber, Status FROM BotVersion WHERE BotDefinitionId = '${def.Id}' ORDER BY VersionNumber`);
    const shown = pickBotVersion(versions, versionId);
    if (!shown) return null;
    const [files, dialogRows] = await Promise.all([
      retrieveFiles(session, { Bot: [def.DeveloperName], Translations: ['*'] }),
      queryAll(session, `SELECT Id, DeveloperName FROM ConversationDefinitionDialog WHERE ParentId = '${shown.Id}'`).catch(() => []),
    ]);
    return buildBot({ id: def.Id, name: def.DeveloperName, versionId: shown.Id, versionNumber: shown.VersionNumber }, files, dialogRows);
  })();
  botCache.set(key, { at: Date.now(), promise });
  promise.catch(() => botCache.delete(key));
  return promise;
}

/**
 * A ConversationMessageDefinition → its texts: [{ name, text }]. The names are the ones its Translations entry
 * uses: Constants.Title, Constants.Options.ListItem.1.Title (an option's title, numbered from 1). Pure.
 */
export function componentConstants(xml) {
  const out = [];
  for (const c of childBlocks(xml, 'constants')) {
    const type = ownValue(c, 'constantType');
    const items = childBlocks(c, 'compositeValues');
    if (items.length) {
      items.forEach((item, i) => {
        for (const ci of childBlocks(item, 'constantItems')) {
          const text = xmlValue(ci, 'textValue');
          if (text) out.push({ name: `Constants.${type}.ListItem.${i + 1}.${ownValue(ci, 'constantType')}`, text });
        }
      });
    } else {
      const text = xmlValue(c, 'textValue');
      if (text) out.push({ name: `Constants.${type}`, text });
    }
  }
  return out;
}

/**
 * Messaging components (retrieve files) → [{ name, label, language, constants: [{ name, text }], translations:
 * { fr: { label, constants: { name: text } } } }]. A constant Salesforce returns unchanged (its primary text) is
 * not translated: an untranslated one comes back with the primary text (scratch org, Dec 2026). Pure.
 */
export function buildComponents(files) {
  const comps = [];
  for (const [path, xml] of files) {
    const name = /^conversationMessageDefinitions\/(.+)\.conversationMessageDefinition$/.exec(path)?.[1];
    if (name) comps.push({ name, label: ownValue(xml, 'label') || name, language: ownValue(xml, 'language'), constants: componentConstants(xml), translations: {} });
  }
  for (const [path, xml] of files) {
    const lang = fileLanguage(path);
    if (!lang) continue;
    for (const t of childBlocks(xml, 'conversationMessageDefinitions')) {
      const comp = comps.find((c) => c.name === ownValue(t, 'name'));
      if (!comp) continue;
      const constants = {};
      for (const v of childBlocks(t, 'constantValueTranslations')) {
        const n = xmlValue(v, 'name');
        const value = xmlValue(v, 'value');
        const master = comp.constants.find((c) => c.name === n)?.text;
        if (n && value && value !== master) constants[n] = value;
      }
      const label = ownValue(t, 'label');
      const entry = { label: label && label !== comp.label ? label : null, constants };
      if (entry.label || Object.keys(constants).length) comp.translations[lang] = entry;
    }
  }
  return comps;
}

const componentCache = new Map();

/** The org's messaging components (Setup → Messaging Components) with their translations. Cached 5 minutes. */
export function loadMessagingComponents(session, { refresh = false } = {}) {
  const hit = componentCache.get(session.host);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = retrieveFiles(session, { ConversationMessageDefinition: ['*'], Translations: ['*'] }).then(buildComponents);
  componentCache.set(session.host, { at: Date.now(), promise });
  promise.catch(() => componentCache.delete(session.host));
  return promise;
}


// ---------- the missing translations report (issue #10) ----------
// Every bot, bot template, bot block and messaging component of the org, with the translations of the report's
// languages, in one retrieve. The bot builder's address needs Ids the files lack: a bot's and its version's (SOQL),
// a template's and a block's (listMetadata), a dialog's (ConversationDefinitionDialog), and a block's version: no
// object holds it (BotBlockVersion is not in SOQL or the Tooling API, scratch org Dec 2026), so it is the ParentId
// of the dialog rows that are the block's dialogs.

/** listMetadata of one type: [{ fullName, id, namespacePrefix }]. An org without the type gives an error. */
async function listMembers(session, type) {
  const xml = await soapCall(session, 'metadata', '', `<s:listMetadata><s:queries><s:type>${type}</s:type></s:queries></s:listMetadata>`);
  return xmlBlocks(xml, 'result')
    .map((b) => ({ fullName: xmlValue(b, 'fullName'), id: xmlValue(b, 'id'), namespacePrefix: xmlValue(b, 'namespacePrefix') || null }))
    .filter((r) => r.fullName && r.id);
}

/**
 * The block version whose dialogs are the block's (dialog rows with a ParentId of a block version, 0xR…): its Id,
 * or null when no version or more than one has every dialog of the block. Pure.
 */
export function blockVersionId(dialogNames, dialogRows) {
  const byParent = new Map();
  for (const r of dialogRows || []) {
    if (!/^0xR/.test(r.ParentId || '')) continue;
    if (!byParent.has(r.ParentId)) byParent.set(r.ParentId, new Set());
    byParent.get(r.ParentId).add(r.DeveloperName);
  }
  if (!dialogNames.length) return null;
  const fits = [...byParent].filter(([, names]) => dialogNames.every((n) => names.has(n)));
  return fits.length === 1 ? fits[0][0] : null;
}

/**
 * The report's chat texts from a retrieve and the Id reads: { bots: [buildBot or buildBotPart results, kind set],
 * components: buildComponents }. `bots`: [{ fullName, id }] (listMetadata Bot); `versions`: BotVersion rows {
 * Id, VersionNumber, Status, BotDefinitionId }; `templates`, `blocks`: listMetadata; `dialogRows`: every
 * ConversationDefinitionDialog { Id, DeveloperName, ParentId }. A bot shows its active version, else its newest. Pure.
 */
export function buildReportChat({ files, bots = [], versions = [], templates = [], blocks = [], dialogRows = [] }) {
  const out = [];
  const rowsOf = (parentId) => (dialogRows || []).filter((r) => parentId && String(r.ParentId).slice(0, 15) === String(parentId).slice(0, 15));
  for (const b of bots) {
    const shown = pickBotVersion((versions || []).filter((v) => String(v.BotDefinitionId).slice(0, 15) === b.id.slice(0, 15)), null);
    if (!shown) continue;
    const bot = buildBot({ id: b.id, name: b.fullName, versionId: shown.Id, versionNumber: shown.VersionNumber }, files, rowsOf(shown.Id));
    if (bot) out.push({ ...bot, kind: null });
  }
  for (const t of templates) {
    const part = buildBotPart({ kind: 'template', id: t.id, name: t.fullName, versionId: null }, files, rowsOf(t.id));
    if (part) out.push(part);
  }
  for (const k of blocks) {
    const xml = [...files].find(([p]) => p === BOT_PARTS.block.file(k.fullName))?.[1];
    if (xml == null) continue;
    // The block's version (its newest, as a block has one, "Published"), then its dialog rows by that version's Id.
    const v = parseBotPart('block', xml).versions.slice(-1)[0];
    const versionId = blockVersionId((v?.dialogs || []).map((d) => d.name), dialogRows);
    const part = buildBotPart({ kind: 'block', id: k.id, name: k.fullName, versionId }, files, rowsOf(versionId));
    if (part) out.push(part);
  }
  return { bots: out, components: buildComponents(files) };
}

/**
 * The org's own bots, bot templates, bot blocks and messaging components, with their translations into `codes`.
 * Read fresh (the report's "Run again" shows what changed). An org without bots or messaging gives empty lists.
 * Returns { bots, components } (buildReportChat), and botsUnread: why the bots' versions were not read, or null.
 */
export async function loadReportChat(session, codes, { pollMs } = {}) {
  const none = () => [];
  // listMetadata names an own item without the org's own namespace, as the retrieved files do (issue #116).
  const own = async (list) => {
    const namespace = list.some((m) => m.namespacePrefix) ? await loadOwnNamespace(session) : null;
    return list.filter((m) => !m.namespacePrefix || m.namespacePrefix === namespace);
  };
  // An org without the feature does not know the type: no members. Any other failure is passed on, so the report
  // says what it did not check.
  const unknownType = (e) => {
    if (/not supported|INVALID_TYPE|Unknown type/i.test(`${e?.code || ''} ${e?.message || ''}`)) return [];
    throw e;
  };
  // Only the types the org has: listMetadata of another answers HTTP 500, and Chrome then throttles the report's
  // other Metadata API reads (#67).
  const types = await metadataTypes(session);
  const list = (t) => (types.has(t) ? listMembers(session, t).then(own, unknownType) : []);
  const [bots, templates, blocks, comps] = await Promise.all(['Bot', 'BotTemplate', 'BotBlock', 'ConversationMessageDefinition'].map(list));
  if (!bots.length && !templates.length && !blocks.length && !comps.length) return { bots: [], components: [] };
  const names = (list) => list.map((m) => m.fullName);
  let botsUnread = null;
  const [files, versions, dialogRows] = await Promise.all([
    retrieveFiles(session, { Bot: names(bots), BotTemplate: names(templates), BotBlock: names(blocks), ConversationMessageDefinition: names(comps), Translations: codes }, { pollMs }),
    // A user who cannot read bot versions still gets the templates, blocks and messaging components.
    bots.length
      ? queryAll(session, 'SELECT Id, VersionNumber, Status, BotDefinitionId FROM BotVersion ORDER BY VersionNumber').catch((e) => {
          if (e?.status === 401 || session.signal?.aborted) throw e;
          botsUnread = plainReadError(e);
          return [];
        })
      : [],
    bots.length || templates.length || blocks.length ? queryAll(session, 'SELECT Id, DeveloperName, ParentId FROM ConversationDefinitionDialog').catch(none) : [],
  ]);
  const chat = buildReportChat({ files, bots, versions, templates, blocks, dialogRows });
  // A component's Id names it in Translation Workbench's list (autofill.js picks by Id, then by name).
  const idOf = new Map(comps.map((c) => [c.fullName, c.id]));
  for (const c of chat.components) c.id = idOf.get(c.name) || null;
  return { ...chat, botsUnread };
}
