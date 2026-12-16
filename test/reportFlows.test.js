// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Flow text in the missing-translations report (issue #75). The XML has the shapes the dev org returned
// (Dec 2026), with made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, metadataRecords, toCsv } from '../src/report.js';
import { parseFlowVersion, parseFlowTranslations, flowsToCheck, flowItems } from '../src/reportFlows.js';
import { loadMissingTranslations } from '../src/reportApi.js';
import { itemKey, makeSnapshot, diffSnapshot, CHANGE } from '../src/reportCompare.js';
import { itemScope } from '../src/accessScope.js';
import { buildGotoUrl } from '../src/locator.js';

// readMetadata Flow "Demo_Intake-3": the active version's own text. A section holds its fields in columns
// (fields of fields), and the flow's label is a direct child, after many element labels.
const INTAKE_V3 = `<fullName>Demo_Intake-3</fullName>
<choices><name>Pick_Other</name><choiceText>Something Else</choiceText><dataType>String</dataType>
  <userInput><isRequired>false</isRequired><promptText>Which one?</promptText>
    <validationRule><errorMessage>Letters only.</errorMessage><formulaExpression>TRUE</formulaExpression></validationRule></userInput>
  <value><stringValue>other</stringValue></value></choices>
<choices><name>Pick_Red</name><choiceText>Red</choiceText><dataType>String</dataType><value><stringValue>red</stringValue></value></choices>
<choices><name>Pick_Label</name><choiceText>{!$Label.Demo_Red}</choiceText><dataType>String</dataType></choices>
<interviewLabel>Demo Intake {!$Flow.CurrentDateTime}</interviewLabel>
<label>Demo Intake</label>
<processType>Flow</processType>
<screens><name>Ask</name><label>Tell Us More</label><allowBack>false</allowBack>
  <connector><targetReference>Done</targetReference></connector>
  <fields><name>Serial</name><dataType>String</dataType><fieldText>Serial Number</fieldText><fieldType>InputField</fieldType>
    <helpText>&lt;p&gt;Printed under it.&lt;/p&gt;</helpText>
    <validationRule><errorMessage>&lt;p&gt;Too short.&lt;/p&gt;</errorMessage><formulaExpression>LEN({!Serial}) &gt; 3</formulaExpression></validationRule></fields>
  <fields><name>Box</name><fieldType>RegionContainer</fieldType>
    <fields><name>Box_Col1</name><fieldType>Region</fieldType>
      <fields><name>Nickname</name><dataType>String</dataType><fieldText>Nickname</fieldText><fieldType>InputField</fieldType></fields>
    </fields></fields>
  <fields><name>Not_Listed</name><fieldText>Only in the flow</fieldText><fieldType>InputField</fieldType></fields>
  <helpText>&lt;p&gt;Choose well.&lt;/p&gt;</helpText>
  <nextOrFinishButtonLabel>Continue</nextOrFinishButtonLabel>
  <showFooter>true</showFooter></screens>
<screens><name>Done</name><label>All Done</label><allowPause>true</allowPause>
  <backButtonLabel>Change It</backButtonLabel>
  <fields><name>Thanks</name><fieldText>&lt;p&gt;Thanks &amp; bye.&lt;/p&gt;</fieldText><fieldType>DisplayText</fieldType></fields>
  <nextOrFinishButtonLabel>Finish Up</nextOrFinishButtonLabel>
  <pauseButtonLabel>Later</pauseButtonLabel>
  <pausedText>&lt;p&gt;Saved.&lt;/p&gt;</pausedText></screens>
<stages><name>Start_Stage</name><isActive>true</isActive><label>Getting Started</label><stageOrder>1</stageOrder></stages>
<status>Active</status>
<textTemplates><name>Thanks_Template</name><text>Thanks</text></textTemplates>`;

