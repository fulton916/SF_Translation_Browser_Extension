// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Data Cloud data connectors (issue #24). The DataConnector file, Tooling rows and LocalizedValue rows are shaped as
// read live in the dev org (Dec 2026, test connector SFTL_Test_Connector); Ids are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, dataConnectorHits, dataConnectorNeedsFiles, isConnectorSetupPage, SOURCE } from '../src/locator.js';
import { parseDataConnectorFile, groupDataConnectors, withDataConnectorTranslations, ownConnectorNames, loadDataConnectors, loadDataConnectorFiles } from '../src/dataConnectors.js';
import { ITEM_TYPE, ITEM_TYPES, dataConnectorItems } from '../src/report.js';
import { itemScope } from '../src/accessScope.js';

// As retrieved (member DataConnector SFTL_Test_Connector), the inside of the root element: each part's translations
// sit in that part, with the aspect Salesforce gives them.
const FILE = `
    <attributes>
        <fullName>SFTL_Test_Connector_storageSourceType</fullName>
        <dataType>COMBOBOX</dataType>
        <masterLabel>Widget Storage Type</masterLabel>
        <options>
            <fullName>SFTL_Test_Connector_storageSourceType_CATALOG_PROVIDED</fullName>
            <masterLabel>Widget Catalog</masterLabel>
            <translations>
                <aspect>Master</aspect>
                <language>fr</language>
                <outOfDate>false</outOfDate>
                <value>Catalogue de widgets</value>
            </translations>
        </options>
        <placeholder>Pick the widget storage</placeholder>
        <tooltip>Where the widget files are kept</tooltip>
        <translations>
            <aspect>Master</aspect>
            <language>fr</language>
            <outOfDate>false</outOfDate>
            <value>Type de stockage des widgets</value>
        </translations>
        <translations>
            <aspect>InfoMessage</aspect>
            <language>fr</language>
            <outOfDate>false</outOfDate>
            <value>Où sont gardés les fichiers des widgets</value>
        </translations>
        <translations>
            <aspect>InputLabel</aspect>
            <language>fr</language>
            <outOfDate>false</outOfDate>
            <value>Choisissez le stockage des widgets</value>
        </translations>
        <translations>
            <aspect>ErrorMessage</aspect>
            <language>fr</language>
            <outOfDate>false</outOfDate>
            <value>Choisissez un type de stockage des widgets</value>
        </translations>
        <validationMessageError>Pick a widget storage type</validationMessageError>
    </attributes>
    <description>Loads widgets from the SFTL test feed</description>
    <errors>
        <fullName>SFTL_Test_Connector_timeout</fullName>
        <masterLabel>The widget feed timed out</masterLabel>
    </errors>
    <masterLabel>SFTL Widget Feed</masterLabel>
    <supportMessage>Check the widget feed first</supportMessage>
    <translations>
        <aspect>Description</aspect>
        <language>fr</language>
        <outOfDate>false</outOfDate>
        <value>Charge les widgets depuis le flux de test SFTL</value>
    </translations>
    <translations>
        <aspect>Master</aspect>
        <language>fr</language>
        <outOfDate>false</outOfDate>
        <value>Flux de widgets SFTL</value>
    </translations>
    <translations>
        <aspect>Help</aspect>
        <language>fr</language>
        <outOfDate>false</outOfDate>
        <value>Vérifiez d&apos;abord le flux de widgets</value>
    </translations>
`;

