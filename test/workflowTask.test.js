// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Workflow task subjects (issue #20). XML shapes as read in the dev org (Dec 2026: the workflow task
// SFTL_Widget__c.SFTL_Review_Widget), with made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/noNamespace.js';
import { parseWorkflowTaskTranslations, workbenchEntry, saveWorkbenchTranslation, workflowTaskComment, READ_FIRST_KINDS } from '../src/sfApi.js';
import { workbenchTarget, ORG_WIDE_KINDS } from '../src/workbenchEdit.js';
import { ITEM_TYPE, ITEM_TYPES, parseObjectTranslation, objectItems } from '../src/report.js';
import { workbenchSaveTarget, saveTarget, SAVE_KIND } from '../src/reportSave.js';
import { saveImport, STATUS } from '../src/reportImport.js';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { itemScope } from '../src/accessScope.js';
import { reportObjects } from '../src/reportApi.js';
import { buildGotoUrl, locate, SOURCE } from '../src/locator.js';

// readMetadata CustomObjectTranslation: untranslated, the subject and description hold the master text as a comment.
const COT = (review, call) => `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-fr</fullName>
<fieldSets><label><!-- Gadget Card --></label><name>Demo_Card</name></fieldSets>
<workflowTasks><description><!-- Check the gadget. --></description><name>Review_Gadget</name><subject>${review}</subject></workflowTasks>
<workflowTasks><description>Rappeler le client.</description><name>Call_Back</name><subject>${call}</subject></workflowTasks>
<workflowTasks><description><!-- x --></description><name>acme__Follow_Up</name><subject><!-- Follow up --></subject></workflowTasks>
<nameFieldLabel><!-- Gadget Name --></nameFieldLabel></records>`;
const COT_FR = COT('Vérifier le gadget &amp; plus', '<!-- Call back -->');
const COT_EN = COT('<!-- Review the gadget & more -->', '<!-- Call back -->');

test('parseObjectTranslation: each workflow task with its subject slot, apart from the field sets', () => {
  const t = parseObjectTranslation(COT_FR);
  assert.deepEqual(t.workflowTasks, [
    { name: 'Review_Gadget', subject: { translation: 'Vérifier le gadget & plus', master: null } },
    { name: 'Call_Back', subject: { translation: null, master: 'Call back' } },
    { name: 'acme__Follow_Up', subject: { translation: null, master: 'Follow up' } },
  ]);
  assert.equal(t.fieldSets.length, 1);
  assert.equal(t.nameFieldLabel.master, 'Gadget Name');
});

test('parseWorkflowTaskTranslations: translated subjects only (a translated description alone is no subject)', () => {
  assert.deepEqual(parseWorkflowTaskTranslations(COT_FR), [{ name: 'Review_Gadget', subject: 'Vérifier le gadget & plus' }]);
  assert.deepEqual(parseWorkflowTaskTranslations(COT_EN), []);
});

test('report: one row per workflow task subject and language, translated or not; a package task is left out', () => {
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.WORKFLOW_TASK));
  const items = objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: parseObjectTranslation(COT_FR), master: parseObjectTranslation(COT_EN) }).filter((i) => i.type === ITEM_TYPE.WORKFLOW_TASK);
  assert.deepEqual(
    items.map((i) => [i.name, i.objectLabel, i.master, i.translated, i.translation]),
    [
      ['Demo_Gadget__c.Review_Gadget', 'Gadget', 'Review the gadget & more', true, 'Vérifier le gadget & plus'],
      ['Demo_Gadget__c.Call_Back', 'Gadget', 'Call back', false, null],
    ]
  );
  // Translate → Workflow Task: Object by API name, Aspect Subject ("master"), the row is the master subject.
  const g = items[0].goto;
  assert.deepEqual([g.page, g.component, g.componentLabel, g.object, g.objectLabel, g.aspect, g.rows], ['workbench', 'ActionTask', 'Workflow Task', 'Demo_Gadget__c', 'Gadget', 'master', ['Review the gadget & more']]);
  const url = buildGotoUrl(g, 'fr', 'en_US');
  assert.deepEqual([url.autofill.page, url.autofill.lang, url.autofill.component, url.autofill.aspect, url.autofill.rows], ['workbench', 'fr', 'ActionTask', 'master', ['Review the gadget & more']]);
  assert.deepEqual(items.map(workbenchSaveTarget), [
    { kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Review_Gadget' },
    { kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Call_Back' },
  ]);
  // Save on a missing row: 240 characters at most (the Translate page's box).
  const s = saveTarget(items[1]);
  assert.deepEqual([s?.kind, s?.max], ['workbench', 240]);
});

