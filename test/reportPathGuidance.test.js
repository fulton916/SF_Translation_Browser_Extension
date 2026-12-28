// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Path guidance rows of the missing-translations report (issue #146). Rows and metadata are shaped as a Developer
// Edition org returns them (Dec 2026), with made-up texts and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, NO_SAVE, parsePathStages, pathGuidanceItems } from '../src/report.js';
import { loadMissingTranslations } from '../src/reportApi.js';
import { saveTarget } from '../src/reportSave.js';
import { itemScope } from '../src/accessScope.js';
import { buildGotoUrl } from '../src/locator.js';

const CALL = '<ul><li>Call the customer &amp; say hello.</li><li>Agree on the <b>next step</b>.</li></ul>';
const BUDGET = '<p>Check the budget.</p>';
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const step = (stage, info) => `<pathAssistantSteps>${info ? `<info>${escape(info)}</info>` : '<fieldNames>Amount</fieldNames>'}<picklistValueName>${stage}</picklistValueName></pathAssistantSteps>`;
const pathXml = (name) =>
  `<records xsi:type="PathAssistant"><fullName>${name}</fullName><active>true</active>${step('Closed Won')}${step('Proposal/Price Quote', BUDGET)}${step('Prospecting', CALL)}${step('Qualification', BUDGET)}</records>`;

const ID = { call: '1CF000000000001AAA', budget: '1CF000000000002AAA', budget2: '1CF000000000003AAA', off: '1CF000000000004AAA', pkg: '1CF000000000005AAA', blank: '1CF000000000006AAA', alone: '1CF000000000007AAA', german: '1CF000000000008AAA' };
const info = (Id, Info, Language = 'en_US') => ({ Id, DeveloperName: `X1_01J000000000001AAA_null_Opportunity_StageName`, Language, Info });
const steps = [info(ID.call, CALL), info(ID.budget, BUDGET), info(ID.budget2, BUDGET), info(ID.off, '<p>Off</p>'), info(ID.pkg, '<p>Package</p>'), info(ID.blank, '<p><br></p>'), info(ID.alone, '<p>No path</p>'), info(ID.german, '<p>Anrufen</p>', 'de')];
const path = (Id, DeveloperName, more = {}) => ({ Id, DeveloperName, NamespacePrefix: null, MasterLabel: DeveloperName, SobjectType: 'Opportunity', SobjectProcessField: 'StageName', RecordTypeId: null, IsActive: true, ...more });
const paths = [path('1CP1', 'Demo_Path'), path('1CP2', 'Demo_Off', { IsActive: false }), path('1CP3', 'Pkg_Path', { NamespacePrefix: 'acme' })];
const link = (PathAssistantId, ItemId) => ({ PathAssistantId, ItemId });
const links = [link('1CP1', ID.call), link('1CP1', ID.budget), link('1CP1', ID.budget2), link('1CP1', ID.blank), link('1CP1', ID.german), link('1CP2', ID.off), link('1CP3', ID.pkg)];
const stages = new Map([['Demo_Path', parsePathStages(pathXml('Demo_Path'))]]);
const french = [{ ParentId: ID.budget, Language: 'fr', Value: '<p>Vérifier le budget.</p>' }, { ParentId: ID.call, Language: 'de', Value: '<p>Anrufen.</p>' }, { ParentId: ID.budget2, Language: 'fr', Value: '<p><br></p>' }];
const items = (language, more = {}) => pathGuidanceItems({ language, steps, paths, links, stages, translations: french, objectLabels: new Map([['Opportunity', 'Opportunity']]), ...more });

test('parsePathStages: the steps with guidance, as HTML', () => {
  assert.deepEqual(stages.get('Demo_Path'), [{ stage: 'Proposal/Price Quote', info: BUDGET }, { stage: 'Prospecting', info: CALL }, { stage: 'Qualification', info: BUDGET }]);
  assert.deepEqual(parsePathStages(undefined), []);
});

test('path guidance items: one row per step with text, missing without a translation in that language', () => {
  const rows = items('fr').filter((r) => !r.name.includes(ID.german));
  const both = 'Proposal/Price Quote or Qualification';
  assert.deepEqual(
    rows.map((r) => [r.type, r.object, r.objectLabel, r.name, r.master, r.translated, r.translation]),
    [
      [ITEM_TYPE.PATH_GUIDANCE, 'Opportunity', 'Opportunity', 'Demo_Path: Prospecting', 'Call the customer & say hello. Agree on the next step.', false, null],
      [ITEM_TYPE.PATH_GUIDANCE, 'Opportunity', 'Opportunity', `Demo_Path: ${both} (${ID.budget})`, 'Check the budget.', true, 'Vérifier le budget.'],
      [ITEM_TYPE.PATH_GUIDANCE, 'Opportunity', 'Opportunity', `Demo_Path: ${both} (${ID.budget2})`, 'Check the budget.', false, null],
    ],
    'inactive, package and empty guidance, and a step of no path, have no row; a blank translation is missing'
  );
  assert.equal(items('de').find((r) => r.name === 'Demo_Path: Prospecting').translation, 'Anrufen.');
  assert.ok(!items('de').some((r) => r.master === 'Anrufen'), 'German guidance is the master text in German');
  assert.ok(items('fr').some((r) => r.master === 'Anrufen' && !r.translated));
});

test('path guidance: stage names not read → rows named by the step Id; line ends do not matter', () => {
  assert.equal(items('fr', { stages: new Map() })[0].name, `Demo_Path: step (${ID.call})`);
  const [row] = items('fr', { steps: [info(ID.call, '<p>One</p>\r\n<p>Two</p>')], stages: new Map([['Demo_Path', [{ stage: 'Prospecting', info: '<p>One</p>\n<p>Two</p>' }]]]) });
  assert.equal(row.name, 'Demo_Path: Prospecting');
});