const CONNECTORS = [
  { Id: '2QG000000000001AAA', DeveloperName: 'SFTL_Test_Connector', MasterLabel: 'SFTL Widget Feed', Description: 'Loads widgets from the SFTL test feed', SupportMessage: 'Check the widget feed first', NamespacePrefix: null },
  { Id: '2QG000000000009AAA', DeveloperName: 'Pkg_Feed', MasterLabel: 'Package Feed', Description: 'From a package', SupportMessage: null, NamespacePrefix: 'acme' },
];
const ATTRIBUTES = [
  {
    Id: '2QL000000000001AAA',
    DeveloperName: 'SFTL_Test_Connector_storageSourceType',
    MasterLabel: 'Widget Storage Type',
    Placeholder: 'Pick the widget storage',
    Tooltip: 'Where the widget files are kept',
    ValidationMessageError: 'Pick a widget storage type',
    DataConnectorId: '2QG000000000001AAA',
    NamespacePrefix: null,
  },
  // Its connector is not listed: left out.
  { Id: '2QL000000000002AAA', DeveloperName: 'Lost', MasterLabel: 'Lost', DataConnectorId: '2QG00000000000XAAA', NamespacePrefix: null },
];
const OPTIONS = [{ Id: '2QM000000000001AAA', DeveloperName: 'SFTL_Test_Connector_storageSourceType_CATALOG_PROVIDED', MasterLabel: 'Widget Catalog', DataConnectorAttributeId: '2QL000000000001AAA', NamespacePrefix: null }];
const ERRORS = [{ Id: '2QN000000000001AAA', DeveloperName: 'SFTL_Test_Connector_timeout', MasterLabel: 'The widget feed timed out', DataConnectorId: '2QG000000000001AAA', NamespacePrefix: null }];
// LocalizedValue: one row per translated text, no aspect.
const LOCALIZED = [
  { ParentId: '2QG000000000001AAA', Language: 'fr', Value: 'Charge les widgets depuis le flux de test SFTL' },
  { ParentId: '2QG000000000001AAA', Language: 'fr', Value: 'Flux de widgets SFTL' },
  { ParentId: '2QG000000000001AAA', Language: 'fr', Value: "Vérifiez d'abord le flux de widgets" },
  { ParentId: '2QL000000000001AAA', Language: 'fr', Value: 'Type de stockage des widgets' },
  { ParentId: '2QL000000000001AAA', Language: 'fr', Value: 'Où sont gardés les fichiers des widgets' },
  { ParentId: '2QL000000000001AAA', Language: 'fr', Value: 'Choisissez le stockage des widgets' },
  { ParentId: '2QL000000000001AAA', Language: 'fr', Value: 'Choisissez un type de stockage des widgets' },
  { ParentId: '2QM000000000001AAA', Language: 'fr', Value: 'Catalogue de widgets' },
  { ParentId: '2QG000000000009AAA', Language: 'de', Value: 'Paket-Feed' },
];
const setup = groupDataConnectors({ connectors: CONNECTORS, attributes: ATTRIBUTES, options: OPTIONS, errors: ERRORS, localized: LOCALIZED });
const read = withDataConnectorTranslations(setup, { SFTL_Test_Connector: parseDataConnectorFile(FILE) });

const baseOrg = { userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], objects: [], tabs: [], apps: [], validationRules: [], customLabels: [] };
const PAGE = ['https://example.lightning.force.com/lightning/page/home'];
const run = (text, org = {}) => locate({ text, org: { ...baseOrg, dataConnectors: read, ...org }, hints: { tags: ['span'] }, pageUrls: PAGE }).results;
const cards = (rs) => rs.filter((r) => r.key.startsWith('dconn:'));

test('#24: a DataConnector file names each translation of the connector, its attributes, options and errors', () => {
  const p = parseDataConnectorFile(FILE);
  assert.deepEqual(p.connector, {
    description: { fr: 'Charge les widgets depuis le flux de test SFTL' },
    label: { fr: 'Flux de widgets SFTL' },
    help: { fr: "Vérifiez d'abord le flux de widgets" },
  });
  assert.deepEqual(p.parts.SFTL_Test_Connector_storageSourceType, {
    label: { fr: 'Type de stockage des widgets' },
    infoMessage: { fr: 'Où sont gardés les fichiers des widgets' },
    inputLabel: { fr: 'Choisissez le stockage des widgets' },
    errorMessage: { fr: 'Choisissez un type de stockage des widgets' },
  });
  // An option's translation is its own, not its attribute's.
  assert.deepEqual(p.parts.SFTL_Test_Connector_storageSourceType_CATALOG_PROVIDED, { label: { fr: 'Catalogue de widgets' } });
  assert.deepEqual(p.parts.SFTL_Test_Connector_timeout, {});
  // An unknown aspect, or one without a value, is no translation; no file is null.
  assert.deepEqual(parseDataConnectorFile('<translations><aspect>Other</aspect><language>fr</language><value>X</value></translations><translations><aspect>Master</aspect><language>de</language><value></value></translations>').connector, {});
  assert.equal(parseDataConnectorFile(null), null);
  assert.deepEqual(parseDataConnectorFile(''), { connector: {}, parts: {} });
});

