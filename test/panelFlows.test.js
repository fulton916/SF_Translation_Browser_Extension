// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The side panel's flow cards (issue #88): each kind of flow text is named as the Missing translations report names
// it, with the same Go to translation target, in the org default language and in another one. The XML has the
// shapes the dev org returned (Dec 2026), with made-up names.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/noNamespace.js';
import { locate } from '../src/locator.js';
import { parseFlow, loadFlowTranslations, withFlowTranslations, clearOrgIndexMemory } from '../src/orgIndex.js';
import { flowItems, flowTexts, flowVersionFromMetadata, parseFlowTranslations, parseFlowVersion } from '../src/reportFlows.js';
import { rowFor } from '../src/pageCheck.js';
import { workbenchTarget, saveWorkbenchEdit, flowVersionProblem } from '../src/workbenchEdit.js';
import { workbenchSaveTarget } from '../src/reportSave.js';

// readMetadata Flow "Demo_Check-1": the active version.
const CHECK_V1 = `<fullName>Demo_Check-1</fullName>
<choices><name>Pick_Blue</name><choiceText>Deep Blue</choiceText><dataType>String</dataType></choices>
<choices><name>Pick_Other</name><choiceText>Another Color</choiceText><dataType>String</dataType>
  <userInput><isRequired>false</isRequired><promptText>Which color?</promptText>
    <validationRule><errorMessage>Name a color with letters only.</errorMessage><formulaExpression>TRUE</formulaExpression></validationRule></userInput></choices>
<choices><name>Pick_Red</name><choiceText>Bright Red</choiceText><dataType>String</dataType></choices>
<label>Demo Check</label>
<processType>Flow</processType>
<screens><name>Done_Screen</name><label>All Done</label><allowPause>true</allowPause>
  <backButtonLabel>Change Color</backButtonLabel>
  <fields><name>Done_Text</name><fieldText>&lt;p&gt;Thanks for checking.&lt;/p&gt;</fieldText><fieldType>DisplayText</fieldType></fields>
  <nextOrFinishButtonLabel>Finish Check</nextOrFinishButtonLabel>
  <pauseButtonLabel>Save for Later</pauseButtonLabel>
  <pausedText>&lt;p&gt;Your check is saved.&lt;/p&gt;</pausedText></screens>
<screens><name>Pick_Screen</name><label>Pick a Color</label>
  <fields><name>Color_Pick</name><choiceReferences>Pick_Red</choiceReferences><fieldText>Widget Color</fieldText><fieldType>RadioButtons</fieldType>
    <helpText>&lt;p&gt;Pick one color.&lt;/p&gt;</helpText></fields>
  <fields><name>Serial_Number</name><fieldText>Serial Number</fieldText><fieldType>InputField</fieldType>
    <validationRule><errorMessage>&lt;p&gt;Serial numbers are longer than 3 characters.&lt;/p&gt;</errorMessage><formulaExpression>LEN({!Serial_Number}) &gt; 3</formulaExpression></validationRule></fields>
  <helpText>&lt;p&gt;Choose the color you like best.&lt;/p&gt;</helpText>
  <nextOrFinishButtonLabel>Continue Check</nextOrFinishButtonLabel></screens>
<stages><name>Review_Stage</name><isActive>true</isActive><label>Widget Review Stage</label><stageOrder>1</stageOrder></stages>
<status>Active</status>`;

// Translations "fr": every element listed; translated: the field label, a choice, the input label, the next button
// label, the back button label and the stage.
const FR = `<fullName>fr</fullName><flowDefinitions><flows>
  <choices><name>Pick_Blue</name></choices>
  <choices><name>Pick_Other</name><userInput><promptText>Quelle couleur ?</promptText><validationRule/></userInput></choices>
  <choices><choiceText>Rouge vif</choiceText><name>Pick_Red</name></choices>
  <screens><backButtonLabel>Changer la couleur</backButtonLabel><fields><name>Done_Text</name></fields><name>Done_Screen</name></screens>
  <screens><fields><fieldText>Couleur du widget</fieldText><name>Color_Pick</name></fields><fields><name>Serial_Number</name><validationRule/></fields>
    <name>Pick_Screen</name><nextOrFinishButtonLabel>Continuer la vérification</nextOrFinishButtonLabel></screens>
  <stages><label>Étape de revue</label><name>Review_Stage</name></stages>
</flows><fullName>Demo_Check</fullName></flowDefinitions>`;

