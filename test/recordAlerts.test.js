// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Record alert categories and templates (issue #28). The Translations file and page addresses are shaped as seen live
// in a Health Cloud org (Dec 2026), with made-up names and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, recordAlertPage, recordAlertHits, recordAlertLanguagesToRead, SOURCE } from '../src/locator.js';
import { parseRecordAlertTranslations, groupRecordAlerts, withRecordAlertFields, ownRecordAlertNames, loadRecordAlerts, loadRecordAlertFields } from '../src/recordAlerts.js';
import { ITEM_TYPE, ITEM_TYPES, recordAlertItems } from '../src/report.js';
import { itemScope } from '../src/accessScope.js';

// As retrieved (Translations fr, members RecordAlertCategory and RecordAlertTemplate): an untranslated category has
// only its name; each text has its own element.
const FR_FILE = `<?xml version="1.0" encoding="UTF-8"?>
<Translations xmlns="http://soap.sforce.com/2006/04/metadata">
    <recordAlertCategories>
        <name>Demo_Moved</name>
    </recordAlertCategories>
    <recordAlertCategories>
        <label>Solde bas &amp; découvert</label>
        <name>Demo_Low_Balance</name>
    </recordAlertCategories>
    <recordAlertTemplates>
        <name>Demo_Hold</name>
        <subject>Paiements suspendus</subject>
    </recordAlertTemplates>
    <recordAlertTemplates>
        <description>Le solde est trop bas.</description>
        <label>Avis de solde bas</label>
        <name>Demo_Low_Notice</name>
        <subject>Solde inférieur au minimum</subject>
    </recordAlertTemplates>
</Translations>`;

const CATEGORIES = [
  { Id: '0qX000000000001AAA', DeveloperName: 'Demo_Low_Balance', MasterLabel: 'Low Balance', Description: 'Balance checks', NamespacePrefix: null },
  { Id: '0qX000000000002AAA', DeveloperName: 'Demo_Moved', MasterLabel: 'Address Change', Description: null, NamespacePrefix: null },
  { Id: '0qX000000000009AAA', DeveloperName: 'Pkg_Cat', MasterLabel: 'Package Category', Description: null, NamespacePrefix: 'acme' },
];
const TEMPLATES = [
  { Id: '2qZ000000000001AAA', DeveloperName: 'Demo_Low_Notice', MasterLabel: 'Low Balance Notice', Subject: 'Balance below minimum', Description: 'The balance is too low.', RecordAlertCategoryId: '0qX000000000001AAA', NamespacePrefix: null },
  { Id: '2qZ000000000002AAA', DeveloperName: 'Demo_Hold', MasterLabel: 'Fraud Hold', Subject: 'Payments on hold', Description: null, RecordAlertCategoryId: null, NamespacePrefix: null },
];
// Localization rows: one per translated text, no aspect.
const CAT_LOCAL = [{ ParentId: '0qX000000000001AAA', Language: 'fr', Value: 'Solde bas & découvert' }];
const TPL_LOCAL = [
  { ParentId: '2qZ000000000001AAA', Language: 'fr', Value: 'Avis de solde bas' },
  { ParentId: '2qZ000000000001AAA', Language: 'fr', Value: 'Le solde est trop bas.' },
  { ParentId: '2qZ000000000001AAA', Language: 'fr', Value: 'Solde inférieur au minimum' },
  { ParentId: '2qZ000000000002AAA', Language: 'fr', Value: 'Paiements suspendus' },
];
const setup = groupRecordAlerts(CATEGORIES, TEMPLATES, CAT_LOCAL, TPL_LOCAL);
const withFr = withRecordAlertFields(setup, { fr: parseRecordAlertTranslations(FR_FILE) });

const baseOrg = { userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], objects: [], tabs: [], apps: [], validationRules: [], customLabels: [] };
const ACCOUNT = ['https://example.lightning.force.com/lightning/r/Account/001000000000001AAA/view'];
const ALERT = ['https://example.lightning.force.com/lightning/r/RecordAlert/0qZ000000000001AAA/view'];
const TEMPLATE_PAGE = ['https://example.lightning.force.com/lightning/r/RecordAlertTemplate/2qZ000000000001AAA/view'];
const CATEGORY_SETUP = ['https://example.my.salesforce-setup.com/lightning/setup/RecordAlertCategory/home', 'https://example.my.salesforce-setup.com/0qX?retURL=%2Fsetup%2Fhome&isdtp=p1'];
const run = (text, pageUrls = ACCOUNT, org = {}) => locate({ text, org: { ...baseOrg, recordAlerts: withFr, ...org }, hints: { tags: ['span'] }, pageUrls }).results;
const alertCards = (rs) => rs.filter((r) => r.key.startsWith('ralert:'));