test('#24: the Tooling rows become one list of parts; files fill only the own connectors', () => {
  assert.deepEqual(setup.items.map((i) => `${i.kind}:${i.DeveloperName}`), [
    'connector:SFTL_Test_Connector',
    'connector:Pkg_Feed',
    'attribute:SFTL_Test_Connector_storageSourceType',
    'option:SFTL_Test_Connector_storageSourceType_CATALOG_PROVIDED',
    'error:SFTL_Test_Connector_timeout',
  ]);
  const attr = setup.items[2];
  assert.deepEqual(attr.texts, { label: 'Widget Storage Type', inputLabel: 'Pick the widget storage', infoMessage: 'Where the widget files are kept', errorMessage: 'Pick a widget storage type' });
  assert.equal(attr.local.length, 4);
  assert.equal(attr.tr, null);
  assert.deepEqual(setup.items[3].attribute, { Id: '2QL000000000001AAA', MasterLabel: 'Widget Storage Type' });
  assert.deepEqual(ownConnectorNames(setup), ['SFTL_Test_Connector']);
  // A file of a package connector's API name is not applied to it.
  const both = withDataConnectorTranslations(setup, { SFTL_Test_Connector: parseDataConnectorFile(FILE), Pkg_Feed: parseDataConnectorFile(FILE) });
  assert.equal(both.items[1].tr, null);
  assert.deepEqual(both.items[4].tr, {}, 'a part of a read connector with no translation');
  assert.deepEqual(groupDataConnectors({}), { items: [] });
});

test('#24: lookup: the text as typed is a "same words" card that opens the right Workbench component and aspect', () => {
  const [name] = cards(run('SFTL Widget Feed'));
  assert.equal(name.confidence, 'exact');
  assert.equal(name.source, SOURCE.WORKBENCH);
  assert.equal(name.title, 'Data connector: SFTL Widget Feed');
  assert.equal(name.goto.component, 'DataConnector');
  assert.equal(name.goto.aspect, 'master');
  assert.deepEqual(name.goto.rows, ['SFTL Widget Feed', 'SFTL_Test_Connector']);
  assert.ok(name.notes.includes("Same words as this data connector's name."));
  assert.ok(name.notes.includes('Translated into: French.'), name.notes.join(' | '));

  // An attribute's placeholder: Object is the connector (15-character Id), Aspect Input Label.
  const [ph] = cards(run('Pick the widget storage'));
  assert.equal(ph.goto.component, 'DataConnectorAttribute');
  assert.equal(ph.goto.aspect, 'inputlabel');
  assert.equal(ph.goto.object, '2QG000000000001');
  assert.equal(ph.goto.objectLabel, 'SFTL Widget Feed');
  assert.ok(ph.steps.includes('Aspect: Input Label'));
  assert.ok(ph.notes.includes('Connector: SFTL Widget Feed.'));
  const [tip] = cards(run('Where the widget files are kept'));
  assert.equal(tip.goto.aspect, 'infomessage');
  const [err] = cards(run('Pick a widget storage type'));
  assert.equal(err.goto.aspect, 'errormessage');

  // An option: Object is its attribute; no aspect.
  const [opt] = cards(run('Widget Catalog'));
  assert.equal(opt.goto.component, 'DataConnectorAttributeOpt');
  assert.equal(opt.goto.object, '2QL000000000001');
  assert.equal(opt.goto.aspect, null);
  assert.ok(opt.notes.includes('Option of the attribute "Widget Storage Type".'));
  // An error message: Object is the connector; not translated.
  const [e] = cards(run('The widget feed timed out'));
  assert.equal(e.goto.component, 'DataConnectorError');
  assert.ok(e.notes.includes('No translations yet.'));

  // The support message is the Help Text aspect, which Workbench cannot show for connectors.
  const [help] = cards(run('Check the widget feed first'));
  assert.equal(help.goto.aspect, 'help');
  assert.ok(help.notes.some((n) => /aspect "Help"/.test(n)));
  // A package connector: its own texts are found too.
  assert.ok(cards(run('Package Feed'))[0].notes.some((n) => n.includes('"acme" package')));
});