const extra = { id: '300000000000001AAA', processType: 'Flow', active: true, newest: true };
const FLOW = parseFlow('Demo_Check', CHECK_V1, 'Demo Check', 1, extra);
const FR_MAP = parseFlowTranslations(FR);
// The report's rows of this flow in French: the same names and Go to translation targets the panel must give.
const REPORT = flowItems({ language: 'fr', flow: { name: 'Demo_Check', label: 'Demo Check', id: extra.id, version: 1, processType: 'Flow' }, master: parseFlowVersion(CHECK_V1), translation: FR_MAP.get('Demo_Check') });
const reportRow = (name) => REPORT.find((i) => i.name === name);

const account = { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, quickActions: [], recordTypeInfos: [], fields: [] };
const baseOrg = { userLanguage: 'en_US', defaultLanguage: 'en_US', customLabels: [], labelTranslations: [], objects: [] };
// A flow run on its own page (/flow/Demo_Check): no Lightning page, so the org-wide flows give the card.
const flowHints = { tags: ['span', 'label', 'flowruntime-screen-field', 'flowruntime-flow'] };
const navHints = { tags: ['button', 'lightning-button', 'flowruntime-navigation-bar', 'flowruntime-flow'] };
const orgWith = (flows, lang = 'en_US') => ({ ...baseOrg, userLanguage: lang, orgIndex: { at: Date.now(), warnings: [], layouts: [], buttons: [], flows } });
const lookup = (text, { lang = 'en_US', hints = flowHints, flows = [lang === 'en_US' ? FLOW : withFlowTranslations(FLOW, lang, FR_MAP)], pageComponent = null } = {}) =>
  locate({ text, hints, org: orgWith(flows, lang), describes: [account], pageUrls: ['https://x.lightning.force.com/flow/Demo_Check'], pageComponent });
const flowCard = (out) => out.results.find((r) => r.key.startsWith('flow:'));

// Each kind of flow text: what the page shows → the report's row name, and the Workbench Flow Component and Aspect.
const KINDS = [
  ['Demo Check', 'Demo_Check: Version Label', 'Version Name', undefined],
  ['Choose the color you like best.', 'Demo_Check.Pick_Screen: Help Text', 'Screen Info', 'Help Text'],
  ['Your check is saved.', 'Demo_Check.Done_Screen: Paused Message', 'Screen Info', 'Paused Message'],
  ['Continue Check', 'Demo_Check.Pick_Screen: Next or Finish Button Label', 'Screen Info', 'Next or Finish Button Label'],
  ['Change Color', 'Demo_Check.Done_Screen: Back Button Label', 'Screen Info', 'Back Button Label'],
  ['Save for Later', 'Demo_Check.Done_Screen: Pause Button Label', 'Screen Info', 'Pause Button Label'],
  ['Widget Color', 'Demo_Check.Pick_Screen.Color_Pick: Field Label', 'Screen Component', 'Field Label'],
  ['Thanks for checking.', 'Demo_Check.Done_Screen.Done_Text: Display Text', 'Screen Component', 'Description'],
  ['Pick one color.', 'Demo_Check.Pick_Screen.Color_Pick: Help Text', 'Screen Component', 'Help Text'],
  ['Serial numbers are longer than 3 characters.', 'Demo_Check.Pick_Screen.Serial_Number: Error Message', 'Screen Component', 'Error Message'],
  ['Bright Red', 'Demo_Check.Pick_Red: Choice Label', 'Choice', 'Field Label'],
  ['Which color?', 'Demo_Check.Pick_Other: Input Label', 'Choice', 'Input Label'],
  ['Name a color with letters only.', 'Demo_Check.Pick_Other: Error Message', 'Choice', 'Error Message'],
  ['Widget Review Stage', 'Demo_Check.Review_Stage: Stage Label', 'Stage', undefined],
];