test('#28: the Translations file names each text of a category and a template', () => {
  const p = parseRecordAlertTranslations(FR_FILE);
  assert.deepEqual(p.categories, { Demo_Moved: { label: null, description: null }, Demo_Low_Balance: { label: 'Solde bas & découvert', description: null } });
  assert.deepEqual(p.templates.Demo_Low_Notice, { label: 'Avis de solde bas', subject: 'Solde inférieur au minimum', description: 'Le solde est trop bas.' });
  assert.deepEqual(p.templates.Demo_Hold, { label: null, subject: 'Paiements suspendus', description: null });
  // An untranslated slot that holds its master text as a comment is no translation; no file is null.
  assert.equal(parseRecordAlertTranslations('<recordAlertTemplates><label><!-- Fraud Hold --></label><name>X</name></recordAlertTemplates>').templates.X.label, null);
  assert.equal(parseRecordAlertTranslations(null), null);
  assert.deepEqual(parseRecordAlertTranslations(''), { categories: {}, templates: {} });
});

test('#28: grouping keeps Localization rows per item; own API names only are retrieved', () => {
  assert.equal(setup.templates[0].local.length, 3);
  assert.deepEqual(setup.categories[1].local, []);
  assert.deepEqual(withFr.categories[1].fields, { fr: { label: null, description: null } });
  assert.deepEqual(ownRecordAlertNames(setup), { RecordAlertCategory: ['Demo_Low_Balance', 'Demo_Moved'], RecordAlertTemplate: ['Demo_Low_Notice', 'Demo_Hold'] });
  assert.deepEqual(ownRecordAlertNames(null), { RecordAlertCategory: [], RecordAlertTemplate: [] });
});

test('#28: record alert pages are known by their address', () => {
  assert.equal(recordAlertPage(ALERT), 'alert');
  assert.equal(recordAlertPage(TEMPLATE_PAGE), 'template');
  assert.equal(recordAlertPage(['https://example.my.salesforce-setup.com/lightning/setup/RecordAlertTemplate/home']), 'template');
  assert.equal(recordAlertPage(['https://example.my.salesforce-setup.com/2qZ?isdtp=p1']), 'template');
  assert.equal(recordAlertPage([CATEGORY_SETUP[0]]), 'category');
  assert.equal(recordAlertPage([CATEGORY_SETUP[1]]), 'category');
  assert.equal(recordAlertPage(['https://example.my.salesforce-setup.com/lightning/setup/RecordAlertCategory/page?address=%2F0qX000000000001AAA']), 'category');
  assert.equal(recordAlertPage(ACCOUNT), null);
  assert.equal(recordAlertPage(['https://example.my.salesforce-setup.com/0qXx']), null);
  assert.equal(recordAlertPage([null, 'not a url']), null);
});

test('#28: an alert subject on a record page is the same words as its template subject (aspect Body)', () => {
  const [c] = alertCards(run('Balance below minimum'));
  assert.equal(c.key, 'ralert:template:2qZ000000000001AAA:subject');
  assert.equal(c.confidence, 'exact');
  assert.equal(c.source, SOURCE.WORKBENCH);
  assert.equal(c.goto.component, 'RecordAlertTemplate');
  assert.equal(c.goto.componentLabel, 'Record Alert Template');
  assert.equal(c.goto.aspect, 'body');
  assert.deepEqual(c.goto.rows, ['Balance below minimum', 'Demo_Low_Notice']);
  assert.ok(c.steps.includes('Aspect: Body'));
  assert.equal(c.title, 'Record alert template: Low Balance Notice');
  assert.ok(c.notes.includes("Same words as this record alert template's subject."));
  assert.ok(c.notes.includes('Translation Workbench calls the subject "Body".'));
  assert.ok(c.notes.includes('Translated into: French.'));
  assert.ok(c.notes.includes('Category: Low Balance.'));
  // A template's description: aspect Description; a template not yet read for any language says nothing of translations.
  const d = alertCards(run('The balance is too low.', ACCOUNT, { recordAlerts: setup }))[0];
  assert.equal(d.goto.aspect, 'description');
  assert.ok(!d.notes.some((n) => /Translated into|No translations/.test(n)));
});