test('#24: lookup: a translation is found in the user\'s language, and only "partial" in another', () => {
  const [fr] = cards(run('Flux de widgets SFTL', { userLanguage: 'fr' }));
  assert.equal(fr.confidence, 'exact');
  assert.ok(fr.notes.includes("Same words as this data connector's name, French translation."));
  assert.equal(cards(run('Flux de widgets SFTL'))[0].confidence, 'partial');
  const [input] = cards(run('Choisissez le stockage des widgets', { userLanguage: 'fr' }));
  assert.equal(input.goto.aspect, 'inputlabel', 'the Input Label translation, not the label');
  assert.equal(cards(run('Choisissez le stockage des widgets', { userLanguage: 'fr' })).length, 1);
});

test('#24: on Data Cloud\'s connector setup page the text as typed is confirmed, and the form title holds the name', () => {
  const SETUP_PAGE = ['https://example.my.salesforce-setup.com/lightning/setup/ConnectorsFrameworkSetup/home'];
  assert.equal(isConnectorSetupPage(SETUP_PAGE), true);
  assert.equal(isConnectorSetupPage(PAGE), false);
  assert.equal(isConnectorSetupPage(['not a url']), false);
  const on = (text, org = {}) => cards(locate({ text, org: { ...baseOrg, dataConnectors: read, ...org }, hints: { tags: ['span'] }, pageUrls: SETUP_PAGE }).results);
  const [tile] = on('SFTL Widget Feed');
  assert.equal(tile.confidence, 'confirmed');
  assert.ok(tile.notes.includes("The text is this data connector's name."));
  assert.equal(on('Widget Storage Type')[0].confidence, 'confirmed');
  // The connection form's title: "New <connector name> Source".
  // A partial match goes behind "Show similar texts" when a closer card (Salesforce's setup text) is shown.
  const titleRun = locate({ text: 'New SFTL Widget Feed Source', org: { ...baseOrg, dataConnectors: read }, hints: { tags: ['span'] }, pageUrls: SETUP_PAGE });
  const [title] = cards([...titleRun.results, ...titleRun.more]);
  assert.equal(title.confidence, 'partial');
  assert.equal(title.goto.aspect, 'master');
  assert.ok(title.notes.includes('The text holds this data connector\'s name, "SFTL Widget Feed". Salesforce writes the words around it.'));
  // A confirmed connector text there is not also "Salesforce text" (the page's own Setup words are).
  const tileRun = locate({ text: 'SFTL Widget Feed', org: { ...baseOrg, dataConnectors: read }, hints: { tags: ['span'] }, pageUrls: SETUP_PAGE });
  assert.ok(!tileRun.results.some((r) => r.key === 'setup:builtin'), tileRun.results.map((r) => r.key).join(', '));
  assert.ok(titleRun.results.some((r) => r.key === 'setup:builtin'), 'the form title still names Salesforce\'s words');
  // Only there, and not for a short or partial-word name.
  assert.equal(cards(run('New SFTL Widget Feed Source')).length, 0);
  assert.equal(on('New SFTL Widget Feeds').length, 0);
  // The page shows translations in the user's language (checked live in French): confirmed too, and the French title
  // holds the French name.
  const [frName] = on('Flux de widgets SFTL', { userLanguage: 'fr' });
  assert.equal(frName.confidence, 'confirmed');
  assert.ok(frName.notes.includes("The text is this data connector's name, French translation."));
  const enRun = locate({ text: 'Flux de widgets SFTL', org: { ...baseOrg, dataConnectors: read }, hints: { tags: ['span'] }, pageUrls: SETUP_PAGE });
  assert.equal(cards(enRun.more)[0].confidence, 'partial', 'another language than the user\'s: behind "Show similar texts"');
  const frRun = locate({ text: 'Nouvelle source Flux de widgets SFTL', org: { ...baseOrg, userLanguage: 'fr', dataConnectors: read }, hints: { tags: ['span'] }, pageUrls: SETUP_PAGE });
  const [frTitle] = cards([...frRun.results, ...frRun.more]);
  assert.ok(frTitle.notes.includes('The text holds this data connector\'s name, "Flux de widgets SFTL" (French translation). Salesforce writes the words around it.'), frTitle.notes.join(' | '));
  // Before the files are read, the LocalizedValue rows find the French name in the title, and the files are asked for.
  const early = dataConnectorHits(setup, 'nouvelle source flux de widgets sftl', { contains: true });
  assert.equal(early.length, 1);
  assert.equal(dataConnectorNeedsFiles(early), true);
  assert.equal(dataConnectorHits(setup, 'nouvelle source flux de widgets sftl').length, 0, 'only on the connector page');
  // Before the files are read the aspect is not known: the same words, not confirmed.
  assert.equal(cards(locate({ text: 'Flux de widgets SFTL', org: { ...baseOrg, userLanguage: 'fr', dataConnectors: setup }, hints: { tags: ['span'] }, pageUrls: SETUP_PAGE }).results)[0].confidence, 'exact');
});

