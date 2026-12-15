// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// In-App Guidance prompts in the report (issue #9): master texts from REST (sfApi loadPrompts), translations from the
// Translations file ("prompts"), which names each text (PromptVersionLocalization does not). Shapes as the dev org gave
// them (Dec 2026): SFTL_Floating_Tip and SFTL_Docked_Help (single prompts), SFTL_Gadget_Tour (a walkthrough, 2 steps).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, parseTranslations, parsePromptTranslations, promptItems } from '../src/report.js';
import { saveTarget, SAVE_KIND } from '../src/reportSave.js';
import { scopeTargets } from '../src/reportApi.js';
import { itemScope } from '../src/accessScope.js';
import { workbenchEntry, readsFirst } from '../src/sfApi.js';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { planBatches } from '../src/reportImport.js';
import { buildGotoUrl } from '../src/locator.js';

const PROMPTS = [
  {
    Id: '0bsaj00000JGpbWAAT', DeveloperName: 'SFTL_Floating_Tip', MasterLabel: 'SFTL Floating Tip', NamespacePrefix: null,
    versions: [{ Id: '0btaj00000WDrgoAAD', Title: 'Gadget tip title', Header: null, Body: 'Check the gadget color before you ship.', ActionButtonLabel: 'Read gadget guide', DismissButtonLabel: 'Got it', StepNumber: null }],
  },
  {
    Id: '0bsaj00000JGpq1AAD', DeveloperName: 'SFTL_Gadget_Tour', MasterLabel: 'SFTL Gadget Tour', NamespacePrefix: null,
    versions: [
      { Id: '0btaj00000WDrtiAAD', Title: 'Tour step two title', Header: null, Body: '<p>Second tour <b>step</b> body text.</p>', ActionButtonLabel: null, DismissButtonLabel: 'Back', StepNumber: 2 },
      { Id: '0btaj00000WDrthAAD', Title: 'Tour step one title', Header: null, Body: 'First tour step body text.', ActionButtonLabel: null, DismissButtonLabel: 'Skip tour', StepNumber: 1 },
    ],
  },
  { Id: '0bsX', DeveloperName: 'Pkg_Tip', MasterLabel: 'Pkg Tip', NamespacePrefix: 'acme', versions: [{ Id: '0btX', Title: 'Pkg', StepNumber: null }] },
];

// German, untranslated: the entries hold only the version's name and step (dev org, Dec 2026).
const DE_NEW =
  '<fullName>de</fullName><prompts><name>SFTL_Floating_Tip</name><promptVersions><name>SFTL Floating Tip</name></promptVersions></prompts>' +
  '<prompts><name>SFTL_Gadget_Tour</name><promptVersions><name>SFTL Gadget Tour</name><stepNumber>2</stepNumber></promptVersions>' +
  '<promptVersions><name>SFTL Gadget Tour</name><stepNumber>1</stepNumber></promptVersions></prompts>';
// French, translated (the prompt's own label too: not a row, users do not see it).
const FR_DONE =
  '<fullName>fr</fullName><prompts><label>Astuce flottante SFTL</label><name>SFTL_Floating_Tip</name><promptVersions><actionButtonLabel>Lire le guide gadget</actionButtonLabel>' +
  '<body>Vérifiez la couleur du gadget avant expédition.</body><dismissButtonLabel>Compris</dismissButtonLabel><name>SFTL Floating Tip</name><title>Titre astuce gadget</title></promptVersions></prompts>' +
  '<prompts><name>SFTL_Gadget_Tour</name><promptVersions><body>Corps de la deuxième étape.</body><dismissButtonLabel>Retour</dismissButtonLabel><name>SFTL Gadget Tour</name>' +
  '<stepNumber>2</stepNumber><title>Titre étape deux</title></promptVersions><promptVersions><body>Corps de la première étape.</body><dismissButtonLabel>Passer la visite</dismissButtonLabel>' +
  '<name>SFTL Gadget Tour</name><stepNumber>1</stepNumber><title>Titre étape un</title></promptVersions></prompts>';

const rowsOf = (language, body, prompts = PROMPTS) => promptItems({ language, translation: parseTranslations(body), prompts });