// A record-triggered flow: two messages of one Custom Error element, one shown on a field.
const GUARD_V1 = `<fullName>Demo_Guard-1</fullName>
<customErrors><name>Block_It</name><label>Block It</label>
  <customErrorMessages><errorMessage>Blocked.</errorMessage><isFieldError>false</isFieldError></customErrorMessages>
  <customErrorMessages><errorMessage>Pick another name.</errorMessage><fieldSelection>Name</fieldSelection><isFieldError>true</isFieldError></customErrorMessages></customErrors>
<label>Demo Guard</label>
<processType>AutoLaunchedFlow</processType>
<start><object>Demo_Gadget__c</object><triggerType>RecordBeforeSave</triggerType></start>`;

// The Translations file lists every element Salesforce translates by name; a translated text is there, an
// untranslated one is not. <flows/>: a flow with nothing to translate.
const translationsFile = ({ intake = '', guard = '', label = '' } = {}) => `<fullName>xx</fullName>
<customTabs><label><!-- Help --></label><name>Demo_Help</name></customTabs>
<flowDefinitions><flows>
  <choices><name>Pick_Label</name></choices>
  <choices><name>Pick_Other</name><userInput>${intake.includes('PROMPT') ? '<promptText>Laquelle ?</promptText>' : ''}<validationRule/></userInput></choices>
  <choices>${intake.includes('RED') ? '<choiceText>Rouge</choiceText>' : ''}<name>Pick_Red</name></choices>
  ${label}
  <screens><fields><name>Thanks</name>${intake.includes('THANKS') ? '<fieldText>&lt;p&gt;Merci.&lt;/p&gt;</fieldText>' : ''}</fields><name>Done</name>${intake.includes('BACK') ? '<backButtonLabel>Changer</backButtonLabel>' : ''}</screens>
  <screens><fields><name>Nickname</name></fields><fields><name>Serial</name>${intake.includes('SERIAL') ? '<fieldText>Numéro</fieldText><validationRule><errorMessage>Trop court.</errorMessage></validationRule>' : '<validationRule/>'}</fields><name>Ask</name></screens>
  <stages><name>Start_Stage</name></stages>
  <textTemplates><name>Thanks_Template</name></textTemplates>
</flows><fullName>Demo_Intake</fullName></flowDefinitions>
<flowDefinitions><flows>
  <customErrorMessages><developerName>Block_It</developerName>${guard.includes('PAGE') ? '<errorMessage>Bloqué.</errorMessage>' : ''}</customErrorMessages>
  <customErrorMessages><developerName>Block_It</developerName><field>Name</field></customErrorMessages>
</flows><fullName>Demo_Guard</fullName></flowDefinitions>
<flowDefinitions><flows/><fullName>Demo_Autolaunched</fullName></flowDefinitions>
<flowDefinitions><flows><screens><fields><name>Note</name></fields><name>Only</name></screens></flows><fullName>Demo_Newer</fullName></flowDefinitions>
<flowDefinitions><flows><screens><fields><name>Note</name></fields><name>Only</name></screens></flows><fullName>Demo_Draft_Only</fullName></flowDefinitions>`;

const DEFS = [
  { ApiName: 'Demo_Intake', DurableId: '300000000000001AAA', Label: 'Demo Intake', ActiveVersionId: '301000000000003AAA', LatestVersionId: '301000000000003AAA', ProcessType: 'Flow', VersionNumber: 3 },
  { ApiName: 'Demo_Guard', DurableId: '300000000000002AAA', Label: 'Demo Guard', ActiveVersionId: '301000000000011AAA', LatestVersionId: '301000000000011AAA', ProcessType: 'AutoLaunchedFlow', VersionNumber: 1 },
  { ApiName: 'Demo_Draft_Only', Label: 'Demo Draft Only', ActiveVersionId: null, LatestVersionId: '301000000000021AAA', ProcessType: 'Flow', VersionNumber: 1 },
  { ApiName: 'Demo_Newer', Label: 'Demo Newer', ActiveVersionId: '301000000000031AAA', LatestVersionId: '301000000000032AAA', ProcessType: 'Flow', VersionNumber: 1 },
  { ApiName: 'Demo_Autolaunched', Label: 'Demo Autolaunched', ActiveVersionId: '301000000000041AAA', LatestVersionId: '301000000000041AAA', ProcessType: 'AutoLaunchedFlow', VersionNumber: 1 },
  { ApiName: 'acme__Packaged', Label: 'Packaged', ActiveVersionId: '301000000000051AAA', LatestVersionId: '301000000000051AAA', ProcessType: 'Flow', VersionNumber: 1 },
];