test('each kind of flow text gets a card named as the report names it, with the flow, its active version and the same Go to translation', () => {
  for (const [text, name, component, aspect] of KINDS) {
    const out = lookup(text, { hints: FOOTER_TEXTS.has(text) ? navHints : flowHints });
    const r = flowCard(out);
    assert.ok(r, text);
    assert.equal(r.key, `flow:${name}`, text);
    assert.equal(r.confidence, 'confirmed', `${text}: pointed at the running flow, one flow holds it`);
    const kind = name.slice(name.lastIndexOf(': ') + 2);
    assert.equal(r.title, `Flow text: ${kind}`, text);
    assert.equal(r.subtitle, `Flow Demo Check, active version 1 · ${name}`, text);
    assert.deepEqual([r.goto.flow.component, r.goto.flow.aspect], [component, aspect], text);
    // The same Workbench list and row as the report's "Flow text" row.
    assert.deepEqual(r.goto, reportRow(name).goto, text);
    assert.ok(r.steps.includes('Flow Type: Screen Flow') && r.steps.includes('Flow: Demo Check') && r.steps.includes(`Flow Component: ${component}`), text);
    assert.equal(r.steps.includes('Flow Version: 1'), component !== 'Version Name', `${text}: Version Name lists every version`);
    assert.ok(!out.results.some((x) => x.key === 'area:flow' || x.key === 'sfdctext:flowNavigation'), `${text}: the generic card is replaced`);
  }
});
const FOOTER_TEXTS = new Set(['Continue Check', 'Change Color', 'Save for Later']);

test('a screen field label is a Field Label (its Workbench Aspect), and a rich text row is found without its tags', () => {
  const label = flowCard(lookup('Widget Color'));
  assert.equal(label.goto.flow.aspect, 'Field Label');
  assert.ok(label.steps.includes('Aspect: Field Label'));
  assert.equal(label.notes[0], 'This text is the Field Label of Pick_Screen.Color_Pick in the flow Demo Check.');
  const help = flowCard(lookup('Pick one color.'));
  assert.deepEqual([help.goto.rows, help.goto.rowMatch, help.goto.rowLabel], [['<p>Pick one color.</p>'], 'richText', 'Pick one color.']);
  assert.equal(help.steps.at(-1), 'Find the row: Pick one color.');
});

test('a custom error message of the flow on the page (Custom Error Message) is named as the report names it', () => {
  const guard = { name: 'Demo_Guard', label: 'Demo Guard', id: '300000000000002AAA', version: 4, processType: 'AutoLaunchedFlow', active: true, newest: true, screens: [], choices: [], stages: [], customErrors: [{ name: 'Block_It', messages: [{ errorMessage: 'Pick another name.', field: 'Name' }] }] };
  const pc = { page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: 'Demo_Guard' }, flow: guard };
  const r = flowCard(locate({ text: 'Pick another name.', hints: flowHints, org: baseOrg, describes: [account], pageComponent: pc }));
  assert.equal(r.key, 'flow:Demo_Guard.Block_It.Name: Error Message');
  assert.equal(r.subtitle, 'Flow Demo Guard, active version 4 · Demo_Guard.Block_It.Name: Error Message');
  assert.deepEqual(r.goto.flow, { label: 'Demo Guard', name: 'Demo_Guard', id: '300000000000002AAA', type: 'Autolaunched Flow', version: 4, component: 'Custom Error Message' });
  assert.equal(r.goto.rowWith, 'Block_It');
  assert.match(r.notes[0], /^The flow on this page is Demo Guard; this text is the Error Message of Block_It\.Name in the flow Demo Guard\.$/);
});

test('a version that is not the active one says so', () => {
  const draft = { ...FLOW, active: false };
  const r = flowCard(lookup('Widget Color', { flows: [draft] }));
  assert.equal(r.subtitle, 'Flow Demo Check, version 1 (not active) · Demo_Check.Pick_Screen.Color_Pick: Field Label');
  const unknown = flowCard(lookup('Widget Color', { flows: [{ ...FLOW, version: null }] }));
  assert.match(unknown.subtitle, /^Flow Demo Check · /);
});