test('#28: a category name is confirmed on a record alert page and on a template page; no Setup text card', () => {
  for (const urls of [ALERT, TEMPLATE_PAGE]) {
    const [c] = alertCards(run('Low Balance', urls));
    assert.equal(c.key, 'ralert:category:0qX000000000001AAA:label');
    assert.equal(c.confidence, 'confirmed');
    assert.equal(c.goto.component, 'RecordAlertCategory');
    assert.equal(c.goto.aspect, 'master');
    assert.ok(c.notes.includes("The text is this record alert category's label."));
  }
  // Setup → Record Alert Category: the category's own text, and no "Salesforce's own text" card.
  const rs = run('Low Balance', CATEGORY_SETUP);
  assert.equal(alertCards(rs)[0].confidence, 'confirmed');
  assert.ok(!rs.some((r) => r.key === 'setup:builtin'));
  assert.equal(alertCards(run('Balance checks', CATEGORY_SETUP))[0].goto.aspect, 'description');
  // Elsewhere the same words only; an untranslated category says so.
  const moved = alertCards(run('Address Change'))[0];
  assert.equal(moved.confidence, 'exact');
  assert.ok(moved.notes.includes('No translations yet.'));
});

test('#28: on their own pages a French user sees texts as typed, and the card says so', () => {
  const c = alertCards(run('Low Balance', ALERT, { userLanguage: 'fr' }))[0];
  assert.ok(c.notes.includes('This page shows the label as typed, not its French translation "Solde bas & découvert".'), c.notes.join(' | '));
  // A translation on those pages is a coincidence.
  assert.equal(alertCards(run('Solde bas & découvert', ALERT, { userLanguage: 'fr' }))[0].confidence, 'partial');
});

test('#28: a translation is matched with its aspect: exact in the user\'s language, partial in another', () => {
  const fr = alertCards(run('Solde inférieur au minimum', ACCOUNT, { userLanguage: 'fr' }));
  assert.equal(fr.length, 1);
  assert.equal(fr[0].key, 'ralert:template:2qZ000000000001AAA:subject');
  assert.equal(fr[0].confidence, 'exact');
  assert.equal(fr[0].goto.aspect, 'body');
  assert.deepEqual(fr[0].goto.rows, ['Balance below minimum', 'Demo_Low_Notice']);
  assert.ok(fr[0].notes[0].startsWith("Same words as this row's French translation (the record alert template's subject)"));
  assert.equal(alertCards(run('Solde inférieur au minimum'))[0].confidence, 'partial');
  // Not read for French yet: the Localization row gives the language only, and the card names the aspects to pick from.
  const any = alertCards(run('Paiements suspendus', ACCOUNT, { userLanguage: 'fr', recordAlerts: setup }))[0];
  assert.equal(any.key, 'ralert:template:2qZ000000000002AAA:any');
  assert.equal(any.goto.aspect, null);
  assert.match(any.notes[0], /French translation of its label, subject or description: pick the aspect that shows it \(Field Label, Body, Description\)/);
  // Unrelated text: no card.
  assert.deepEqual(alertCards(run('Something else')), []);
});

test('#28: which languages to read for the aspects of matched items', () => {
  assert.deepEqual(recordAlertLanguagesToRead(recordAlertHits(setup, 'paiements suspendus'), 'fr'), ['fr']);
  // Matched as typed: only the user's language is read (to say what a page showing texts as typed leaves out).
  assert.deepEqual(recordAlertLanguagesToRead(recordAlertHits(setup, 'balance below minimum'), 'en_US'), []);
  assert.deepEqual(recordAlertLanguagesToRead(recordAlertHits(setup, 'balance below minimum'), 'fr'), ['fr']);
  // Read already, or no translation at all: nothing to read.
  assert.deepEqual(recordAlertLanguagesToRead(recordAlertHits(withFr, 'balance below minimum'), 'fr'), []);
  assert.deepEqual(recordAlertLanguagesToRead(recordAlertHits(setup, 'address change'), 'fr'), []);
  assert.deepEqual(recordAlertHits(null, 'x'), []);
});

