// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Apex sharing reason labels (issue #19). XML shapes as read in the dev org (Dec 2026: the reason
// SFTL_Widget__c.SFTL_Partner_Access__c), with made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSharingReasonTranslations, workbenchEntry } from '../src/sfApi.js';
import { workbenchTarget, ORG_WIDE_KINDS } from '../src/workbenchEdit.js';
import { ITEM_TYPE, ITEM_TYPES, parseObjectTranslation, objectItems } from '../src/report.js';
import { workbenchSaveTarget, saveTarget } from '../src/reportSave.js';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { itemScope } from '../src/accessScope.js';
import { buildGotoUrl, locate, SOURCE } from '../src/locator.js';

// readMetadata CustomObjectTranslation: the reason is named without "__c"; untranslated, the label holds the master
// label as a comment.
const COT = (partner, audit) => `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-fr</fullName>
<fieldSets><label><!-- Gadget Card --></label><name>Demo_Card</name></fieldSets>
<sharingReasons><label>${partner}</label><name>Partner_Access</name></sharingReasons>
<sharingReasons><label>${audit}</label><name>Audit</name></sharingReasons>
<sharingReasons><label><!-- Map Share --></label><name>acme__Map_Share</name></sharingReasons>
<nameFieldLabel><!-- Gadget Name --></nameFieldLabel></records>`;
const COT_FR = COT('Accès partenaire &amp; plus', '<!-- Audit Review -->');
const COT_EN = COT('<!-- Partner Access & More -->', '<!-- Audit Review -->');

test('parseObjectTranslation: each sharing reason with its label slot, apart from the field sets', () => {
  const t = parseObjectTranslation(COT_FR);
  assert.deepEqual(t.sharingReasons, [
    { name: 'Partner_Access', label: { translation: 'Accès partenaire & plus', master: null } },
    { name: 'Audit', label: { translation: null, master: 'Audit Review' } },
    { name: 'acme__Map_Share', label: { translation: null, master: 'Map Share' } },
  ]);
  assert.equal(t.fieldSets.length, 1);
  assert.equal(t.nameFieldLabel.master, 'Gadget Name');
});

test('parseSharingReasonTranslations: translated labels only', () => {
  assert.deepEqual(parseSharingReasonTranslations(COT_FR), [{ name: 'Partner_Access', label: 'Accès partenaire & plus' }]);
  assert.deepEqual(parseSharingReasonTranslations(COT_EN), []);
});

test('report: one row per sharing reason and language, translated or not; a package reason is left out', () => {
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.SHARING_REASON));
  const items = objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: parseObjectTranslation(COT_FR), master: parseObjectTranslation(COT_EN) }).filter((i) => i.type === ITEM_TYPE.SHARING_REASON);
  assert.deepEqual(
    items.map((i) => [i.name, i.objectLabel, i.master, i.translated, i.translation]),
    [
      ['Demo_Gadget__c.Partner_Access', 'Gadget', 'Partner Access & More', true, 'Accès partenaire & plus'],
      ['Demo_Gadget__c.Audit', 'Gadget', 'Audit Review', false, null],
    ]
  );
  // Translate → Apex Sharing Reason: Object picks the object by its label, no Aspect, the row is the master label.
  const g = items[0].goto;
  assert.deepEqual([g.page, g.component, g.componentLabel, g.object, g.objectLabel, g.aspect, g.rows], ['workbench', 'CustomShareRowCause', 'Apex Sharing Reason', 'Demo_Gadget__c', 'Gadget', null, ['Partner Access & More']]);
  const url = buildGotoUrl(g, 'fr', 'en_US');
  assert.deepEqual([url.autofill.page, url.autofill.lang, url.autofill.component, url.autofill.objectLabel, url.autofill.rows], ['workbench', 'fr', 'CustomShareRowCause', 'Gadget', ['Partner Access & More']]);
  assert.deepEqual(items.map(workbenchSaveTarget), [
    { kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Partner_Access' },
    { kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Audit' },
  ]);
  // Save on a missing row: 40 characters at most.
  const s = saveTarget(items[1]);
  assert.deepEqual([s?.kind, s?.max], ['workbench', 40]);
});

