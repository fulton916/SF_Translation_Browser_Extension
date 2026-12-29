// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The report's bulk read of flow text and web tabs, its fallback, Cancel and the time limit of one read (issue #120).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { retrieveFiles, retrieveParts, retrievePartFiles, unzipText } from '../src/metadataRetrieve.js';
import { loadMissingTranslations } from '../src/reportApi.js';
import { loadReportChat } from '../src/chatApi.js';
import { readFileSync } from 'node:fs';
import { ITEM_TYPE } from '../src/report.js';
import { loadDescribe, loadOrgData, parseMetadataTypes } from '../src/sfApi.js';

/** A zip file of { path: text }; `stored`: paths kept uncompressed. */
function zip(files, { stored = [], comment = '' } = {}) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const data = stored.includes(name) ? raw : deflateRawSync(raw);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(n.length, 26);
    local.writeUInt16LE(4, 28); // an extra field the central directory does not have
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(stored.includes(name) ? 0 : 8, 10);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(n.length, 28);
    head.writeUInt32LE(at, 42);
    locals.push(local, n, Buffer.alloc(4), data);
    central.push(head, n);
    at += 34 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...locals, dir, end, Buffer.from(comment)]);
}

test('a zip file: compressed and stored files, names and text in UTF-8', async () => {
  const files = { 'translations/fr.translation': '<a>Été &amp; soleil</a>'.repeat(50), 'flows/Demo.flow': '<b>日本</b>', 'package.xml': '' };
  const out = await unzipText(zip(files, { stored: ['flows/Demo.flow'], comment: 'made by a test' }));
  assert.deepEqual(Object.fromEntries(out), files);
  await assert.rejects(unzipText(Buffer.from('<html>not a zip, but longer than its end record</html>')), /not a zip file/);
});

const OK = { ok: true };
const soap = (body) => ({ ...OK, text: async () => `<soapenv:Envelope><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>` });
const ID = '09S000000000001AAA';
/** A describeMetadata answer that lists `types` (an org with them), with a child type as the real answer has. */
const describeTypes = (types) =>
  soap(`<result>${types.map((t) => `<metadataObjects>${t === 'Bot' ? '<childXmlNames>BotVersion</childXmlNames>' : ''}<xmlName>${t}</xmlName></metadataObjects>`).join('')}</result>`);
const CHAT_TYPES = ['CustomObjectTranslation', 'Bot', 'BotTemplate', 'BotBlock', 'ConversationMessageDefinition', 'Translations'];

test('retrieve: asks for the named types, waits until it is done, and returns the files', async () => {
  const bodies = [];
  globalThis.fetch = async (u, init) => {
    bodies.push(init.body);
    if (/<s:retrieve>/.test(init.body)) return soap(`<result><done>false</done><id>${ID}</id><state>Queued</state></result>`);
    if (bodies.length < 4) return soap('<result><done>false</done><status>InProgress</status></result>');
    const files = { 'translations/fr.translation': '<?xml version="1.0"?>\n<Translations xmlns="m">\n<x/></Translations>\n', 'translations/de.translation': '<?xml version="1.0"?>\n<Translations xmlns="m"/>\n' };
    return soap(`<result><done>true</done><fileProperties><fullName>fr</fullName></fileProperties><status>Succeeded</status><zipFile>${zip(files).toString('base64')}</zipFile></result>`);
  };
  const out = await retrieveFiles({ host: 'r.my.salesforce.com', sid: 's' }, { CustomTab: [], Flow: ['Demo_A', 'Demo_B'], Translations: ['fr'] }, { pollMs: 1 });
  assert.deepEqual([...out], [['translations/fr.translation', '\n<x/>'], ['translations/de.translation', '']]);
  assert.match(bodies[0], /<s:types><s:members>Demo_A<\/s:members><s:members>Demo_B<\/s:members><s:name>Flow<\/s:name><\/s:types><s:types><s:members>fr<\/s:members><s:name>Translations<\/s:name><\/s:types>/);
  assert.doesNotMatch(bodies[0], /CustomTab/);
  assert.equal(bodies.length, 4);
  assert.ok(bodies.slice(1).every((b) => b.includes(`<s:asyncProcessId>${ID}</s:asyncProcessId>`)));
});