test('a flow version: screens and their fields (sections included), footer and paused texts, choices, stages and custom errors', () => {
  const v = parseFlowVersion(INTAKE_V3);
  assert.equal(v.name, 'Demo_Intake-3');
  assert.equal(v.label, 'Demo Intake', 'the flow label, not a screen or stage label');
  assert.equal(v.processType, 'Flow');
  assert.deepEqual(
    v.screens.map((s) => [s.name, s.label, s.helpText, s.pausedText, s.backButtonLabel, s.nextOrFinishButtonLabel, s.pauseButtonLabel]),
    [
      ['Ask', 'Tell Us More', '<p>Choose well.</p>', null, null, 'Continue', null],
      ['Done', 'All Done', null, '<p>Saved.</p>', 'Change It', 'Finish Up', 'Later'],
    ]
  );
  assert.deepEqual(v.screens[0].fields, [
    { name: 'Serial', fieldType: 'InputField', fieldText: 'Serial Number', helpText: '<p>Printed under it.</p>', errorMessage: '<p>Too short.</p>' },
    { name: 'Box', fieldType: 'RegionContainer', fieldText: null, helpText: null, errorMessage: null },
    { name: 'Box_Col1', fieldType: 'Region', fieldText: null, helpText: null, errorMessage: null },
    { name: 'Nickname', fieldType: 'InputField', fieldText: 'Nickname', helpText: null, errorMessage: null },
    { name: 'Not_Listed', fieldType: 'InputField', fieldText: 'Only in the flow', helpText: null, errorMessage: null },
  ]);
  assert.equal(v.screens[1].fields[0].fieldText, '<p>Thanks & bye.</p>', 'entities decoded once');
  assert.deepEqual(v.choices, [
    { name: 'Pick_Other', choiceText: 'Something Else', promptText: 'Which one?', errorMessage: 'Letters only.' },
    { name: 'Pick_Red', choiceText: 'Red', promptText: null, errorMessage: null },
    { name: 'Pick_Label', choiceText: '{!$Label.Demo_Red}', promptText: null, errorMessage: null },
  ]);
  assert.deepEqual(v.stages, [{ name: 'Start_Stage', label: 'Getting Started' }]);
  assert.deepEqual(parseFlowVersion(GUARD_V1).customErrors, [{ name: 'Block_It', messages: [{ errorMessage: 'Blocked.', field: null }, { errorMessage: 'Pick another name.', field: 'Name' }] }]);
  assert.equal(parseFlowVersion(''), null);
  assert.equal(parseFlowVersion(undefined), null);
});