test('parsePromptTranslations: each prompt, each version by step, each text', () => {
  const de = parsePromptTranslations(DE_NEW);
  assert.deepEqual(de.map((p) => [p.name, p.versions.map((v) => [v.name, v.step])]), [
    ['SFTL_Floating_Tip', [['SFTL Floating Tip', null]]],
    ['SFTL_Gadget_Tour', [['SFTL Gadget Tour', 2], ['SFTL Gadget Tour', 1]]],
  ]);
  assert.ok(de.every((p) => p.versions.every((v) => Object.values(v.texts).every((t) => t === null))));
  const fr = parseTranslations(FR_DONE).prompts;
  // The prompt's own <name> is its API name, not the version's <name>; the prompt's label is not a version text.
  assert.equal(fr[0].name, 'SFTL_Floating_Tip');
  assert.deepEqual(fr[0].versions[0].texts, { title: 'Titre astuce gadget', header: null, body: 'Vérifiez la couleur du gadget avant expédition.', actionButtonLabel: 'Lire le guide gadget', dismissButtonLabel: 'Compris' });
  assert.deepEqual(fr[1].versions.map((v) => [v.step, v.texts.title]), [[2, 'Titre étape deux'], [1, 'Titre étape un']]);
  assert.deepEqual(parsePromptTranslations(''), []);
});

test('report: one row per text with a master text, steps in order, package prompts left out', () => {
  const rows = rowsOf('de', DE_NEW);
  assert.deepEqual(rows.map((r) => [r.name, r.master, r.translated]), [
    ['SFTL_Floating_Tip: Title', 'Gadget tip title', false],
    ['SFTL_Floating_Tip: Body', 'Check the gadget color before you ship.', false],
    ['SFTL_Floating_Tip: Action button', 'Read gadget guide', false],
    ['SFTL_Floating_Tip: Dismiss button', 'Got it', false],
    ['SFTL_Gadget_Tour: Step 1 Title', 'Tour step one title', false],
    ['SFTL_Gadget_Tour: Step 1 Body', 'First tour step body text.', false],
    ['SFTL_Gadget_Tour: Step 1 Dismiss button', 'Skip tour', false],
    ['SFTL_Gadget_Tour: Step 2 Title', 'Tour step two title', false],
    // Rich text shows as plain text.
    ['SFTL_Gadget_Tour: Step 2 Body', 'Second tour step body text.', false],
    ['SFTL_Gadget_Tour: Step 2 Dismiss button', 'Back', false],
  ]);
  assert.ok(rows.every((r) => r.type === ITEM_TYPE.PROMPT && r.language === 'de' && r.object === null));
  assert.deepEqual([rows[0].objectLabel, rows[4].objectLabel], ['In-App Guidance: SFTL Floating Tip', 'Walkthrough: SFTL Gadget Tour']);
  assert.deepEqual(rows[7].prompt, { name: 'SFTL_Gadget_Tour', version: 'SFTL Gadget Tour', step: 2, tag: 'title' });
  assert.deepEqual(rows[0].prompt, { name: 'SFTL_Floating_Tip', version: 'SFTL Floating Tip', step: null, tag: 'title' });
});

test('report: translations from the file, each to its own text and step', () => {
  const rows = rowsOf('fr', FR_DONE);
  assert.ok(rows.every((r) => r.translated));
  assert.deepEqual(rows.map((r) => r.translation), ['Titre astuce gadget', 'Vérifiez la couleur du gadget avant expédition.', 'Lire le guide gadget', 'Compris', 'Titre étape un', 'Corps de la première étape.', 'Passer la visite', 'Titre étape deux', 'Corps de la deuxième étape.', 'Retour']);
});

test('report: a prompt or step the file does not list has no rows; no file, no rows', () => {
  const onlyTip = '<prompts><name>SFTL_Floating_Tip</name><promptVersions><name>SFTL Floating Tip</name></promptVersions></prompts>';
  assert.deepEqual([...new Set(rowsOf('de', onlyTip).map((r) => r.prompt.name))], ['SFTL_Floating_Tip']);
  const oneStep = '<prompts><name>SFTL_Gadget_Tour</name><promptVersions><name>SFTL Gadget Tour</name><stepNumber>1</stepNumber></promptVersions></prompts>';
  assert.deepEqual([...new Set(rowsOf('de', oneStep).map((r) => r.prompt.step))], [1]);
  assert.deepEqual(promptItems({ language: 'de', translation: null, prompts: PROMPTS }), []);
  assert.deepEqual(rowsOf('de', DE_NEW, []), []);
});