test('retrieve: a failure says why; one that never ends stops at its longest wait', async () => {
  let done = '<done>true</done><errorMessage>No access &amp; no file</errorMessage><status>Failed</status>';
  globalThis.fetch = async (u, init) => soap(/<s:retrieve>/.test(init.body) ? `<result><id>${ID}</id></result>` : `<result>${done}</result>`);
  const go = (o) => retrieveFiles({ host: 'r.my.salesforce.com', sid: 's' }, { Translations: ['fr'] }, { pollMs: 1, ...o });
  await assert.rejects(go(), /^Error: Retrieve Failed: No access & no file$/);
  done = `<done>true</done><status>Succeeded</status><zipFile>${zip({ 'translations/fr.translation': 'cut off' }).toString('base64')}</zipFile>`;
  await assert.rejects(go(), /translations\/fr\.translation could not be read/);
  done = '<done>false</done><status>Pending</status>';
  await assert.rejects(go({ maxWaitMs: 5 }), (e) => e.status === 408);
});

test('retrieve: a status check that fails is tried again, three in a row end it', async () => {
  let checks = 0;
  let failures = 2;
  globalThis.fetch = async (u, init) => {
    if (/<s:retrieve>/.test(init.body)) return soap(`<result><id>${ID}</id></result>`);
    if (checks++ < failures) throw new TypeError('Failed to fetch');
    return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${zip({ 'translations/fr.translation': '<T>x</T>' }).toString('base64')}</zipFile></result>`);
  };
  const go = () => retrieveFiles({ host: 'r.my.salesforce.com', sid: 's' }, { Translations: ['fr'] }, { pollMs: 1 });
  assert.equal((await go()).get('translations/fr.translation'), 'x');
  [checks, failures] = [0, 3];
  await assert.rejects(go(), /Failed to fetch/);
  assert.equal(checks, 3);
});

test('retrieveParts (#201): many flows are shared out, each part with the languages; few flows stay in one retrieve', () => {
  const flows = (k) => Array.from({ length: k }, (_, i) => `Demo_${i}`);
  const types = { CustomTab: ['Demo_Help'], Flow: flows(23), Translations: ['en_US', 'fr'] };
  const parts = retrieveParts(types, ['fr']);
  assert.deepEqual(parts[0], { CustomTab: ['Demo_Help'], Translations: ['en_US', 'fr'] });
  assert.deepEqual(parts.slice(1).map((p) => [p.Flow.length, p.Translations]), [[8, ['fr']], [8, ['fr']], [7, ['fr']]]);
  assert.deepEqual(parts.slice(1).flatMap((p) => p.Flow).sort(), flows(23).sort());
  assert.deepEqual(retrieveParts({ CustomTab: [], Flow: flows(500), Translations: ['fr'] }, ['fr']).map((p) => p.Flow.length), [100, 100, 100, 100, 100], 'no part without items');
  const few = { ...types, Flow: flows(10) };
  assert.deepEqual(retrieveParts(few, ['fr']), [few]);
});

/** A fake org that answers each retrieve by what it asked for: answer(names) → files, or null when it fails. */
function partOrg(answer) {
  const asked = [];
  globalThis.fetch = async (u, init) => {
    if (/<s:retrieve>/.test(init.body)) {
      asked.push([...init.body.matchAll(/<s:members>([^<]+)</g)].map((m) => m[1]));
      return soap(`<result><id>${`09S${String(asked.length).padStart(12, '0')}AAA`}</id></result>`);
    }
    const files = answer(asked[Number(/>09S(\d{12})AAA</.exec(init.body)[1]) - 1], asked);
    return soap(files ? `<result><done>true</done><status>Succeeded</status><zipFile>${zip(files).toString('base64')}</zipFile></result>` : '<result><done>true</done><errorMessage>busy</errorMessage><status>Failed</status></result>');
  };
  return asked;
}
const PARTS = [{ Flow: ['A'], Translations: ['fr'] }, { Flow: ['B'], Translations: ['fr'] }];
const partFiles = ([flow]) => ({ [`flows/${flow}.flow`]: `<Flow>${flow}</Flow>`, 'translations/fr.translation': `<Translations><x>${flow}</x></Translations>` });
const goParts = (options) => retrievePartFiles({ host: 'r.my.salesforce.com', sid: 's' }, PARTS, { pollMs: 1, ...options });

test('retrievePartFiles (#201): the parts give one set of files, with each language file joined', async () => {
  partOrg(partFiles);
  const said = [];
  const out = await goParts({ onProgress: (d, t) => said.push(`${d} of ${t}`) });
  assert.deepEqual(Object.fromEntries(out), { 'flows/A.flow': 'A', 'flows/B.flow': 'B', 'translations/fr.translation': '<x>A</x><x>B</x>' });
  assert.deepEqual(said, ['1 of 2', '2 of 2']);
});

test('retrievePartFiles (#201): a language file one part did not get is left out; a failed part is asked for once more', async () => {
  partOrg((names) => (names[0] === 'A' ? { 'flows/A.flow': '<Flow>A</Flow>' } : partFiles(names)));
  assert.deepEqual([...(await goParts()).keys()], ['flows/A.flow', 'flows/B.flow']);

  const once = partOrg((names, asked) => (names[0] === 'B' && asked.length < 3 ? null : partFiles(names)));
  assert.equal((await goParts()).size, 3);
  assert.equal(once.length, 3);

  // Fails again: the other part's flow is kept, and the language file is left out.
  const never = partOrg((names) => (names[0] === 'B' ? null : partFiles(names)));
  const failed = [];
  assert.deepEqual([...(await goParts({ onFailed: (e) => failed.push(e.message) })).keys()], ['flows/A.flow']);
  assert.deepEqual([never.length, failed], [3, ['Retrieve Failed: busy']]);

  partOrg(() => null);
  await assert.rejects(goParts(), /Retrieve Failed: busy/);
});

// ---------- the report ----------

const FLOW = '<?xml version="1.0"?><Flow><label>Intake</label><processType>Flow</processType><screens><name>Ask</name><label>Ask</label><helpText>Fill it in</helpText></screens></Flow>';
const translations = (help, tab) =>
  `<Translations><customTabs><label>${tab}</label><name>Demo_Help</name></customTabs><flowDefinitions><flows><screens>${help ? `<helpText>${help}</helpText>` : ''}<name>Ask</name></screens></flows><fullName>Demo_Intake</fullName></flowDefinitions></Translations>`;
const FILES = {
  'flows/Demo_Intake.flow': FLOW,
  'translations/en_US.translation': translations('', '<!-- Help Desk -->'),
  'translations/fr.translation': translations('Remplir', 'Aide'),
  'translations/de.translation': translations('', '<!-- Help Desk -->'),
};
const flowDef = (ApiName) => ({ ApiName, Label: ApiName, DurableId: '300000000000001', ActiveVersionId: '301a', LatestVersionId: '301a', ProcessType: 'Flow', VersionNumber: 2 });

let n = 0;
/** A fake org with a web tab and an active flow. `files`: what the retrieve returns, null when it fails. */
async function report({ files = FILES, defs = [flowDef('Demo_Intake')], session = {}, hang = null, options = {}, visible = ['Demo_Help'], customTabs = ['Demo_Help'], apps = [], homeLinks = [] } = {}) {
  const reads = [];
  const retrieves = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (hang?.(url, init)) return new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));
    init.signal?.throwIfAborted();
    if (init.method === 'POST') {
      if (/<s:listMetadata>/.test(init.body)) return soap('');
      if (/<s:retrieve>/.test(init.body)) retrieves.push(init.body);
      if (/<s:retrieve>/.test(init.body)) return files ? soap(`<result><id>${ID}</id></result>`) : { ok: false, status: 500, text: async () => '<faultcode>sf:X</faultcode><faultstring>no retrieve</faultstring>' };
      if (/<s:checkRetrieveStatus>/.test(init.body)) return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${zip(files).toString('base64')}</zipFile></result>`);
      const names = [...init.body.matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      reads.push(...names);
      const text = (name) => (name === 'Demo_Intake-2' ? FLOW : FILES[`translations/${name}.translation`]) || '';
      return soap(names.map((name) => `<records><fullName>${name}</fullName>${text(name).replace(/<\/?(Flow|Translations)>|<\?xml[^>]*>/g, '')}</records>`).join(''));
    }
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    let records = [];
    if (/FROM Organization/.test(url)) records = [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }];
    else if (/FROM Translation$/.test(url)) records = ['fr', 'de'].map((Language) => ({ Language, IsActive: true }));
    else if (/FROM FlowDefinitionView/.test(url)) records = defs;
    // A web tab: SobjectName '000000000000000', not null (dev org, Dec 2026, issue #2). `visible`: the tabs the
    // user can see (TabDefinition); `customTabs`: every tab of no object (Tooling CustomTab), null when it fails.
    else if (/FROM TabDefinition/.test(url)) records = visible.map((Name) => ({ Name, Label: 'Help Desk', IsCustom: true, SobjectName: '000000000000000' }));
    else if (/FROM CustomTab /.test(url)) {
      if (!customTabs) return { ok: false, status: 400, text: async () => JSON.stringify([{ message: 'no CustomTab', errorCode: 'X' }]) };
      records = customTabs.map((DeveloperName) => ({ DeveloperName, NamespacePrefix: null }));
    } else if (/FROM CustomApplication /.test(url)) {
      if (!apps) return { ok: false, status: 400, text: async () => JSON.stringify([{ message: 'no CustomApplication', errorCode: 'X' }]) };
      records = apps.map((DeveloperName) => ({ DeveloperName }));
    } else if (/FROM WebLink$/.test(url)) records = homeLinks.map((Name) => ({ Name, MasterLabel: Name, NamespacePrefix: null, PageOrSobjectType: 'CustomPageItem' }));
    return { ok: true, json: async () => ({ records, done: true }) };
  };
  const s = { host: `retrieve${++n}.my.salesforce.com`, sid: 's', ...session };
  return { out: await loadMissingTranslations(s, { pollMs: 1, ...options }), reads, retrieves };
}
const rows = (out) => out.items.map((i) => [i.language, i.type, i.name, i.master, i.translation]).sort((a, b) => a.join().localeCompare(b.join()));