test('flow translations: the elements each flow lists, with the translated text or nothing; a flow listing nothing is left out', () => {
  const none = parseFlowTranslations(translationsFile());
  assert.deepEqual([...none.keys()], ['Demo_Intake', 'Demo_Guard', 'Demo_Newer', 'Demo_Draft_Only'], '<flows/> lists nothing to translate');
  const intake = none.get('Demo_Intake');
  assert.deepEqual([...intake.screens.keys()], ['Done', 'Ask']);
  assert.deepEqual([...intake.screens.get('Ask').fields.keys()], ['Nickname', 'Serial']);
  assert.equal(intake.screens.get('Ask').fields.get('Serial').fieldText, null, 'untranslated: not in the file');
  assert.equal(intake.screens.get('Ask').fields.get('Serial').errorMessage, null, '<validationRule/> holds no text');
  assert.deepEqual([...intake.choices.keys()], ['Pick_Label', 'Pick_Other', 'Pick_Red']);
  assert.deepEqual([...intake.stages.keys()], ['Start_Stage']);
  assert.equal(intake.versionLabel, null);
  assert.deepEqual([...none.get('Demo_Guard').customErrors.keys()], ['Block_It|', 'Block_It|Name']);

  const done = parseFlowTranslations(translationsFile({ intake: 'PROMPT RED THANKS BACK SERIAL', guard: 'PAGE', label: '<label>Accueil</label>' })).get('Demo_Intake');
  assert.equal(done.screens.get('Ask').fields.get('Serial').fieldText.translation, 'Numéro');
  assert.equal(done.screens.get('Ask').fields.get('Serial').errorMessage.translation, 'Trop court.');
  assert.equal(done.screens.get('Done').fields.get('Thanks').fieldText.translation, '<p>Merci.</p>');
  assert.equal(done.screens.get('Done').backButtonLabel.translation, 'Changer');
  assert.equal(done.screens.get('Done').nextOrFinishButtonLabel, null);
  assert.equal(done.choices.get('Pick_Red').choiceText.translation, 'Rouge');
  assert.equal(done.choices.get('Pick_Other').promptText.translation, 'Laquelle ?');
  assert.equal(done.versionLabel.translation, 'Accueil', "the version's label, not a field's");
  assert.equal(parseFlowTranslations(translationsFile({ guard: 'PAGE' })).get('Demo_Guard').customErrors.get('Block_It|').translation, 'Bloqué.');
  assert.deepEqual([...parseFlowTranslations('').keys()], []);
});

test('which flows: active ones of the org that list text; a newer inactive version is named; inactive and package flows never', () => {
  const listed = new Set(parseFlowTranslations(translationsFile()).keys());
  listed.add('acme__Packaged');
  const { check, newer } = flowsToCheck(DEFS, listed);
  assert.deepEqual(check, [
    { name: 'Demo_Guard', id: '300000000000002AAA', label: 'Demo Guard', version: 1, processType: 'AutoLaunchedFlow' },
    { name: 'Demo_Intake', id: '300000000000001AAA', label: 'Demo Intake', version: 3, processType: 'Flow' },
  ]);
  assert.deepEqual(newer, ['Demo_Newer']);
  assert.deepEqual(flowsToCheck(DEFS, new Set()), { check: [], newer: [] }, 'nothing listed: nothing to check');
  assert.deepEqual(flowsToCheck(null, listed), { check: [], newer: [] });
});

const intakeRows = (language, opts) =>
  flowItems({ language, flow: { name: 'Demo_Intake', id: '300000000000001AAA', label: 'Demo Intake', version: 3, processType: 'Flow' }, master: parseFlowVersion(INTAKE_V3), translation: parseFlowTranslations(translationsFile(opts)).get('Demo_Intake') });