test('in French, a translated flow text finds its card by its translation; Workbench lists the row by its master text', () => {
  for (const [text, name] of [
    ['Couleur du widget', 'Demo_Check.Pick_Screen.Color_Pick: Field Label'],
    ['Rouge vif', 'Demo_Check.Pick_Red: Choice Label'],
    ['Quelle couleur ?', 'Demo_Check.Pick_Other: Input Label'],
    ['Étape de revue', 'Demo_Check.Review_Stage: Stage Label'],
  ]) {
    const r = flowCard(lookup(text, { lang: 'fr' }));
    assert.equal(r?.key, `flow:${name}`, text);
    assert.equal(r.confidence, 'confirmed', text);
    assert.deepEqual(r.goto, reportRow(name).goto, text);
    assert.match(r.notes[1], new RegExp(`^"${text.replace(/[?]/g, '\\?')}" is the French translation\\. Translation Workbench lists the row by its master text: "`), text);
  }
  // Pointed at a translated footer button in the navigation bar: the screen's own label, not Salesforce text.
  const out = lookup('Continuer la vérification', { lang: 'fr', hints: navHints });
  assert.equal(flowCard(out).key, 'flow:Demo_Check.Pick_Screen: Next or Finish Button Label');
  assert.ok(!out.results.some((r) => r.key === 'sfdctext:flowNavigation'));
  // The flow on the page (a Lightning page's Flow component) with its French texts.
  const pc = { page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: 'Demo_Check' }, flow: withFlowTranslations(FLOW, 'fr', FR_MAP) };
  const onPage = flowCard(locate({ text: 'Couleur du widget', hints: flowHints, org: { ...baseOrg, userLanguage: 'fr' }, describes: [account], pageComponent: pc }));
  assert.equal(onPage.key, 'flow:Demo_Check.Pick_Screen.Color_Pick: Field Label');
  assert.equal(onPage.confidence, 'confirmed');
});

test('in French, Check this page flags an untranslated flow text and not a translated one', () => {
  const language = { user: 'fr', orgDefault: 'en_US' };
  const row = (text) => rowFor({ text, kind: 'text' }, { ...lookup(text, { lang: 'fr' }), language });
  assert.deepEqual([row('Couleur du widget').status, row('Rouge vif').status], ['ok', 'ok']);
  for (const text of ['Serial Number', 'Deep Blue', 'Pick one color.', 'Finish Check', 'Thanks for checking.']) {
    const r = row(text);
    assert.equal(r.status, 'missing', text);
    assert.equal(r.note, 'Shows the American English text', text);
    assert.ok(r.card.key.startsWith('flow:'), text);
  }
  // A translation spelled like its master text is a translation.
  const same = new Map([['Demo_Check', { ...FR_MAP.get('Demo_Check'), stages: new Map([['Review_Stage', { translation: 'Widget Review Stage' }]]) }]]);
  const r = rowFor({ text: 'Widget Review Stage', kind: 'text' }, { ...lookup('Widget Review Stage', { lang: 'fr', flows: [withFlowTranslations(FLOW, 'fr', same)] }), language });
  assert.equal(r.status, 'ok');
  // In the org default language nothing is a gap.
  assert.equal(rowFor({ text: 'Serial Number', kind: 'text' }, { ...lookup('Serial Number'), language: { user: 'en_US', orgDefault: 'en_US' } }).status, 'ok');
});

test('a flow with a version newer than the one read: its Translations entry is the newer one, so it is not matched', () => {
  const newer = withFlowTranslations({ ...FLOW, newest: false }, 'fr', FR_MAP);
  const out = lookup('Couleur du widget', { lang: 'fr', flows: [newer] });
  assert.equal(flowCard(out), undefined);
  // The master text still finds it.
  assert.equal(flowCard(lookup('Widget Color', { lang: 'fr', flows: [newer] })).key, 'flow:Demo_Check.Pick_Screen.Color_Pick: Field Label');
});