test('flow text and web tabs come from one retrieve, and no file is read on its own', async () => {
  const { out, reads } = await report();
  assert.deepEqual(reads, []);
  assert.deepEqual([out.warnings, out.notes], [[], []]);
  assert.deepEqual(rows(out).filter((r) => r[0] === 'fr'), [
    ['fr', ITEM_TYPE.FLOW, 'Demo_Intake: Version Label', 'Intake', null],
    ['fr', ITEM_TYPE.FLOW, 'Demo_Intake.Ask: Help Text', 'Fill it in', 'Remplir'],
    ['fr', ITEM_TYPE.TAB, 'Demo_Help', 'Help Desk', 'Aide'],
  ]);
});

test('a web tab hidden from the user (not in TabDefinition) is still checked; without CustomTab, the visible ones are', async () => {
  const tabRows = (out) => rows(out).filter((r) => r[1] === ITEM_TYPE.TAB);
  const all = tabRows((await report()).out);
  assert.equal(all.length, 2);
  assert.deepEqual(tabRows((await report({ visible: [] })).out), all);
  assert.deepEqual(tabRows((await report({ customTabs: null })).out), all);
  assert.deepEqual(tabRows((await report({ visible: [], customTabs: null })).out), []);
});

test('app names (issue #4): the retrieve names the apps, an app no longer in the org is left out, and a failed read is a warning', async () => {
  const app = (name, label) => `<customApplications><label>${label}</label><name>${name}</name></customApplications>`;
  const withApps = (tr, apps) => tr.replace('</Translations>', `${apps}</Translations>`);
  const files = {
    ...FILES,
    'translations/en_US.translation': withApps(FILES['translations/en_US.translation'], app('Demo_Ops', '<!-- Field Ops -->') + app('Demo_Gone', '<!-- Gone -->')),
    'translations/fr.translation': withApps(FILES['translations/fr.translation'], app('Demo_Ops', 'Opérations') + app('Demo_Gone', '<!-- Gone -->')),
    'translations/de.translation': withApps(FILES['translations/de.translation'], app('Demo_Ops', '<!-- Field Ops -->')),
  };
  const { out, retrieves } = await report({ files, apps: ['Demo_Ops'] });
  assert.match(retrieves[0], /<s:types><s:members>Demo_Ops<\/s:members><s:name>CustomApplication<\/s:name><\/s:types>/);
  assert.match(retrieves[0], /<s:members>en_US<\/s:members>/);
  assert.deepEqual(rows(out).filter((r) => r[1] === ITEM_TYPE.APP), [
    ['de', ITEM_TYPE.APP, 'Demo_Ops', 'Field Ops', null],
    ['fr', ITEM_TYPE.APP, 'Demo_Ops', 'Field Ops', 'Opérations'],
  ]);
  assert.deepEqual(out.warnings, []);

  // Apps only, no web tab or flow: the Translations files are still read, the org default's too.
  const only = await report({ files, apps: ['Demo_Ops'], defs: [], customTabs: [], visible: [] });
  assert.deepEqual(rows(only.out).map((r) => r[1]), [ITEM_TYPE.APP, ITEM_TYPE.APP]);
  assert.doesNotMatch(only.retrieves[0], /CustomTab|<s:name>Flow</);

  // An app the org has that a file leaves out: no row, and a warning names it.
  const lost = await report({ files, apps: ['Demo_Ops', 'Demo_Lost'] });
  assert.deepEqual(rows(lost.out).filter((r) => r[1] === ITEM_TYPE.APP).length, 2);
  assert.deepEqual(lost.out.warnings, ['App names of Demo_Lost not checked: Salesforce left it out of the translation files it sent.']);

  const failed = await report({ files, apps: null });
  assert.deepEqual(rows(failed.out).filter((r) => r[1] === ITEM_TYPE.APP), []);
  assert.match(failed.out.warnings.join('\n'), /^App names not checked: /m);
});