test('#28: the report lists every text per language, translated or missing; package items are left out', () => {
  const fr = recordAlertItems(setup, parseRecordAlertTranslations(FR_FILE), 'fr');
  assert.deepEqual(
    fr.map((i) => [i.type, i.name, i.translated, i.translation]),
    [
      [ITEM_TYPE.ALERT_CATEGORY, 'Demo_Low_Balance', true, 'Solde bas & découvert'],
      [ITEM_TYPE.ALERT_CATEGORY, 'Demo_Low_Balance: Description', false, null],
      [ITEM_TYPE.ALERT_CATEGORY, 'Demo_Moved', false, null],
      [ITEM_TYPE.ALERT_TEMPLATE, 'Demo_Low_Notice', true, 'Avis de solde bas'],
      [ITEM_TYPE.ALERT_TEMPLATE, 'Demo_Low_Notice: Subject', true, 'Solde inférieur au minimum'],
      [ITEM_TYPE.ALERT_TEMPLATE, 'Demo_Low_Notice: Description', true, 'Le solde est trop bas.'],
      [ITEM_TYPE.ALERT_TEMPLATE, 'Demo_Hold', false, null],
      [ITEM_TYPE.ALERT_TEMPLATE, 'Demo_Hold: Subject', true, 'Paiements suspendus'],
    ]
  );
  const subject = fr.find((i) => i.name === 'Demo_Low_Notice: Subject');
  assert.equal(subject.master, 'Balance below minimum');
  assert.equal(subject.objectLabel, 'Record Alerts');
  assert.deepEqual([subject.goto.component, subject.goto.aspect, subject.goto.rows], ['RecordAlertTemplate', 'body', ['Balance below minimum', 'Demo_Low_Notice']]);
  // German, no file entry for any item: every text is missing. No file read: no rows.
  assert.equal(recordAlertItems(setup, { categories: {}, templates: {} }, 'de').filter((i) => !i.translated).length, 8);
  assert.deepEqual(recordAlertItems(setup, null, 'de'), []);
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.ALERT_CATEGORY) && ITEM_TYPES.includes(ITEM_TYPE.ALERT_TEMPLATE));
  assert.equal(itemScope(subject).scoped, false);
});

test('#28: loadRecordAlerts reads both lists and their Localization rows; an org without Record Alerts has none', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    // The org's own namespace, read because a row has a prefix (issue #116): none.
    if (/FROM Organization$/.test(url)) return { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) };
    urls.push(url);
    const records = url.includes('FROM RecordAlertCategoryLocalization') ? CAT_LOCAL : url.includes('FROM RecordAlertTemplateLocalization') ? TPL_LOCAL : url.includes('FROM RecordAlertCategory') ? CATEGORIES : TEMPLATES;
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadRecordAlerts({ host: 'ra.my.salesforce.com', sid: 's' });
  assert.equal(loaded.templates[0].local.length, 3);
  assert.equal(urls.length, 4);
  await loadRecordAlerts({ host: 'ra.my.salesforce.com', sid: 's' });
  assert.equal(urls.length, 4, 'kept 5 minutes');
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"sObject type \'RecordAlertCategory\' is not supported.","errorCode":"INVALID_TYPE"}]' });
  assert.deepEqual(await loadRecordAlerts({ host: 'ra-none.my.salesforce.com', sid: 's' }), { categories: [], templates: [] });
  // Items read, translations refused: an error, not every text untranslated.
  globalThis.fetch = async (u) => (decodeURIComponent(u).includes('Localization') ? { ok: false, status: 500, text: async () => '[{"message":"boom","errorCode":"UNKNOWN"}]' } : { ok: true, json: async () => ({ done: true, records: CATEGORIES }) });
  await assert.rejects(loadRecordAlerts({ host: 'ra-nolocal.my.salesforce.com', sid: 's' }), /boom/);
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