test('flow rows: one per text the Translations file lists, with the active version master text and the translation when there is one', () => {
  const rows = intakeRows('fr', { intake: 'PROMPT RED THANKS BACK SERIAL' });
  assert.deepEqual(
    rows.map((r) => [r.name, r.master, r.translation]),
    [
      ['Demo_Intake: Version Label', 'Demo Intake', null],
      ['Demo_Intake.Ask: Help Text', '<p>Choose well.</p>', null],
      ['Demo_Intake.Ask: Next or Finish Button Label', 'Continue', null],
      ['Demo_Intake.Ask.Serial: Field Label', 'Serial Number', 'Numéro'],
      ['Demo_Intake.Ask.Serial: Help Text', '<p>Printed under it.</p>', null],
      ['Demo_Intake.Ask.Serial: Error Message', '<p>Too short.</p>', 'Trop court.'],
      ['Demo_Intake.Ask.Nickname: Field Label', 'Nickname', null],
      ['Demo_Intake.Done: Paused Message', '<p>Saved.</p>', null],
      ['Demo_Intake.Done: Next or Finish Button Label', 'Finish Up', null],
      ['Demo_Intake.Done: Back Button Label', 'Change It', 'Changer'],
      ['Demo_Intake.Done: Pause Button Label', 'Later', null],
      ['Demo_Intake.Done.Thanks: Display Text', '<p>Thanks & bye.</p>', '<p>Merci.</p>'],
      ['Demo_Intake.Pick_Other: Choice Label', 'Something Else', null],
      ['Demo_Intake.Pick_Other: Input Label', 'Which one?', 'Laquelle ?'],
      ['Demo_Intake.Pick_Other: Error Message', 'Letters only.', null],
      ['Demo_Intake.Pick_Red: Choice Label', 'Red', 'Rouge'],
      ['Demo_Intake.Start_Stage: Stage Label', 'Getting Started', null],
    ]
  );
  // Left out: a field the file does not list, a section, a text that is only a custom label, a text template.
  assert.ok(!rows.some((r) => /Not_Listed|Box|Pick_Label|Thanks_Template/.test(r.name)));
  for (const r of rows) {
    assert.equal(r.type, ITEM_TYPE.FLOW);
    assert.equal(r.object, null, 'no object: object permissions do not decide a flow row');
    assert.equal(r.objectLabel, 'Flow Demo Intake');
    assert.equal(r.translated, !!r.translation);
    assert.equal(r.language, 'fr');
  }
  assert.equal(intakeRows('de').filter((r) => r.translated).length, 0);
  assert.deepEqual(flowItems({ language: 'fr', flow: { name: 'X' }, master: null, translation: new Map() }), []);
  assert.deepEqual(flowItems({ language: 'fr', flow: { name: 'X' }, master: parseFlowVersion(INTAKE_V3), translation: null }), [], 'not in the Translations file');
});

test('custom error messages: one row per message, a field message named by its field', () => {
  const guard = (opts) => flowItems({ language: 'de', flow: { name: 'Demo_Guard', label: 'Demo Guard', version: 1, processType: 'AutoLaunchedFlow' }, master: parseFlowVersion(GUARD_V1), translation: parseFlowTranslations(translationsFile(opts)).get('Demo_Guard') });
  assert.deepEqual(
    guard({ guard: 'PAGE' }).map((r) => [r.name, r.master, r.translation]),
    [
      ['Demo_Guard: Version Label', 'Demo Guard', null],
      ['Demo_Guard.Block_It: Error Message', 'Blocked.', 'Bloqué.'],
      ['Demo_Guard.Block_It.Name: Error Message', 'Pick another name.', null],
    ]
  );
  const go = guard().find((r) => r.name === 'Demo_Guard.Block_It: Error Message').goto;
  assert.deepEqual(go.flow, { label: 'Demo Guard', name: 'Demo_Guard', id: null, type: 'Autolaunched Flow', version: 1, component: 'Custom Error Message' });
  assert.equal(go.rowWith, 'Block_It', 'the grid lists every message of the version: the element column tells same texts apart');
});

