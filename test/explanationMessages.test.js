// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Decision Explainer message templates (issue #25). Field shapes as read in a Health Cloud org (Dec 2026), with
// made-up names and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, explanationMatch, needsOrgWideSearch, SOURCE } from '../src/locator.js';
import { groupExplanationTemplates, loadExplanationTemplates } from '../src/sfApi.js';
import { ITEM_TYPE, ITEM_TYPES, summarize, explanationItems } from '../src/report.js';
import { itemScope } from '../src/accessScope.js';
import { hiddenOrg } from './helpers/hiddenOrg.js';

const tpl = (Id, DeveloperName, Message, translations = [], extra = {}) => ({
  Id, DeveloperName, MasterLabel: DeveloperName.replace(/_/g, ' '), Message, ResultType: 'Failed', ExpressionSetStepType: 'Condition',
  EmtUsageType: 'Bre', IsDefault: false, NamespacePrefix: null, translations, ...extra,
});
const templates = [
  tpl('8U8000000000001AAA', 'Example_Age', 'The applicant is {Age} years old, below the minimum age of {MinimumAge}.', [
    { Language: 'fr', Value: "Le demandeur a {Age} ans, en dessous de l'âge minimum de {MinimumAge}." },
  ]),
  tpl('8U8000000000002AAA', 'Example_Income', 'Income check passed.', [{ Language: 'fr', Value: 'Vérification du revenu réussie.' }], { ResultType: 'Passed', IsDefault: true }),
  tpl('8U8000000000003AAA', 'Example_Tier', 'No discount tier matched for this account.', [], { ResultType: 'NoResult', ExpressionSetStepType: 'DecisionTableLookup' }),
  tpl('8U8000000000004AAA', 'Example_Reason', '{Reason}.'),
];
const org = (extra = {}) => ({
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [],
  tabs: [],
  apps: [],
  validationRules: [],
  customLabels: [{ Id: '101000000000001', Name: 'Example_Income', MasterLabel: 'Example_Income', NamespacePrefix: null, Value: 'Income check passed.', Language: 'en_US' }],
  explanationTemplates: templates,
  ...extra,
});
const SETUP_URL = 'https://example.my.salesforce-setup.com/lightning/setup/ExplainabilityMsgTemplate/home';
const run = (text, extra = {}, pageUrls = ['https://example.lightning.force.com/lightning/r/Account/001000000000001AAA/view']) =>
  locate({ text, hints: { tags: ['span', 'div'] }, org: org(extra), pageUrls }).results;
const cards = (rs) => rs.filter((r) => r.key.startsWith('emt:'));

test('#25: explanationMatch: as typed, tokens filled in, and a message too short outside its tokens', () => {
  const age = templates[0].Message;
  assert.equal(explanationMatch(age, age), 'typed');
  assert.equal(explanationMatch(age, 'The applicant is 16 years old, below the minimum age of 18.'), 'filled');
  assert.equal(explanationMatch(age, '  The applicant is  sixteen years old, below the minimum age of 18.'), 'filled');
  // Words outside the tokens must all be there, in order.
  assert.equal(explanationMatch(age, 'The applicant is 16 years old.'), null);
  assert.equal(explanationMatch(age, 'Note: The applicant is 16 years old, below the minimum age of 18.'), null);
  // A token holds some text: an empty one is not the message.
  assert.equal(explanationMatch(age, 'The applicant is  years old, below the minimum age of 18.'), null);
  // {!Name} is matched as a token too; characters a regex reads are plain text.
  assert.equal(explanationMatch('Score (max {!Max}) is {Score}?', 'Score (max 10) is 7?'), 'filled');
  assert.equal(explanationMatch('Score (max {!Max}) is {Score}?', 'Score max 10 is 7?'), null);
  // "{Reason}." has fewer than 8 letters outside its token: matched only as typed.
  assert.equal(explanationMatch('{Reason}.', 'Anything at all.'), null);
  assert.equal(explanationMatch('{Reason}.', '{Reason}.'), 'typed');
  assert.equal(explanationMatch('Income check passed.', 'Income check passed.'), 'typed');
  // A message ending in a token in parentheses: "(18)" is no record count here.
  assert.equal(explanationMatch('The applicant is below the minimum age ({MinimumAge})', 'The applicant is below the minimum age (18)'), 'filled');
  assert.equal(explanationMatch('Accounts checked (2)', 'Accounts checked (2)'), 'typed');
  assert.equal(explanationMatch('', 'x'), null);
  assert.equal(explanationMatch(null, 'x'), null);
});