test('report: without the org default file, the master subject is the comment in this language\'s file', () => {
  const items = objectItems({ object: 'Demo_Gadget__c', language: 'fr', translation: parseObjectTranslation(COT_FR), master: null }).filter((i) => i.type === ITEM_TYPE.WORKFLOW_TASK);
  assert.deepEqual(items.map((i) => [i.name, i.master]), [['Demo_Gadget__c.Review_Gadget', 'Review_Gadget'], ['Demo_Gadget__c.Call_Back', 'Call back']]);
});

test('report: a standard object with a workflow task of the org\'s own is read', () => {
  const objects = [{ name: 'Account' }, { name: 'Contact' }, { name: 'Demo_Gadget__c' }];
  assert.deepEqual(reportObjects(objects, ['Account']), ['Account', 'Demo_Gadget__c']);
  assert.deepEqual(reportObjects(objects, null), ['Demo_Gadget__c'], 'workflow tasks not read: custom objects still are');
});

test('workbenchEntry workflowTask: the entry sent (name before subject) and the value read back', () => {
  const e = workbenchEntry({ kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Call_Back' }, 'fr', 'Rappeler <vite>');
  assert.equal(e.type, 'CustomObjectTranslation');
  assert.equal(e.fullName, 'Demo_Gadget__c-fr');
  assert.equal(e.xml, '<s:workflowTasks><s:name>Call_Back</s:name><s:subject>Rappeler &lt;vite&gt;</s:subject></s:workflowTasks>');
  assert.equal(e.read(COT_FR), null, 'untranslated subject (its description is translated)');
  assert.equal(workbenchEntry({ kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Review_Gadget' }, 'fr').read(COT_FR), 'Vérifier le gadget & plus');
  assert.equal(workbenchEntry({ kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Gone' }, 'fr').read(COT_FR), undefined, 'not in the record');
  assert.throws(() => workbenchEntry({ kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Bad name' }, 'fr', 'x'), /Unexpected name/);
  assert.deepEqual(workbenchLimit({ kind: 'workflowTask' }), { max: 240, message: 'Workflow task subject translations hold at most 240 characters.' });
});

test('panel: a workflow task card saves its subject; a package task keeps Go to translation only', () => {
  const card = (key, object) => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Workflow Task', object } });
  assert.deepEqual(workbenchTarget(card('wft:Demo_Gadget__c.Review_Gadget', 'Demo_Gadget__c')), { kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Review_Gadget' });
  assert.deepEqual(workbenchTarget(card('wft:Account.Call_Back', 'Account')), { kind: 'workflowTask', object: 'Account', name: 'Call_Back' });
  assert.equal(workbenchTarget(card('wft:Demo_Gadget__c.acme__Follow_Up', 'Demo_Gadget__c')), null);
  assert.equal(workbenchTarget(card('wft:Demo_Gadget__c.Review_Gadget', 'Other__c')), null, 'the card names another object');
  assert.ok(ORG_WIDE_KINDS.has('workflowTask'), 'a save drops the org-wide copy of its translations');
});

test('report "Only what users can see": a workflow task row is kept, with why', () => {
  const row = { type: ITEM_TYPE.WORKFLOW_TASK, object: 'Demo_Gadget__c', name: 'Demo_Gadget__c.Call_Back' };
  const s = itemScope(row, { objects: new Map([['Demo_Gadget__c', { read: false }]]) }, { objects: new Set(['Demo_Gadget__c']) });
  assert.deepEqual(s, { keep: true, scoped: false, why: 'Who may see the tasks a workflow task creates decides who sees its subject' });
});

// ---------- lookup (the org-wide search, as on a task's record page) ----------

const orgIndex = {
  at: Date.now() - 3600 * 1000,
  warnings: [],
  layouts: [],
  flows: [],
  buttons: [],
  fieldSets: [],
  sharingReasons: [],
  // Shape of loadWorkflowTasks (dev org, issue #20).
  workflowTasks: [
    { object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Review the widget' },
    { object: 'Account', name: 'Call_Back', subject: 'Call back' },
  ],
};
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  customLabels: [],
  labelTranslations: [],
  objects: [
    { name: 'SFTL_Widget__c', label: 'Widget', labelPlural: 'Widgets', custom: true },
    { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false },
  ],
  orgIndex,
};
// A task's record page (dev org: the task the rule SFTL_Review_New_Widget created).
const TASK_PAGE = 'https://x.lightning.force.com/lightning/r/Task/00T000000000001AAA/view';
const run = (text, o = org) => locate({ text, hints: { tags: ['lightning-formatted-text', 'span', 'div', 'body', 'html'] }, org: o, describes: [], pageUrls: [TASK_PAGE] });

test('lookup: a task\'s subject finds its workflow task, with Translate → Workflow Task → Subject and Edit translations', () => {
  const out = run('SFTL Review the widget');
  const r = out.results.find((x) => x.key === 'wft:SFTL_Widget__c.SFTL_Review_Widget');
  assert.ok(r, JSON.stringify(out.results.map((x) => x.key)));
  assert.equal(r.title, 'Workflow task subject: SFTL Review the widget');
  assert.equal(r.subtitle, 'A workflow task on Widget (SFTL_Review_Widget)');
  assert.equal(r.copy, 'SFTL_Widget__c.SFTL_Review_Widget');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.deepEqual([r.goto.component, r.goto.componentLabel, r.goto.object, r.goto.objectLabel, r.goto.aspect, r.goto.rows], ['ActionTask', 'Workflow Task', 'SFTL_Widget__c', 'Widget', 'master', ['SFTL Review the widget']]);
  assert.ok(r.steps.includes('Setup Component: Workflow Task') && r.steps.includes('Object: Widget') && r.steps.includes('Aspect: Subject'));
  assert.deepEqual(r.notes.slice(-1), ['Found by the org-wide search of workflow task subjects.']);
  assert.deepEqual(workbenchTarget(r), { kind: 'workflowTask', object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget' });
  assert.equal(run('SFTL Review').results.some((x) => x.key.startsWith('wft:')), false, 'part of a subject is no match');
  assert.ok(run('call back').results.some((x) => x.key === 'wft:Account.Call_Back'), 'a standard object\'s task, any case');
});

test('lookup viewing French: the translated subject finds the task, with a note naming the master subject', () => {
  const fr = { ...org, userLanguage: 'fr', orgIndex: { ...orgIndex, workflowTaskTranslations: [{ object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Vérifier le widget' }] } };
  const r = run('SFTL Vérifier le widget', fr).results.find((x) => x.key === 'wft:SFTL_Widget__c.SFTL_Review_Widget');
  assert.ok(r);
  assert.equal(r.notes[0], '"SFTL Vérifier le widget" is the French translation of this workflow task\'s subject "SFTL Review the widget".');
  assert.deepEqual(r.goto.rows, ['SFTL Review the widget'], 'the Translate row is the master subject');
  const m = run('SFTL Review the widget', fr).results.find((x) => x.key === 'wft:SFTL_Widget__c.SFTL_Review_Widget');
  assert.ok(m && !/translation of this workflow task/.test(m.notes[0]));
});

test('lookup viewing English: a task assigned to a French user shows the French subject, and it finds the task (review)', () => {
  // A task gets its subject in its assignee's language, whatever the viewer's: every active language is searched.
  const en = { ...org, orgIndex: { ...orgIndex, workflowTaskTranslations: [
    { object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Widget prüfen', language: 'de' },
    { object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Vérifier le widget', language: 'fr' },
  ] } };
  const r = run('SFTL Vérifier le widget', en).results.find((x) => x.key === 'wft:SFTL_Widget__c.SFTL_Review_Widget');
  assert.ok(r);
  assert.equal(r.notes[0], '"SFTL Vérifier le widget" is the French translation of this workflow task\'s subject "SFTL Review the widget".');
  assert.equal(run('SFTL Vérifier', en).results.some((x) => x.key.startsWith('wft:')), false);
});

test('lookup: workflow task subjects searched are named so; not read, Workflow Task is a place to check', () => {
  const searched = run('zzqx nothing here');
  assert.match(searched.notFoundHelp[0], /Apex sharing reasons and workflow task subjects of the whole org\.$/);
  assert.doesNotMatch(searched.notFoundHelp[1], /Workflow Task/);
  const unread = run('zzqx nothing here', { ...org, orgIndex: { ...orgIndex, workflowTasks: null } });
  assert.doesNotMatch(unread.notFoundHelp[0], /workflow task/);
  assert.match(unread.notFoundHelp[1], /Lookup Filter, Workflow Task, Report/);
});

// ---------- Save keeps the task's Comment translation ----------

const session = { host: 'demo.my.salesforce.com', sid: 'sid' };
const readReply = (record) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${record}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const upsertOk = '<soapenv:Envelope><soapenv:Body><upsertMetadataResponse><result><created>false</created><fullName>x</fullName><success>true</success></result></upsertMetadataResponse></soapenv:Body></soapenv:Envelope>';
function mockFetch(replies) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(init?.body || ''));
    return { ok: true, status: 200, text: async () => replies[calls.length - 1] ?? replies[replies.length - 1] };
  };
  return calls;
}

test('workflowTaskComment: the translated Comment of one task, null when untranslated or missing', () => {
  assert.equal(workflowTaskComment(COT_FR, 'Call_Back'), 'Rappeler le client.');
  assert.equal(workflowTaskComment(COT_FR, 'Review_Gadget'), null, 'a comment is no translation');
  assert.equal(workflowTaskComment(COT_FR, 'Gone'), null);
  assert.equal(workflowTaskComment('', 'Call_Back'), null);
});

test('workbenchEntry workflowTask with the Comment read before: sent again, before the name (schema order)', () => {
  const e = workbenchEntry({ kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Call_Back', description: 'Rappeler <vite> & bien' }, 'fr', 'Rappeler');
  assert.equal(e.xml, '<s:workflowTasks><s:description>Rappeler &lt;vite&gt; &amp; bien</s:description><s:name>Call_Back</s:name><s:subject>Rappeler</s:subject></s:workflowTasks>');
  assert.throws(() => workbenchEntry({ kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Call_Back', description: 5 }, 'fr', 'x'), /Unexpected description/);
});

test('a subject save reads the record, sends the Comment translation with the subject, then reads the subject back', async () => {
  // Salesforce replaces the task's whole entry (dev org, Dec 2026): a subject sent alone cleared the French Comment.
  const after = COT_FR.replace('<subject><!-- Call back --></subject>', '<subject>Rappeler</subject>');
  const calls = mockFetch([readReply(COT_FR), upsertOk, readReply(after)]);
  const res = await saveWorkbenchTranslation(session, { kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Call_Back' }, 'fr', ' Rappeler ');
  assert.deepEqual(res, { language: 'fr', saved: 'Rappeler', readBack: true });
  assert.equal(calls.length, 3);
  assert.match(calls[0], /<s:readMetadata><s:type>CustomObjectTranslation<\/s:type><s:fullNames>Demo_Gadget__c-fr<\/s:fullNames>/);
  assert.match(calls[1], /<s:fullName>Demo_Gadget__c-fr<\/s:fullName><s:workflowTasks><s:description>Rappeler le client\.<\/s:description><s:name>Call_Back<\/s:name><s:subject>Rappeler<\/s:subject><\/s:workflowTasks>/);
  // No Comment translation: the subject alone.
  const calls2 = mockFetch([readReply(COT_FR), upsertOk, readReply(COT_FR)]);
  await saveWorkbenchTranslation(session, { kind: 'workflowTask', object: 'Demo_Gadget__c', name: 'Review_Gadget' }, 'fr', 'Vérifier');
  assert.match(calls2[1], /<s:workflowTasks><s:name>Review_Gadget<\/s:name><s:subject>Vérifier<\/s:subject><\/s:workflowTasks>/);
});

test('Import CSV: a workflow task subject is saved on its own (it reads its record first), never in a grouped upsert', async () => {
  assert.ok(READ_FIRST_KINDS.has('workflowTask'));
  const row = (n, kind, name) => ({ row: n, status: STATUS.NEW, translation: 'Rappeler', item: { translated: false }, target: { kind: SAVE_KIND.WORKBENCH, language: 'fr', target: { kind, object: 'Demo_Gadget__c', name } } });
  const soap = [];
  const single = [];
  const api = {
    read(type, names) {
      return this.soap('metadata', `<s:readMetadata><s:type>${type}</s:type>${names.map((n) => `<s:fullNames>${n}</s:fullNames>`).join('')}</s:readMetadata>`);
    },
    async soap(kind, body) {
      soap.push(body.slice(0, 18));
      if (body.startsWith('<s:upsertMetadata>')) return '<result><fullName>Demo_Gadget__c-fr</fullName><success>true</success></result>';
      // Before the write the field set is not translated; the read-back after it is.
      return readReply(soap.length === 1 ? COT_FR : COT_FR.replace('<label><!-- Gadget Card --></label>', '<label>Rappeler</label>'));
    },
    saveWorkbench: async (t) => (single.push(t.kind), { saved: 'Rappeler', readBack: true }),
    saveLabel: async () => ({}),
    forget() {},
  };
  const out = await saveImport([row(2, 'workflowTask', 'Call_Back'), row(3, 'fieldSet', 'Demo_Card')], api);
  assert.deepEqual(single, ['workflowTask']);
  assert.deepEqual(soap, ['<s:readMetadata><s', '<s:upsertMetadata>', '<s:readMetadata><s'], 'the field set alone is grouped');
  assert.deepEqual([out.get(2)?.ok, out.get(3)?.ok], [true, true]);
});