test('home page custom links (issue #23): the retrieve names the links, one row per language, and a link left out is a warning', async () => {
  const link = (name, label) => `<customPageWebLinks><label>${label}</label><name>${name}</name></customPageWebLinks>`;
  const withLinks = (tr, links) => tr.replace('</Translations>', `${links}</Translations>`);
  const files = {
    ...FILES,
    'translations/en_US.translation': withLinks(FILES['translations/en_US.translation'], link('SFTL_Home_Docs', '<!-- SFTL Home Docs -->')),
    'translations/fr.translation': withLinks(FILES['translations/fr.translation'], link('SFTL_Home_Docs', 'Docs d’accueil SFTL')),
    'translations/de.translation': withLinks(FILES['translations/de.translation'], link('SFTL_Home_Docs', '<!-- SFTL Home Docs -->')),
  };
  const { out, retrieves } = await report({ files, homeLinks: ['SFTL_Home_Docs'] });
  assert.match(retrieves[0], /<s:types><s:members>SFTL_Home_Docs<\/s:members><s:name>CustomPageWebLink<\/s:name><\/s:types>/);
  assert.deepEqual(rows(out).filter((r) => r[1] === ITEM_TYPE.HOME_LINK), [
    ['de', ITEM_TYPE.HOME_LINK, 'SFTL_Home_Docs', 'SFTL Home Docs', null],
    ['fr', ITEM_TYPE.HOME_LINK, 'SFTL_Home_Docs', 'SFTL Home Docs', 'Docs d’accueil SFTL'],
  ]);
  assert.deepEqual(out.warnings, []);

  // Links only, no web tab, app or flow: the Translations files are still read, the org default's too.
  const only = await report({ files, homeLinks: ['SFTL_Home_Docs'], defs: [], customTabs: [], visible: [] });
  assert.deepEqual(rows(only.out).map((r) => r[1]), [ITEM_TYPE.HOME_LINK, ITEM_TYPE.HOME_LINK]);
  assert.match(only.retrieves[0], /<s:members>en_US<\/s:members>/);

  const lost = await report({ files, homeLinks: ['SFTL_Home_Docs', 'SFTL_Home_Lost'] });
  assert.deepEqual(lost.out.warnings, ['Home page custom links SFTL_Home_Lost not checked: Salesforce left it out of the translation files it sent.']);
});