test('path guidance: Go to translation opens Path Step Rich Text on the step; no Save, with the reason', () => {
  const [row] = items('fr');
  const { path: url, autofill } = buildGotoUrl(row.goto, 'fr', 'en_US');
  assert.equal(url, '/lightning/setup/LabelWorkbenchTranslate/home');
  assert.deepEqual([autofill.page, autofill.component, autofill.lang, autofill.rowId, autofill.rowMatch, autofill.rowLabel], ['workbench', 'PathAssistantStepInfo', 'fr', ID.call, 'richText', 'Call the customer & say hello.']);
  assert.equal(autofill.rows[0], CALL);
  assert.equal(saveTarget(row), null);
  assert.equal(row.noSave, NO_SAVE.pathGuidance);
});

test('path guidance: "Only what users can see" needs Read on the object', () => {
  const [row] = items('fr');
  const scope = { objects: new Set(['Opportunity']) };
  const seen = (read) => itemScope(row, { objects: new Map([['Opportunity', { read }]]) }, scope);
  assert.deepEqual([seen(true).keep, seen(false).keep, seen(true).scoped], [true, false, true]);
  assert.equal(itemScope(row, { objects: null }, scope).scoped, false);
});

// ---------- the whole report ----------

const fail = (message, errorCode = 'X') => ({ ok: false, status: 400, text: async () => JSON.stringify([{ message, errorCode }]) });
let n = 0;
async function run({ failOn = null, failSoap = false, namespace = null, orgPaths = paths } = {}) {
  const urls = [];
  const asked = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      if (/<s:describeMetadata>/.test(init.body)) return { ok: true, text: async () => '<result><metadataObjects><xmlName>CustomLabels</xmlName></metadataObjects></result>' };
      if (!/<s:type>PathAssistant</.test(init.body)) return { ok: true, text: async () => '<result></result>' };
      if (failSoap) return { ok: false, status: 500, text: async () => '<faultcode>sf:X</faultcode><faultstring>no access</faultstring>' };
      const names = [...init.body.matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      asked.push(...names);
      return { ok: true, text: async () => `<result>${names.map(pathXml).join('')}</result>` };
    }
    urls.push(url);
    if (failOn?.test(url)) return fail('no access');
    const rows = (records) => ({ ok: true, json: async () => ({ records, done: true }) });
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [{ name: 'Opportunity', label: 'Deal' }] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    if (/NamespacePrefix FROM Organization/.test(url)) return rows([{ NamespacePrefix: namespace }]);
    if (/FROM Organization/.test(url)) return rows([{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }]);
    if (/FROM Translation$/.test(url)) return rows([{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }]);
    if (/FROM PathAssistantStepInfo/.test(url)) return rows(steps);
    if (/FROM PathAssistantStepItem/.test(url)) return rows(links);
    if (/FROM PathAssistant$/.test(url)) return rows(orgPaths);
    if (/FROM LocalizedValue/.test(url)) return rows(french);
    return rows([]);
  };
  const out = await loadMissingTranslations({ host: `paths${++n}.my.salesforce.com`, sid: 's' });
  return { ...out, urls, asked, rows: out.items.filter((i) => i.type === ITEM_TYPE.PATH_GUIDANCE) };
}

test('the report lists path guidance: one LocalizedValue read for all languages, only the steps of own active paths', async () => {
  const out = await run();
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.asked, ['Demo_Path']);
  const reads = out.urls.filter((u) => /FROM LocalizedValue/.test(u));
  assert.equal(reads.length, 1);
  assert.match(reads[0], /Language IN \('(fr','de|de','fr)'\)/);
  assert.ok(!reads[0].includes(ID.off) && !reads[0].includes(ID.pkg));
  const missing = out.missing.find((i) => i.language === 'fr' && i.name === 'Demo_Path: Prospecting');
  assert.equal(missing.objectLabel, 'Deal');
  assert.ok(buildGotoUrl(missing.goto, 'fr', 'en_US').autofill);
  assert.equal(out.languages.find((l) => l.code === 'fr').byType[ITEM_TYPE.PATH_GUIDANCE], 3);
});

test('the report: an org without an active path of its own reads nothing more', async () => {
  const out = await run({ orgPaths: paths.slice(1) });
  assert.deepEqual([out.rows, out.warnings], [[], []]);
  assert.ok(!out.urls.some((u) => /PathAssistantStepItem|LocalizedValue/.test(u)));
});

test('the report: a path read that fails is one warning; without stage names the rows stay', async () => {
  for (const failOn of [/FROM PathAssistant(StepInfo)?$/, /FROM PathAssistantStepItem/, /FROM LocalizedValue/]) {
    const out = await run({ failOn });
    assert.deepEqual(out.warnings, ['Path guidance not checked: no access'], String(failOn));
    assert.deepEqual(out.rows, []);
  }
  // No active path of its own: nothing was left unchecked.
  assert.deepEqual((await run({ failOn: /FROM PathAssistantStepInfo/, orgPaths: paths.slice(1) })).warnings, []);
  const out = await run({ failSoap: true });
  assert.deepEqual(out.warnings, ['Stage names of path guidance not checked: no access']);
  assert.ok(out.rows.some((i) => i.name === `Demo_Path: step (${ID.call})`));
});

test("the report: a path with the org's own namespace is its own (issue #116)", async () => {
  const out = await run({ namespace: 'acme' });
  assert.deepEqual(out.asked.sort(), ['acme__Pkg_Path', 'Demo_Path'].sort());
  assert.ok(out.rows.some((i) => i.master === 'Package' && i.name.startsWith('acme__Pkg_Path: ')));
});