test('flowTexts: every text of the version, listed or not; the report keeps only the listed ones', () => {
  const all = flowTexts({ flow: { name: 'Demo_Check', label: 'Demo Check', version: 1 }, master: parseFlowVersion(CHECK_V1) });
  const names = all.map((t) => t.name);
  assert.ok(KINDS.every(([, name]) => names.includes(name)));
  assert.deepEqual(names.filter((n) => !KINDS.some(([, name]) => name === n)), [
    'Demo_Check.Done_Screen: Next or Finish Button Label',
    'Demo_Check.Pick_Screen.Serial_Number: Field Label',
    'Demo_Check.Pick_Blue: Choice Label',
    'Demo_Check.Pick_Other: Choice Label',
  ]);
  assert.ok(all.every((t) => !t.listed && t.translation === null));
  const fr = flowTexts({ flow: { name: 'Demo_Check', label: 'Demo Check', version: 1 }, master: parseFlowVersion(CHECK_V1), translation: FR_MAP.get('Demo_Check') });
  assert.equal(fr.find((t) => t.kind === 'Field Label').translation, 'Couleur du widget');
  assert.equal(fr.find((t) => t.kind === 'Version Label').listed, true, 'the flow is listed');
  assert.deepEqual(REPORT.map((i) => i.name), fr.filter((t) => t.listed).map((t) => t.name));
});

test('flowVersionFromMetadata (Tooling JSON) gives what parseFlowVersion gives for the same version', () => {
  const json = {
    label: 'Demo Check',
    processType: 'Flow',
    choices: [
      { name: 'Pick_Blue', choiceText: 'Deep Blue', dataType: 'String' },
      { name: 'Pick_Other', choiceText: 'Another Color', userInput: { isRequired: false, promptText: 'Which color?', validationRule: { errorMessage: 'Name a color with letters only.', formulaExpression: 'TRUE' } } },
      { name: 'Pick_Red', choiceText: 'Bright Red' },
    ],
    screens: [
      { name: 'Done_Screen', label: 'All Done', backButtonLabel: 'Change Color', nextOrFinishButtonLabel: 'Finish Check', pauseButtonLabel: 'Save for Later', pausedText: '<p>Your check is saved.</p>', helpText: null, fields: [{ name: 'Done_Text', fieldText: '<p>Thanks for checking.</p>', fieldType: 'DisplayText', helpText: null, validationRule: null }] },
      {
        name: 'Pick_Screen', label: 'Pick a Color', helpText: '<p>Choose the color you like best.</p>', nextOrFinishButtonLabel: 'Continue Check',
        fields: [
          { name: 'Color_Pick', fieldText: 'Widget Color', fieldType: 'RadioButtons', helpText: '<p>Pick one color.</p>' },
          { name: 'Serial_Number', fieldText: 'Serial Number', fieldType: 'InputField', validationRule: { errorMessage: '<p>Serial numbers are longer than 3 characters.</p>' } },
        ],
      },
    ],
    stages: [{ name: 'Review_Stage', label: 'Widget Review Stage', isActive: true }],
    customErrors: [],
  };
  assert.deepEqual(flowVersionFromMetadata(json, 'Demo_Check-1'), parseFlowVersion(CHECK_V1));
  assert.equal(flowVersionFromMetadata(null), null);
});

// ---------- loadFlowTranslations: one Translations read per org and language ----------

const session = { host: 'x.my.salesforce.com', sid: '00D!s' };
let reads;
beforeEach(() => {
  clearOrgIndexMemory();
  reads = [];
  globalThis.fetch = async (url, opts = {}) => {
    const soap = String(opts.body);
    reads.push([...soap.matchAll(/<s:fullNames>([^<]*)<\/s:fullNames>/g)].map((m) => m[1]).join(','));
    assert.match(soap, /<s:type>Translations<\/s:type>/);
    if (soap.includes('<s:fullNames>de</s:fullNames>')) return { ok: false, status: 500, text: async () => '<faultstring>UNKNOWN_EXCEPTION: try later</faultstring>' };
    return { ok: true, text: async () => `<result><records xsi:type="Translations">${FR}</records></result>` };
  };
});