test('a failed retrieve: the same rows, read one language at a time, and a note for the log', async () => {
  const bulk = await report();
  const { out, reads } = await report({ files: null });
  assert.deepEqual(reads.sort(), ['Demo_Intake-2', 'de', 'en_US', 'fr']);
  assert.deepEqual(rows(out), rows(bulk.out));
  assert.deepEqual(out.warnings, []);
  assert.match(out.notes[0], /^Retrieve of tab and flow translations failed, each language read on its own: no retrieve$/);
});

test('a language or a flow missing from the zip is read on its own', async () => {
  const { 'translations/de.translation': _de, 'flows/Demo_Intake.flow': _flow, ...files } = FILES;
  const { out, reads } = await report({ files });
  assert.deepEqual(reads.sort(), ['Demo_Intake-2', 'de']);
  assert.deepEqual(rows(out), rows((await report()).out));
});

test('a flow Salesforce left out of the zip altogether is named', async () => {
  const { out } = await report({ defs: [flowDef('Demo_Intake'), flowDef('Demo_Lost')] });
  assert.deepEqual(out.warnings, ['Flow text of Demo_Lost not checked: Salesforce left it out of the files it sent.']);
});

test('hundreds of thousands of rows fit', async () => {
  const many = Array.from({ length: 70_000 }, (_, i) => `<customTabs><label>T</label><name>Demo_${i}</name></customTabs>`).join('');
  const { out } = await report({ files: { ...FILES, 'translations/fr.translation': `<Translations>${many}</Translations>`, 'translations/de.translation': `<Translations>${many}</Translations>` } });
  assert.equal(out.items.length, 140_000);
});