test('report: only the body is rich text; a title or button with "<" stays as it is', () => {
  const lt = [{ ...PROMPTS[0], versions: [{ ...PROMPTS[0].versions[0], Title: 'Score < 10 & up', DismissButtonLabel: 'OK <3' }] }];
  const fr = '<prompts><name>SFTL_Floating_Tip</name><promptVersions><dismissButtonLabel>OK &lt;3</dismissButtonLabel><name>SFTL Floating Tip</name><title>Score &lt; 10</title></promptVersions></prompts>';
  const rows = rowsOf('fr', fr, lt);
  assert.deepEqual(rows.filter((r) => r.prompt.tag !== 'body' && r.prompt.tag !== 'actionButtonLabel').map((r) => [r.master, r.translation, r.goto.rows[0]]), [
    ['Score < 10 & up', 'Score < 10', 'Score < 10 & up'],
    ['OK <3', 'OK <3', 'OK <3'],
  ]);
});

test('Go to translation: Prompt Version, the aspect, the row by its Id; the body matched as rich text', () => {
  const rows = rowsOf('de', DE_NEW);
  const g = (r) => [r.goto.page, r.goto.component, r.goto.componentLabel, r.goto.aspect, r.goto.rowId, r.goto.rowMatch || null];
  assert.deepEqual(g(rows[0]), ['workbench', 'PromptVersion', 'Prompt Version', 'title', '0btaj00000WDrgoAAD', null]);
  assert.deepEqual(g(rows[2]), ['workbench', 'PromptVersion', 'Prompt Version', 'actionbuttonlabel', '0btaj00000WDrgoAAD', null]);
  assert.deepEqual(g(rows[3]), ['workbench', 'PromptVersion', 'Prompt Version', 'dismissbuttonlabel', '0btaj00000WDrgoAAD', null]);
  assert.deepEqual(g(rows[8]), ['workbench', 'PromptVersion', 'Prompt Version', 'body', '0btaj00000WDrtiAAD', 'richText']);
  assert.deepEqual(rows[8].goto.rows, ['Second tour step body text.', '<p>Second tour <b>step</b> body text.</p>']);
  const built = buildGotoUrl(rows[8].goto, 'de', 'en_US');
  assert.deepEqual([built.autofill.page, built.autofill.lang, built.autofill.rowId], ['workbench', 'de', '0btaj00000WDrtiAAD']);
});

test('Save: each text saves to the Translations file of its language, with the field limits', () => {
  const rows = rowsOf('de', DE_NEW);
  const t = rows.map(saveTarget);
  assert.ok(t.every((x) => x.kind === SAVE_KIND.WORKBENCH && x.language === 'de'));
  assert.deepEqual(t.slice(0, 4).map((x) => [x.target, x.max]), [
    [{ kind: 'prompt', name: 'SFTL_Floating_Tip', tag: 'title', version: 'SFTL Floating Tip', step: null }, 36],
    [{ kind: 'prompt', name: 'SFTL_Floating_Tip', tag: 'body', version: 'SFTL Floating Tip', step: null }, 4000],
    [{ kind: 'prompt', name: 'SFTL_Floating_Tip', tag: 'actionButtonLabel', version: 'SFTL Floating Tip', step: null }, 25],
    [{ kind: 'prompt', name: 'SFTL_Floating_Tip', tag: 'dismissButtonLabel', version: 'SFTL Floating Tip', step: null }, 15],
  ]);
  assert.equal(t[7].target.step, 2);
  assert.equal(workbenchLimit({ kind: 'prompt', tag: 'header' }).max, 36);
  assert.equal(workbenchLimit({ kind: 'prompt', tag: 'imageLink' }), null);
  // Not saved alone by reading first: a partial save keeps the version's other texts (live, dev org).
  assert.equal(readsFirst(t[0].target), false);
  // Translated, a package prompt, or a row whose save target does not match it: Go to translation only.
  assert.equal(saveTarget(rowsOf('fr', FR_DONE)[0]), null);
  assert.equal(saveTarget({ ...rows[0], prompt: { ...rows[0].prompt, name: 'acme__Tip' }, name: 'acme__Tip: Title' }), null);
  assert.equal(saveTarget({ ...rows[0], name: 'Other: Title' }), null);
  assert.equal(saveTarget({ ...rows[0], goto: { ...rows[0].goto, componentLabel: 'Report' } }), null);
  assert.equal(saveTarget({ ...rows[0], prompt: { ...rows[0].prompt, step: 'x' } }), null);
  assert.equal(saveTarget({ ...rows[0], prompt: undefined }), null);
});