test('loadFlowTranslations reads the language once, then serves it; refresh reads again', async () => {
  const first = await loadFlowTranslations(session, 'fr');
  assert.equal(first.warning, null);
  assert.equal(first.map.get('Demo_Check').choices.get('Pick_Red').choiceText.translation, 'Rouge vif');
  await loadFlowTranslations(session, 'fr');
  assert.deepEqual(reads, ['fr']);
  await loadFlowTranslations(session, 'fr', { refresh: true });
  assert.deepEqual(reads, ['fr', 'fr']);
  assert.deepEqual(await loadFlowTranslations(session, "fr' OR"), { map: null, warning: null }, 'not a language code: no read');
  assert.equal(reads.length, 2);
});

test('loadFlowTranslations: a failed read is a warning once, kept for a few minutes; refresh reads again', async () => {
  const failed = await loadFlowTranslations(session, 'de');
  assert.equal(failed.map, null);
  assert.match(failed.warning, /^Flow translations not searched: /);
  const again = await loadFlowTranslations(session, 'de');
  assert.deepEqual([again.map, again.warning], [null, null], 'the next lookups of a page check do not repeat it');
  assert.deepEqual(reads, ['de']);
  await loadFlowTranslations(session, 'de', { refresh: true });
  assert.deepEqual(reads, ['de', 'de']);
});

test("the Version Label is the version's own label, not the flow's", () => {
  const renamed = parseFlow('Demo_Check', CHECK_V1.replace('<label>Demo Check</label>', '<label>Demo Check v1</label>'), 'Demo Check', 1, extra);
  assert.deepEqual([renamed.label, renamed.versionLabel], ['Demo Check', 'Demo Check v1']);
  const r = flowCard(lookup('Demo Check v1', { flows: [renamed] }));
  assert.equal(r.key, 'flow:Demo_Check: Version Label');
  assert.deepEqual([r.goto.flow.label, r.goto.rows], ['Demo Check', ['Demo Check v1']]);
  assert.equal(flowCard(lookup('Demo Check', { flows: [renamed] })), undefined, "the flow's own label is no Version Label");
});

test('a card with no screen component copies its text', () => {
  assert.equal(flowCard(lookup('Continue Check', { hints: navHints })).copy, 'Continue Check');
  assert.equal(flowCard(lookup('Widget Color')).copy, 'Color_Pick');
});

test('withFlowTranslations: a flow the Translations file does not list has none; no map leaves the flow as it is', () => {
  assert.deepEqual(withFlowTranslations({ name: 'Other' }, 'fr', FR_MAP).translations, { language: 'fr', entry: null });
  assert.equal(withFlowTranslations(FLOW, 'fr', FR_MAP).translations.entry, FR_MAP.get('Demo_Check'));
  const flow = { name: 'Demo_Check' };
  assert.equal(withFlowTranslations(flow, 'fr', null), flow);
  assert.equal(withFlowTranslations(null, 'fr', FR_MAP), null);
});

// ---------- Edit translations on a flow card (issue #12): the report's save target, for the version the card names ----------