test('#24: before the files are read, a translation is matched by its LocalizedValue row and the files are asked for', () => {
  const hits = dataConnectorHits(setup, 'type de stockage des widgets');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].text, null);
  assert.equal(hits[0].language, 'fr');
  assert.equal(dataConnectorNeedsFiles(hits), true);
  assert.equal(dataConnectorNeedsFiles(dataConnectorHits(read, 'type de stockage des widgets')), false);
  // A text as typed with translations also needs the files (which languages translate it).
  assert.equal(dataConnectorNeedsFiles(dataConnectorHits(setup, 'sftl widget feed')), true);
  // A package connector is not retrieved; an untranslated part needs nothing.
  assert.equal(dataConnectorNeedsFiles(dataConnectorHits(setup, 'paket-feed')), false);
  assert.equal(dataConnectorNeedsFiles(dataConnectorHits(setup, 'the widget feed timed out')), false);
  const [card] = cards(locate({ text: 'Type de stockage des widgets', org: { ...baseOrg, userLanguage: 'fr', dataConnectors: setup }, hints: { tags: ['span'] }, pageUrls: PAGE }).results);
  assert.match(card.notes[0], /French translation: pick the aspect that shows it \(Field Label, Input Label, Informational Message, Error Message\)/);
  assert.equal(dataConnectorHits(null, 'x').length, 0);
});

test('#24: report: one row per text and language; a part whose file was not read, and package connectors, have none', () => {
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.DATA_CONNECTOR));
  const fr = dataConnectorItems(read, 'fr');
  assert.deepEqual(
    fr.map((r) => `${r.name}=${r.translated ? r.translation : '-'}`),
    [
      'SFTL_Test_Connector=Flux de widgets SFTL',
      'SFTL_Test_Connector: Description=Charge les widgets depuis le flux de test SFTL',
      "SFTL_Test_Connector: Help Text=Vérifiez d'abord le flux de widgets",
      'SFTL_Test_Connector_storageSourceType=Type de stockage des widgets',
      'SFTL_Test_Connector_storageSourceType: Input Label=Choisissez le stockage des widgets',
      'SFTL_Test_Connector_storageSourceType: Informational Message=Où sont gardés les fichiers des widgets',
      'SFTL_Test_Connector_storageSourceType: Error Message=Choisissez un type de stockage des widgets',
      'SFTL_Test_Connector_storageSourceType_CATALOG_PROVIDED=Catalogue de widgets',
      'SFTL_Test_Connector_timeout=-',
    ]
  );
  assert.ok(fr.every((r) => r.type === ITEM_TYPE.DATA_CONNECTOR && r.objectLabel === 'Data Cloud' && r.language === 'fr'));
  assert.deepEqual(fr[4].goto, { ...fr[4].goto, component: 'DataConnectorAttribute', object: '2QG000000000001', aspect: 'inputlabel' });
  assert.equal(dataConnectorItems(read, 'de').filter((r) => r.translated).length, 0);
  assert.deepEqual(dataConnectorItems(setup, 'fr'), [], 'no file read');
  assert.deepEqual(dataConnectorItems(null, 'fr'), []);
  assert.deepEqual(itemScope({ type: ITEM_TYPE.DATA_CONNECTOR }, {}, {}), { keep: true, scoped: false, why: "Data Cloud access decides who sees a data connector's texts" });
});