test('Save entries: the XML sent (as tested live) and the read-back of each text', () => {
  const x = (target, v) => workbenchEntry({ kind: 'prompt', name: 'SFTL_Gadget_Tour', version: 'SFTL Gadget Tour', step: 2, ...target }, 'de', v);
  const title = x({ tag: 'title' }, 'Tour Schritt zwei');
  assert.deepEqual([title.type, title.fullName], ['Translations', 'de']);
  // <title> goes after <name> and <stepNumber> (schema order); the others before <name>.
  assert.equal(title.xml, '<s:prompts><s:name>SFTL_Gadget_Tour</s:name><s:promptVersions><s:name>SFTL Gadget Tour</s:name><s:stepNumber>2</s:stepNumber><s:title>Tour Schritt zwei</s:title></s:promptVersions></s:prompts>');
  assert.equal(x({ tag: 'body' }, 'A & B').xml, '<s:prompts><s:name>SFTL_Gadget_Tour</s:name><s:promptVersions><s:body>A &amp; B</s:body><s:name>SFTL Gadget Tour</s:name><s:stepNumber>2</s:stepNumber></s:promptVersions></s:prompts>');
  const tip = workbenchEntry({ kind: 'prompt', name: 'SFTL_Floating_Tip', version: 'SFTL Floating Tip', step: null, tag: 'dismissButtonLabel' }, 'de', 'Verstanden');
  assert.equal(tip.xml, '<s:prompts><s:name>SFTL_Floating_Tip</s:name><s:promptVersions><s:dismissButtonLabel>Verstanden</s:dismissButtonLabel><s:name>SFTL Floating Tip</s:name></s:promptVersions></s:prompts>');
  // Read back as readMetadata gave it after the live saves: each text of its own step.
  const saved =
    '<records><fullName>de</fullName><prompts><name>SFTL_Floating_Tip</name><promptVersions><dismissButtonLabel>Verstanden</dismissButtonLabel><name>SFTL Floating Tip</name></promptVersions></prompts>' +
    '<prompts><name>SFTL_Gadget_Tour</name><promptVersions><body>Text des zweiten Schritts.</body><name>SFTL Gadget Tour</name><stepNumber>2</stepNumber><title>Tour Schritt zwei</title></promptVersions>' +
    '<promptVersions><name>SFTL Gadget Tour</name><stepNumber>1</stepNumber></promptVersions></prompts></records>';
  assert.equal(title.read(saved), 'Tour Schritt zwei');
  assert.equal(x({ tag: 'body' }, '').read(saved), 'Text des zweiten Schritts.');
  assert.equal(x({ tag: 'title', step: 1 }, '').read(saved), null);
  assert.equal(tip.read(saved), 'Verstanden');
  // Not in the record: undefined (Salesforce did not keep it).
  assert.equal(x({ tag: 'title', step: 3 }, '').read(saved), undefined);
  assert.equal(x({ tag: 'title', name: 'Gone_Tour' }, '').read(saved), undefined);
  assert.throws(() => x({ tag: 'imageLink' }, 'x'), /cannot be saved/);
  assert.throws(() => x({ tag: 'title', version: '' }, 'x'), /Unexpected version/);
  assert.throws(() => x({ tag: 'title', step: 0 }, 'x'), /Unexpected step/);
  assert.throws(() => x({ tag: 'title', name: 'Bad Name' }, 'x'), /Unexpected name/);
});

test('Import CSV: texts of one prompt go in separate calls, other prompts share one', () => {
  const rows = rowsOf('de', DE_NEW);
  const saves = [0, 1, 4].map((n, i) => ({ id: i, target: saveTarget(rows[n]).target, language: 'de', value: `v${i}` }));
  const calls = planBatches(saves);
  assert.deepEqual(calls.map((c) => c.records.map((r) => r.entries.map((e) => e.id))), [[[0, 2]], [[1]]]);
});

test('"Only what users can see": the prompt\'s own settings decide, so the row is kept and names no object', () => {
  const [row] = rowsOf('de', DE_NEW);
  assert.deepEqual(scopeTargets([row]), { objects: [], tabs: [], layouts: [], layoutContents: [] });
  const s = itemScope(row, { objects: new Map() }, { objects: new Set() });
  assert.equal(s.keep, true);
  assert.match(s.why, /In-App Guidance/);
});
