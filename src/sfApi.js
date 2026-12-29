// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { PAGE_COMPONENT_KINDS, personContactField } from './locator.js';
import { namespaceOf, ownRows, ownWhere, plainName, qualify, translationSaveName } from './ownNamespace.js';
import { readMetadataXml, translationItems } from './translationRead.js';
import { flowVersionFromMetadata, parseFlowTranslations } from './reportFlows.js';
import { workbenchLimit } from './workbenchLimits.js';
import { siteOrgHost } from './hosts.js';
import { isMetadataRefusal, plainReadError } from './readErrors.js';

// Salesforce API access from the extension service worker.
// Session: reuse the browser's existing login (sid cookie), the same approach
// Salesforce Inspector uses. Nothing is stored outside memory.

// One fixed, tested version for every org, one release behind the newest so any org offers it. Raising it: README, "Develop".
export const API_VERSION = 'v67.0';
const CACHE_TTL_MS = 5 * 60 * 1000;
// What was read from an org, by host or "host|…". Every cache made with hostCache is emptied by forgetOrgCaches.
const hostCaches = [];
export const hostCache = () => {
  const cache = new Map();
  hostCaches.push(cache);
  return cache;
};
const orgCache = new Map(); // not a hostCache: a saved translation does not change the org data, and it is slow to read
const describeCache = hostCache();

export class SfError extends Error {
  /** `code`: Salesforce's errorCode (e.g. INVALID_TYPE), when the reply has one. */
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The org session ended. REST answers 401; a SOAP call answers HTTP 500 with the fault INVALID_SESSION_ID, which soapCall turns into a 401. Pure. */
export const sessionEnded = (e) => e?.status === 401 || e?.code === 'INVALID_SESSION_ID';

/**
 * The read met no answer about the org: its session ended, or it did not reach Salesforce (fetch throws a TypeError;
 * readMetadataAll gives it as `cause`). The same read can work a moment later. Pure.
 */
export const connectionLost = (e) => sessionEnded(e) || e instanceof TypeError || e?.cause instanceof TypeError;

/**
 * Salesforce answered that this user has nothing to read here: no such object, field or record, or no permission. It
 * would answer the same again, so the answer is kept like any other. Every other failure says nothing about the org. Pure.
 */
function isAnswer(e) {
  if (!(e instanceof SfError) || sessionEnded(e) || e.code === 'QUERY_TIMEOUT') return false;
  return e.status === 400 || e.status === 404 || e.code === 'INVALID_TYPE' || /^INSUFFICIENT_ACCESS/.test(e.code || '') || isMetadataRefusal(e);
}

const TROUBLE_MS = 30 * 1000;

/**
 * When a read that failed without an answer may be tried again (ms): at once when the connection or session was lost, or
 * the read was cancelled or given up (issue #120). When Salesforce itself has trouble (a query that takes too long, HTTP
 * 503, the API limit) after 30 s, so the lookups of one Check this page do not each wait for it.
 */
const retryAt = (e) => (e instanceof SfError && !sessionEnded(e) && e.status !== 408 ? Date.now() + TROUBLE_MS : 0);

/**
 * The one cache of org reads: a promise per key, kept `ttl` ms (5 minutes). A rejection is not kept, so the next lookup
 * tries again; `refusedTtl` keeps one that Salesforce sent (its answer, or trouble) that long. `fromEnd`: `ttl` counts
 * from the answer, not from the call (a slow read).
 * `load(or)`: `.catch(or(x))` gives x in place of a failed read, or of one failed part of it. The result is then kept as
 * usual when the failure was Salesforce's answer (isAnswer), and else only until retryAt.
 */
export function cached(cache, key, refresh, load, { ttl = CACHE_TTL_MS, refusedTtl = 0, fromEnd = false } = {}) {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < hit.ttl) return hit.promise;
  const entry = { at: Date.now(), ttl: fromEnd ? Infinity : ttl };
  // Only this read: a newer one can have taken its place.
  const drop = () => {
    if (cache.get(key) === entry) cache.delete(key);
  };
  const or = (none) => (e) => {
    if (!isAnswer(e)) {
      const until = retryAt(e);
      if (until) entry.ttl = Math.min(entry.ttl, until - entry.at);
      else drop();
    }
    return none;
  };
  entry.promise = load(or);
  cache.set(key, entry);
  if (fromEnd) entry.promise.then(() => Object.assign(entry, { at: Date.now(), ttl }), () => {});
  entry.promise.catch((e) => {
    if (refusedTtl && (isAnswer(e) || retryAt(e))) Object.assign(entry, { at: Date.now(), ttl: refusedTtl });
    else drop();
  });
  return entry.promise;
}

/** Finds an API-usable session for the org open at pageUrl. */
export async function getSession(pageUrl) {
  const { hostname } = new URL(pageUrl);
  const siteOrg = siteOrgHost(hostname);
  if (siteOrg) return siteSession(pageUrl, siteOrg);
  const pageSid = await chrome.cookies.get({ url: `https://${hostname}`, name: 'sid' });
  if (!pageSid) {
    // Also the report opened from a site page: its tab is no Salesforce page to log in to, so the address is named.
    if (hostname.endsWith('.my.salesforce.com')) throw new SfError(401, signInFirst(hostname));
    throw new SfError(401, 'No Salesforce session found in this tab. Log in, reload the page, and try again.');
  }
  if (hostname.endsWith('.my.salesforce.com')) return { host: hostname, sid: pageSid.value };

  // Lightning (*.lightning.force.com) and Setup (*.my.salesforce-setup.com) cookies
  // are not valid for the API. Find the My Domain cookie for the same org.
  const orgId = pageSid.value.split('!')[0];
  const all = await chrome.cookies.getAll({ name: 'sid', domain: 'salesforce.com', secure: true });
  const match = all.find((c) => c.domain.endsWith('.my.salesforce.com') && c.value.startsWith(orgId + '!'));
  if (match) return { host: match.domain.replace(/^\./, ''), sid: match.value };

  const guess = hostname
    .replace(/\.lightning\.force\.com$/, '.my.salesforce.com')
    .replace(/\.my\.salesforce-setup\.com$/, '.my.salesforce.com');
  const guessed = await chrome.cookies.get({ url: `https://${guess}`, name: 'sid' });
  if (guessed) return { host: guess, sid: guessed.value };
  throw new SfError(401, `Could not find an API session for ${hostname}. Open Setup once in this org, then retry.`);
}

const signInFirst = (host) => `Sign in to the org in this Chrome first: open https://${host}, sign in, then try again here.`;

/**
 * The session for an Experience Cloud site page (issue #84): the admin's own, from the org's My Domain host `host` in
 * this Chrome. The page's own sid is the site user's (or there is none), so it is only compared: it must name the same org.
 */
async function siteSession(pageUrl, host) {
  const [admin, visitor] = await Promise.all([
    chrome.cookies.get({ url: `https://${host}`, name: 'sid' }),
    chrome.cookies.get({ url: pageUrl, name: 'sid' }),
  ]);
  // A cookie of a parent domain is not this org's.
  if (!admin || admin.domain.replace(/^\./, '') !== host) throw new SfError(401, signInFirst(host));
  const orgOf = (sid) => /^(00D\w+)!/.exec(sid?.value || '')?.[1].slice(0, 15) || null;
  if (orgOf(visitor) && orgOf(visitor) !== orgOf(admin)) throw new SfError(401, `This site belongs to another org than ${host}, so its texts were not looked up.`);
  return { host, sid: admin.value, site: true };
}

/**
 * Runs `work(signal)`, one read and its whole reply. A session may carry `signal` (an AbortSignal: the user clicked
 * Cancel) and `limitMs` (the longest one read may take); without them the read has no limit, as before.
 */
async function limited(session, work) {
  const limit = session.limitMs ? AbortSignal.timeout(session.limitMs) : null;
  const signals = [session.signal, limit].filter(Boolean);
  if (!signals.length) return work(undefined);
  try {
    return await work(AbortSignal.any(signals));
  } catch (e) {
    if (limit?.aborted && !session.signal?.aborted) throw new SfError(408, `Salesforce did not answer within ${session.limitMs >= 60_000 ? `${Math.round(session.limitMs / 60_000)} minutes` : `${session.limitMs / 1000} seconds`}`);
    throw e;
  }
}