test('Cancel stops the report, also while it waits for the retrieve, and keeps nothing half read', async () => {
  for (const hang of [(u) => /FROM ExternalString$/.test(u), (u, init) => /<s:checkRetrieveStatus>/.test(init.body || '')]) {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 30);
    await assert.rejects(report({ hang, session: { signal: stop.signal } }), (e) => e.name === 'AbortError');
  }
  // The org data of a cancelled read is not cached: the next read gets all of it.
  const stop = new AbortController();
  stop.abort();
  const host = 'cancelled.my.salesforce.com';
  await assert.rejects(loadOrgData({ host, sid: 's', signal: stop.signal }), (e) => e.name === 'AbortError');
  globalThis.fetch = async (u) => ({ ok: true, json: async () => (/sobjects$/.test(u) ? { sobjects: [] } : { records: [], done: true }) });
  assert.deepEqual((await loadOrgData({ host, sid: 's' })).warnings, []);
  // Nor is an object's description.
  globalThis.fetch = async (u, init) => (init.signal?.throwIfAborted(), { ok: true, json: async () => (/describe$/.test(u) ? { name: 'Account', fields: [{ name: 'Name' }] } : []) });
  assert.equal(await loadDescribe({ host, sid: 's', signal: stop.signal }, 'Account'), null);
  assert.equal((await loadDescribe({ host, sid: 's' }, 'Account')).fields[0].name, 'Name');
});

test('a read with no answer is given up after the time limit: the report names the part and goes on', async () => {
  // Node's AbortSignal.timeout does not keep the process alive, as an open request in a browser does.
  const alive = setInterval(() => {}, 1000);
  const { out } = await report({ hang: (u) => /FROM RecordType/.test(u), session: { limitMs: 60 } }).finally(() => clearInterval(alive));
  assert.deepEqual(out.warnings, ['Record types on standard objects not checked: Salesforce did not answer within 0.06 seconds']);
  assert.ok(out.items.length > 0);
});

test('progress: how many lists are read, then what is being read', async () => {
  const steps = [];
  await report({ files: null, options: { onProgress: (s) => steps.push(s) } });
  assert.ok(steps.includes('Reading custom labels, objects, tabs and apps… 0 of 24') && steps.includes('Reading custom labels, objects, tabs and apps… 24 of 24'));
  assert.ok(steps.some((s) => /tab and flow translations 3 of 3/.test(s)), steps.join(' | '));
});

// ---------- chatbot and messaging text (issue #10) ----------