test('#24: loadDataConnectors reads the four lists and their LocalizedValue rows; an org without them has none', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    // The org's own namespace, read because a row has a prefix (issue #116): none.
    if (/FROM Organization$/.test(url)) return { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) };
    urls.push(url);
    const records = url.includes('FROM LocalizedValue')
      ? LOCALIZED
      : url.includes('FROM DataConnectorAttributeOpt')
        ? OPTIONS
        : url.includes('FROM DataConnectorAttribute')
          ? ATTRIBUTES
          : url.includes('FROM DataConnectorError')
            ? ERRORS
            : CONNECTORS;
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadDataConnectors({ host: 'dc.my.salesforce.com', sid: 's' });
  assert.equal(loaded.items.length, 5);
  assert.equal(urls.length, 5);
  assert.ok(urls.every((u) => u.includes('/tooling/')));
  assert.match(urls[4], /WHERE ParentId IN \('2QG000000000001AAA','2QG000000000009AAA','2QL000000000001AAA'/);
  await loadDataConnectors({ host: 'dc.my.salesforce.com', sid: 's' });
  assert.equal(urls.length, 5, 'kept 5 minutes');
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"sObject type \'DataConnector\' is not supported.","errorCode":"INVALID_TYPE"}]' });
  assert.deepEqual(await loadDataConnectors({ host: 'dc-none.my.salesforce.com', sid: 's' }), { items: [] });
  // Parts read, translations refused: an error, not every text untranslated.
  globalThis.fetch = async (u) => (decodeURIComponent(u).includes('LocalizedValue') ? { ok: false, status: 500, text: async () => '[{"message":"boom","errorCode":"UNKNOWN"}]' } : { ok: true, json: async () => ({ done: true, records: CONNECTORS }) });
  await assert.rejects(loadDataConnectors({ host: 'dc-nolocal.my.salesforce.com', sid: 's' }), /boom/);
  // The report does not read them: a refused LocalizedValue read loses nothing.
  const noLocal = await loadDataConnectors({ host: 'dc-nolocal.my.salesforce.com', sid: 's' }, { localized: false });
  assert.equal(noLocal.items.length, 2);
  assert.ok(noLocal.items.every((i) => !i.local.length));
  // A missing field is an error, not every attribute gone.
  globalThis.fetch = async (u) =>
    /FROM DataConnectorAttribute$/.test(decodeURIComponent(u))
      ? { ok: false, status: 400, text: async () => '[{"message":"No such column \'ValidationMessageError\' on entity \'DataConnectorAttribute\'.","errorCode":"INVALID_FIELD"}]' }
      : { ok: true, json: async () => ({ done: true, records: /FROM DataConnector$/.test(decodeURIComponent(u)) ? CONNECTORS : [] }) };
  await assert.rejects(loadDataConnectors({ host: 'dc-nofield.my.salesforce.com', sid: 's' }), /INVALID_FIELD|No such column/);
});

/** A zip of stored (uncompressed) files. */
function storedZip(files) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text);
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(n.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(n.length, 28);
    head.writeUInt32LE(at, 42);
    locals.push(local, n, data);
    central.push(head, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, end]);
}

test('#24: loadDataConnectorFiles retrieves the own connectors once and parses each file', async () => {
  const bodies = [];
  const soap = (b) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body>${b}</soapenv:Body></soapenv:Envelope>` });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<DataConnector xmlns="http://soap.sforce.com/2006/04/metadata">${FILE}</DataConnector>\n`;
  globalThis.fetch = async (u, init) => {
    bodies.push(init.body);
    if (/<s:retrieve>/.test(init.body)) return soap('<result><id>09S000000000001AAA</id></result>');
    return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${storedZip({ 'dataconnectors/SFTL_Test_Connector.dataconnector': xml }).toString('base64')}</zipFile></result>`);
  };
  const session = { host: 'df.my.salesforce.com', sid: 's' };
  const files = await loadDataConnectorFiles(session, setup, { pollMs: 1 });
  assert.deepEqual(Object.keys(files), ['SFTL_Test_Connector']);
  assert.equal(files.SFTL_Test_Connector.connector.label.fr, 'Flux de widgets SFTL');
  assert.match(bodies[0], /<s:members>SFTL_Test_Connector<\/s:members><s:name>DataConnector<\/s:name>/);
  assert.doesNotMatch(bodies[0], /Pkg_Feed|Translations/);
  const calls = bodies.length;
  await loadDataConnectorFiles(session, setup, { pollMs: 1 });
  assert.equal(bodies.length, calls, 'kept 5 minutes');
  assert.deepEqual(await loadDataConnectorFiles(session, groupDataConnectors({})), {});
  assert.equal(bodies.length, calls, 'nothing of the org own: no retrieve');
});