test('each kind of flow card gets Edit translations with the same save target as its report row', () => {
  for (const [text, name] of KINDS) {
    const r = flowCard(lookup(text, { hints: FOOTER_TEXTS.has(text) ? navHints : flowHints }));
    assert.equal(r.flowNewest, true, text);
    const edit = workbenchTarget(r);
    assert.ok(edit, `${text}: the panel can save it`);
    assert.deepEqual(edit, { ...workbenchSaveTarget(reportRow(name)), version: 1 }, `${text}: the report's target, with the version the card names`);
  }
  const target = (text, hints = flowHints) => workbenchTarget(flowCard(lookup(text, { hints })));
  // A screen's own text, a screen component, a choice and a footer button.
  assert.deepEqual(target('Choose the color you like best.'), { kind: 'flowText', flow: 'Demo_Check', part: 'screen', tag: 'helpText', screen: 'Pick_Screen', version: 1 });
  assert.deepEqual(target('Widget Color'), { kind: 'flowText', flow: 'Demo_Check', part: 'screenField', tag: 'fieldText', screen: 'Pick_Screen', field: 'Color_Pick', version: 1 });
  assert.deepEqual(target('Bright Red'), { kind: 'flowText', flow: 'Demo_Check', part: 'choice', tag: 'choiceText', name: 'Pick_Red', version: 1 });
  assert.deepEqual(target('Continue Check', navHints), { kind: 'flowText', flow: 'Demo_Check', part: 'screen', tag: 'nextOrFinishButtonLabel', screen: 'Pick_Screen', version: 1 });
  assert.deepEqual(target('Demo Check'), { kind: 'flowText', flow: 'Demo_Check', part: 'version', tag: 'label', version: 1 });
});

test('in French, a card found by its translation can be edited too', () => {
  const r = flowCard(lookup('Couleur du widget', { lang: 'fr' }));
  assert.deepEqual(workbenchTarget(r), { kind: 'flowText', flow: 'Demo_Check', part: 'screenField', tag: 'fieldText', screen: 'Pick_Screen', field: 'Color_Pick', version: 1 });
});

test('a card of a version that is not the newest keeps Go to translation only: a save would change the newer version', () => {
  const r = flowCard(lookup('Widget Color', { flows: [{ ...FLOW, newest: false }] }));
  assert.equal(r.flowNewest, false);
  assert.equal(workbenchTarget(r), null);
  // Not known: no edit either.
  const unknown = flowCard(lookup('Widget Color', { flows: [{ ...FLOW, newest: undefined }] }));
  assert.equal(workbenchTarget(unknown), null);
  // A flow with no active version: the version read is the newest one, so it can be saved.
  const draft = flowCard(lookup('Widget Color', { flows: [{ ...FLOW, active: false }] }));
  assert.ok(workbenchTarget(draft));
});

test('a custom error message on a field gets the target the report saves; a package flow and other cards get none', () => {
  const guard = { name: 'Demo_Guard', label: 'Demo Guard', id: '300000000000002AAA', version: 4, processType: 'AutoLaunchedFlow', active: true, newest: true, screens: [], choices: [], stages: [], customErrors: [{ name: 'Block_It', messages: [{ errorMessage: 'Pick another name.', field: 'Name' }] }] };
  const pc = (flow) => ({ page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: flow.name }, flow });
  const r = flowCard(locate({ text: 'Pick another name.', hints: flowHints, org: baseOrg, describes: [account], pageComponent: pc(guard) }));
  assert.deepEqual(workbenchTarget(r), { kind: 'flowText', flow: 'Demo_Guard', part: 'customError', tag: 'errorMessage', name: 'Block_It', field: 'Name', version: 4 });
  const pkg = flowCard(locate({ text: 'Pick another name.', hints: flowHints, org: baseOrg, describes: [account], pageComponent: pc({ ...guard, name: 'acme__Guard' }) }));
  assert.equal(pkg.key, 'flow:acme__Guard.Block_It.Name: Error Message');
  assert.equal(workbenchTarget(pkg), null, 'a package flow keeps Go to translation');
  // The generic flow card (no flow text found) has no target.
  const generic = locate({ text: 'Nothing like it', hints: flowHints, org: baseOrg, describes: [account], pageComponent: pc(guard) }).results.find((x) => x.key === 'area:flow');
  assert.equal(workbenchTarget(generic), null);
  // A card that claims to be a flow text of another Workbench list is refused.
  assert.equal(workbenchTarget({ ...r, goto: { ...r.goto, componentLabel: 'Custom Field' } }), null);
});