test('report: without the org default file, the master label is the comment in this language\'s file', () => {
  const items = objectItems({ object: 'Demo_Gadget__c', language: 'fr', translation: parseObjectTranslation(COT_FR), master: null }).filter((i) => i.type === ITEM_TYPE.SHARING_REASON);
  assert.deepEqual(items.map((i) => [i.name, i.master]), [['Demo_Gadget__c.Partner_Access', 'Partner_Access'], ['Demo_Gadget__c.Audit', 'Audit Review']]);
});

test('workbenchEntry sharingReason: the entry sent (label before name) and the value read back', () => {
  const e = workbenchEntry({ kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Audit' }, 'fr', 'Revue <audit>');
  assert.equal(e.type, 'CustomObjectTranslation');
  assert.equal(e.fullName, 'Demo_Gadget__c-fr');
  assert.equal(e.xml, '<s:sharingReasons><s:label>Revue &lt;audit&gt;</s:label><s:name>Audit</s:name></s:sharingReasons>');
  assert.equal(e.read(COT_FR), null, 'untranslated');
  assert.equal(workbenchEntry({ kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Partner_Access' }, 'fr').read(COT_FR), 'Accès partenaire & plus');
  assert.equal(workbenchEntry({ kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Gone' }, 'fr').read(COT_FR), undefined, 'not in the record');
  assert.throws(() => workbenchEntry({ kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Bad name' }, 'fr', 'x'), /Unexpected name/);
  assert.deepEqual(workbenchLimit({ kind: 'sharingReason' }), { max: 40, message: 'Apex sharing reason label translations hold at most 40 characters.' });
});

test('panel: a sharing reason card saves its label; a package reason keeps Go to translation only', () => {
  const card = (key, object) => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Apex Sharing Reason', object } });
  assert.deepEqual(workbenchTarget(card('sr:Demo_Gadget__c.Partner_Access', 'Demo_Gadget__c')), { kind: 'sharingReason', object: 'Demo_Gadget__c', name: 'Partner_Access' });
  assert.equal(workbenchTarget(card('sr:Demo_Gadget__c.acme__Map_Share', 'Demo_Gadget__c')), null);
  assert.equal(workbenchTarget(card('sr:Demo_Gadget__c.Partner_Access', 'Other__c')), null, 'the card names another object');
  assert.ok(ORG_WIDE_KINDS.has('sharingReason'), 'a save drops the org-wide copy of its translations');
});

test('report "Only what users can see": a sharing reason row is kept, with why', () => {
  const row = { type: ITEM_TYPE.SHARING_REASON, object: 'Demo_Gadget__c', name: 'Demo_Gadget__c.Audit' };
  const s = itemScope(row, { objects: new Map([['Demo_Gadget__c', { read: false }]]) }, { objects: new Set(['Demo_Gadget__c']) });
  assert.deepEqual(s, { keep: true, scoped: false, why: "Who may open a record's sharing details decides who sees its sharing reasons" });
});

// ---------- lookup (the org-wide search, as on a record's Sharing Detail page) ----------

const orgIndex = {
  at: Date.now() - 3600 * 1000,
  warnings: [],
  layouts: [],
  flows: [],
  buttons: [],
  fieldSets: [],
  workflowTasks: [],
  // Shape of loadSharingReasons (dev org, issue #19).
  sharingReasons: [
    { object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'SFTL Partner Access' },
    { object: 'Demo_Gadget__c', name: 'Audit', label: 'Audit Review' },
  ],
};
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  customLabels: [],
  labelTranslations: [],
  objects: [
    { name: 'SFTL_Widget__c', label: 'Widget', labelPlural: 'Widgets', custom: true },
    { name: 'Demo_Gadget__c', label: 'Gadget', labelPlural: 'Gadgets', custom: true },
  ],
  orgIndex,
};
// A record's Sharing Detail page is served on the Setup domain (dev org, Dec 2026); the Reason cell is a td.
const SHARING_PAGE = 'https://x.develop.my.salesforce-setup.com/p/share/CustomObjectSharingDetail?parentId=a00000000000001';
const run = (text, o = org, url = SHARING_PAGE) => locate({ text, hints: { tags: ['td', 'tr', 'tbody', 'table', 'div', 'body', 'html'] }, org: o, describes: [], pageUrls: [url] });
const RECORD_PAGE = 'https://x.lightning.force.com/lightning/r/SFTL_Widget__c/a00000000000001AAA/view';

test('lookup: the Reason column text finds the sharing reason, with Translate → Apex Sharing Reason and Edit translations', () => {
  const out = run('SFTL Partner Access');
  const r = out.results.find((x) => x.key === 'sr:SFTL_Widget__c.SFTL_Partner_Access');
  assert.ok(r, JSON.stringify(out.results.map((x) => x.key)));
  assert.equal(r.title, 'Apex sharing reason: SFTL Partner Access');
  assert.equal(r.subtitle, 'A sharing reason on Widget (SFTL_Partner_Access__c)');
  assert.equal(r.copy, 'SFTL_Widget__c.SFTL_Partner_Access__c');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.deepEqual([r.goto.component, r.goto.componentLabel, r.goto.object, r.goto.objectLabel, r.goto.aspect, r.goto.rows], ['CustomShareRowCause', 'Apex Sharing Reason', 'SFTL_Widget__c', 'Widget', null, ['SFTL Partner Access']]);
  assert.ok(r.steps.includes('Setup Component: Apex Sharing Reason') && r.steps.includes('Object: Widget'));
  assert.deepEqual(r.notes.slice(-1), ['Found by the org-wide search of Apex sharing reasons.']);
  assert.deepEqual(workbenchTarget(r), { kind: 'sharingReason', object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access' });
  assert.equal(run('SFTL Partner').results.some((x) => x.key.startsWith('sr:')), false, 'part of a label is no match');
});

test('lookup on the Sharing Detail page (a Setup page): a sharing reason is admin text, so no Salesforce text card', () => {
  assert.deepEqual(run('SFTL Partner Access').results.map((x) => x.key), ['sr:SFTL_Widget__c.SFTL_Partner_Access']);
  // Salesforce's own reasons ("Manual Sharing") keep the Setup page's Salesforce text card.
  assert.ok(run('Manual Sharing').results.some((x) => x.key === 'setup:builtin'));
  // Another Setup page: the same words keep the Salesforce text card.
  const other = run('SFTL Partner Access', org, 'https://x.develop.my.salesforce-setup.com/lightning/setup/ObjectManager/home');
  assert.ok(other.results.some((x) => x.key === 'setup:builtin'));
});

test('lookup viewing French: the translation shown finds the reason, with a note naming the master label', () => {
  const fr = { ...org, userLanguage: 'fr', orgIndex: { ...orgIndex, sharingReasonTranslations: [{ object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'Accès partenaire SFTL' }] } };
  const r = run('Accès partenaire SFTL', fr).results.find((x) => x.key === 'sr:SFTL_Widget__c.SFTL_Partner_Access');
  assert.ok(r);
  assert.equal(r.notes[0], '"Accès partenaire SFTL" is the French translation of this sharing reason\'s label "SFTL Partner Access".');
  assert.deepEqual(r.goto.rows, ['SFTL Partner Access'], 'the Translate row is the master label');
  const m = run('SFTL Partner Access', fr).results.find((x) => x.key === 'sr:SFTL_Widget__c.SFTL_Partner_Access');
  assert.ok(m && !/translation of this sharing reason/.test(m.notes[0]));
});

test('lookup: sharing reasons searched are named so; not read, Apex Sharing Reason is a place to check', () => {
  const searched = run('zzqx nothing here', org, RECORD_PAGE);
  assert.match(searched.notFoundHelp[0], /field sets, Apex sharing reasons and workflow task subjects of the whole org\.$/);
  assert.doesNotMatch(searched.notFoundHelp[1], /Apex Sharing Reason/);
  const unread = run('zzqx nothing here', { ...org, orgIndex: { ...orgIndex, sharingReasons: null } }, RECORD_PAGE);
  assert.doesNotMatch(unread.notFoundHelp[0], /Apex sharing reasons/);
  assert.match(unread.notFoundHelp[1], /Lookup Filter, Apex Sharing Reason, Report/);
});