test('loadReportChat: describeMetadata, four listMetadata calls, then one retrieve of the members named and the languages', async () => {
  const fx = (name) => readFileSync(new URL(`./fixtures/chat/${name}`, import.meta.url), 'utf8');
  const members = {
    Bot: [['SFTL_Helper', '0Xxcf000000CLn3CAG', '']],
    BotTemplate: [['SFTL_Order_Template', '1qocf0000001KO5AAM', ''], ['pkg__Their_Template', '1qocf0000001KZZAAM', 'pkg']],
    BotBlock: [],
    ConversationMessageDefinition: [['SFTL_Widget_Picker', '1mdcf000000PrcDAAS', '']],
  };
  const bodies = [];
  const queries = [];
  globalThis.fetch = async (u, init = {}) => {
    if (init.method !== 'POST') {
      const url = decodeURIComponent(String(u));
      // The org's own namespace, read because one template has a prefix (issue #116): none.
      if (/FROM Organization$/.test(url)) return { ok: true, json: async () => ({ records: [{ NamespacePrefix: null }], done: true }) };
      queries.push(url);
      const records = /FROM BotVersion/.test(url)
        ? [{ Id: '0X9cf0000006CzNCAU', VersionNumber: 1, Status: 'Active', BotDefinitionId: '0Xxcf000000CLn3CAG' }]
        : /FROM ConversationDefinitionDialog/.test(url)
          ? [{ Id: '0Xdcf0000008BSvCAM', DeveloperName: 'Welcome', ParentId: '0X9cf0000006CzNCAU' }]
          : [];
      return { ok: true, json: async () => ({ records, done: true }) };
    }
    bodies.push(init.body);
    if (/<s:describeMetadata>/.test(init.body)) return describeTypes(CHAT_TYPES);
    const type = /<s:type>(\w+)<\/s:type>/.exec(init.body)?.[1];
    if (type) return soap((members[type] || []).map(([f, id, ns]) => `<result><fullName>${f}</fullName><id>${id}</id>${ns ? `<namespacePrefix>${ns}</namespacePrefix>` : ''}</result>`).join(''));
    if (/<s:retrieve>/.test(init.body)) return soap(`<result><id>${ID}</id></result>`);
    const files = {
      'bots/SFTL_Helper.bot': fx('SFTL_Helper.bot'),
      'botTemplates/SFTL_Order_Template.botTemplate': fx('SFTL_Order_Template.botTemplate'),
      'conversationMessageDefinitions/SFTL_Widget_Picker.conversationMessageDefinition': fx('SFTL_Widget_Picker.conversationMessageDefinition'),
      'translations/fr.translation': fx('fr.translation'),
    };
    return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${zip(files).toString('base64')}</zipFile></result>`);
  };
  const chat = await loadReportChat({ host: 'chat1.my.salesforce.com', sid: 's' }, ['fr', 'es'], { pollMs: 1 });
  const retrieve = bodies.find((b) => /<s:retrieve>/.test(b));
  // The package template is left out; a type with no members is not named.
  assert.match(retrieve, /<s:members>SFTL_Helper<\/s:members><s:name>Bot<\/s:name>/);
  assert.match(retrieve, /<s:members>SFTL_Order_Template<\/s:members><s:name>BotTemplate<\/s:name>/);
  assert.match(retrieve, /<s:members>fr<\/s:members><s:members>es<\/s:members><s:name>Translations<\/s:name>/);
  assert.doesNotMatch(retrieve, /pkg__|BotBlock/);
  assert.deepEqual(chat.bots.map((b) => [b.name, b.versionId, b.dialogs[0].id]), [
    ['SFTL_Helper', '0X9cf0000006CzNCAU', '0Xdcf0000008BSvCAM'],
    ['SFTL_Order_Template', null, null],
  ]);
  assert.deepEqual(chat.components.map((c) => [c.name, c.id]), [['SFTL_Widget_Picker', '1mdcf000000PrcDAAS']]);
  assert.equal(queries.length, 2);
});

test('loadReportChat (#67): an org without bots or messaging sends no listMetadata, so no HTTP 500 makes Chrome throttle the other reads', async () => {
  const bodies = [];
  globalThis.fetch = async (u, init = {}) => {
    bodies.push(init.body);
    if (/<s:describeMetadata>/.test(init.body)) return describeTypes(['CustomObjectTranslation', 'StandardValueSetTranslation', 'Translations']);
    return { ok: false, status: 500, text: async () => '<faultcode>sf:INVALID_TYPE</faultcode><faultstring>INVALID_TYPE: Cannot use: Bot in this organization</faultstring>' };
  };
  assert.deepEqual(await loadReportChat({ host: 'chat2.my.salesforce.com', sid: 's' }, ['fr'], { pollMs: 1 }), { bots: [], components: [] });
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /<s:describeMetadata><s:asOfVersion>\d+\.0<\/s:asOfVersion>/);
  assert.ok(!bodies.some((b) => /<s:listMetadata>/.test(b)));
});

test('loadReportChat: a type describeMetadata lists but listMetadata does not know (INVALID_TYPE) is still no members', async () => {
  const bodies = [];
  globalThis.fetch = async (u, init = {}) => {
    bodies.push(init.body);
    if (/<s:describeMetadata>/.test(init.body)) return describeTypes(['Bot']);
    return { ok: false, status: 500, text: async () => '<faultcode>sf:INVALID_TYPE</faultcode><faultstring>Unknown type</faultstring>' };
  };
  assert.deepEqual(await loadReportChat({ host: 'chat2b.my.salesforce.com', sid: 's' }, ['fr'], { pollMs: 1 }), { bots: [], components: [] });
  // describeMetadata, then listMetadata of Bot only.
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], /<s:type>Bot<\/s:type>/);
});

test('loadReportChat (review): a list that fails for another reason is passed on; a BotVersion read that fails keeps the components', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => '<faultcode>sf:UNKNOWN_EXCEPTION</faultcode><faultstring>Timed out</faultstring>' });
  await assert.rejects(loadReportChat({ host: 'chat3.my.salesforce.com', sid: 's' }, ['fr'], { pollMs: 1 }), /Timed out/);
  const fx = (name) => readFileSync(new URL(`./fixtures/chat/${name}`, import.meta.url), 'utf8');
  globalThis.fetch = async (u, init = {}) => {
    if (init.method !== 'POST') {
      if (/FROM BotVersion/.test(decodeURIComponent(String(u)))) return { ok: false, status: 400, text: async () => JSON.stringify([{ message: 'No access to BotVersion', errorCode: 'INSUFFICIENT_ACCESS' }]) };
      return { ok: true, json: async () => ({ records: [], done: true }) };
    }
    if (/<s:describeMetadata>/.test(init.body)) return describeTypes(CHAT_TYPES);
    const type = /<s:type>(\w+)<\/s:type>/.exec(init.body)?.[1];
    if (type === 'Bot') return soap('<result><fullName>SFTL_Helper</fullName><id>0Xxcf000000CLn3CAG</id></result>');
    if (type === 'ConversationMessageDefinition') return soap('<result><fullName>SFTL_Widget_Picker</fullName><id>1mdcf000000PrcDAAS</id></result>');
    if (type) return soap('');
    if (/<s:retrieve>/.test(init.body)) return soap(`<result><id>${ID}</id></result>`);
    const files = { 'bots/SFTL_Helper.bot': fx('SFTL_Helper.bot'), 'conversationMessageDefinitions/SFTL_Widget_Picker.conversationMessageDefinition': fx('SFTL_Widget_Picker.conversationMessageDefinition'), 'translations/fr.translation': fx('fr.translation') };
    return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${zip(files).toString('base64')}</zipFile></result>`);
  };
  const chat = await loadReportChat({ host: 'chat4.my.salesforce.com', sid: 's' }, ['fr'], { pollMs: 1 });
  assert.deepEqual([chat.bots.length, chat.components.length], [0, 1]);
  assert.equal(chat.botsUnread, 'your Salesforce user has no access to it.');
});

test('parseMetadataTypes (#67): every xmlName and child type; an org without bots lists none of theirs', () => {
  const xml =
    '<result><metadataObjects><childXmlNames>BotVersion</childXmlNames><directoryName>bots</directoryName><xmlName>Bot</xmlName></metadataObjects>' +
    '<metadataObjects><childXmlNames>CustomField</childXmlNames><childXmlNames>ValidationRule</childXmlNames><xmlName>CustomObject</xmlName></metadataObjects></result>';
  assert.deepEqual([...parseMetadataTypes(xml)].sort(), ['Bot', 'BotVersion', 'CustomField', 'CustomObject', 'ValidationRule']);
  assert.equal(parseMetadataTypes('<result></result>').size, 0);
});