test('#25: a filled-in explanation finds its template: Translation Workbench row is the message with its tokens', () => {
  const rs = run('The applicant is 16 years old, below the minimum age of 18.');
  const [c] = cards(rs);
  assert.equal(cards(rs).length, 1);
  assert.equal(c.confidence, 'confirmed');
  assert.equal(c.source, SOURCE.WORKBENCH);
  assert.equal(c.title, 'Explanation message: Example Age');
  assert.equal(c.subtitle, 'A Decision Explainer message template for a condition step, result failed');
  assert.equal(c.goto.component, 'ExplainabilityMsgTemplate');
  assert.equal(c.goto.componentLabel, 'Explainability Message Template');
  assert.deepEqual(c.goto.rows, [templates[0].Message]);
  assert.ok(c.steps.includes('Setup Component: Explainability Message Template'));
  assert.ok(c.notes.includes('The page shows {Age}, {MinimumAge} filled in. The row shows the message with its tokens.'));
  assert.ok(c.notes.includes('Keep {Age}, {MinimumAge} as typed in each translation: they are filled in when the message shows.'));
  assert.ok(c.notes.includes('Translated into: French.'));
  assert.ok(c.notes.includes('Setup → Explainability Message Template → Example Age changes the message itself.'));
  assert.equal(c.copy, templates[0].Message);
  // Not a template's message: no card.
  assert.equal(cards(run('The applicant is 16 years old.')).length, 0);
  // A message too short outside its token is not matched by its words.
  assert.equal(cards(run('Anything at all.')).length, 0);
});

test('#25: a French explanation finds the template by its translation', () => {
  const fr = { userLanguage: 'fr', defaultLanguage: 'en_US' };
  const [c] = cards(run("Le demandeur a 16 ans, en dessous de l'âge minimum de 18.", fr));
  assert.equal(c.key, 'emt:8U8000000000001AAA');
  assert.equal(c.notes[0], "The text is this row's French translation.");
  assert.ok(c.steps.some((s) => /French/.test(s)));
  const [inc] = cards(run('Vérification du revenu réussie.', fr));
  assert.equal(inc.key, 'emt:8U8000000000002AAA');
  assert.ok(inc.notes.includes('This is the default message for its step type and result.'));
  assert.ok(!inc.notes.some((n) => /Keep/.test(n)));
});

test('#126: a match through another language is a similar text, not Confirmed', () => {
  const french = 'Vérification du revenu réussie.';
  assert.deepEqual(cards(run(french)).map((c) => c.confidence), ['partial']);
  assert.deepEqual(cards(run("Le demandeur a 16 ans, en dessous de l'âge minimum de 18.")).map((c) => c.confidence), ['partial']);
  // It neither demotes a custom label with the same words nor takes Confirmed from the user's own match.
  const label = { Id: '101000000000002', Name: 'Revenu', MasterLabel: 'Revenu', NamespacePrefix: null, Value: french, Language: 'en_US' };
  assert.notEqual(run(french, { customLabels: [label] }).find((r) => r.source === SOURCE.CUSTOM_LABEL).confidence, 'partial');
  // (The similar text is then dropped, as every partial match beside a confirmed one is.)
  const own = tpl('8U8000000000007AAA', 'Example_Typed_French', french);
  assert.deepEqual(cards(run(french, { explanationTemplates: [...templates, own] })).map((c) => [c.key, c.confidence]), [['emt:8U8000000000007AAA', 'confirmed']]);
  // The same words in two languages: the user's own counts.
  const both = tpl('8U8000000000008AAA', 'Example_Both', 'Payment check passed.', [{ Language: 'es', Value: 'Pago verificado.' }, { Language: 'es_MX', Value: 'Pago verificado.' }]);
  const [c] = cards(run('Pago verificado.', { userLanguage: 'es_MX', explanationTemplates: [both] }));
  assert.equal(c.confidence, 'confirmed');
  assert.equal(c.notes[0], "The text is this row's Mexican Spanish translation.");
});

test('#25: a custom label with the same words is demoted; no templates read: no card', () => {
  const rs = run('Income check passed.');
  assert.equal(cards(rs)[0].confidence, 'confirmed');
  // The label with the same words is no longer a confirmed card (partial, and dropped beside a confirmed one).
  assert.ok(!rs.some((r) => r.source === SOURCE.CUSTOM_LABEL && r.confidence !== 'partial'));
  assert.notEqual(run('Income check passed.', { explanationTemplates: null }).find((r) => r.source === SOURCE.CUSTOM_LABEL).confidence, 'partial');
  assert.equal(cards(run('Income check passed.', { explanationTemplates: null })).length, 0);
  assert.equal(cards(run('Income check passed.', { explanationTemplates: [] })).length, 0);
});

test('#25: on Setup → Explainability Message Template the message as typed is the template, not Salesforce text', () => {
  const rs = run(templates[2].Message, {}, [SETUP_URL]);
  const [c] = cards(rs);
  assert.equal(c.confidence, 'confirmed');
  assert.equal(c.subtitle, 'A Decision Explainer message template for a decision table lookup step, result no result');
  assert.ok(c.notes.includes('No translations yet.'));
  assert.ok(!rs.some((r) => r.key.startsWith('sfdctext') || r.key === 'setup'), JSON.stringify(rs.map((r) => r.key)));
  // The short message is matched as typed there.
  assert.equal(cards(run('{Reason}.', {}, [SETUP_URL]))[0].key, 'emt:8U8000000000004AAA');
  // Other text on that Setup page is still Salesforce's.
  const heading = run('Explainability Message Templates', {}, [SETUP_URL]);
  assert.equal(cards(heading).length, 0);
  assert.ok(heading.length > 0);
});