test('Go to translation: Workbench → Flow with the Flow Type, flow, component, active version, screen, screen component and aspect', () => {
  const rows = intakeRows('fr');
  const by = (name) => rows.find((r) => r.name === name).goto;
  const help = by('Demo_Intake.Ask.Serial: Help Text');
  assert.equal(help.page, 'workbench');
  assert.equal(help.component, 'FlowDefinition');
  assert.deepEqual(help.rows, ['<p>Printed under it.</p>'], 'the grid shows the master text as stored');
  assert.equal(help.rowLabel, 'Printed under it.');
  assert.equal(help.rowMatch, 'richText', 'rich text: the message names it without its tags');
  assert.equal(by('Demo_Intake.Ask.Serial: Field Label').rowMatch, null);
  assert.deepEqual(help.flow, { label: 'Demo Intake', name: 'Demo_Intake', id: '300000000000001AAA', type: 'Screen Flow', version: 3, component: 'Screen Component', screen: 'Tell Us More', screenName: 'Ask', screenComponent: 'Serial', aspect: 'Help Text' });
  assert.equal(by('Demo_Intake.Done.Thanks: Display Text').flow.aspect, 'Description', 'display text is the Description aspect there');
  assert.equal(by('Demo_Intake.Ask.Serial: Field Label').flow.aspect, 'Field Label');
  assert.deepEqual(by('Demo_Intake.Done: Back Button Label').flow, { label: 'Demo Intake', name: 'Demo_Intake', id: '300000000000001AAA', type: 'Screen Flow', version: 3, component: 'Screen Info', aspect: 'Back Button Label' });
  assert.deepEqual(by('Demo_Intake.Pick_Other: Input Label').flow, { label: 'Demo Intake', name: 'Demo_Intake', id: '300000000000001AAA', type: 'Screen Flow', version: 3, component: 'Choice', aspect: 'Input Label' });
  assert.deepEqual(by('Demo_Intake.Pick_Red: Choice Label').flow.aspect, 'Field Label');
  assert.deepEqual(by('Demo_Intake.Start_Stage: Stage Label').flow, { label: 'Demo Intake', name: 'Demo_Intake', id: '300000000000001AAA', type: 'Screen Flow', version: 3, component: 'Stage' });
  assert.equal(by('Demo_Intake: Version Label').flow.version, null, 'Version Name has no Flow Version list');
  // Rows of the same text in one grid: the Screen or Choice column picks the row; the flow is picked by its Id.
  assert.equal(by('Demo_Intake.Done: Back Button Label').rowWith, 'All Done');
  assert.equal(by('Demo_Intake.Pick_Other: Input Label').rowWith, 'Something Else');
  assert.equal(by('Demo_Intake.Pick_Red: Choice Label').rowWith, null);
  assert.equal(help.rowWith, null, 'a screen component has its own list');
  // The report and the panel open it the same way: the Translate page, with the flow lists to fill.
  const built = buildGotoUrl(help, 'fr', 'en_US');
  assert.equal(built.path, '/lightning/setup/LabelWorkbenchTranslate/home');
  assert.equal(built.autofill.page, 'workbench');
  assert.equal(built.autofill.lang, 'fr');
  assert.equal(built.autofill.flow.screenComponent, 'Serial');
  // Another flow type: the Flow Type list is left for the user.
  const other = flowItems({ language: 'fr', flow: { name: 'Demo_Intake', label: 'Demo Intake', version: 3, processType: 'FieldServiceMobile' }, master: parseFlowVersion(INTAKE_V3), translation: parseFlowTranslations(translationsFile()).get('Demo_Intake') });
  assert.equal(other[0].goto.flow.type, null);
});

test('flow rows: "what changed" keys hold across versions; the scope keeps them, marked not scoped; CSV', () => {
  const fr = intakeRows('fr');
  const key = itemKey(fr.find((r) => r.name === 'Demo_Intake.Ask.Serial: Field Label'));
  assert.equal(key, 'FLOW||Demo_Intake.Ask.Serial: Field Label', 'no version in the key: a new active version keeps it');
  const before = makeSnapshot(fr, { at: 1, options: { scoped: false, orgDefault: 'en_US' } });
  const after = intakeRows('fr', { intake: 'SERIAL' });
  const d = diffSnapshot(before, after);
  assert.equal(d.changes.get(key), CHANGE.TRANSLATED);
  assert.equal(d.translated, 2, 'the field label and its error message');
  assert.equal(d.goneCount, 0);

  const s = itemScope(fr[0], { objects: new Map(), tabs: new Set() }, { objects: new Set(), tabs: new Set() });
  assert.equal(s.keep, true);
  assert.equal(s.scoped, false);
  assert.match(s.why, /Run Flows/);

  const csv = toCsv([fr.find((r) => r.name === 'Demo_Intake.Ask.Serial: Help Text')], { languageNames: { fr: 'French' }, pageOf: () => 'https://demo.lightning.force.com/lightning/setup/LabelWorkbenchTranslate/home' });
  assert.equal(csv.slice(1).split('\r\n')[1], 'fr,French,Flow text,Flow Demo Intake,Demo_Intake.Ask.Serial: Help Text,<p>Printed under it.</p>,,https://demo.lightning.force.com/lightning/setup/LabelWorkbenchTranslate/home,,');
});