test('saving a flow text forgets the flow translations read in that language, so the next lookup finds the new text', async () => {
  await loadFlowTranslations(session, 'fr');
  assert.deepEqual(reads, ['fr']);
  const saved = FR.replace('<choices><name>Pick_Blue</name></choices>', '<choices><choiceText>Bleu profond</choiceText><name>Pick_Blue</name></choices>');
  globalThis.fetch = async (url, opts = {}) => {
    const u = decodeURIComponent(String(url));
    if (/FROM Organization/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ LanguageLocaleKey: 'en_US' }] }) };
    if (/FROM Translation/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ Language: 'fr', IsActive: true }] }) };
    if (/FROM FlowDefinition WHERE DeveloperName = 'Demo_Check'/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ ActiveVersionId: '301A', LatestVersionId: '301A', LatestVersion: { VersionNumber: 1 } }] }) };
    const soap = String(opts.body);
    if (soap.includes('upsertMetadata')) {
      assert.match(soap, /<s:fullName>fr<\/s:fullName><s:flowDefinitions><s:flows><s:choices><s:choiceText>Bleu profond<\/s:choiceText><s:name>Pick_Blue<\/s:name><\/s:choices><\/s:flows><s:fullName>Demo_Check<\/s:fullName><\/s:flowDefinitions>/);
      return { ok: true, status: 200, text: async () => '<result><fullName>fr</fullName><success>true</success></result>' };
    }
    reads.push('fr');
    return { ok: true, status: 200, text: async () => `<result><records xsi:type="Translations">${saved}</records></result>` };
  };
  const target = workbenchTarget(flowCard(lookup('Deep Blue')));
  const res = await saveWorkbenchEdit(session, target, 'fr', 'Bleu profond');
  assert.equal(res.saved, 'Bleu profond');
  assert.equal(res.editor.items[0].values.fr, 'Bleu profond', 'the editor shows the new text');
  const before = reads.length;
  const after = await loadFlowTranslations(session, 'fr');
  assert.equal(reads.length, before + 1, 'read again after the save');
  assert.equal(after.map.get('Demo_Check').choices.get('Pick_Blue').choiceText.translation, 'Bleu profond');
});

test('flowVersionProblem: the version the card names must still be the newest, read again before the editor and each save', () => {
  const t = { kind: 'flowText', flow: 'Demo_Check', part: 'choice', tag: 'choiceText', name: 'Pick_Red', version: 1 };
  const def = (active, latest, n) => ({ ActiveVersionId: active, LatestVersionId: latest, LatestVersion: { VersionNumber: n } });
  assert.equal(flowVersionProblem(def('301A', '301A', 1), t), null);
  // A draft saved since the card was read: the Translations file now holds version 2.
  assert.match(flowVersionProblem(def('301A', '301B', 2), t), /^The flow Demo_Check has a newer version now \(version 2\), and Salesforce keeps translations for the newest version only/);
  // Version 2 activated since: the card still names version 1.
  assert.match(flowVersionProblem(def('301B', '301B', 2), t), /newer version now \(version 2\)/);
  // A card that does not know its version: the newest must be the active one.
  const { version, ...unknown } = t;
  assert.equal(flowVersionProblem(def('301A', '301A', 3), unknown), null);
  assert.match(flowVersionProblem(def('301A', '301B', 3), unknown), /newer version now/);
  // No active version: the newest is the one read.
  assert.equal(flowVersionProblem(def(null, '301B', 1), t), null);
  assert.match(flowVersionProblem(undefined, t), /not in this org any more/);
});

test('a save is refused, with nothing sent, when the flow got a newer version after the card was read', async () => {
  const sent = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = decodeURIComponent(String(url));
    sent.push(opts.body ? 'soap' : u);
    if (/FROM FlowDefinition/.test(u)) return { ok: true, status: 200, json: async () => ({ done: true, records: [{ ActiveVersionId: '301A', LatestVersionId: '301B', LatestVersion: { VersionNumber: 2 } }] }) };
    throw new Error(`unexpected call ${u}`);
  };
  const target = workbenchTarget(flowCard(lookup('Widget Color')));
  await assert.rejects(saveWorkbenchEdit(session, target, 'fr', 'Couleur'), /newer version now \(version 2\)/);
  assert.equal(sent.length, 1, 'only the FlowDefinition read, no upsert');
});
