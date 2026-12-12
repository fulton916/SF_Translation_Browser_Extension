// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Chatbot and messaging text (issue #140): an Einstein bot's dialogs and messages, and the org's messaging
// components, with their translations. Read-only. Bot text is translated in the bot builder itself (language list
// → Dialog Translations tab); Translation Workbench has no bot component (scratch org with Chatbot + LiveMessage,
// Dec 2026). Messaging components are translated in Translation Workbench → Messaging Component.
// Neither is readable with SOQL (bot messages are not on BotVersion; ConversationMessageDefinition is "not
// supported"), so both come from one Metadata API retrieve: a Translations file holds only the parts of the
// package asked for, so the bot (or the components) and every language's translations of them come together.

import { queryAll, xmlBlocks, xmlValue } from './sfApi.js';
import { childBlocks } from './orgIndex.js';
import { retrieveFiles } from './metadataRetrieve.js';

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

/** A Bot file (retrieve or readMetadata) → { label, versions: [{ name: 'v1', dialogs: [{ name, label, messages }] }] }. Pure. */
export function parseBot(xml) {
  return {
    label: ownValue(xml, 'label'),
    versions: childBlocks(xml, 'botVersions').map((v) => ({
      name: ownValue(v, 'fullName'),
      dialogs: childBlocks(v, 'botDialogs').map((d) => ({ name: ownValue(d, 'developerName'), label: ownValue(d, 'label'), messages: dialogMessages(d) })),
    })),
  };
}

/**
 * A Translations file → one bot's translations in that language: { versions: { v1: { Dialog_Name: { label,
 * messages: { messageIdentifier: text } } } } }, or null when the file has none of this bot. Pure.
 */
export function parseBotTranslation(xml, botName) {
  const bot = childBlocks(xml, 'bots').find((b) => ownValue(b, 'fullName') === botName);
  if (!bot) return null;
  const versions = {};
  for (const v of childBlocks(bot, 'botVersions')) {
    const dialogs = {};
    for (const d of childBlocks(v, 'botDialogs')) {
      dialogs[ownValue(d, 'developerName')] = { label: ownValue(d, 'label'), messages: Object.fromEntries(dialogMessages(d).map((m) => [m.id, m.text])) };
    }
    versions[ownValue(v, 'fullName')] = dialogs;
  }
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
    dialogs: v.dialogs.map((d) => ({
      ...d,
      id: idOf.get(d.name) || null,
      translations: Object.fromEntries(translations.filter(([, t]) => t[d.name]).map(([l, t]) => [l, t[d.name]])),
    })),
  };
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