// ---------- the report's reads ----------

const envelope = (records) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const record = (type, body) => `<records xsi:type="${type}">${body}</records>`;
let n = 0;

/** A fake org with two active flows that list text, one with a newer version, one inactive, and no web tab of its own. */
async function report({ defs = DEFS, failFlow = false, fail = null, failDefs = false, fr = {}, tabs = [] } = {}) {
  const posts = [];
  let asked = '';
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      // listMetadata of the object files (renamed standard objects, issue #83): none here.
      if (/<s:(listMetadata|describeMetadata)>/.test(init.body)) return { ok: true, text: async () => '<listMetadataResponse></listMetadataResponse>' };
      const type = /<s:type>(\w+)<\/s:type>/.exec(init.body)[1];
      const names = [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      posts.push([type, ...names]);
      if ((type === 'Flow' && failFlow) || fail?.test(type)) return { ok: false, status: 500, text: async () => '<faultcode>sf:X</faultcode><faultstring>no access</faultstring>' };
      const body = (name) => {
        if (type === 'Translations') return translationsFile(name === 'fr' ? fr : {}).replace('<fullName>xx</fullName>', `<fullName>${name}</fullName>`);
        if (name === 'Demo_Intake-3') return INTAKE_V3;
        if (name === 'Demo_Guard-1') return GUARD_V1;
        return null;
      };
      // A name Salesforce cannot read comes back as an empty record.
      return { ok: true, text: async () => envelope(names.map((name) => (body(name) ? record(type, body(name)) : '<records xsi:nil="true"/>'))) };
    }
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    let rows = [];
    if (/FROM Organization/.test(url)) rows = [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }];
    else if (/FROM Translation$/.test(url)) rows = [{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }];
    else if (/FROM FlowDefinitionView/.test(url)) {
      asked = url;
      if (failDefs) return { ok: false, status: 400, text: async () => JSON.stringify([{ message: 'no access', errorCode: 'X' }]) };
      rows = defs;
    }
    else if (/FROM TabDefinition/.test(url)) rows = tabs;
    // Tooling CustomTab: every tab of no object (issue #2).
    else if (/FROM CustomTab /.test(url)) rows = tabs.filter((t) => t.IsCustom && !/^[A-Za-z]/.test(t.SobjectName || '')).map((t) => ({ DeveloperName: t.Name, NamespacePrefix: null }));
    return { ok: true, json: async () => ({ records: rows, done: true }) };
  };
  const steps = [];
  const out = await loadMissingTranslations({ host: `flows${++n}.my.salesforce.com`, sid: 's' }, { onProgress: (s) => steps.push(s) });
  return { out, posts, steps, asked };
}