/** GET. `language`: the labels' language, for the UI API only (the other REST calls answer in the user's own). */
export function sfFetch(session, path, { language = null } = {}) {
  return limited(session, async (signal) => {
    const res = await fetch(`https://${session.host}${path}`, {
      headers: { Authorization: `Bearer ${session.sid}`, Accept: 'application/json', ...(language ? { 'Accept-Language': language.replace('_', '-') } : {}) },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) throw await sfErrorFrom(res, session);
    return res.json();
  });
}

/**
 * POST / PATCH / DELETE with the same session as sfFetch. `body` is sent as JSON.
 * Returns the reply JSON (POST: { id, success, errors }), or null for 204 No Content (PATCH, DELETE).
 */
export async function sfWrite(session, method, path, body = null) {
  if (!['POST', 'PATCH', 'DELETE'].includes(method)) throw new Error(`sfWrite: ${method} is not a write method.`);
  const headers = { Authorization: `Bearer ${session.sid}`, Accept: 'application/json' };
  if (body != null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`https://${session.host}${path}`, { method, headers, ...(body != null ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw await sfErrorFrom(res, session);
  if (res.status === 204) return null;
  const text = await res.text().catch(() => '');
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null; // written; the reply just is not JSON
  }
}

/** An SfError from a failed reply: Salesforce sends [{ message, errorCode, fields }]. */
async function sfErrorFrom(res, session) {
  const body = await res.text().catch(() => '');
  let msg = body;
  let code = null;
  try {
    const first = JSON.parse(body)[0];
    msg = first?.message || body;
    code = first?.errorCode || null;
  } catch {}
  // userinfo answers an expired session with 403 and the plain text Bad_OAuth_Token (dev org, Nov 2026).
  if (body.trim() === 'Bad_OAuth_Token') code = 'INVALID_SESSION_ID';
  if (res.status === 401 || body.trim() === 'Bad_OAuth_Token') msg = expiredMessage(session);
  return new SfError(res.status, String(msg).slice(0, 300), code);
}

/**
 * The error to show when one of a lookup's reads met an ended session (`warnings`: what its reads could not read,
 * each with the reason), else null. Org data read earlier is kept, so a lookup can still find texts in it: it
 * would show them as if it had searched everything (issue #190).
 */
export function sessionEndedError(warnings, session) {
  const said = expiredMessage(session);
  return (warnings || []).some((w) => String(w).includes(said)) ? new SfError(401, said, 'INVALID_SESSION_ID') : null;
}

/** What an ended session reads as, for REST and SOAP alike. */
const expiredMessage = (session) =>
  // From a site page (issue #84) reloading does not help: the session that ended is the org's, in another tab or none.
  session.site
    ? `${signInFirst(session.host)} If you are signed in, your user needs "API Enabled".`
    : 'Session expired or API access is off for your user (needs "API Enabled"). Sign in to Salesforce again and retry.';

/**
 * The object a TabDefinition row's tab shows, or null for a tab of no object (web, Visualforce, Lightning
 * component or page tab). Salesforce does not leave SobjectName empty there (dev org, Dec 2026, issue #2): a web
 * tab has '000000000000000' and a Lightning component tab the Id of its component (0Rb…). Object names never
 * start with a digit. Pure, unit tested.
 */
export function tabObject(sobjectName) {
  return sobjectName && !/^\d/.test(sobjectName) ? sobjectName : null;
}

/**
 * Every row of a query, page by page. With `max`, no more than that many; `onCut` is called when rows were left.
 * With `onPageError`, a later page that fails gives the rows read so far (the first page still throws).
 */
export async function queryAll(session, soql, { tooling = false, max = Infinity, onCut = () => {}, onPageError = null } = {}) {
  const base = `/services/data/${API_VERSION}${tooling ? '/tooling' : ''}/query/?q=`;
  let page = await sfFetch(session, base + encodeURIComponent(soql));
  const records = [...page.records];
  while (!page.done && page.nextRecordsUrl && records.length < max) {
    try {
      page = await sfFetch(session, page.nextRecordsUrl);
    } catch (e) {
      if (!onPageError) throw e;
      onPageError(e);
      break;
    }
    records.push(...page.records);
  }
  if (records.length > max || (records.length === max && !page.done)) onCut();
  return records.slice(0, max).map(stripAttributes);
}

export function stripAttributes(r) {
  if (!r || typeof r !== 'object') return r;
  // Keep arrays as arrays (bug: FlexiPage Metadata.flexiPageRegions became a plain object).
  if (Array.isArray(r)) return r.map(stripAttributes);
  const { attributes, ...rest } = r;
  for (const k of Object.keys(rest)) if (rest[k] && typeof rest[k] === 'object') rest[k] = stripAttributes(rest[k]);
  return rest;
}

// An API name with or without a namespace, which can have single underscores (my_ns__Intake).
const NAMESPACED = /^(?:([A-Za-z0-9]+(?:_[A-Za-z0-9]+)*)__)?([A-Za-z0-9_]+)$/;

const namespaceCache = new Map();

/**
 * The org's own namespace (Setup → Package Manager), or null: most orgs have none. Items with this prefix are the
 * org's own, not a package's (issue #116, ownNamespace.js). Read once per org and kept 5 minutes, as other org data. A
 * failed read throws and is not kept: taken for "no namespace", it would hide the org's own items without a word.
 */
export function loadOwnNamespace(session, { refresh = false } = {}) {
  return cached(namespaceCache, session.host, refresh, () =>
    queryAll(session, 'SELECT NamespacePrefix FROM Organization').then((r) => (/^[A-Za-z][A-Za-z0-9_]*$/.test(r[0]?.NamespacePrefix || '') ? r[0].NamespacePrefix : null))
  );
}

/** The org's own namespace as last read, however long ago (an org keeps its namespace), read now only when it never was. */
export const knownNamespace = (session) => namespaceCache.get(session.host)?.promise ?? loadOwnNamespace(session);

/**
 * Query rows (or their promise) with the org's own ones as in an org without a namespace (ownNamespace.js ownRows).
 * The namespace is read only when a row has one.
 */
export async function asOwn(session, rows, name = null) {
  const list = await rows;
  return list?.some((r) => r?.NamespacePrefix) ? ownRows(list, await loadOwnNamespace(session), name) : list;
}

/** asOwn for the org data: when the namespace cannot be read, the rows stay as they are (ORG_SOURCES.namespace warns). */
async function asOwnOrRead(session, rows, name = null) {
  const list = await rows;
  return asOwn(session, list, name).catch((e) => {
    if (e?.status === 401 || session.signal?.aborted) throw e;
    return list;
  });
}

// Each source loads independently; one failure (e.g. no Tooling access) only adds a warning. `failed(e)`: a part of the
// source could not be read; the rest is used, and the source is read again later (loadSources `retry`).
const ORG_SOURCES = {
  namespace: { what: "Items with your org's own namespace", load: (s) => loadOwnNamespace(s) },
  // In an org with a namespace: the packages' record types. A describe names a record type by its DeveloperName only,
  // so a package's and the org's own can look the same. Not read in an org without one.
  packageRecordTypes: {
    what: 'Record types of packages',
    load: (s) =>
      loadOwnNamespace(s).then(
        (own) => (own ? queryAll(s, `SELECT Id, NamespacePrefix FROM RecordType WHERE NamespacePrefix != null AND NamespacePrefix != '${own}'`) : []),
        (e) => (e?.status === 401 ? Promise.reject(e) : null) // the namespace source has the warning
      ),
  },
  customLabels: {
    what: 'Custom labels',
    load: (s) => asOwnOrRead(s, queryAll(s, 'SELECT Id, Name, MasterLabel, NamespacePrefix, Value, Language FROM ExternalString', { tooling: true })),
  },
  objects: {
    what: 'Object names',
    load: (s) =>
      sfFetch(s, `/services/data/${API_VERSION}/sobjects`).then((r) =>
        r.sobjects.map((o) => ({ name: o.name, label: o.label, labelPlural: o.labelPlural, custom: o.custom, keyPrefix: o.keyPrefix }))
      ),
  },
  tabs: {
    what: 'Tabs',
    load: (s) => queryAll(s, 'SELECT Name, Label, IsCustom, SobjectName FROM TabDefinition').then((rows) => rows.map((t) => ({ ...t, SobjectName: tabObject(t.SobjectName) }))),
  },
  apps: {
    what: 'Apps',
    load: (s) => asOwnOrRead(s, queryAll(s, 'SELECT Label, Name, NamespacePrefix, Type FROM AppMenuItem'), 'Name'),
  },
  validationRules: {
    what: 'Validation messages',
    // ErrorDisplayField: the field the message shows under ("Top of Page" when it
    // shows at the top). A translated message is never in ErrorMessage: its object's CustomObjectTranslation has it.
    // Without that column (older API, other access): the rules without it.
    load: (s, failed) => {
      const q = (cols) => queryAll(s, `SELECT Id, ValidationName, ErrorMessage, ${cols}NamespacePrefix, EntityDefinition.QualifiedApiName FROM ValidationRule WHERE Active = true`, { tooling: true });
      return asOwnOrRead(s, q('ErrorDisplayField, ').catch((e) => (e?.status === 401 ? Promise.reject(e) : (failed(e), q('')))), 'ValidationName');
    },
  },
  // Path "Guidance for Success" (rich text HTML, one row per step) and the paths they belong to.
  pathSteps: {
    what: 'Path guidance',
    load: (s) => queryAll(s, 'SELECT Id, DeveloperName, MasterLabel, Language, Info FROM PathAssistantStepInfo', { tooling: true }),
  },
  paths: {
    what: 'Paths',
    load: (s, failed) =>
      queryAll(s, 'SELECT Id, DeveloperName, NamespacePrefix, MasterLabel, SobjectType, SobjectProcessField, RecordTypeId, IsActive FROM PathAssistant', { tooling: true }).then((paths) =>
        withObjectIds(s, paths, failed)
      ),
  },
  userLanguage: {
    what: 'Your language',
    load: (s) => sfFetch(s, '/services/oauth2/userinfo').then((u) => u.language || null),
  },
  defaultLanguage: {
    what: 'Org default language',
    load: (s) => queryAll(s, 'SELECT LanguageLocaleKey FROM Organization').then((r) => r[0]?.LanguageLocaleKey || null),
  },
};

/**
 * A custom object's path steps name the object by its Id (EntityDefinition DurableId, 01I…), not its API
 * name (dev org, checked live). Adds SobjectId to each custom object's path; one query, none without one. When it
 * fails, `failed` gets the error and the paths have no Id.
 */
export async function withObjectIds(session, paths, failed = () => {}) {
  const custom = [...new Set(paths.map((p) => p.SobjectType).filter((o) => /^[A-Za-z0-9_]+__c$/.test(o || '')))];
  if (!custom.length) return paths;
  const ents = await queryAll(session, `SELECT DurableId, QualifiedApiName FROM EntityDefinition WHERE QualifiedApiName IN ('${custom.join("','")}')`, {
    tooling: true,
  }).catch((e) => (failed(e), []));
  return paths.map((p) => ({ ...p, SobjectId: ents.find((e) => e.QualifiedApiName === p.SobjectType)?.DurableId || null }));
}

// Sources whose labels come back in the user's language (sobjects, TabDefinition and AppMenuItem labels).
// Custom labels, validation messages, path guidance and metadata come back in the master language.
const LANGUAGE_SOURCES = ['objects', 'tabs', 'apps'];
// Sources read with the org's own namespace: without it they are not complete.
const NAMESPACE_SOURCES = ['packageRecordTypes', 'customLabels', 'apps', 'validationRules'];

/**
 * Reads the sources `keys` into `org`. `org.retry`: { source: when it may be read again } for the ones whose read failed
 * without an answer (retryAt). A source read before that fails now keeps its data.
 */
async function loadSources(session, keys, org) {
  const retry = { ...org.retry };
  for (const k of keys) delete retry[k];
  const failed = (k) => (e) => {
    if (!isAnswer(e)) for (const x of k === 'namespace' ? [k, ...NAMESPACE_SOURCES] : [k]) retry[x] = retryAt(e);
  };
  const settled = await Promise.allSettled(keys.map((k) => ORG_SOURCES[k].load(session, failed(k))));
  session.signal?.throwIfAborted(); // cancelled: not a failed source, and nothing to keep
  const whats = keys.map((k) => ORG_SOURCES[k].what);
  org.warnings = (org.warnings || []).filter((w) => !whats.some((what) => w.startsWith(`${what} not searched:`)));
  org.retry = retry;
  settled.forEach((r, i) => {
    const k = keys[i];
    if (r.status === 'fulfilled') org[k] = r.value;
    else {
      if (r.reason?.status === 401) throw r.reason;
      failed(k)(r.reason);
      org[k] ??= null;
      if (org[k] == null) org.warnings.push(`${ORG_SOURCES[k].what} not searched: ${plainReadError(r.reason)}`);
    }
  });
  return org;
}

/**
 * Org data, cached 5 minutes. `language`: the user's language now (loadUserLanguage). When it differs from
 * the language the cached data was read in, only the language-dependent sources are read again (dev org:
 * after a switch to French the panel said "Viewing in English" and missed "Brouillon" for 5 minutes).
 * So are the sources that failed without an answer from Salesforce, once `retry` says so.
 */
export function loadOrgData(session, { refresh = false, language = null } = {}) {
  const hit = orgCache.get(session.host);
  if (refresh || !hit || Date.now() - hit.at >= CACHE_TTL_MS) {
    // Every source below, and what is read after it (the org-wide search), then uses the namespace read now.
    if (refresh) loadOwnNamespace(session, { refresh: true }).catch(() => {});
    return cached(orgCache, session.host, true, () => loadSources(session, Object.keys(ORG_SOURCES), { warnings: [] }));
  }
  return hit.promise.then((org) => {
    if (language && !org.userLanguage) org.userLanguage = language; // userinfo failed in the full load
    const switched = !!language && org.userLanguage !== language;
    const due = Object.keys(org.retry).filter((k) => org.retry[k] <= Date.now());
    const keys = [...new Set([...due, ...(switched ? LANGUAGE_SOURCES : [])])];
    if (!keys.length) return org;
    const now = orgCache.get(session.host);
    if (now !== hit) return now ? now.promise : loadOrgData(session, { language });
    // Labels in the language before the switch are not kept when the new ones cannot be read.
    const stale = switched ? { userLanguage: language, ...Object.fromEntries(LANGUAGE_SOURCES.map((k) => [k, null])) } : {};
    const promise = cached(orgCache, session.host, true, () => loadSources(session, keys, { ...org, ...stale }));
    orgCache.get(session.host).at = hit.at; // the other sources keep their own expiry time
    return promise;
  });
}

const LANGUAGE_TTL_MS = 15 * 1000;
const languageCache = new Map();

/** The user's language now (userinfo), cached 15 s: a change in personal settings shows on the next lookup. */
export function loadUserLanguage(session, { refresh = false } = {}) {
  return cached(languageCache, session.host, refresh, (or) => sfFetch(session, '/services/oauth2/userinfo').then((u) => u.language || null).catch(or(null)), { ttl: LANGUAGE_TTL_MS });
}

const accessCache = hostCache();

/**
 * What this user may do on the translation screens (issue #181, gotoAccess.js): { viewSetup, customize, manage, modifyAll, languages }.
 * UserPermissionAccess answers for the user who asks, whatever their permissions (dev org, a Minimum Access user).
 * `languages`: { code → can translate it } (Translation.CanManage: Manage Translation, or a translator for it); null when
 * not read, as in an org without Translation Workbench. null when the permissions could not be read. Never throws.
 */
export function loadUserAccess(session, { refresh = false } = {}) {
  // By session: another user can sign in to the same org ("Log in as").
  return cached(accessCache, `${session.host}|${session.sid}`, refresh, async (or) => {
    const [perms, rows] = await Promise.all([
      queryAll(session, 'SELECT PermissionsViewSetup, PermissionsCustomizeApplication, PermissionsManageTranslation, PermissionsModifyAllData FROM UserPermissionAccess').catch(or(null)),
      queryAll(session, 'SELECT Language, CanManage FROM Translation').catch(or(null)),
    ]);
    const p = perms?.[0];
    if (!p) return null;
    return {
      viewSetup: p.PermissionsViewSetup,
      customize: p.PermissionsCustomizeApplication,
      manage: p.PermissionsManageTranslation,
      modifyAll: p.PermissionsModifyAllData,
      languages: rows ? Object.fromEntries(rows.map((r) => [r.Language, r.CanManage])) : null,
    };
  });
}

/** The language just saved for this user (myLanguage.js) replaces the cached one: the next lookup uses it. */
export function setUserLanguage(session, language) {
  languageCache.set(session.host, { at: Date.now(), ttl: LANGUAGE_TTL_MS, promise: Promise.resolve(language) });
}

// ---------- Path guidance translations (issue #82) ----------

const pathTranslationCache = hostCache();
const PATH_TRANSLATION_CHUNK = 100; // step Ids per query: keeps the request address short
const PATH_TRANSLATION_PARALLEL = 3; // queries at once: an org with many steps stays under the API's concurrent limit
const PATH_TRANSLATION_REFUSED_MS = 60 * 1000; // a read Salesforce refused or could not do is kept this long, so each lookup does not repeat it

const STEP_ID = /^[a-zA-Z0-9]{15,18}$/;

/**
 * The LocalizedValue rows of path steps in some languages: [{ ParentId (the step's Id), Language, Value (rich text
 * HTML) }]. Not cached. `languages`: codes the caller checked.
 */
export async function readPathStepTranslations(session, stepIds, languages) {
  const ids = [...new Set((stepIds || []).filter((id) => STEP_ID.test(id || '')))].sort();
  if (!ids.length || !languages?.length) return [];
  const chunks = [];
  for (let i = 0; i < ids.length; i += PATH_TRANSLATION_CHUNK) chunks.push(ids.slice(i, i + PATH_TRANSLATION_CHUNK));
  const rows = [];
  for (let i = 0; i < chunks.length; i += PATH_TRANSLATION_PARALLEL) {
    const pages = await Promise.all(
      chunks
        .slice(i, i + PATH_TRANSLATION_PARALLEL)
        .map((c) => queryAll(session, `SELECT ParentId, Language, Value FROM LocalizedValue WHERE Language IN ('${languages.join("','")}') AND ParentId IN ('${c.join("','")}')`, { tooling: true }))
    );
    for (const page of pages) rows.push(...page);
  }
  return rows.filter((r) => r.Value);
}

/**
 * The translated path guidance (Translation Workbench → Path Step Rich Text) in one language, read once per
 * org and language and kept 5 minutes: { step Id → translated rich text HTML }. The Tooling API object LocalizedValue
 * holds it (ParentId = the PathAssistantStepInfo Id; dev org, Dec 2026). The Metadata API cannot give it (the
 * PathAssistant docs: rich text guidance is not retrieved from Translation Workbench). A step with no translation in
 * the language is absent. A read Salesforce refused is kept for a minute, then read again.
 */
export function loadPathStepTranslations(session, steps, language, { refresh = false } = {}) {
  const ids = [...new Set((steps || []).map((s) => s.Id).filter((id) => STEP_ID.test(id || '')))].sort();
  if (!ids.length || !/^[a-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(language || '')) return Promise.resolve({});
  const key = `${session.host}|${language}|${ids.join(',')}`;
  const load = async () => Object.fromEntries((await readPathStepTranslations(session, ids, [language])).map((r) => [r.ParentId, r.Value]));
  return cached(pathTranslationCache, key, refresh, load, { refusedTtl: PATH_TRANSLATION_REFUSED_MS });
}

/** The path steps with `translation` (the rich text in the language viewed) where there is one. Pure. */
export function withPathStepTranslations(steps, translations) {
  if (!steps || !translations) return steps;
  return steps.map((s) => (translations[s.Id] ? { ...s, translation: translations[s.Id] } : s));
}

/** Escapes text for a SOQL string literal used with LIKE. */
export function soqlLike(text) {
  return String(text).replace(/[\\'%_]/g, (c) => '\\' + c);
}

// The most custom label translations one lookup reads. A short text can be in thousands of labels.
export const LABEL_ROWS_MAX = 20000;
export const LABEL_IDS_MAX = 3000;
const LABEL_IDS_PER_QUERY = 300; // keeps the request address short
// The most for one text of "Check this page", which looks up hundreds of them.
export const CHECK_LABEL_LIMITS = { maxRows: 6000, maxLabels: LABEL_IDS_PER_QUERY };

/**
 * Custom label translations, searched per lookup. Big orgs have very many of these
 * (one per label per language), so they are never loaded in full.
 * Returns translations of the given labels plus any translation whose value contains the text, and every
 * translation of a label found through one of its translations (dev org: "Bienvenue À L'atelier" listed
 * French only, the label has German too).
 * The given labels are read first (`labelIds`: the ones that matter most first), so a search by text that finds
 * too much cannot push them out. When not all is read (over `maxRows` rows or `maxLabels` labels, or a later
 * read failed), `onWarning` gets the text that says so (issue #138), and the Set of label Ids whose every
 * translation was read.
 * `withCount`: the text as the page shows it when `text` is that text without the number in brackets at its end
 * ("FY (2024)" for "FY"). A text shorter than 3 characters is searched as a whole value, which never finds a
 * translation that holds the number too, so the text with its number is searched as well (issue #189).
 */
export async function loadLabelTranslations(session, text, labelIds = [], { onWarning = () => {}, maxRows = LABEL_ROWS_MAX, maxLabels = LABEL_IDS_MAX, withCount = null } = {}) {
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const term = clean(text);
  // Without the marks a page puts around a label (a required field's asterisk, a colon at the end).
  const counted = clean(String(withCount || '').replace(/^[*\s]+/, '').replace(/[\s:*：＊\u200B-\u200D\uFEFF]+$/, ''));
  const validId = (id) => /^[a-zA-Z0-9]{15,18}$/.test(id || '');
  const all = [...new Set(labelIds.filter(validId))];
  const ids = all.slice(0, maxLabels);
  let cut = all.length > ids.length;
  let failed = null;

  const rows = [];
  const seen = new Set();
  const complete = new Set();
  // `labels`: the label Ids whose every translation the query asks for.
  const read = async (where, labels = []) => {
    if (failed) return;
    if (rows.length >= maxRows) return void (cut = true);
    let short = false;
    const soql = `SELECT Id, ExternalStringId, Language, Value FROM ExternalStringLocalization WHERE ${where}`;
    const got = await queryAll(session, soql, {
      tooling: true,
      max: maxRows,
      onCut: () => (short = cut = true),
      onPageError: (e) => (failed = e),
    });
    for (const r of got) {
      if (seen.has(r.Id)) continue;
      if (rows.length >= maxRows) {
        short = cut = true;
        break;
      }
      rows.push(r);
      seen.add(r.Id);
    }
    if (!short && !failed) for (const id of labels) complete.add(id);
  };
  const readLabels = async (list) => {
    for (let i = 0; i < list.length; i += LABEL_IDS_PER_QUERY) {
      const chunk = list.slice(i, i + LABEL_IDS_PER_QUERY);
      await read(`ExternalStringId IN ('${chunk.join("','")}')`, chunk);
    }
  };

  // A space in the text can be a non-breaking one in the translation (French, before ":" and "?"), which a plain
  // space does not find (dev org). "_" stands for any one character.
  const byText =
    term.length >= 3 ? `Value LIKE '%${soqlLike(term).replace(/ /g, '_')}%'` : term ? `Value = '${soqlLike(term).replace(/\\([%_])/g, '$1')}'` : null;
  try {
    await readLabels(ids);
    if (byText) await read(byText);
    if (term && term.length < 3 && counted.length >= 3 && counted !== term) await read(`Value LIKE '%${soqlLike(counted).replace(/ /g, '_')}%'`);
    // Labels found by a translation's text: their other languages.
    const known = new Set(ids);
    const more = [...new Set(rows.map((r) => r.ExternalStringId))].filter((id) => validId(id) && !known.has(id));
    if (more.length > maxLabels) cut = true;
    await readLabels(more.slice(0, maxLabels));
  } catch (e) {
    if (!rows.length) throw e; // nothing to show: the caller says it was not searched
    failed = e;
  }
  if (failed) onWarning(`Not all custom label translations were read: ${plainReadError(failed)}`, complete);
  if (cut) onWarning('Not all custom label translations were read: there are too many for this text.', complete);
  return rows;
}

/**
 * Data Translation for one record. The feature creates a "<Object>DataTranslation" object
 * (e.g. Product2DataTranslation) once it is enabled; its text fields are the translatable ones.
 * Returns null when the object has no data translation in this org. A read that fails gives `warning` (issue #132), and
 * `rowsUnread` when the record's translations are not known; only an ended session throws.
 */
export async function loadDataTranslation(session, org, objectName, recordId) {
  const dtObject = `${objectName}DataTranslation`;
  if (!(org.objects || []).some((o) => o.name === dtObject)) return null;
  const base = `/services/data/${API_VERSION}/sobjects`;
  const out = { object: objectName, dtObject, fields: [], recordId: null, parent: null, rows: [] };
  // Read access on the object is what shows its DataTranslation object to a user (tested on the dev org, December 2026).
  // One record's NOT_FOUND says the record is gone or not shared, not that the object is closed to the user.
  const unread = (e, oneRecord = false) => {
    if (sessionEnded(e)) throw e;
    const refused = /^(INSUFFICIENT_ACCESS|INVALID_TYPE|NOT_FOUND)/.test(e?.code || '') && !(oneRecord && e.code === 'NOT_FOUND');
    // Of two failed reads, the one that names a permission is kept.
    if (refused || !out.warning) out.warning = `Data Translation for ${objectName} not read: ${refused ? `this needs Read access on ${objectName}.` : plainReadError(e)}`;
    return null;
  };
  const dt = await sfFetch(session, `${base}/${dtObject}/describe`).catch((e) => unread(e));
  if (!dt) return out;
  const SYSTEM = /^(Id|ParentId|Language|IsOutOfDate|IsDeleted|OwnerId|CreatedDate|CreatedById|LastModifiedDate|LastModifiedById|SystemModstamp)$/;
  out.fields = dt.fields.filter((f) => !SYSTEM.test(f.name) && ['string', 'textarea', 'url'].includes(f.type)).map((f) => ({ name: f.name, label: f.label }));
  const { fields } = out;
  if (!fields.length || !/^[a-zA-Z0-9]{15,18}$/.test(recordId || '')) return out;
  const names = fields.map((f) => f.name);
  const hasLanguage = dt.fields.some((f) => f.name === 'Language');
  const [parent, rows] = await Promise.all([
    sfFetch(session, `${base}/${objectName}/${recordId}?fields=${names.join(',')}`).catch((e) => unread(e, true)),
    queryAll(session, `SELECT Id, ${hasLanguage ? 'Language, ' : ''}${names.join(', ')} FROM ${dtObject} WHERE ParentId = '${recordId}'`).catch((e) => unread(e)),
  ]);
  return { ...out, recordId, parent, rows: rows || [], ...(rows ? {} : { rowsUnread: true }) };
}

const flexiCache = hostCache();

/** The FlexiPage DeveloperNames a generated page tag can stand for (with the object suffix dropped first). */
function flexiPageNames(flexipageTag, objects = []) {
  const m = /^forcegenerated-flexipage_(.+?)__(?:view|create|edit|clone)(?:_|$)/.exec(flexipageTag || '');
  if (!m || !/^[A-Za-z0-9_]+$/.test(m[1])) return [];
  const names = [m[1]];
  for (const o of objects) {
    const sfx = '_' + String(o).toLowerCase();
    if (m[1].endsWith(sfx)) names.unshift(m[1].slice(0, -sfx.length));
  }
  return names;
}

/** One FlexiPage with its Metadata (Tooling API), cached 5 minutes; null when there is none by that name. */
async function loadFlexiPage(session, name) {
  const rows = await cached(flexiCache, `${session.host}|${name}`, false, () =>
    queryAll(session, `SELECT DeveloperName, MasterLabel, Metadata FROM FlexiPage WHERE DeveloperName = '${name}' LIMIT 1`, { tooling: true })
  );
  return rows[0] || null;
}

/**
 * Reads one Lightning App Builder component (e.g. a Dynamic Forms field section) from a record
 * page's metadata. The page's generated tag is "forcegenerated-flexipage_<dev name>_<object>__view_js…", and
 * "…__create_js…" on the New form of a Dynamic Forms page (checked live, Nov 2026);
 * SOQL DeveloperName comparisons ignore case. Returns { page, id, component, label } or null.
 */
export async function loadFlexiPageComponent(session, flexipageTag, componentId, objects = []) {
  if (!/^[A-Za-z0-9_]+$/.test(componentId || '')) return null;
  for (const name of flexiPageNames(flexipageTag, objects)) {
    const page = await loadFlexiPage(session, name);
    if (!page) continue;
    // A tab's page element is "flexipage_tab2Tab" for the component "flexipage_tab2" (checked live, Nov 2026).
    const ids = /Tab$/.test(componentId) ? [componentId, componentId.slice(0, -3)] : [componentId];
    for (const id of ids) {
      for (const region of page.Metadata?.flexiPageRegions || []) {
        for (const item of region.itemInstances || []) {
          const ci = item.componentInstance;
          if (ci?.identifier !== id) continue;
          const props = Object.fromEntries((ci.componentInstanceProperties || []).filter((p) => p.name).map((p) => [p.name, p.value ?? null]));
          // The property that holds the shown text depends on the component (label, relatedListLabel, title).
          const prop = PAGE_COMPONENT_KINDS[ci.componentName]?.prop || 'label';
          const label = props[prop] ?? props.label ?? props.title ?? null;
          return { page: page.MasterLabel || page.DeveloperName, id, component: ci.componentName, label, props };
        }
      }
    }
    return null;
  }
  return null;
}

/**
 * The nearest of the pointed element's component ids (nearest first) that the page metadata knows.
 * targetCapture.js keeps every identifier-shaped name, since a page deployed from metadata can use any
 * identifier (dev org: sftl_tab_greetingTab, sftl_tabset). One FlexiPage query, cached.
 * `kind` (optional RegExp on componentName): components of another kind are skipped, so a nearer one
 * (e.g. the tab set around a field section) does not hide the one the text belongs to.
 */
export async function loadNearestFlexiPageComponent(session, flexipageTag, componentIds = [], objects = [], kind = null) {
  for (const id of componentIds.slice(0, 5)) {
    const pc = await loadFlexiPageComponent(session, flexipageTag, id, objects);
    if (pc && (!kind || kind.test(pc.component || ''))) return pc;
  }
  return null;
}

/** The items of one utility bar FlexiPage: label = the "label" decorator typed in App Manager (null: Salesforce's own name). */
export function utilityItems(page) {
  const items = [];
  for (const region of page?.Metadata?.flexiPageRegions || []) {
    for (const item of region.itemInstances || []) {
      const ci = item.componentInstance;
      if (!ci?.identifier) continue;
      const decorators = (ci.componentInstanceProperties || []).filter((p) => p.type === 'decorator' && p.name);
      const label = decorators.find((p) => p.name === 'label')?.value ?? null;
      items.push({ id: ci.identifier, component: ci.componentName || null, label: label || null });
    }
  }
  return items;
}

const utilityAppsCache = hostCache();
const utilityBarCache = hostCache();

/**
 * The apps that have a utility bar, the user's current app first (UserAppInfo holds the app the user last
 * opened; dev org, checked live). AppDefinition.UtilityBar is the FlexiPage name, "ns__Name" for a package
 * (dev org: devedapp__Developer_Edition_UtilityBar). Returns [{ appId, app, bar, current }].
 */
export function loadUtilityApps(session, { refresh = false } = {}) {
  return cached(utilityAppsCache, session.host, refresh, async (or) => {
    const user = await sfFetch(session, '/services/oauth2/userinfo').catch(or(null));
    const userId = /^[a-zA-Z0-9]{15,18}$/.test(user?.user_id || '') ? user.user_id : null;
    const [apps, recent] = await Promise.all([
      queryAll(session, 'SELECT DurableId, Label, UtilityBar FROM AppDefinition WHERE UtilityBar != null'),
      userId ? queryAll(session, `SELECT AppDefinitionId FROM UserAppInfo WHERE UserId = '${userId}' AND FormFactor = 'Large' LIMIT 1`).catch(or([])) : [],
    ]);
    const currentId = recent[0]?.AppDefinitionId || null;
    return apps
      .map((a) => ({ appId: a.DurableId, app: a.Label, bar: a.UtilityBar, current: !!currentId && a.DurableId === currentId }))
      .sort((a, b) => Number(b.current) - Number(a.current));
  });
}

/** One app's utility bar: { app, page, current, items: [{ id, component, label }] } or null. One Tooling query, cached. */
export function loadUtilityBar(session, appEntry, { refresh = false } = {}) {
  const m = NAMESPACED.exec(appEntry?.bar || '');
  if (!m) return Promise.resolve(null);
  const [, ns, name] = m;
  return cached(utilityBarCache, `${session.host}|${appEntry.bar}`, refresh, async () => {
    const where = `DeveloperName = '${name}' AND ${ns ? `NamespacePrefix = '${ns}'` : ownWhere(await loadOwnNamespace(session))}`;
    return queryAll(session, `SELECT DeveloperName, MasterLabel, Metadata FROM FlexiPage WHERE ${where} LIMIT 1`, { tooling: true });
  }).then((rows) => (rows[0] ? { app: appEntry.app, page: rows[0].MasterLabel || rows[0].DeveloperName, current: appEntry.current, items: utilityItems(rows[0]) } : null));
}

// Salesforce answers "sObject type 'X' is not supported" both when the org does not have the object and when this user
// cannot read it (issue #139).
const hiddenObject = (e) => /not supported|INVALID_TYPE/i.test(e?.message || '');

// For translations of records that were read: a user who reads the records reads these too, so they are absent because
// Translation Workbench is off: there are none. Checked for every *Localization object read with this: a scratch org with
// Translation Workbench off hides them from an admin who reads the records (Dec 2026). With it on, each tested user read
// both or neither. Translation is no sign of it: users still read that with Translation Workbench off.
export const noTranslations = (e) => {
  if (hiddenObject(e)) return [];
  throw e;
};

const modifyAllCache = hostCache();
/** Does this user have Modify All Data? A refusal is false; a call that got no answer rejects, and is not kept. */
const modifiesAll = (session) =>
  cached(modifyAllCache, `${session.host}|${session.sid}`, false, () =>
    queryAll(session, 'SELECT PermissionsModifyAllData FROM UserPermissionAccess').then(
      (rows) => rows[0]?.PermissionsModifyAllData === true,
      (e) => {
        if (isAnswer(e)) return false;
        throw e;
      }
    )
  );

/**
 * A feature's list, read once per org and kept 5 minutes. `load(none)` puts `.catch(none)` on the query of the
 * feature's own records: when they are hidden, it gives an empty list only if describeMetadata leaves `type` out for a
 * user with Modify All Data, so the org does not have the feature. For anyone else that list also leaves out what the
 * user cannot see (Health Cloud scratch org, Dec 2026, issue #213: a user with Modify Metadata and Customize Application
 * got 234 of the admin's 286 types, without record alerts, specification types and explanation templates). So the read
 * fails and the caller's note says why. That refusal is kept as long as a list. `key`: for a feature read in two ways.
 * Identity verification needs its license even with Modify All Data: such a user still gets an empty list (issue #246).
 */
export function featureList(cache, session, refresh, type, load, key = session.host) {
  const none = async (e) => {
    if (!hiddenObject(e) || !(await modifiesAll(session))) throw e;
    const types = await metadataTypes(session);
    if (types.size && !types.has(type)) return [];
    throw e;
  };
  return cached(cache, key, refresh, () =>
    load(none).catch((e) => {
      if (hiddenObject(e)) return { refused: e };
      throw e;
    })
  ).then((list) => {
    if (list.refused) throw list.refused;
    return list;
  });
}

const metricCache = hostCache();

/**
 * Pipeline Inspection metric names an admin set (Pipeline Inspection Setup → Define How Metrics Are Grouped): one PipelineInspMetricConfig
 * row per renamed metric, MasterLabel = the name on the tile, Metric = which tile (OpenPipeline, ClosedWon…).
 * Checked live: REST and Tooling both answer. An org without Pipeline Inspection has no such
 * object (dev org: "not supported"): that is an empty list (featureList).
 */
export function loadPipelineMetrics(session, { refresh = false } = {}) {
  return featureList(metricCache, session, refresh, 'PipelineInspMetricConfig', (none) =>
    queryAll(session, 'SELECT Id, DeveloperName, MasterLabel, Language, Metric FROM PipelineInspMetricConfig').catch(none)
  );
}

/**
 * readMetadata Translations response → the renamed Pipeline Inspection metric names in that language:
 * [{ name (DeveloperName), label }]. Translations.pipelineInspMetricConfigs { name, label, description }
 * (Metadata API describeValueType, dev org, Nov 2026). A row with no translation has a comment as its
 * label (<label><!-- Name --></label>) and is left out.
 */
export function parsePipelineMetricTranslations(xml) {
  return xmlBlocks(xml, 'pipelineInspMetricConfigs')
    .map((b) => ({ name: xmlValue(b, 'name'), label: (xmlValue(b, 'label') || '').trim() }))
    .filter((t) => t.name && t.label);
}

const metricTranslationCache = hostCache();
/** How long a lookup waits for a retrieve (an org with its own namespace, translationRead.js): its other results count too. */
export const LOOKUP_WAIT_MS = 15 * 1000;

/**
 * The renamed metric names translated into `language` (Translation Workbench → Pipeline Inspection Metric
 * Configuration), from the Metadata API readMetadata Translations "<language>". Cached; a failed read is not.
 */
export function loadPipelineMetricTranslations(session, language, { refresh = false } = {}) {
  if (!/^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(language || '')) return Promise.resolve(null);
  return cached(metricTranslationCache, `${session.host}|${language}`, refresh, () =>
    readMetadataXml(session, 'Translations', [language], { items: { PipelineInspMetricConfig: ['*'] }, maxWaitMs: LOOKUP_WAIT_MS }).then(async (xml) => {
      // The metrics' rows name them without the org's own namespace (loadPipelineMetrics).
      const list = parsePipelineMetricTranslations(xml);
      const own = list.some((t) => t.name.includes('__')) ? await loadOwnNamespace(session) : null;
      return list.map((t) => ({ ...t, name: plainName(t.name, own) }));
    })
  );
}

/**
 * readMetadata OpportunitySettings response → how Pipeline Inspection rolls up its forecast category tiles:
 * 'single' (enablePipelineInspectionSingleCategoryRollup true), 'cumulative' (false), null when the setting is
 * not in the response. Pure.
 */
export function parsePipelineRollup(xml) {
  const v = xmlValue(xml || '', 'enablePipelineInspectionSingleCategoryRollup');
  return v === 'true' ? 'single' : v === 'false' ? 'cumulative' : null;
}

const rollupCache = hostCache();

/**
 * Pipeline Inspection forecast category rollup (Setup → Pipeline Inspection Setup → Define How Metrics Are
 * Grouped). Checked live (issue #137): with single category rollups a tile shows the Forecast Category picklist
 * value; with cumulative rollups it shows the PipelineInspMetricConfig name. The tiles carry the same page
 * markers in both, so the setting decides. Metadata API; cached.
 */
export function loadPipelineRollup(session, { refresh = false } = {}) {
  return cached(rollupCache, session.host, refresh, () =>
    soapCall(session, 'metadata', '', '<s:readMetadata><s:type>OpportunitySettings</s:type><s:fullNames>Opportunity</s:fullNames></s:readMetadata>').then(parsePipelineRollup)
  );
}

const forecastColumnCache = hostCache();

/**
 * Custom columns of the Forecasts page (Setup → Forecasts Settings → a forecast type → Manage Custom Columns):
 * ForecastingColumnDefinition { Id, DeveloperName, MasterLabel } with `translations` [{ Language, Value }] from
 * ForecastingColumnDefinitionLocalization (Translation Workbench → Forecasting Column Definition). Both answer
 * over REST (scratch org, Dec 2026). An org without forecasts has no such object: an empty list (featureList).
 */
export function loadForecastColumns(session, { refresh = false } = {}) {
  return featureList(forecastColumnCache, session, refresh, 'ForecastingType', async (none) => {
    const columns = await queryAll(session, 'SELECT Id, DeveloperName, MasterLabel FROM ForecastingColumnDefinition').catch(none);
    if (!columns.length) return [];
    const local = await queryAll(session, 'SELECT ParentId, Language, Value FROM ForecastingColumnDefinitionLocalization').catch(noTranslations);
    return columns.map((c) => ({ ...c, translations: local.filter((l) => l.ParentId === c.Id).map((l) => ({ Language: l.Language, Value: l.Value })) }));
  });
}

/**
 * TimelineObjectDefinition rows + TimelineObjectDefinitionLocalization rows → [{ Id, DeveloperName, MasterLabel,
 * BaseObject, IsActive, NamespacePrefix, translations: [{ Language, Value }] }]. A localization row names no field
 * (Health Cloud org, Dec 2026: ParentId, Language, Value): it translates the setup's name. Pure.
 */
export function groupTimelines(definitions, local) {
  return (definitions || []).map((d) => ({ ...d, translations: (local || []).filter((l) => l.ParentId === d.Id).map((l) => ({ Language: l.Language, Value: l.Value })) }));
}

const timelineCache = hostCache();

/**
 * The Industries Timeline setups (Setup → Timeline) with every translation of their names (Translation Workbench →
 * Timeline Object Definition). REST answers (Health Cloud org, Dec 2026, issue #31). An org without an Industries
 * cloud has no such object (Developer Edition: not in the object list): an empty list (featureList).
 */
export function loadTimelines(session, { refresh = false } = {}) {
  return featureList(timelineCache, session, refresh, 'TimelineObjectDefinition', async (none) => {
    const definitions = await asOwn(session, queryAll(session, 'SELECT Id, DeveloperName, MasterLabel, BaseObject, IsActive, NamespacePrefix FROM TimelineObjectDefinition').catch(none));
    if (!definitions.length) return [];
    const local = await queryAll(session, 'SELECT ParentId, Language, Value FROM TimelineObjectDefinitionLocalization').catch(noTranslations);
    return groupTimelines(definitions, local);
  });
}

/**
 * ProductSpecificationType rows + ProductSpecificationTypeLocalization rows → [{ Id, DeveloperName, MasterLabel,
 * NamespacePrefix, translations: [{ Language, Value }] }]. A localization row translates the type's name (Health
 * Cloud org, Dec 2026: ParentId, Language, Value; an API insert shows in Translation Workbench). Pure.
 */
export function groupSpecTypes(types, local) {
  return (types || []).map((t) => ({ ...t, translations: (local || []).filter((l) => l.ParentId === t.Id).map((l) => ({ Language: l.Language, Value: l.Value })) }));
}

const specTypeCache = hostCache();

/**
 * The product specification types (Product Catalog Management, Setup → Product Specification Type) with every
 * translation of their names (Translation Workbench → Product Specification Type), issue #27. REST answers (Health
 * Cloud org, Dec 2026). An org without Product Catalog Management has no such object (Developer Edition: "not
 * supported"): an empty list (featureList).
 */
export function loadSpecTypes(session, { refresh = false } = {}) {
  return featureList(specTypeCache, session, refresh, 'ProductSpecificationType', async (none) => {
    const types = await asOwn(session, queryAll(session, 'SELECT Id, DeveloperName, MasterLabel, NamespacePrefix FROM ProductSpecificationType').catch(none));
    if (!types.length) return [];
    const local = await queryAll(session, 'SELECT ParentId, Language, Value FROM ProductSpecificationTypeLocalization').catch(noTranslations);
    return groupSpecTypes(types, local);
  });
}

/**
 * IdentityVerificationProcFld rows (with their search step and verification process) + their Localization rows →
 * [{ Id, DeveloperName, MasterLabel, CustomFieldLabel, FieldName, FieldType, IsActive, NamespacePrefix, step, process,
 * object, translations: [{ Language, Value }] }]. A localization row translates the field's Custom Field Label
 * (Health Cloud org, Dec 2026: a Translation Workbench save wrote ParentId = the field, Language, Value). Pure.
 */
export function groupVerificationFields(fields, local) {
  return (fields || []).map((f) => {
    const dtl = f.IdentityVerificationProcDtl || null;
    const { IdentityVerificationProcDtl: _d, attributes: _a, ...rest } = f;
    return {
      ...rest,
      step: dtl?.MasterLabel || null,
      object: dtl?.ObjectName || null,
      process: dtl?.IdentityVerificationProcDef?.MasterLabel || null,
      translations: (local || []).filter((l) => l.ParentId === f.Id).map((l) => ({ Language: l.Language, Value: l.Value })),
    };
  });
}

const verificationCache = hostCache();

/**
 * The fields of the org's identity verification processes (Setup → Identity Verification; Industries clouds) with
 * every translation of their Custom Field Labels (Translation Workbench → Identity Verification Process Custom Field
 * Label). REST answers (Health Cloud org, Dec 2026, issue #26). An org without the feature has no such object: an
 * empty list (featureList).
 */
export function loadVerificationFields(session, { refresh = false } = {}) {
  return featureList(verificationCache, session, refresh, 'IdentityVerificationProcDef', async (none) => {
    const fields = await asOwn(session, queryAll(
      session,
      'SELECT Id, DeveloperName, MasterLabel, CustomFieldLabel, FieldName, FieldType, IsActive, NamespacePrefix, IdentityVerificationProcDtl.MasterLabel, IdentityVerificationProcDtl.ObjectName, IdentityVerificationProcDtl.IdentityVerificationProcDef.MasterLabel FROM IdentityVerificationProcFld'
    ).catch(none));
    if (!fields.length) return [];
    const local = fields.some((f) => f.CustomFieldLabel) ? await queryAll(session, 'SELECT ParentId, Language, Value FROM IdentityVerificationProcFldLocalization').catch(noTranslations) : [];
    return groupVerificationFields(fields, local);
  });
}

/**
 * ExplainabilityMsgTemplate rows + ExplainabilityMsgTemplateLocalization rows → [{ Id, DeveloperName, MasterLabel,
 * Message, ResultType, ExpressionSetStepType, EmtUsageType, IsDefault, NamespacePrefix, translations: [{ Language,
 * Value }] }]. A localization row names no field (Health Cloud org, Dec 2026: ParentId, Language, Value): it
 * translates the message. Pure.
 */
export function groupExplanationTemplates(templates, local) {
  return (templates || []).map((t) => ({ ...t, translations: (local || []).filter((l) => l.ParentId === t.Id).map((l) => ({ Language: l.Language, Value: l.Value })) }));
}

const explanationCache = hostCache();

/**
 * The Decision Explainer message templates (Setup → Explainability Message Template, issue #25) with every
 * translation of their messages (Translation Workbench → Explainability Message Template). REST answers (Health
 * Cloud org, Dec 2026). An org without Business Rules Engine has no such object (Developer Edition: INVALID_TYPE):
 * an empty list (featureList).
 */
export function loadExplanationTemplates(session, { refresh = false } = {}) {
  return featureList(explanationCache, session, refresh, 'ExplainabilityMsgTemplate', async (none) => {
    const templates = await asOwn(session, queryAll(
      session,
      'SELECT Id, DeveloperName, MasterLabel, Message, ResultType, ExpressionSetStepType, EmtUsageType, IsDefault, NamespacePrefix FROM ExplainabilityMsgTemplate'
    ).catch(none));
    if (!templates.length) return [];
    const local = await queryAll(session, 'SELECT ParentId, Language, Value FROM ExplainabilityMsgTemplateLocalization').catch(noTranslations);
    return groupExplanationTemplates(templates, local);
  });
}

/**
 * Prompt rows + PromptVersion rows + PromptVersionLocalization rows → the org's In-App Guidance prompts:
 * [{ Id, DeveloperName, MasterLabel, NamespacePrefix, versions: [{ Id, MasterLabel, Title, Header, Body, ActionButtonLabel,
 * DismissButtonLabel, StepNumber, translations: [{ Language, Value }] }] }]. A version's MasterLabel is the name the
 * Translations file gives it (<promptVersions><name>), which a save names (issue #15). A localization row names no field
 * (dev org, Dec 2026: ParentId = the version, Language, Value only), so its Value is kept per version. Pure.
 */
export function groupPrompts(prompts, versions, local) {
  // A republished prompt keeps its older versions: only the newest version of each step is shown.
  const newest = new Map();
  for (const v of versions || []) {
    const k = `${v.ParentId}.${v.StepNumber ?? ''}`;
    if (!newest.has(k) || (v.VersionNumber ?? 0) > (newest.get(k).VersionNumber ?? 0)) newest.set(k, v);
  }
  return (prompts || []).map((p) => ({
    ...p,
    versions: [...newest.values()]
      .filter((v) => v.ParentId === p.Id)
      .map((v) => ({ ...v, translations: (local || []).filter((l) => l.ParentId === v.Id).map((l) => ({ Language: l.Language, Value: l.Value })) })),
  }));
}

const promptCache = hostCache();
const PV_FIELDS = 'MasterLabel, Title, Header, Body, ActionButtonLabel, DismissButtonLabel, StepNumber, VersionNumber';

/**
 * The org's own In-App Guidance prompts and walkthroughs (Setup → In-App Guidance), with every translation
 * (Translation Workbench → Prompt Version). REST answers (dev org, Dec 2026, issue #139); the prompts Salesforce
 * ships (standard__…) are not returned. A walkthrough has one PromptVersion per step (StepNumber 1, 2…). An org
 * without In-App Guidance has no such object: an empty list (featureList). Every user reads Prompt; PromptVersion
 * needs View Setup and Configuration (dev org, a Minimum Access user), so a refusal of it is not "no prompts".
 */
export function loadPrompts(session, { refresh = false } = {}) {
  return featureList(promptCache, session, refresh, 'Prompt', async (none) => {
    const prompts = await asOwn(session, queryAll(session, 'SELECT Id, DeveloperName, MasterLabel, NamespacePrefix FROM Prompt').catch(none), 'DeveloperName');
    if (!prompts.length) return [];
    const [versions, local] = await Promise.all([
      // MasterLabel names the version for the panel's Edit (issue #15). An org that refuses the column still gets its
      // prompts: the card then names the version by the prompt's label.
      queryAll(session, `SELECT Id, ParentId, ${PV_FIELDS} FROM PromptVersion`)
        .catch((e) => (/INVALID_FIELD/.test(`${e?.code || ''} ${e?.message || ''}`) ? queryAll(session, `SELECT Id, ParentId, ${PV_FIELDS.replace('MasterLabel, ', '')} FROM PromptVersion`) : Promise.reject(e))),
      queryAll(session, 'SELECT ParentId, Language, Value FROM PromptVersionLocalization').catch(noTranslations),
    ]);
    return groupPrompts(prompts, versions, local);
  });
}

/**
 * Identifiers of a record page's tabs that are the Translations tab: the standard title key
 * Standard.Tab.translations, or a title an admin typed as "Translations" (the same text in every language). Pure.
 */
export function translationsTabIds(page) {
  const ids = [];
  for (const region of page?.Metadata?.flexiPageRegions || []) {
    for (const item of region.itemInstances || []) {
      const ci = item.componentInstance;
      if (ci?.componentName !== 'flexipage:tab' || !ci.identifier) continue;
      const title = (ci.componentInstanceProperties || []).find((p) => p.name === 'title')?.value;
      if (title === 'Standard.Tab.translations' || /^\s*translations?\s*$/i.test(title || '')) ids.push(ci.identifier);
    }
  }
  return ids;
}

/**
 * The Translations tab of a record page, by its App Builder identifier (the tab element's data-tab-value).
 * Lightning shows the tab title Standard.Tab.translations in the user's language (dev org, French:
 * "Traductions", a[data-tab-value=flexipage_tab2]), so only the page metadata names it in every language.
 */
export async function loadTranslationsTabIds(session, flexipageTag, objects = []) {
  for (const name of flexiPageNames(flexipageTag, objects)) {
    const page = await loadFlexiPage(session, name);
    if (page) return translationsTabIds(page);
  }
  return [];
}

const flowCache = hostCache();

/**
 * The flow on the page: its active version (else its latest), with every text Translation Workbench → Flow
 * translates (flowVersionFromMetadata in reportFlows.js, the shape the report reads), for the text you point at.
 * Tooling FlowDefinition → Flow.Metadata (one row at a time). Returns { name, label, versionLabel, id, version, processType,
 * active, newest, screens, choices, stages, customErrors } or null. `id`: the FlowDefinition Id (Translation
 * Workbench lists flows by it); `newest`: no newer version than the one read.
 */
export function loadFlowScreens(session, flowName) {
  const m = NAMESPACED.exec(flowName || '');
  if (!m) return Promise.resolve(null);
  const [, ns, dev] = m;
  const load = async () => {
    // No namespace: the org's own flow, not a packaged flow with the same DeveloperName.
    const own = ns ? null : await loadOwnNamespace(session);
    const def = (await queryAll(session, `SELECT Id, MasterLabel, ActiveVersionId, LatestVersionId FROM FlowDefinition WHERE DeveloperName = '${dev}' AND ${ns ? `NamespacePrefix = '${ns}'` : ownWhere(own)} LIMIT 1`, { tooling: true }))[0];
    const id = def?.ActiveVersionId || def?.LatestVersionId;
    if (!/^[a-zA-Z0-9]{15,18}$/.test(id || '')) return null;
    const v = (await queryAll(session, `SELECT MasterLabel, VersionNumber, Metadata FROM Flow WHERE Id = '${id}'`, { tooling: true }))[0];
    const flow = flowVersionFromMetadata(v?.Metadata);
    if (!flow) return null;
    return {
      ...flow,
      name: ns ? flowName : qualify(flowName, own),
      label: def.MasterLabel || v.MasterLabel || flowName,
      // The version's own label (Translation Workbench → Version Name), apart from the flow's.
      versionLabel: flow.label,
      id: def.Id || null,
      version: v.VersionNumber ?? null,
      active: !!def.ActiveVersionId,
      newest: !def.LatestVersionId || id === def.LatestVersionId,
    };
  };
  return cached(flowCache, `${session.host}|${flowName}`, false, (or) => load().catch(or(null)));
}

const valueSetCache = hostCache();

/**
 * Picklist values from field or value set metadata, inactive ones included. Tooling names the value
 * valueName (its keys: color, default, description, isActive, label, urls, valueName); the Metadata API
 * names it fullName. Either can be URL-encoded. Active values come back with isActive null.
 */
function valueList(raw) {
  const decode = (s) => {
    try {
      return decodeURIComponent(String(s ?? ''));
    } catch {
      return String(s ?? '');
    }
  };
  return (raw || [])
    .map((v) => ({ v, name: v?.valueName ?? v?.fullName }))
    .filter(({ name }) => name)
    .map(({ v, name }) => ({ value: decode(name), label: v.label ?? decode(name), active: v.isActive !== false }));
}

// Standard picklists whose StandardValueSet name is not "<Object><Field>" or "<Field>".
// Account Source shares Lead Source's values (dev org: no StandardValueSet "AccountSource").
const STANDARD_VALUE_SET_NAMES = { 'Opportunity.StageName': 'OpportunityStage', 'Lead.Rating': 'AccountRating', 'Account.AccountSource': 'LeadSource' };

/**
 * The StandardValueSet name of a standard picklist (Lead.LeadSource → "LeadSource", Opportunity.StageName →
 * "OpportunityStage"), or null when it has none. Names tried in order: known name, "<Object><Field>", the field name.
 */
export async function standardValueSetName(session, objectName, fieldName) {
  if (!/^[A-Za-z0-9]+$/.test(objectName || '') || !/^[A-Za-z0-9]+$/.test(fieldName || '')) return null;
  const names = [...new Set([STANDARD_VALUE_SET_NAMES[`${objectName}.${fieldName}`], objectName + fieldName, fieldName].filter(Boolean))];
  const rows = await queryAll(session, `SELECT MasterLabel FROM StandardValueSet WHERE MasterLabel IN ('${names.join("','")}')`, { tooling: true });
  return names.find((n) => rows.some((r) => r.MasterLabel === n)) || null;
}

/**
 * A standard picklist's values from its StandardValueSet (checked live: MasterLabel 'LeadSource',
 * Metadata.standardValue[] with valueName, label, isActive). Names tried in order: known name,
 * "<Object><Field>" (AccountType, CaseStatus), the field name (LeadSource, Industry).
 * Returns { name: null, values } or null.
 */
async function loadStandardValueSet(session, objectName, fieldName) {
  const name = await standardValueSetName(session, objectName, fieldName);
  if (!name) return null;
  // Read Metadata by MasterLabel, not by Id: Salesforce (checked live, v62.0) returns the placeholder Id
  // '000000000000000AAA' for every StandardValueSet, and `WHERE Id = ...` fails with MALFORMED_QUERY
  // "filtered column Id not found". `name` is one of `names`, which are [A-Za-z0-9_] only.
  const full = await queryAll(session, `SELECT Metadata FROM StandardValueSet WHERE MasterLabel = '${name}'`, { tooling: true });
  const values = valueList(full[0]?.Metadata?.standardValue);
  return values.length ? { name: null, values } : null;
}

/**
 * The Global Value Set a custom picklist field uses, or null (REST describe does not say).
 * Tooling CustomField Metadata can only be read one row at a time, so: find the Id, then read it.
 * Checked live (Nov 2026), e.g. Account.Demo_Markets__c → valueSetName "Demo_Market_List" (label "Demo Market").
 * Returns { name, label, namespace }, { name: null, values } (the field's own values, or a standard
 * picklist's StandardValueSet values) or null.
 */
export function loadValueSet(session, objectName, fieldName) {
  if (!/^[A-Za-z0-9_]+$/.test(objectName || '') || !/^[A-Za-z0-9_]+$/.test(fieldName || '')) return Promise.resolve(null);
  // A person account's Contact field (Account.Color__pc) is defined on Contact as Color__c (#136).
  const own = personContactField(objectName, fieldName);
  if (own) return loadValueSet(session, 'Contact', own);
  const m = /^(?:([A-Za-z0-9]+(?:_[A-Za-z0-9]+)*)__)?([A-Za-z0-9_]+?)__c$/.exec(fieldName);
  const key = `${session.host}|${objectName}.${fieldName}`;
  if (!m) {
    if (fieldName.includes('__')) return Promise.resolve(null);
    return cached(valueSetCache, key, false, (or) => loadStandardValueSet(session, objectName, fieldName).catch(or(null)));
  }
  const [, ns, dev] = m;
  const load = async (or) => {
    const nsWhere = ns ? `NamespacePrefix = '${ns}'` : 'NamespacePrefix = null';
    const rows = await queryAll(
      session,
      `SELECT Id FROM CustomField WHERE EntityDefinition.QualifiedApiName = '${objectName}' AND DeveloperName = '${dev}' AND ${nsWhere} LIMIT 1`,
      { tooling: true }
    );
    if (!rows[0]?.Id) return null;
    const full = await queryAll(session, `SELECT Metadata FROM CustomField WHERE Id = '${rows[0].Id}'`, { tooling: true });
    const meta = full[0]?.Metadata?.valueSet;
    const name = meta?.valueSetName;
    if (!name) {
      // The field's own values, inactive ones included (REST describe lists active values only;
      // seen live: an inactive Contact picklist value).
      const values = valueList(meta?.valueSetDefinition?.value);
      return values.length ? { name: null, values } : null;
    }
    if (!/^[A-Za-z0-9_]+$/.test(name)) return null;
    const vsNs = namespaceOf(name);
    const dn = vsNs ? name.slice(vsNs.length + 2) : name;
    const gvs = await queryAll(session, `SELECT MasterLabel, NamespacePrefix FROM GlobalValueSet WHERE DeveloperName = '${dn}' LIMIT 1`, { tooling: true }).catch(or([]));
    const setNs = gvs[0]?.NamespacePrefix || vsNs || null;
    const own = setNs ? await loadOwnNamespace(session) : null;
    const isOwn = !!own && setNs === own;
    return { name: isOwn ? qualify(name, own) : name, label: gvs[0]?.MasterLabel || name, namespace: isOwn ? null : setNs };
  };
  return cached(valueSetCache, key, false, (or) => load(or).catch(or(null)));
}

const recordTypeCache = hostCache();

/**
 * RecordTypeId of one record: an Id, null (no record type), or undefined when it could not be read.
 * Paths belong to one record type, so the open record's type decides which path the page shows.
 */
export function loadRecordTypeId(session, objectName, recordId, { refresh = false } = {}) {
  if (!/^[A-Za-z0-9_]+$/.test(objectName || '') || !/^[a-zA-Z0-9]{15,18}$/.test(recordId || '')) return Promise.resolve(undefined);
  return cached(recordTypeCache, `${session.host}|${objectName}/${recordId}`, refresh, (or) =>
    sfFetch(session, `/services/data/${API_VERSION}/sobjects/${objectName}/${recordId}?fields=RecordTypeId`)
      .then((r) => r?.RecordTypeId ?? null)
      .catch(or(undefined))
  );
}

// ---------- highlights panel labels (compact layouts) ----------
// The highlights panel shows a field by its layout label, which is not always the describe label, and the
// difference depends on the language (dev org, French, #89: Account.Phone "N° de téléphone du compte" shows as
// "Téléphone", OwnerId "ID du propriétaire" as "Propriétaire du compte"). The compact layout describe gives
// these labels in the user's language.

const compactCache = hostCache();

/** Field labels of an object's compact layouts, by field API name: { Phone: ['Téléphone'] }. */
export function compactLayoutLabels(resp) {
  const out = {};
  for (const layout of resp?.compactLayouts || []) {
    for (const item of layout?.fieldItems || []) {
      const label = String(item?.label || '').trim();
      const field = (item?.layoutComponents || []).find((c) => c?.type === 'Field' && c.value)?.value;
      if (!label || !field) continue;
      if (!(out[field] ||= []).includes(label)) out[field].push(label);
    }
  }
  return out;
}

/** compactLayoutLabels of one object in the user's language (cached), or null when it could not be read. */
export function loadCompactLayoutLabels(session, objectName, { refresh = false, language = null } = {}) {
  if (!/^[A-Za-z0-9_]+$/.test(objectName || '')) return Promise.resolve(null);
  return cached(compactCache, `${session.host}|${language || ''}|${objectName}`, refresh, (or) =>
    sfFetch(session, `/services/data/${API_VERSION}/sobjects/${objectName}/describe/compactLayouts`)
      .then(compactLayoutLabels)
      .catch(or(null))
  );
}

/** UI API layout (Compact) → { field: [label] }, as compactLayoutLabels. A label comes HTML-escaped ("Secteur d&#39;activité"). */
export function uiLayoutLabels(layout) {
  const out = {};
  for (const item of (layout?.sections || []).flatMap((s) => s.layoutRows || []).flatMap((r) => r.layoutItems || [])) {
    const name = item.layoutComponents?.length === 1 ? item.layoutComponents[0].apiName : null;
    if (name && item.label) out[name] = [decodeXml(item.label)];
  }
  return out;
}

/** The highlights panel labels in `language`, for a site page shown in another language than the admin's (issue #94). Null when not read. */
export function loadLayoutLabelsIn(session, objectName, language, recordTypeId = null, { refresh = false } = {}) {
  const type = recordTypeId ? `&recordTypeId=${recordTypeId}` : '';
  return cached(siteLayoutCache, `${session.host}|${language}|${objectName}${type}`, refresh, (or) =>
    sfFetch(session, `/services/data/${API_VERSION}/ui-api/layout/${objectName}?formFactor=Large&layoutTypes=Compact&modes=View${type}`, { language }).then(uiLayoutLabels).catch(or(null))
  );
}
const siteLayoutCache = hostCache();

/** The codes of the languages active in Translation Workbench, [] when they cannot be read. */
export function loadActiveLanguageCodes(session, { refresh = false } = {}) {
  return cached(activeLanguageCache, session.host, refresh, (or) =>
    queryAll(session, 'SELECT Language FROM Translation WHERE IsActive = true').then((rows) => rows.map((r) => r.Language)).catch(or([]))
  );
}
const activeLanguageCache = hostCache();

// ---------- master-language labels (the Translation Workbench lists rows by them) ----------

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const decodeXml = (s) =>
  String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return XML_ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
export const escapeXml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
const tagRe = (tag, flags) => new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, flags);
export const xmlBlocks = (xml, tag) => [...String(xml || '').matchAll(tagRe(tag, 'g'))].map((m) => m[1]);
export const dropBlocks = (xml, tags) => tags.reduce((x, t) => x.replace(tagRe(t, 'g'), ''), String(xml || ''));
export function xmlValue(xml, tag) {
  const m = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?${tag}>`).exec(String(xml || ''));
  return m ? decodeXml(m[1]) : null;
}

// A user without Modify Metadata is refused every Metadata API call, each with an HTTP 500. After a few 500s Chrome
// blocks the extension's calls to that address for some seconds, and they fail with "Failed to fetch", which names no
// reason (issue #86). So a refusal is kept this long: reads give it again without asking Salesforce.
const METADATA_REFUSED_MS = 30 * 1000;
const BLOCKED_WAIT_MS = 300;
// Chrome blocks longer after each refusal: a call that fails without an answer is explained by one this recent.
const METADATA_BLOCKED_MS = 5 * 60 * 1000;
const metadataRefused = new Map(); // host|session → { at, error, ask }

/** The user asked for something new (Refresh org data, a report run, an editor, a save): ask Salesforce again, an admin may have given the permission. */
export function askMetadataAgain(session) {
  const hit = metadataRefused.get(`${session.host}|${session.sid}`);
  if (hit) hit.ask = true;
}

/** Forgets the Metadata API refusals (tests). */
export const forgetMetadataRefusals = () => metadataRefused.clear();

/** One SOAP call (partner API, or the Metadata API with kind 'metadata'). Returns the response XML. */
export async function soapCall(session, kind, header, body) {
  if (kind !== 'metadata') return sendSoap(session, kind, header, body);
  const key = `${session.host}|${session.sid}`;
  const refusal = (within) => {
    const hit = metadataRefused.get(key);
    return hit && Date.now() - hit.at < within ? hit.error : null;
  };
  // A save is always sent: the permission may have been given a moment ago.
  const kept = refusal(METADATA_REFUSED_MS);
  if (kept && !metadataRefused.get(key).ask && !body.startsWith('<s:upsertMetadata')) throw kept;
  try {
    const xml = await sendSoap(session, kind, header, body);
    metadataRefused.delete(key);
    return xml;
  } catch (e) {
    if (isMetadataRefusal(e)) metadataRefused.set(key, { at: Date.now(), error: e });
    // Blocked by Chrome because of the refusals: they are the reason. The first refusal may still be being read.
    else if (e instanceof TypeError) {
      if (!refusal(METADATA_BLOCKED_MS)) await new Promise((r) => setTimeout(r, BLOCKED_WAIT_MS));
      if (refusal(METADATA_BLOCKED_MS)) throw refusal(METADATA_BLOCKED_MS);
    }
    throw e;
  }
}

async function sendSoap(session, kind, header, body) {
  const v = API_VERSION.slice(1);
  const [path, ns] = kind === 'metadata' ? [`/services/Soap/m/${v}`, 'http://soap.sforce.com/2006/04/metadata'] : [`/services/Soap/u/${v}`, 'urn:partner.soap.sforce.com'];
  const envelope =
    '<?xml version="1.0" encoding="utf-8"?>' +
    `<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:s="${ns}">` +
    `<env:Header><s:SessionHeader><s:sessionId>${escapeXml(session.sid)}</s:sessionId></s:SessionHeader>${header}</env:Header>` +
    `<env:Body>${body}</env:Body></env:Envelope>`;
  const [res, text] = await limited(session, async (signal) => {
    const r = await fetch(`https://${session.host}${path}`, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=UTF-8', SOAPAction: '""' }, body: envelope, ...(signal ? { signal } : {}) });
    return [r, await r.text()];
  });
  // faultcode "sf:INSUFFICIENT_ACCESS" → code INSUFFICIENT_ACCESS, as REST replies name it.
  if (!res.ok) {
    const code = (xmlValue(text, 'faultcode') || '').replace(/^\w+:/, '') || null;
    // An ended session comes as HTTP 500 (issue #130): a 401 like REST's, so every `status === 401` check sees it.
    if (code === 'INVALID_SESSION_ID') throw new SfError(401, expiredMessage(session), code);
    throw new SfError(res.status, (xmlValue(text, 'faultstring') || text).slice(0, 300), code);
  }
  return text;
}

/** describeMetadata response → every type name it lists, child types (BotVersion, CustomField…) included. Pure. */
export function parseMetadataTypes(xml) {
  const names = new Set();
  for (const b of xmlBlocks(xml, 'metadataObjects')) {
    const own = xmlValue(b, 'xmlName');
    if (own) names.add(own);
    for (const c of xmlBlocks(b, 'childXmlNames')) if (c.trim()) names.add(decodeXml(c.trim()));
  }
  return names;
}

const metadataTypeCache = hostCache();

/**
 * The Metadata API types this org has and this user can see (describeMetadata), kept 5 minutes. An org without a feature leaves its types
 * out (scratch org without bots: no Bot, BotTemplate, BotBlock, ConversationMessageDefinition, Dec 2026). Ask this
 * before listMetadata of such a type: in that org listMetadata answers HTTP 500 INVALID_TYPE, and after a few 500s
 * Chrome throttles the extension's Metadata API calls, so other reads running then fail with "Failed to fetch" (#67).
 */
export function metadataTypes(session) {
  // By session: the list leaves out what this user cannot see (issue #213).
  return cached(metadataTypeCache, `${session.host}|${session.sid}`, false, () =>
    soapCall(session, 'metadata', '', `<s:describeMetadata><s:asOfVersion>${API_VERSION.slice(1)}</s:asOfVersion></s:describeMetadata>`).then(parseMetadataTypes)
  );
}

/**
 * describeSObject response → the labels the Workbench shows in its first column: object label, field
 * labels, picklist value labels and record type names. Pure, unit tested.
 */
export function parseSoapDescribe(xml) {
  const fields = xmlBlocks(xml, 'fields').map((b) => {
    const own = dropBlocks(b, ['picklistValues', 'filteredLookupInfo', 'referenceTo']);
    return {
      name: xmlValue(own, 'name'),
      label: xmlValue(own, 'label'),
      picklistValues: xmlBlocks(b, 'picklistValues').map((p) => ({ label: xmlValue(p, 'label'), value: xmlValue(p, 'value') })),
    };
  });
  const recordTypeInfos = xmlBlocks(xml, 'recordTypeInfos').map((b) => ({ developerName: xmlValue(b, 'developerName'), name: xmlValue(b, 'name') }));
  const top = dropBlocks(xml, ['fields', 'childRelationships', 'recordTypeInfos', 'supportedScopes', 'namedLayoutInfos', 'actionOverrides', 'urls']);
  const result = xmlBlocks(top, 'result')[0] ?? top;
  return { name: xmlValue(result, 'name'), label: xmlValue(result, 'label'), labelPlural: xmlValue(result, 'labelPlural'), fields: fields.filter((f) => f.name), recordTypeInfos };
}

const masterDescribeCache = hostCache();

/**
 * An object's labels in `language` (the org default), whatever the user's language. SOAP describeSObject with
 * the LocaleOptions header (SOAP API Developer Guide: "Specifies the language of the labels returned"); REST
 * describe only answers in the user's language. Returns null when it cannot be read.
 */
export function loadMasterDescribe(session, objectName, language, { refresh = false } = {}) {
  if (!/^[A-Za-z0-9_]+$/.test(objectName || '') || !/^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(language || '')) return Promise.resolve(null);
  return cached(masterDescribeCache, `${session.host}|${language}|${objectName}`, refresh, (or) =>
    soapCall(session, 'partner', `<s:LocaleOptions><s:language>${language}</s:language></s:LocaleOptions>`, `<s:describeSObject><s:sObjectType>${objectName}</s:sObjectType></s:describeSObject>`)
      .then(parseSoapDescribe)
      .then((d) => (d.fields.length ? d : null))
      .catch(or(null))
  );
}

/** readMetadata CustomObjectTranslation response → layout section translations [{ layout, section (master name), label }]. */
export function parseSectionTranslations(xml) {
  return xmlBlocks(xml, 'layouts').flatMap((b) => {
    const layout = xmlValue(dropBlocks(b, ['sections']), 'layout');
    return xmlBlocks(b, 'sections')
      .map((s) => ({ layout, section: xmlValue(s, 'section'), label: xmlValue(s, 'label') }))
      .filter((s) => s.section && s.label);
  });
}

/**
 * Field set labels in a CustomObjectTranslation (issue #18): [{ name, label }], the translated ones only. Untranslated,
 * the label holds the master label as a comment (dev org: `<fieldSets><label><!-- SFTL Contact Info --></label>`).
 */
export function parseFieldSetTranslations(xml) {
  return xmlBlocks(xml, 'fieldSets')
    .map((b) => ({ name: xmlValue(b, 'name'), label: (xmlValue(b, 'label') || '').trim() || null }))
    .filter((f) => f.name && f.label);
}

/**
 * Apex sharing reason labels in a CustomObjectTranslation (issue #19): [{ name, label }], the translated ones only.
 * The name has no "__c" and, untranslated, the label holds the master label as a comment (dev org:
 * `<sharingReasons><label><!-- SFTL Partner Access --></label><name>SFTL_Partner_Access</name></sharingReasons>`).
 */
export function parseSharingReasonTranslations(xml) {
  return xmlBlocks(xml, 'sharingReasons')
    .map((b) => ({ name: xmlValue(b, 'name'), label: (xmlValue(b, 'label') || '').trim() || null }))
    .filter((s) => s.name && s.label);
}

/**
 * Workflow task subjects in a CustomObjectTranslation (issue #20): [{ name, subject }], the translated ones only.
 * Untranslated, the subject holds the master subject as a comment (dev org: `<workflowTasks><description><!-- … -->
 * </description><name>SFTL_Review_Widget</name><subject><!-- SFTL Review the widget --></subject></workflowTasks>`).
 */
export function parseWorkflowTaskTranslations(xml) {
  return xmlBlocks(xml, 'workflowTasks')
    .map((b) => ({ name: xmlValue(b, 'name'), subject: (xmlValue(b, 'subject') || '').trim() || null }))
    .filter((w) => w.name && w.subject);
}

/** Validation rule messages in a CustomObjectTranslation: [{ name, errorMessage }]. */
export function parseValidationTranslations(xml) {
  return xmlBlocks(xml, 'validationRules')
    .map((b) => ({ name: xmlValue(b, 'name'), errorMessage: xmlValue(b, 'errorMessage') }))
    .filter((v) => v.name && v.errorMessage);
}

/**
 * Lookup filter messages in a CustomObjectTranslation (issue #17): [{ field, errorMessage, infoMessage }], the
 * translated texts only (null when untranslated). The entry sits in the field's `<fields>` block:
 * `<lookupFilter><errorMessage>…</errorMessage><informationalMessage>…</informationalMessage></lookupFilter>`
 * (dev org, Dec 2026).
 */
export function parseLookupFilterTranslations(xml) {
  return xmlBlocks(xml, 'fields')
    .map((b) => {
      const lf = xmlBlocks(b, 'lookupFilter')[0];
      if (lf == null) return null;
      const field = xmlValue(dropBlocks(b, ['picklistValues', 'lookupFilter', 'caseValues']), 'name');
      const t = (tag) => (xmlValue(lf, tag) || '').trim() || null;
      return field ? { field, errorMessage: t('errorMessage'), infoMessage: t('informationalMessage') } : null;
    })
    .filter((v) => v && (v.errorMessage || v.infoMessage));
}

/**
 * readMetadata CustomField response → the lookup filters of those fields: [{ object, field, active, errorMessage,
 * infoMessage }] (master texts; null when the filter has none). Fields without a filter are left out. Pure.
 */
export function parseLookupFilters(xml) {
  return xmlBlocks(xml, 'records')
    .map((r) => {
      const lf = xmlBlocks(r, 'lookupFilter')[0];
      const full = xmlValue(dropBlocks(r, ['lookupFilter', 'valueSet', 'summaryFilterItems']), 'fullName') || '';
      const dot = full.indexOf('.');
      if (lf == null || dot < 1) return null;
      const t = (tag) => (xmlValue(lf, tag) || '').trim() || null;
      return { object: full.slice(0, dot), field: full.slice(dot + 1), active: xmlValue(lf, 'active') !== 'false', errorMessage: t('errorMessage'), infoMessage: t('infoMessage') };
    })
    .filter(Boolean);
}

const lookupFilterCache = hostCache();

/**
 * The lookup filters of the fields `fullNames` ("Object.Field", the ones describe marks with filteredLookupInfo),
 * read with Metadata API readMetadata CustomField, 10 names per call (the API's limit). Tooling LookupFilter has
 * no message columns (dev org, Dec 2026). Cached per field; a field that cannot be read has none.
 */
export async function loadLookupFilters(session, fullNames, { refresh = false } = {}) {
  const names = [...new Set(fullNames || [])].filter((n) => /^[A-Za-z0-9_]+\.[A-Za-z0-9_]+$/.test(n));
  // The fields to read: their loads are put in the cache first, then answered 10 fields per call.
  const missing = [];
  const reads = names.map((name) => cached(lookupFilterCache, `${session.host}|${name}`, refresh, (or) => new Promise((resolve, reject) => missing.push({ name, resolve, reject })).catch(or([]))));
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);
    soapCall(session, 'metadata', '', `<s:readMetadata><s:type>CustomField</s:type>${chunk.map((m) => `<s:fullNames>${m.name}</s:fullNames>`).join('')}</s:readMetadata>`)
      .then(parseLookupFilters)
      .then(
        (list) => chunk.forEach((m) => m.resolve(list.filter((f) => `${f.object}.${f.field}` === m.name))),
        (e) => chunk.forEach((m) => m.reject(e))
      );
  }
  return (await Promise.all(reads)).flat();
}

const sectionCache = hostCache();

/**
 * One object's CustomObjectTranslation in `language` (Metadata API readMetadata, cached): its layout
 * section names, validation rule messages, lookup filter messages and field set labels. All are empty when it cannot be read (needs Modify Metadata
 * or Modify All Data).
 */
export function loadObjectTranslation(session, objectName, language) {
  const none = { sections: [], validationRules: [], lookupFilters: [], fieldSets: [] };
  if (!/^[A-Za-z0-9_]+$/.test(objectName || '') || !/^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(language || '')) return Promise.resolve(none);
  return cached(sectionCache, `${session.host}|${language}|${objectName}`, false, (or) =>
    readMetadataXml(session, 'CustomObjectTranslation', [`${objectName}-${language}`])
      .then((xml) => ({ sections: parseSectionTranslations(xml), validationRules: parseValidationTranslations(xml), lookupFilters: parseLookupFilterTranslations(xml), fieldSets: parseFieldSetTranslations(xml) }))
      .catch(or(none))
  );
}

/**
 * Describe + quick actions for one object. Returns null if the object is not visible (kept), or if it could not be read
 * (tried again: cached).
 * Its labels are in the user's language, so the cache keeps one copy per `language`.
 */
export function loadDescribe(session, objectName, { refresh = false, language = null } = {}) {
  const load = async (or) => {
    const base = `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(objectName)}`;
    const [d, qa] = await Promise.all([
      sfFetch(session, `${base}/describe`),
      sfFetch(session, `${base}/quickActions`).catch(or([])),
    ]);
    return {
      name: d.name,
      label: d.label,
      labelPlural: d.labelPlural,
      custom: d.custom,
      fields: d.fields.map((f) => ({
        name: f.name,
        label: f.label,
        custom: f.custom,
        type: f.type,
        calculated: !!f.calculated, // formula field: its value is computed, not typed
        autoNumber: !!f.autoNumber, // auto-number: Salesforce generates the value
        inlineHelpText: f.inlineHelpText,
        // A lookup field with a lookup filter (issue #17): its messages are read with loadLookupFilters.
        lookupFilter: !!f.filteredLookupInfo,
        picklistValues: (f.picklistValues || []).map((p) => ({ label: p.label, value: p.value, active: p.active })),
      })),
      recordTypeInfos: (d.recordTypeInfos || []).map((rt) => ({ name: rt.name, developerName: rt.developerName, master: rt.master, recordTypeId: rt.recordTypeId })),
      quickActions: (Array.isArray(qa) ? qa : []).map((a) => ({ label: a.label, name: a.name, type: a.type })),
      // Related lists name a child relationship (relatedListApiName): which child object and lookup field.
      childRelationships: (d.childRelationships || [])
        .filter((c) => c.relationshipName && c.childSObject && c.field)
        .map((c) => ({ childSObject: c.childSObject, field: c.field, relationshipName: c.relationshipName })),
      // Org-built translation objects, e.g. Demo_Translations__c (not the standard *DataTranslation).
      translationChildren: (d.childRelationships || [])
        .filter((c) => c.relationshipName && /__c$/.test(c.childSObject) && /translat/i.test(c.childSObject))
        .map((c) => ({ object: c.childSObject, relationship: c.relationshipName, label: null })),
    };
  };
  return cached(describeCache, `${session.host}|${language || ''}|${objectName}`, refresh, (or) => load(or).catch(or(null)));
}

// ---------- saving a Translation Workbench translation (issue #29) ----------
// Metadata API upsertMetadata with a partial CustomObjectTranslation or Translations record: Salesforce merges it,
// so only the entry sent changes (dev org, Dec 2026: the whole record read before and after differs only there,
// even the same field's help text stays). Synchronous, no zip, no deploy to poll.
// An empty value does not clear a translation, so there is no remove here.
// Global and standard value set values (issue #103) save the same way through GlobalValueSetTranslation and
// StandardValueSetTranslation "<value set>-<language>": one <valueTranslation> sent, the set's other values keep
// their translations (dev org, Dec 2026). A master label not in the set is refused (FIELD_INTEGRITY_EXCEPTION).
// Permission (dev org test user): Manage Translation alone is refused. Saving needs "Modify Metadata Through
// Metadata API Functions" or Modify All Data; field items also need read access to the field.

const LANGUAGE_CODE = /^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/;
const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const FREE_TEXT = new Set(['layout', 'section', 'value', 'column']);

export const WORKBENCH_MESSAGES = {
  noPermission: 'Saving needs the "Modify Metadata Through Metadata API Functions" permission (or Modify All Data). Manage Translation or translator access alone is not enough.',
  noField: 'Salesforce did not find this field for you. Either your user cannot read it (field-level security), or it was renamed or deleted: click Refresh org data.',
  empty: 'Type a translation before saving.',
  notFound: 'Salesforce did not find this item. Either your user cannot see it, or it was renamed or deleted: click Refresh org data.',
  notKept: 'Salesforce accepted the save but did not keep it: this item is translated in another place. Use Go to translation.',
  renameFirst: 'This language has no gender, article or other number (singular or plural) saved for this name yet, and Salesforce needs them with it. Use Go to translation: it opens Rename Tabs and Labels with your text filled in. Pick the rest there, then click Save.',
};

/**
 * Where one translation lives. `kind` and its names:
 * fieldLabel / fieldHelp / relationshipLabel { object, field }, picklistValue { object, field, value (master label) },
 * recordType / quickAction / validationRule / webLink / fieldSet / sharingReason / workflowTask (its subject) { object, name }, layoutSection { object, layout, section },
 * lookupFilter { object, field, tag: errorMessage | informationalMessage },
 * globalQuickAction / customTab / customApplication { name } (these live in the Translations record),
 * globalValueSetValue / standardValueSetValue { valueSet (API name), value (master label) }.
 * Returns { type, fullName, xml (the upsert entry), read (record XML → current value or null) }.
 * Throws an Error with plain words when the target is not one this can save.
 */
export function workbenchEntry(target, language, value = '') {
  const t = target || {};
  if (!LANGUAGE_CODE.test(language || '')) throw new Error('Pick a language.');
  // Control characters are not allowed in XML 1.0: Salesforce would answer with a parse fault.
  const val = (tag) => `<s:${tag}>${escapeXml(String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ''))}</s:${tag}>`;
  const name = (n) => `<s:name>${escapeXml(n)}</s:name>`;
  const need = (...keys) => {
    // Layout, section and picklist value are master labels (free text); the rest are API names.
    for (const k of keys) if (typeof t[k] !== 'string' || !t[k] || (!FREE_TEXT.has(k) && !API_NAME.test(t[k]))) throw new Error(`Unexpected ${k} for a Workbench translation.`);
  };
  const named = (blocks, n, drop = []) => blocks.find((b) => xmlValue(dropBlocks(b, drop), 'name') === n);
  // An untranslated entry reads as an XML comment (<label><!-- Widget --></label>): null. An entry that is not in
  // the record at all: undefined (Salesforce ignored the save, e.g. a value of a global value set).
  const own = (b, tag, drop = []) => (b == null ? undefined : xmlValue(dropBlocks(b, drop), tag));
  const cot = (xml, read) => ({ type: 'CustomObjectTranslation', fullName: `${t.object}-${language}`, xml, read });
  const tr = (xml, read) => ({ type: 'Translations', fullName: language, xml, read });
  // Entries follow the Metadata API schema order (the value tag before <name>, except relationshipLabel).
  const field = (tag) => cot(`<s:fields>${tag === 'relationshipLabel' ? name(t.field) + val(tag) : val(tag) + name(t.field)}</s:fields>`, (x) => own(named(xmlBlocks(x, 'fields'), t.field, ['picklistValues']), tag, ['picklistValues']));
  // A translated action can hold one block per aspect (Master: the label; SuccessMessage…): read the label's block.
  const labelBlocks = (x, block) => xmlBlocks(x, block).filter((b) => block !== 'quickActions' || /^(master)?$/i.test(xmlValue(b, 'aspect') || ''));
  const item = (block, tag) => cot(`<s:${block}>${val(tag)}${name(t.name)}</s:${block}>`, (x) => own(named(labelBlocks(x, block), t.name), tag));
  const valueSetValue = (type) => {
    need('valueSet', 'value');
    return {
      type,
      fullName: `${t.valueSet}-${language}`,
      xml: `<s:valueTranslation><s:masterLabel>${escapeXml(t.value)}</s:masterLabel>${val('translation')}</s:valueTranslation>`,
      read: (x) => own(xmlBlocks(x, 'valueTranslation').find((v) => xmlValue(v, 'masterLabel') === t.value), 'translation'),
    };
  };
  const global = (block) => tr(`<s:${block}>${val('label')}${name(t.name)}</s:${block}>`, (x) => own(named(labelBlocks(x, block), t.name), 'label'));
  switch (t.kind) {
    case 'fieldLabel': return need('object', 'field'), field('label');
    case 'fieldHelp': return need('object', 'field'), field('help');
    case 'relationshipLabel': return need('object', 'field'), field('relationshipLabel');
    case 'picklistValue':
      need('object', 'field', 'value');
      return cot(
        `<s:fields>${name(t.field)}<s:picklistValues><s:masterLabel>${escapeXml(t.value)}</s:masterLabel>${val('translation')}</s:picklistValues></s:fields>`,
        (x) => {
          const f = named(xmlBlocks(x, 'fields'), t.field, ['picklistValues']);
          return own(xmlBlocks(f, 'picklistValues').find((p) => xmlValue(p, 'masterLabel') === t.value), 'translation');
        }
      );
    case 'recordType': return need('object', 'name'), item('recordTypes', 'label');
    case 'quickAction': return need('object', 'name'), item('quickActions', 'label');
    case 'webLink': return need('object', 'name'), item('webLinks', 'label');
    case 'fieldSet': return need('object', 'name'), item('fieldSets', 'label');
    // Issue #19: named without "__c" in the file (dev org: SFTL_Partner_Access for SFTL_Partner_Access__c).
    case 'sharingReason': return need('object', 'name'), item('sharingReasons', 'label');
    case 'workflowTask': {
      // Issue #20: the subject, after <name> (schema order: description, name, subject). Salesforce replaces the
      // task's whole entry: a subject sent alone clears its Comment translation (dev org, Dec 2026). So
      // saveWorkbenchTranslation reads the Comment first (t.description) and sends it again.
      need('object', 'name');
      if (t.description != null && typeof t.description !== 'string') throw new Error('Unexpected description for a Workbench translation.');
      const keep = t.description ? `<s:description>${escapeXml(t.description)}</s:description>` : '';
      return cot(`<s:workflowTasks>${keep}${name(t.name)}${val('subject')}</s:workflowTasks>`, (x) => own(named(xmlBlocks(x, 'workflowTasks'), t.name), 'subject'));
    }
    case 'validationRule': return need('object', 'name'), item('validationRules', 'errorMessage');
    case 'lookupFilter': {
      // Issue #17: <fields><lookupFilter><errorMessage/><informationalMessage/></lookupFilter><name/></fields>.
      // Sending one message keeps the other's translation (dev org, Dec 2026: the French error saved alone, and a
      // retrieve still held the French informational message).
      need('object', 'field');
      if (!['errorMessage', 'informationalMessage'].includes(t.tag)) throw new Error('Unexpected lookup filter message.');
      return cot(`<s:fields><s:lookupFilter>${val(t.tag)}</s:lookupFilter>${name(t.field)}</s:fields>`, (x) => {
        const f = named(xmlBlocks(x, 'fields'), t.field, ['picklistValues', 'lookupFilter', 'caseValues']);
        return f == null ? undefined : own(xmlBlocks(f, 'lookupFilter')[0] ?? null, t.tag);
      });
    }
    case 'layoutSection':
      need('object', 'layout', 'section');
      return cot(
        `<s:layouts><s:layout>${escapeXml(t.layout)}</s:layout><s:sections>${val('label')}<s:section>${escapeXml(t.section)}</s:section></s:sections></s:layouts>`,
        (x) => {
          const l = xmlBlocks(x, 'layouts').find((b) => xmlValue(dropBlocks(b, ['sections']), 'layout') === t.layout);
          return own(xmlBlocks(l, 'sections').find((s) => xmlValue(s, 'section') === t.section), 'label');
        }
      );
    case 'reportType': return reportTypeEntry(t, need, val, name, tr);
    case 'prompt': return promptEntry(t, need, val, name, tr);
    case 'botText': return botTextEntry(t, val, tr);
    case 'messagingComponent': return messagingComponentEntry(t, val, tr);
    case 'globalQuickAction': return need('name'), global('quickActions');
    case 'customTab': return need('name'), global('customTabs');
    case 'customApplication': return need('name'), global('customApplications');
    case 'globalValueSetValue': return valueSetValue('GlobalValueSetTranslation');
    case 'standardValueSetValue': return valueSetValue('StandardValueSetTranslation');
    case 'flowText': return flowTextEntry(t, val, tr);
    case 'renamedObject':
    case 'renamedField': return renameEntry(t, language, val, cot);
    default: throw new Error('This kind of translation cannot be saved from the panel.');
  }
}

// In-App Guidance prompt texts (issue #9): one text of a prompt version in the Translations record of a language
// (`prompts`). A walkthrough step is named by its <stepNumber>; a single prompt's version has none. The version's
// <name> is required: the prompt's master label, as the file holds it. Schema order (alphabetical): a prompt's
// description, label, name, promptVersions; a version's actionButtonLabel, actionButtonLink, body, description,
// dismissButtonLabel, header, imageAltText, imageLink, name, stepNumber, title, videoLink.
export const PROMPT_TAGS = new Set(['title', 'header', 'body', 'actionButtonLabel', 'dismissButtonLabel']);

/** The Translations entry of one prompt text. `t`: { kind: 'prompt', name (API name), version (its name), step (number or null), tag }. */
function promptEntry(t, need, val, name, tr) {
  need('name');
  if (!PROMPT_TAGS.has(t.tag)) throw new Error('This prompt text cannot be saved.');
  if (typeof t.version !== 'string' || !t.version.trim()) throw new Error('Unexpected version for a Workbench translation.');
  const step = t.step == null ? null : Number(t.step);
  if (step != null && !(Number.isInteger(step) && step > 0)) throw new Error('Unexpected step for a Workbench translation.');
  const tag = (n, inner) => `<s:${n}>${inner}</s:${n}>`;
  const rest = name(t.version) + (step != null ? tag('stepNumber', String(step)) : '');
  const version = t.tag === 'title' ? rest + val('title') : val(t.tag) + rest;
  const read = (x) => {
    const entry = xmlBlocks(x, 'prompts').find((b) => xmlValue(dropBlocks(b, ['promptVersions']), 'name') === t.name);
    if (entry == null) return undefined;
    const v = xmlBlocks(entry, 'promptVersions').find((b) => {
      const n = xmlValue(b, 'stepNumber');
      return step == null ? n == null || n === '' : Number(n) === step;
    });
    return v == null ? undefined : xmlValue(v, t.tag);
  };
  return tr(tag('prompts', name(t.name) + tag('promptVersions', version)), read);
}

// Bot texts (issue #16): a dialog's name or one of its messages, in a bot's version (`bots` → botVersions), a bot
// template (`botTemplates`) or a bot block's version (`botBlocks` → botBlockVersions) of the Translations record.
// Live in a scratch org (Dec 2026): upsertMetadata merges what is sent, so a dialog name sent alone keeps the
// dialog's messages and the other dialogs. A message is kept only in a dialog whose name is translated in that
// language: sent in a dialog without one (with or without an empty <label>), Salesforce answers success and keeps
// nothing. So saveWorkbenchTranslation reads the dialog's name first (t.label, botDialogLabel) and sends it again.
// A message sits in its steps as in the bot (each step's stepIdentifier and type, a question's variable operation):
// Salesforce matches it by messageIdentifier. Schema order (alphabetical): a step's botMessages, botSteps,
// botVariableOperation, stepIdentifier, type; a dialog's botSteps, developerName, label.
const BOT_CONTAINERS = {
  bot: { tag: 'bots', version: 'botVersions' },
  template: { tag: 'botTemplates', version: null },
  block: { tag: 'botBlocks', version: 'botBlockVersions' },
};
const BOT_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/;
export const BOT_DIALOG_NAME_FIRST = "Salesforce keeps a bot message's translation only when its dialog's name is translated in that language. Translate the dialog name first, then the message.";

/** The dialog block of a bot text target in a Translations record, or undefined when the record has none. */
function botDialogBlock(record, t) {
  const c = BOT_CONTAINERS[t.botKind];
  const named = (blocks, tag, value, drop) => blocks.find((b) => xmlValue(dropBlocks(b, drop), tag) === value);
  let scope = named(xmlBlocks(record || '', c.tag), 'fullName', t.name, [c.version || 'botDialogs']);
  if (scope != null && c.version) scope = named(xmlBlocks(scope, c.version), 'fullName', t.version, ['botDialogs']);
  return scope == null ? undefined : named(xmlBlocks(scope, 'botDialogs'), 'developerName', t.dialog, ['botSteps']);
}

/** The translated name of a bot text target's dialog in a Translations record, or null. */
export function botDialogLabel(record, t) {
  const d = botDialogBlock(record, t);
  const v = d == null ? null : xmlValue(dropBlocks(d, ['botSteps']), 'label');
  return v && v.trim() ? v : null;
}

/**
 * The Translations entry of one bot text. `t`: { kind: 'botText', botKind: bot | template | block, name, version (a
 * bot's "v1", a block's "Published"; a template has none), dialog (developerName), part: label | message, and for a
 * message messageId, steps [{ stepIdentifier, type }] (outermost first), operation ({ type,
 * variableOperationIdentifier } of a question's prompt, or null) and label (the dialog's translated name) }.
 */
function botTextEntry(t, val, tr) {
  const c = BOT_CONTAINERS[t.botKind];
  if (!c) throw new Error('This bot text cannot be saved.');
  const api = (v, what) => {
    if (typeof v !== 'string' || !API_NAME.test(v)) throw new Error(`Unexpected ${what} for a bot translation.`);
    return escapeXml(v);
  };
  const id = (v, what) => {
    if (typeof v !== 'string' || !BOT_ID.test(v)) throw new Error(`Unexpected ${what} for a bot translation.`);
    return escapeXml(v);
  };
  const tag = (n, inner) => `<s:${n}>${inner}</s:${n}>`;
  const name = api(t.name, 'name');
  const version = c.version ? api(t.version, 'version') : null;
  const dialog = api(t.dialog, 'dialog');
  let inner;
  if (t.part === 'label') inner = tag('developerName', dialog) + val('label');
  else if (t.part === 'message') {
    if (!Array.isArray(t.steps) || !t.steps.length || t.steps.length > 20) throw new Error('Unexpected steps for a bot translation.');
    if (t.label != null && typeof t.label !== 'string') throw new Error('Unexpected label for a bot translation.');
    const op = t.operation;
    let body = tag('botMessages', val('message') + tag('messageIdentifier', id(t.messageId, 'message')));
    if (op) body = tag('botVariableOperation', body + tag('type', api(op.type, 'question type')) + tag('variableOperationIdentifier', id(op.variableOperationIdentifier, 'question')));
    // The innermost step holds the message; each step around it holds the step inside it (<botSteps>).
    for (const s of [...t.steps].reverse()) {
      const own = tag('stepIdentifier', id(s?.stepIdentifier, 'step')) + tag('type', api(s?.type, 'step type'));
      body = tag('botSteps', body + own);
    }
    inner = body + tag('developerName', dialog) + (t.label ? tag('label', escapeXml(t.label)) : '');
  } else throw new Error('This bot text cannot be saved.');
  let xml = tag('botDialogs', inner);
  if (c.version) xml = tag(c.version, xml + tag('fullName', version));
  xml = tag(c.tag, xml + tag('fullName', name));
  const read = (x) => {
    const d = botDialogBlock(x, t);
    if (d == null) return undefined;
    if (t.part === 'label') return xmlValue(dropBlocks(d, ['botSteps']), 'label');
    const m = xmlBlocks(d, 'botMessages').find((b) => xmlValue(b, 'messageIdentifier') === t.messageId);
    return m == null ? undefined : xmlValue(m, 'message');
  };
  return tr(xml, read);
}

// Messaging component texts (issue #16): the component's entry in the Translations record (`conversationMessage
// Definitions`): its name (<label>) and each constant (<constantValueTranslations>, by its Translations name). Live
// in a scratch org (Dec 2026): an entry without <label> is refused ("Required field is missing: label"); with it,
// upsertMetadata merges (one constant sent keeps the others). So a constant's save reads the name's translation
// first and sends it again (t.label); with none, it asks for the name first (MESSAGING_NAME_FIRST) rather than write the
// component's own name as a translation no one typed. Salesforce returns an
// untranslated constant with its primary text: a value equal to the primary text (t.master) is no translation.
// Schema order: constantValueTranslations, label, name.

export const MESSAGING_NAME_FIRST = "Salesforce saves a messaging component's text only together with the component's name in that language. Translate the component name first, then this text.";

/** The translated name of a messaging component in a Translations record, or null. */
export function messagingComponentLabel(record, name) {
  const b = xmlBlocks(record || '', 'conversationMessageDefinitions').find((x) => xmlValue(dropBlocks(x, ['constantValueTranslations']), 'name') === name);
  const v = b == null ? null : xmlValue(dropBlocks(b, ['constantValueTranslations']), 'label');
  return v && v.trim() ? v : null;
}

/** `t`: { kind: 'messagingComponent', name, part: label | constant, constant (its Translations name), master (its primary text), label (the name's translation) }. */
function messagingComponentEntry(t, val, tr) {
  if (typeof t.name !== 'string' || !API_NAME.test(t.name)) throw new Error('Unexpected name for a messaging component translation.');
  if (typeof t.master !== 'string') throw new Error('Unexpected text for a messaging component translation.');
  const tag = (n, inner) => `<s:${n}>${inner}</s:${n}>`;
  let inner;
  if (t.part === 'label') inner = val('label');
  else if (t.part === 'constant') {
    if (typeof t.constant !== 'string' || !/^Constants(\.[A-Za-z0-9_]+)+$/.test(t.constant)) throw new Error('Unexpected constant for a messaging component translation.');
    // The name's translation, read just before the save (no entry is sent without one).
    const label = typeof t.label === 'string' && t.label ? t.label : null;
    inner = tag('constantValueTranslations', tag('name', escapeXml(t.constant)) + val('value')) + (label ? tag('label', escapeXml(label)) : '');
  } else throw new Error('This messaging component text cannot be saved.');
  const read = (x) => {
    const b = xmlBlocks(x, 'conversationMessageDefinitions').find((e) => xmlValue(dropBlocks(e, ['constantValueTranslations']), 'name') === t.name);
    if (b == null) return undefined;
    let v;
    if (t.part === 'label') v = xmlValue(dropBlocks(b, ['constantValueTranslations']), 'label');
    else {
      const c = xmlBlocks(b, 'constantValueTranslations').find((e) => xmlValue(e, 'name') === t.constant);
      if (c == null) return undefined;
      v = xmlValue(c, 'value');
    }
    return v != null && v === t.master ? null : v;
  };
  return tr(tag('conversationMessageDefinitions', inner + tag('name', escapeXml(t.name))), read);
}

// Custom report type texts (issue #7): the report type's entry in the Translations record of a language
// (`reportTypes`). upsertMetadata merges what is sent into the entry: a column sent alone, then the label alone, kept
// both, and a translated description stayed after the label was sent alone (dev org, Dec 2026). Users saw each text
// in French at once (the report type picker and the report type's section and column names). But a description is
// kept only with a translated label in the same entry: sent alone, or with an empty label, Salesforce answers success
// and keeps nothing (dev org, German and Spanish, Dec 2026). So saveWorkbenchTranslation reads the label's translation
// first (t.label, reportTypeLabel) and sends it again. Schema order: an entry's description, label, name, sections; a
// section's columns, label, name; a column's label, name.
const REPORT_TYPE_PARTS = new Set(['label', 'description', 'section', 'column']);

/** The translated label of report type `name` in a Translations record, or null (none, or not in the record). */
export function reportTypeLabel(record, name) {
  const b = xmlBlocks(record || '', 'reportTypes').find((x) => xmlValue(dropBlocks(x, ['sections']), 'name') === name);
  const v = b == null ? null : xmlValue(dropBlocks(b, ['sections']), 'label');
  return v && v.trim() ? v : null;
}

/** The Translations entry of one report type text. `t`: { kind: 'reportType', name, part, section, column, label (a description's) }. */
function reportTypeEntry(t, need, val, name, tr) {
  if (!REPORT_TYPE_PARTS.has(t.part)) throw new Error('This report type text cannot be saved.');
  need('name', ...(t.part === 'section' ? ['section'] : t.part === 'column' ? ['section', 'column'] : []));
  if (t.label != null && typeof t.label !== 'string') throw new Error('Unexpected label for a Workbench translation.');
  const tag = (n, inner) => `<s:${n}>${inner}</s:${n}>`;
  const sectionName = () => tag('name', escapeXml(t.section));
  const inner =
    t.part === 'label' || t.part === 'description'
      ? val(t.part) + (t.part === 'description' && t.label ? tag('label', escapeXml(t.label)) : '') + name(t.name)
      : name(t.name) + tag('sections', (t.part === 'column' ? tag('columns', val('label') + tag('name', escapeXml(t.column))) : val('label')) + sectionName());
  const own = (b, tagName, drop) => (b == null ? undefined : xmlValue(dropBlocks(b, drop), tagName));
  const read = (x) => {
    const entry = xmlBlocks(x, 'reportTypes').find((b) => xmlValue(dropBlocks(b, ['sections']), 'name') === t.name);
    if (entry == null) return undefined;
    if (t.part === 'label' || t.part === 'description') return own(entry, t.part, ['sections']);
    const sec = xmlBlocks(entry, 'sections').find((b) => xmlValue(dropBlocks(b, ['columns']), 'name') === t.section);
    if (sec == null) return undefined;
    if (t.part === 'section') return own(sec, 'label', ['columns']);
    return own(xmlBlocks(sec, 'columns').find((c) => xmlValue(c, 'name') === t.column), 'label', []);
  };
  return tr(tag('reportTypes', inner), read);
}

// Flow text (issue #84): one element of a flow's entry in the Translations file of a language (`flowDefinitions`).
// The file holds the flow's newest version only; the report lists a flow's text only when that is the active one.
// Elements follow the Metadata API schema order, which is alphabetical (as sf retrieve writes them, dev org).
const FLOW_SCREEN_TAGS = ['backButtonLabel', 'helpText', 'nextOrFinishButtonLabel', 'pauseButtonLabel', 'pausedText'];
const FLOW_PARTS = {
  version: ['label'],
  screen: FLOW_SCREEN_TAGS,
  screenField: ['fieldText', 'helpText', 'errorMessage'],
  choice: ['choiceText', 'promptText', 'errorMessage'],
  stage: ['label'],
  customError: ['errorMessage'],
};

/**
 * The Translations entry of one flow text. `t`: { kind: 'flowText', flow, part, tag, screen, field, name }:
 * part version (the version label), screen (`screen`'s own text `tag`), screenField (`field` of `screen`), choice,
 * stage and customError (`name`; a custom error on a record field also has `field`). Reads back the translation.
 */
function flowTextEntry(t, val, tr) {
  const api = (k) => {
    if (typeof t[k] !== 'string' || !API_NAME.test(t[k])) throw new Error(`Unexpected ${k} for a flow translation.`);
    return escapeXml(t[k]);
  };
  const tags = FLOW_PARTS[t.part];
  if (!tags || !tags.includes(t.tag)) throw new Error('This flow text cannot be saved.');
  const flow = api('flow');
  const tag = (n, inner) => `<s:${n}>${inner}</s:${n}>`;
  const nameTag = (k) => tag('name', api(k));
  const flows = (inner) => tag('flowDefinitions', tag('flows', inner) + tag('fullName', flow));
  const slotOf = (entry) => (entry === undefined ? undefined : entry?.translation ?? null);
  const read = (pick) => (x) => {
    const entry = parseFlowTranslations(x).get(t.flow);
    return entry ? slotOf(pick(entry)) : undefined;
  };
  switch (t.part) {
    case 'version':
      // The version's label is in `flows` (parseFlowTranslations); the definition's own `label` is the flow's name.
      return tr(flows(val('label')), read((e) => e.versionLabel ?? null));
    case 'screen': {
      const before = t.tag === 'backButtonLabel' || t.tag === 'helpText';
      return tr(flows(tag('screens', before ? val(t.tag) + nameTag('screen') : nameTag('screen') + val(t.tag))), read((e) => (e.screens.has(t.screen) ? e.screens.get(t.screen)[t.tag] : undefined)));
    }
    case 'screenField': {
      const inner = t.tag === 'errorMessage' ? nameTag('field') + tag('validationRule', val('errorMessage')) : val(t.tag) + nameTag('field');
      return tr(flows(tag('screens', tag('fields', inner) + nameTag('screen'))), read((e) => {
        const f = e.screens.get(t.screen)?.fields.get(t.field);
        return f ? f[t.tag] : undefined;
      }));
    }
    case 'choice': {
      const inner = t.tag === 'choiceText' ? val('choiceText') + nameTag('name') : nameTag('name') + tag('userInput', t.tag === 'promptText' ? val('promptText') : tag('validationRule', val('errorMessage')));
      return tr(flows(tag('choices', inner)), read((e) => (e.choices.has(t.name) ? e.choices.get(t.name)[t.tag] : undefined)));
    }
    case 'stage':
      return tr(flows(tag('stages', val('label') + nameTag('name'))), read((e) => e.stages.get(t.name)));
    case 'customError': {
      if (t.field != null) api('field');
      const key = `${t.name}|${t.field || ''}`;
      return tr(flows(tag('customErrorMessages', tag('developerName', api('name')) + val('errorMessage') + (t.field ? tag('field', escapeXml(t.field)) : ''))), read((e) => e.customErrors.get(key)));
    }
  }
}

// Rename Tabs and Labels names (issue #32): an object's name forms (`<caseValues>`) at the top of its
// CustomObjectTranslation, a renamed standard field's in a `<fields>` entry named by its Rename Tabs key
// (account_number). upsertMetadata merges them like other entries: only the form sent changes (dev org, Dec 2026).
// Salesforce refuses a form without the language's grammar: "Gender is required for language GERMAN", and in
// French also "StartsWith is required for language FRENCH". So a save sends the gender and article (startsWith)
// already saved for that language, read just before (renameGrammar). German forms name their case (Nominative).
// An object saved with one number only shows that one in place of the other (French list page: the singular as
// its title), so an object whose other number has no text is not saved here. Nothing clears a name by API:
// an empty value changes nothing, deleteMetadata is refused ("is standard and cannot be deleted"); only the
// Reset link on Rename Tabs and Labels does.

export const RENAME_KINDS = new Set(['renamedObject', 'renamedField']);
// Kinds whose save reads the record first (saveWorkbenchTranslation): Rename Tabs names (their grammar) and workflow
// task subjects (their Comment translation, issue #20). A grouped save (reportImport.js) leaves them to that save.
export const READ_FIRST_KINDS = new Set([...RENAME_KINDS, 'workflowTask']);
/** Does the save of `target` read its record first? READ_FIRST_KINDS, and a report type's description (its label goes with it, issue #7). */
export const readsFirst = (target) =>
  READ_FIRST_KINDS.has(target?.kind) ||
  (target?.kind === 'reportType' && target.part === 'description') ||
  // A bot message goes with its dialog's name, a messaging component's constant with the component's name (issue #16).
  (target?.kind === 'botText' && target.part === 'message') ||
  (target?.kind === 'messagingComponent' && target.part === 'constant');

export const REPORT_TYPE_NAME_FIRST = "Salesforce keeps a report type's description only when its name is translated in that language. Translate the name first, then the description.";

/** The Comment translation of a workflow task in a CustomObjectTranslation record (issue #20); null when it has none. */
export function workflowTaskComment(record, name) {
  const b = xmlBlocks(record || '', 'workflowTasks').find((x) => xmlValue(x, 'name') === name);
  const v = b == null ? null : xmlValue(b, 'description');
  return v && v.trim() ? v : null;
}
const RENAME_KEY = /^[a-z][a-z0-9_]*$/;

/** The name forms of a Rename Tabs target in a record: the object's own (top level), or its field entry's. */
function renameBlock(xml, t) {
  if (t.kind === 'renamedObject') return dropBlocks(xml, ['fields', 'layouts', 'recordTypes', 'validationRules', 'webLinks', 'quickActions', 'fieldSets', 'sharingReasons', 'standardFields', 'workflowTasks']);
  return xmlBlocks(xml, 'fields').find((b) => xmlValue(dropBlocks(b, ['picklistValues', 'caseValues']), 'name') === t.renameKey);
}

/** The text of one name form (`plural`, Nominative or no case), null when it has none. */
const formText = (block, plural) => {
  const form = xmlBlocks(block, 'caseValues').find((c) => xmlValue(c, 'plural') === String(plural) && [null, 'Nominative'].includes(xmlValue(c, 'caseType')));
  const v = form == null ? null : xmlValue(form, 'value');
  return v && v.trim() ? v : null;
};

/**
 * The grammar a Rename Tabs save of `t` sends, from the language's record before the save:
 * { gender, startsWith (null when none is saved), caseType (the forms name their case), other (the other number
 * of an object's name has text) }. Pure, unit tested.
 */
export function renameGrammar(recordXml, t) {
  const block = renameBlock(recordXml, t);
  if (block == null) return { gender: null, startsWith: null, caseType: false, other: false };
  const own = dropBlocks(block, ['caseValues', 'picklistValues']);
  return {
    gender: xmlValue(own, 'gender'),
    startsWith: xmlValue(own, 'startsWith'),
    caseType: xmlBlocks(block, 'caseValues').some((c) => xmlValue(c, 'caseType') != null),
    other: formText(block, t.form !== 'plural') != null,
  };
}

/**
 * The upsert entry of a Rename Tabs name. `t`: renamedObject { object, form: 'singular' | 'plural' },
 * renamedField { object, renameKey } (the singular), with `grammar` (renameGrammar) for a save.
 */
function renameEntry(t, language, val, cot) {
  if (typeof t.object !== 'string' || !API_NAME.test(t.object)) throw new Error('Unexpected object for a Rename Tabs and Labels name.');
  if (t.kind === 'renamedObject' && !['singular', 'plural'].includes(t.form)) throw new Error('Unexpected name form for a Rename Tabs and Labels name.');
  if (t.kind === 'renamedField' && !RENAME_KEY.test(t.renameKey || '')) throw new Error('Unexpected field for a Rename Tabs and Labels name.');
  const plural = t.kind === 'renamedObject' && t.form === 'plural';
  const g = t.grammar || {};
  const tag = (n, v) => (v ? `<s:${n}>${escapeXml(v)}</s:${n}>` : '');
  const form = `<s:caseValues>${g.caseType ? '<s:caseType>Nominative</s:caseType>' : ''}<s:plural>${plural}</s:plural>${val('value')}</s:caseValues>`;
  // Schema order: caseValues, gender, (fields: name), startsWith.
  const xml =
    t.kind === 'renamedObject'
      ? form + tag('gender', g.gender) + tag('startsWith', g.startsWith)
      : `<s:fields>${form}${tag('gender', g.gender)}<s:name>${escapeXml(t.renameKey)}</s:name>${tag('startsWith', g.startsWith)}</s:fields>`;
  return cot(xml, (x) => {
    const block = renameBlock(x, t);
    return block == null ? null : formText(block, plural);
  });
}

/** upsertMetadata response → nothing when it saved; throws an SfError (code: Salesforce's statusCode) when not. */
export function checkUpsertResult(xml) {
  const result = xmlBlocks(xml, 'result')[0];
  if (result == null) throw new SfError(500, 'Salesforce did not answer the save.');
  if (xmlValue(dropBlocks(result, ['errors']), 'success') === 'true') return;
  const err = xmlBlocks(result, 'errors')[0] || '';
  throw new SfError(400, (xmlValue(err, 'message') || 'Salesforce refused the save.').slice(0, 300), xmlValue(err, 'statusCode'));
}

/**
 * Forgets every read of org `host` ("Refresh org data", and a saved Workbench translation, which changes them), but not
 * the org data, namespace and user language: loadOrgData and loadUserLanguage read those again with `refresh`.
 */
export function forgetOrgCaches(host) {
  for (const cache of hostCaches) for (const k of [...cache.keys()]) if (k === host || k.startsWith(`${host}|`)) cache.delete(k);
}

/** Salesforce's refusal of a Workbench read or save in plain words. */
export function plainWorkbenchError(e) {
  const code = e?.code || '';
  // "use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions" (dev org).
  if (code === 'INSUFFICIENT_ACCESS' || /ModifyMetadata/.test(e?.message || '')) return WORKBENCH_MESSAGES.noPermission;
  // A field the user cannot read, or one that is gone: "In field: fullName - no CustomField named Obj.Field__c found" (dev org).
  if (code === 'INVALID_CROSS_REFERENCE_KEY' && /CustomField/.test(e?.message || '')) return WORKBENCH_MESSAGES.noField;
  if (code === 'INVALID_CROSS_REFERENCE_KEY') return WORKBENCH_MESSAGES.notFound;
  // "Invalid picklist value: X in picklist value set translations: Set-fr", "The value set Set-fr doesn't exist
  // and can't be translated." (dev org, value set translations).
  if (code === 'FIELD_INTEGRITY_EXCEPTION' && /value set/i.test(e?.message || '')) return WORKBENCH_MESSAGES.notFound;
  // A Rename Tabs name without its language's grammar (issue #32, dev org): "Gender is required for language
  // GERMAN", "StartsWith is required for language FRENCH".
  if (code === RENAME_FIRST || (code === 'FIELD_INTEGRITY_EXCEPTION' && /^(Gender|StartsWith) is required/i.test(e?.message || ''))) return WORKBENCH_MESSAGES.renameFirst;
  return e?.message || String(e);
}

/** The code of a Rename Tabs save that Salesforce takes only with the rest picked on Rename Tabs and Labels. */
export const RENAME_FIRST = 'RENAME_FIRST';

const asWorkbenchError = (e) => {
  if (e?.status === 401) return e;
  const plain = plainWorkbenchError(e);
  return new SfError(e?.status || 400, plain, plain === WORKBENCH_MESSAGES.renameFirst ? RENAME_FIRST : e?.code || null);
};

/**
 * The current translation of one target in each of `languages`, read fresh (readMetadata, 10 records a call).
 * Returns { [language]: value, null (no translation) or undefined (not in the record) }; a language code
 * that is not one is left out. Throws an SfError in plain words (no permission, …).
 * A Rename Tabs name (issue #21): `grammarOut`, when given, gets { [language]: renameGrammar } from the same records.
 */
export async function loadWorkbenchTranslations(session, target, languages, grammarOut = null) {
  languages = (languages || []).filter((l) => LANGUAGE_CODE.test(l || ''));
  const entries = languages.map((l) => workbenchEntry(target, l));
  const out = {};
  for (let i = 0; i < entries.length; i += 10) {
    const part = entries.slice(i, i + 10);
    const xml = await readMetadataXml(session, part[0].type, part.map((e) => e.fullName), { items: translationItems([target]) }).catch((e) => {
      throw asWorkbenchError(e);
    });
    const records = new Map(xmlBlocks(xml, 'records').map((r) => [xmlValue(r, 'fullName'), r]));
    part.forEach((e, j) => {
      const record = records.get(e.fullName);
      out[languages[i + j]] = record != null ? e.read(record) : undefined;
      if (grammarOut && RENAME_KINDS.has(target?.kind)) grammarOut[languages[i + j]] = renameGrammar(record || '', target);
    });
  }
  return out;
}

/**
 * Saves one Translation Workbench translation, then reads it back from the org.
 * Returns { language, saved, readBack } where `saved` is the value Salesforce now has; `readBack` is false
 * when the save worked but the read-back failed (then `saved` is null).
 * `check(record)`, for the kinds that read their record before the save (readsFirst): true leaves the org as it is,
 * and the result is { language, skipped: true }.
 */
export async function saveWorkbenchTranslation(session, target, language, value, { check } = {}) {
  const text = String(value ?? '').trim();
  if (!text.trim()) throw new Error(WORKBENCH_MESSAGES.empty);
  workbenchEntry(target, language, text); // an unexpected target is refused before any call
  askMetadataAgain(session); // some kinds are read before the save
  // Each kind has its own limit (workbenchLimits.js); object translations over it would be stored as is.
  const limit = workbenchLimit(target);
  if (!limit) throw new Error('This kind of translation cannot be saved from the panel.');
  if (text.length > limit.max) throw new Error(limit.message);
  if (readsFirst(target)) {
    // A Rename Tabs name: the language's gender and article go with the name (renameGrammar), read fresh. A workflow
    // task subject: its Comment translation goes with it, or Salesforce clears it (issue #20). A report type's
    // description: its name's translation goes with it, or Salesforce does not keep it (issue #7).
    const probe = workbenchEntry(target, language);
    const xml = await readMetadataXml(session, probe.type, [probe.fullName], { items: translationItems([target]) }).catch((err) => {
      throw asWorkbenchError(err);
    });
    const record = xmlBlocks(xml, 'records')[0] || '';
    if (check?.(record)) return { language, skipped: true };
    if (target.kind === 'workflowTask') target = { ...target, description: workflowTaskComment(record, target.name) };
    else if (target.kind === 'reportType') {
      const label = reportTypeLabel(record, target.name);
      if (!label) throw new SfError(400, REPORT_TYPE_NAME_FIRST);
      target = { ...target, label };
    } else if (target.kind === 'botText') {
      const label = botDialogLabel(record, target);
      if (!label) throw new SfError(400, BOT_DIALOG_NAME_FIRST);
      target = { ...target, label };
    } else if (target.kind === 'messagingComponent') {
      const label = messagingComponentLabel(record, target.name);
      if (!label) throw new SfError(400, MESSAGING_NAME_FIRST);
      target = { ...target, label };
    } else {
      const grammar = renameGrammar(record, target);
      if (target.kind === 'renamedObject' && !grammar.other) throw new SfError(400, WORKBENCH_MESSAGES.renameFirst, RENAME_FIRST);
      target = { ...target, grammar };
    }
  }
  const e = workbenchEntry(target, language, text);
  try {
    const fullName = translationSaveName(e.type, e.fullName, await knownNamespace(session));
    checkUpsertResult(await soapCall(session, 'metadata', '', `<s:upsertMetadata><s:metadata xsi:type="s:${e.type}"><s:fullName>${escapeXml(fullName)}</s:fullName>${e.xml}</s:metadata></s:upsertMetadata>`));
  } catch (err) {
    throw asWorkbenchError(err);
  }
  forgetOrgCaches(session.host);
  let back;
  try {
    back = (await loadWorkbenchTranslations(session, target, [language]))[language];
  } catch (err) {
    return { language, saved: null, readBack: false, ...(sessionEnded(err) ? { signedOut: true } : {}) }; // saved: only the read-back failed
  }
  if (back === undefined) throw Object.assign(new SfError(400, WORKBENCH_MESSAGES.notKept), { written: true }); // Salesforce took the save
  return { language, saved: back, readBack: true };
}