test('#25: two templates with the same text: both cards, neither confirmed; a typed match beats a filled one', () => {
  const twin = tpl('8U8000000000005AAA', 'Example_Income_Copy', 'Income check passed.');
  let cs = cards(run('Income check passed.', { explanationTemplates: [...templates, twin] }));
  assert.deepEqual(cs.map((c) => c.confidence), ['exact', 'exact']);
  const filled = tpl('8U8000000000006AAA', 'Example_Any_Check', '{Check} check passed.');
  cs = cards(run('Income check passed.', { explanationTemplates: [...templates, filled] }));
  assert.deepEqual(cs.map((c) => [c.key, c.confidence]), [['emt:8U8000000000002AAA', 'confirmed'], ['emt:8U8000000000006AAA', 'exact']]);
});

// The lookup itself reading them only then: lookup.background.test.js.
test('#25: only a lookup with nothing confirmed searches org-wide, where the templates are read', () => {
  assert.equal(needsOrgWideSearch({ results: [], areas: [] }, 'The applicant is 16 years old'), true);
  assert.equal(needsOrgWideSearch({ results: [{ confidence: 'confirmed' }], areas: [] }, 'x'), false);
});

test('#25: groupExplanationTemplates and loadExplanationTemplates; an org without the feature has none', async () => {
  const g = groupExplanationTemplates([{ Id: 'T1', Message: 'M' }], [{ ParentId: 'T1', Language: 'fr', Value: 'Mf' }, { ParentId: 'T9', Language: 'fr', Value: 'X' }]);
  assert.deepEqual(g, [{ Id: 'T1', Message: 'M', translations: [{ Language: 'fr', Value: 'Mf' }] }]);
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const records = url.includes('FROM ExplainabilityMsgTemplateLocalization') ? [{ ParentId: 'T1', Language: 'fr', Value: 'Mf' }] : [{ Id: 'T1', DeveloperName: 'A', Message: 'M' }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadExplanationTemplates({ host: 'emt.my.salesforce.com', sid: 's' });
  assert.equal(loaded[0].translations[0].Value, 'Mf');
  assert.equal(urls.length, 2);
  // Cached per org: a second lookup reads nothing.
  await loadExplanationTemplates({ host: 'emt.my.salesforce.com', sid: 's' });
  assert.equal(urls.length, 2);
  // No templates: the translations are not read.
  urls.length = 0;
  globalThis.fetch = async (u) => (urls.push(u), { ok: true, json: async () => ({ done: true, records: [] }) });
  assert.deepEqual(await loadExplanationTemplates({ host: 'emt-empty.my.salesforce.com', sid: 's' }), []);
  assert.equal(urls.length, 1);
  globalThis.fetch = hiddenOrg('INVALID_TYPE: Cannot use: ExplainabilityMsgTemplate in this organization');
  assert.deepEqual(await loadExplanationTemplates({ host: 'emt-none.my.salesforce.com', sid: 's' }), []);
  // Templates read, translations refused: an error, not every message untranslated.
  globalThis.fetch = async (u) => decodeURIComponent(u).includes('Localization')
    ? { ok: false, status: 400, text: async () => '[{"message":"sObject type \'ExplainabilityMsgTemplateLocalization\' is not supported.","errorCode":"INVALID_TYPE"}]' }
    : { ok: true, json: async () => ({ done: true, records: [{ Id: 'T1', Message: 'M' }] }) };
  await assert.rejects(loadExplanationTemplates({ host: 'emt-nolocal.my.salesforce.com', sid: 's' }));
});

test('#25: the report lists each template message per language; package templates are left out', () => {
  const rows = [...templates, tpl('8U8000000000009AAA', 'Pkg_Template', 'Package message here.', [], { NamespacePrefix: 'acme' })];
  const fr = explanationItems(rows, 'fr');
  assert.deepEqual(fr.map((i) => i.name).sort(), ['Example_Age', 'Example_Income', 'Example_Reason', 'Example_Tier']);
  const age = fr.find((i) => i.name === 'Example_Age');
  assert.deepEqual(
    { type: age.type, master: age.master, translated: age.translated, translation: age.translation, objectLabel: age.objectLabel, object: age.object },
    { type: ITEM_TYPE.EXPLANATION, master: templates[0].Message, translated: true, translation: templates[0].translations[0].Value, objectLabel: 'Decision Explainer', object: null }
  );
  assert.equal(age.goto.component, 'ExplainabilityMsgTemplate');
  assert.deepEqual(age.goto.rows, [templates[0].Message]);
  const de = explanationItems(rows, 'de');
  assert.ok(de.every((i) => !i.translated));
  const s = summarize([{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }], [...fr, ...de]);
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.EXPLANATION));
  assert.equal(s.languages[0].byType[ITEM_TYPE.EXPLANATION], 2);
  assert.equal(s.languages[1].byType[ITEM_TYPE.EXPLANATION], 4);
  // Access does not decide a template row: it is kept, with the reason.
  const scope = itemScope(age, {}, {});
  assert.deepEqual([scope.keep, scope.scoped], [true, false]);
});