test('the report reads each language Translations file, then the active version of each flow to check, and lists flow rows per language', async () => {
  const { out, posts, steps } = await report({ fr: { intake: 'RED', guard: 'PAGE' } });
  // No web tab of its own: the org default file is not read; one language per call.
  assert.deepEqual(posts.filter((p) => p[0] === 'Translations').map((p) => p[1]).sort(), ['de', 'fr']);
  assert.deepEqual(posts.filter((p) => p[0] === 'Flow'), [['Flow', 'Demo_Guard-1', 'Demo_Intake-3']], 'only active versions, 10 per call');
  assert.ok(steps.some((s) => /^Reading .*flow text 1 of 1/.test(s)));
  assert.deepEqual(out.warnings, [
    "Flow text of Demo_Newer not checked: each has a version newer than its active one, and Salesforce's Translations metadata holds only a flow's newest version. Check it in Translation Workbench (Flow Version: the active one), or activate or delete the newer version.",
  ]);
  const fr = out.languages.find((l) => l.code === 'fr');
  const de = out.languages.find((l) => l.code === 'de');
  assert.equal(fr.checked, 20);
  assert.equal(fr.missing, 18);
  assert.equal(de.checked, 20);
  assert.equal(de.missing, 20);
  assert.equal(fr.byType[ITEM_TYPE.FLOW], 18);
  assert.deepEqual(out.items.filter((i) => i.translated).map((i) => [i.language, i.name]), [['fr', 'Demo_Guard.Block_It: Error Message'], ['fr', 'Demo_Intake.Pick_Red: Choice Label']]);
  assert.ok(!out.items.some((i) => /Demo_(Newer|Draft_Only|Autolaunched)|acme__/.test(i.name)), 'no rows for a newer-version, inactive, text-less or package flow');
});

test('no active flow and no web tab of its own: the Translations files are not read', async () => {
  const { out, posts } = await report({ defs: DEFS.map((d) => ({ ...d, ActiveVersionId: null })) });
  assert.deepEqual(posts.filter((p) => p[0] === 'Translations' || p[0] === 'Flow'), []);
  assert.deepEqual(out.warnings, []);
  assert.equal(out.items.length, 0);
});

test('a failed flow read is a warning, and a web tab of its own still reads the org default file for its master text', async () => {
  const { out, posts } = await report({ failFlow: true, tabs: [{ Name: 'Demo_Help', Label: 'Help', IsCustom: true, SobjectName: '000000000000000' }] });
  assert.deepEqual(posts.filter((p) => p[0] === 'Translations').map((p) => p[1]).sort(), ['de', 'en_US', 'fr']);
  assert.equal(out.warnings.filter((w) => /^Flow text not checked: no access/.test(w)).length, 1);
  assert.deepEqual([...new Set(out.items.map((i) => i.type))], [ITEM_TYPE.TAB]);
});

test('a failed Translations read names web tabs and flow text; a failed flow query is a warning of its own', async () => {
  const tabs = [{ Name: 'Demo_Help', Label: 'Help', IsCustom: true, SobjectName: '000000000000000' }];
  const tr = await report({ tabs, fail: /^Translations$/ });
  assert.deepEqual(tr.out.warnings, ['Web tabs and flow text not checked: no access']);
  assert.equal(tr.out.items.length, 0);
  const onlyFlows = await report({ fail: /^Translations$/ });
  assert.deepEqual(onlyFlows.out.warnings, ['Flow text not checked: no access']);
  const defs = await report({ failDefs: true });
  assert.match(defs.asked, /FROM FlowDefinitionView WHERE NamespacePrefix = null/, 'only the org own flows');
  assert.deepEqual(defs.out.warnings, ['Flow text not checked: no access']);
  assert.deepEqual(defs.posts, [], 'nothing else to read');
});

test('an active version that comes back empty is named in a warning; the other flows are still listed', async () => {
  const defs = DEFS.map((d) => (d.ApiName === 'Demo_Guard' ? { ...d, VersionNumber: 4 } : d));
  const { out, posts } = await report({ defs });
  assert.deepEqual(posts.filter((p) => p[0] === 'Flow'), [['Flow', 'Demo_Guard-4', 'Demo_Intake-3']]);
  assert.ok(out.warnings.includes('Flow text of Demo_Guard not checked: the active version was not read.'));
  assert.ok(!out.items.some((i) => i.name.startsWith('Demo_Guard')));
  assert.equal(out.items.filter((i) => i.language === 'fr').length, 17);
});