test('#28: loadRecordAlertFields retrieves the Translations files cut to the own items, once per language set', async () => {
  const bodies = [];
  const soap = (b) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body>${b}</soapenv:Body></soapenv:Envelope>` });
  globalThis.fetch = async (u, init) => {
    bodies.push(init.body);
    if (/<s:retrieve>/.test(init.body)) return soap('<result><id>09S000000000001AAA</id></result>');
    return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${storedZip({ 'translations/fr.translation': FR_FILE }).toString('base64')}</zipFile></result>`);
  };
  const session = { host: 'rf.my.salesforce.com', sid: 's' };
  const out = await loadRecordAlertFields(session, setup, ['fr', 'de', 'not a code'], { pollMs: 1 });
  assert.equal(out.fr.templates.Demo_Low_Notice.subject, 'Solde inférieur au minimum');
  assert.equal(out.de, null, 'a language Salesforce left out');
  assert.match(bodies[0], /<s:members>Demo_Low_Balance<\/s:members><s:members>Demo_Moved<\/s:members><s:name>RecordAlertCategory<\/s:name>/);
  assert.match(bodies[0], /<s:members>de<\/s:members><s:members>fr<\/s:members><s:name>Translations<\/s:name>/);
  assert.doesNotMatch(bodies[0], /Pkg_Cat/);
  const calls = bodies.length;
  await loadRecordAlertFields(session, setup, ['de', 'fr'], { pollMs: 1 });
  assert.equal(bodies.length, calls, 'kept 5 minutes');
  // Nothing of the org's own, or no language: no retrieve.
  assert.deepEqual(await loadRecordAlertFields(session, groupRecordAlerts([], []), ['fr']), {});
  assert.deepEqual(await loadRecordAlertFields(session, setup, []), {});
  assert.equal(bodies.length, calls);
});

test('#28: the category on a record alert page is not called a value typed on the record', () => {
  const describes = [{ name: 'RecordAlert', label: 'Record Alert', fields: [{ name: 'RecordAlertCategoryId', label: 'Record Alert Category ID', type: 'reference', referenceTo: ['RecordAlertCategory'] }] }];
  const hints = { selectionNames: ['sfdc:RecordField.RecordAlert.RecordAlertCategoryId'], fieldPart: 'value' };
  const go = (recordAlerts) => locate({ text: 'Low Balance', org: { ...baseOrg, recordAlerts }, describes, hints, pageUrls: ALERT }).results;
  const rs = go(withFr);
  assert.equal(rs[0].key, 'ralert:category:0qX000000000001AAA:label');
  assert.ok(!rs.some((r) => r.key === 'value:RecordAlert.RecordAlertCategoryId'), rs.map((r) => r.key).join(', '));
  // Without the category list (not read), the value card stays.
  assert.ok(go(null).some((r) => r.key === 'value:RecordAlert.RecordAlertCategoryId'));
});

test('#28: a template\'s subject on its own page is not called a value typed on the record', () => {
  const describes = [{ name: 'RecordAlertTemplate', label: 'Record Alert Template', fields: [{ name: 'Subject', label: 'Subject', type: 'string' }] }];
  const hints = { selectionNames: ['sfdc:RecordField.RecordAlertTemplate.Subject'], fieldPart: 'value' };
  const rs = locate({ text: 'Balance below minimum', org: { ...baseOrg, recordAlerts: withFr }, describes, hints, pageUrls: TEMPLATE_PAGE }).results;
  assert.equal(rs[0].key, 'ralert:template:2qZ000000000001AAA:subject');
  assert.equal(rs[0].confidence, 'confirmed');
  assert.ok(!rs.some((r) => r.key === 'value:RecordAlertTemplate.Subject'), rs.map((r) => r.key).join(', '));
});

test('#28: package items keep their Localization rows: no retrieve for them, and an own item\'s file entry is not theirs', () => {
  const pkg = { Id: '0qX000000000008AAA', DeveloperName: 'Demo_Low_Balance', MasterLabel: 'Pkg Balance', Description: null, NamespacePrefix: 'acme' };
  const s2 = groupRecordAlerts([...CATEGORIES, pkg], [], [...CAT_LOCAL, { ParentId: pkg.Id, Language: 'fr', Value: 'Solde du paquet' }]);
  const filled = withRecordAlertFields(s2, { fr: parseRecordAlertTranslations(FR_FILE) });
  const p = filled.categories.find((c) => c.Id === pkg.Id);
  assert.deepEqual(p.fields, {}, 'not the own Demo_Low_Balance entry');
  // Its translation still matches, from its Localization row, and no retrieve is asked for it.
  const hits = recordAlertHits(filled, 'solde du paquet');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].text, null);
  assert.deepEqual(recordAlertLanguagesToRead(hits, 'fr'), []);
  // A card with languages not all read names none.
  const c = alertCards(run('Pkg Balance', ACCOUNT, { recordAlerts: filled }))[0];
  assert.ok(!c.notes.some((n) => /Translated into|No translations/.test(n)), c.notes.join(' | '));
});
