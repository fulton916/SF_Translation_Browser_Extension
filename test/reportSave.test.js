// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelItems, summarize, ITEM_TYPE, objectItems, parseObjectTranslation, parseTranslations, tabItems, appItems, valueSetItems, renamedItems } from '../src/report.js';
import { SAVE_KIND, saveTarget, checkValue, rowKey, hasTypedText, countSaved, saveQueue, tooLongMessage, typedLength } from '../src/reportSave.js';
import { ReportRows, reportTexts } from '../src/reportRows.js';
import { workbenchEntry } from '../src/sfApi.js';

const LABEL = '101000000000001AAA';
const LABEL2 = '101000000000002AAA';
const labels = [
  { Id: LABEL, Name: 'Greeting', NamespacePrefix: null, Language: 'en_US', Value: 'Hello' },
  { Id: LABEL2, Name: 'Bye', NamespacePrefix: null, Language: 'en_US', Value: 'Goodbye' },
];
const locs = [{ Id: '0Hd000000000001AAA', ExternalStringId: LABEL2, Language: 'fr', Value: 'Au revoir' }];

test('a missing custom label row saves to its label and language', () => {
  const [missing] = labelItems(labels, locs, 'fr');
  assert.equal(missing.translated, false);
  assert.deepEqual(saveTarget(missing), { kind: SAVE_KIND.LABEL, labelId: LABEL, language: 'fr', max: 1000 });
});

test('a translated row, a package label and the org default master rows keep Go to translation only', () => {
  const [, translated] = labelItems(labels, locs, 'fr');
  assert.equal(translated.translated, true);
  assert.equal(saveTarget(translated), null);
  const [missing] = labelItems(labels, locs, 'fr');
  assert.equal(saveTarget({ ...missing, goto: { ...missing.goto, namespace: 'pkg' } }), null);
  assert.equal(saveTarget({ ...missing, translated: true, goto: null }), null); // masterItems rows
  assert.equal(saveTarget({ ...missing, goto: { ...missing.goto, labelId: 'not an id' } }), null);
});

test("a label is never saved into its own language: that is its master text", () => {
  const [missing] = labelItems(labels, locs, 'fr');
  assert.equal(saveTarget({ ...missing, goto: { ...missing.goto, masterLanguage: 'fr' } }), null);
});

// Untranslated everywhere: the org default's shape (comments only), as Salesforce returns an untranslated file.
const gadget =
  '<fullName>Demo_Gadget__c-fr</fullName>' +
  '<caseValues><plural>true</plural><value><!-- Gadgets --></value></caseValues>' +
  '<fields><label><!-- Gadget Owner --></label><name>Demo_Owner__c</name><relationshipLabel><!-- Owned Gadgets --></relationshipLabel></fields>' +
  '<fields><help><!-- Pick one. --></help><label><!-- Coat Color --></label><name>Demo_Color__c</name></fields>' +
  '<fields><label><!-- Stage --></label><name>Demo_Stage__c</name><picklistValues><masterLabel>Shipped &amp; Done</masterLabel><translation><!-- Shipped &amp; Done --></translation></picklistValues></fields>' +
  '<fields><label><!-- Industry --></label><name>Industry</name><picklistValues><masterLabel>Banking</masterLabel><translation><!-- Banking --></translation></picklistValues></fields>' +
  '<layouts><layout>Gadget (Sales) Layout</layout><sections><label><!-- A &amp; B --></label><section>A &amp; B</section></sections></layouts>' +
  '<quickActions><label><!-- Check It --></label><name>Demo_Check</name></quickActions>' +
  '<recordTypes><label><!-- Big Gadget --></label><name>Demo_Big</name></recordTypes>' +
  '<validationRules><errorMessage><!-- Needs a color. --></errorMessage><name>Demo_Need_Color</name></validationRules>' +
  '<webLinks><label><!-- Demo_Docs --></label><name>Demo_Docs</name></webLinks>';
const gadgetItems = () =>
  objectItems({
    object: 'Demo_Gadget__c',
    objectLabel: 'Gadget',
    language: 'fr',
    translation: parseObjectTranslation(gadget),
    master: parseObjectTranslation(gadget),
    hasTab: true,
    ownLayouts: new Set(['Gadget (Sales) Layout']),
    actions: new Map([['Demo_Gadget__c.Demo_Check', 'Check It']]),
    buttonLabels: new Map([['Demo_Gadget__c.Demo_Docs', 'Open Docs']]),
  });

test('each Workbench row type saves to its own Metadata API entry', () => {
  const targets = gadgetItems().map((i) => [i.type, i.name, saveTarget(i)?.target ?? null]);
  assert.deepEqual(targets, [
    [ITEM_TYPE.FIELD_LABEL, 'Demo_Gadget__c.Demo_Owner__c', { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Owner__c' }],
    [ITEM_TYPE.RELATED_LIST_LABEL, 'Demo_Gadget__c.Demo_Owner__c', { kind: 'relationshipLabel', object: 'Demo_Gadget__c', field: 'Demo_Owner__c' }],
    [ITEM_TYPE.FIELD_LABEL, 'Demo_Gadget__c.Demo_Color__c', { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Color__c' }],
    [ITEM_TYPE.HELP_TEXT, 'Demo_Gadget__c.Demo_Color__c', { kind: 'fieldHelp', object: 'Demo_Gadget__c', field: 'Demo_Color__c' }],
    [ITEM_TYPE.FIELD_LABEL, 'Demo_Gadget__c.Demo_Stage__c', { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Stage__c' }],
    [ITEM_TYPE.PICKLIST_VALUE, 'Demo_Gadget__c.Demo_Stage__c: Shipped & Done', { kind: 'picklistValue', object: 'Demo_Gadget__c', field: 'Demo_Stage__c', value: 'Shipped & Done' }],
    [ITEM_TYPE.FIELD_LABEL, 'Demo_Gadget__c.Industry', null],
    [ITEM_TYPE.PICKLIST_VALUE, 'Demo_Gadget__c.Industry: Banking', null],
    [ITEM_TYPE.RECORD_TYPE, 'Demo_Gadget__c.Demo_Big', { kind: 'recordType', object: 'Demo_Gadget__c', name: 'Demo_Big' }],
    [ITEM_TYPE.VALIDATION_MESSAGE, 'Demo_Gadget__c.Demo_Need_Color', { kind: 'validationRule', object: 'Demo_Gadget__c', name: 'Demo_Need_Color' }],
    [ITEM_TYPE.LAYOUT_SECTION, 'Demo_Gadget__c.Gadget (Sales) Layout: A & B', { kind: 'layoutSection', object: 'Demo_Gadget__c', layout: 'Gadget (Sales) Layout', section: 'A & B' }],
    [ITEM_TYPE.QUICK_ACTION, 'Demo_Gadget__c.Demo_Check', { kind: 'quickAction', object: 'Demo_Gadget__c', name: 'Demo_Check' }],
    [ITEM_TYPE.BUTTON_LINK, 'Demo_Gadget__c.Demo_Docs', { kind: 'webLink', object: 'Demo_Gadget__c', name: 'Demo_Docs' }],
    // A custom object's tab is its plural name in Rename Tabs and Labels (issue #32).
    [ITEM_TYPE.TAB, 'Demo_Gadget__c', { kind: 'renamedObject', object: 'Demo_Gadget__c', form: 'plural' }],
  ]);
  for (const i of gadgetItems()) {
    const t = saveTarget(i);
    if (!t) continue;
    assert.equal(t.kind, SAVE_KIND.WORKBENCH);
    assert.equal(t.language, 'fr');
    // Each kind's own limit (issue #101), the same as the panel's.
    const max = { fieldLabel: 40, relationshipLabel: 80, fieldHelp: 510, picklistValue: 255, recordType: 80, validationRule: 765, layoutSection: 80, quickAction: 80, webLink: 240, renamedObject: 80 }[t.target.kind];
    assert.equal(t.max, max, t.target.kind);
    assert.match(t.tooLong, new RegExp(`hold at most ${max} characters\.$`));
    // The Workbench save takes every target the report builds.
    const e = workbenchEntry(t.target, t.language, 'Texte');
    assert.equal(e.type, 'CustomObjectTranslation');
    assert.equal(e.fullName, 'Demo_Gadget__c-fr');
  }
});

test('an app name (issue #4) saves to the Translations file, 40 characters at most; a package app keeps Go to translation only', () => {
  const tr = parseTranslations('<customApplications><label><!-- Field Ops --></label><name>Demo_Field_Ops</name></customApplications><customApplications><label><!-- P --></label><name>acme__App</name></customApplications>');
  const [app] = appItems({ language: 'fr', translation: tr, master: tr });
  const t = saveTarget(app);
  assert.deepEqual([t.kind, t.target, t.language, t.max], ['workbench', { kind: 'customApplication', name: 'Demo_Field_Ops' }, 'fr', 40]);
  const e = workbenchEntry(t.target, 'fr', 'Opérations terrain');
  assert.deepEqual([e.type, e.fullName, e.xml], ['Translations', 'fr', '<s:customApplications><s:label>Opérations terrain</s:label><s:name>Demo_Field_Ops</s:name></s:customApplications>']);
  assert.equal(saveTarget({ ...app, name: 'acme__App' }), null);
  assert.equal(saveTarget({ ...app, goto: { ...app.goto, componentLabel: 'Web Tab' } }), null);
});

test('a web tab saves to the Translations file; a global value set value to its GlobalValueSetTranslation', () => {
  const tr = parseTranslations('<customTabs><label><!-- Docs --></label><name>Demo_Docs_Tab</name></customTabs>');
  const [tab] = tabItems({ language: 'fr', translation: tr, master: tr });
  assert.deepEqual(saveTarget(tab).target, { kind: 'customTab', name: 'Demo_Docs_Tab' });
  assert.equal(workbenchEntry(saveTarget(tab).target, 'fr', 'Docs').type, 'Translations');
  const [value] = valueSetItems({ language: 'fr', valueSet: { name: 'Colors', label: 'Colors' }, values: [{ masterLabel: 'Red', translation: { translation: null } }] });
  assert.equal(value.translated, false);
  // Issue #103: the report's Save reuses the panel's value set save.
  assert.deepEqual(saveTarget(value), { kind: 'workbench', target: { kind: 'globalValueSetValue', valueSet: 'Colors', value: 'Red' }, language: 'fr', max: 40, tooLong: 'Global value set value translations hold at most 40 characters.' });
  const e = workbenchEntry(saveTarget(value).target, 'fr', 'Rouge');
  assert.equal(e.type, 'GlobalValueSetTranslation');
  assert.equal(e.fullName, 'Colors-fr');
  const [pkg] = valueSetItems({ language: 'fr', valueSet: { name: 'acme__Colors', label: 'Colors' }, values: [{ masterLabel: 'Red', translation: { translation: null } }] });
  assert.equal(saveTarget(pkg), null, "a package's value set keeps Go to translation only");
});

test('renamed standard objects and fields save their Rename Tabs and Labels name (issue #32)', () => {
  const master = parseObjectTranslation('<caseValues><plural>false</plural><value>Client</value></caseValues><fields><caseValues><plural>false</plural><value>Customer Number</value></caseValues><name>account_number</name></fields>');
  const fr = parseObjectTranslation('<caseValues><plural>false</plural><value><!-- Client --></value></caseValues>');
  const [row, field] = renamedItems({ object: 'Account', language: 'fr', translation: fr, master, fieldNames: new Map([['account_number', 'AccountNumber']]) });
  assert.equal(row.translated, false);
  assert.deepEqual(saveTarget(row).target, { kind: 'renamedObject', object: 'Account', form: 'singular' });
  assert.deepEqual(saveTarget(field).target, { kind: 'renamedField', object: 'Account', renameKey: 'account_number' });
  assert.equal(saveTarget(field).max, 80);
});

test('package items and standard fields keep Go to translation only', () => {
  const [field] = gadgetItems();
  assert.equal(saveTarget({ ...field, object: 'acme__Gadget__c', name: 'acme__Gadget__c.Demo_Owner__c' }), null);
  assert.equal(saveTarget({ ...field, name: 'Demo_Gadget__c.acme__Owner__c' }), null);
  assert.equal(saveTarget({ ...field, name: 'Demo_Gadget__c.Owner' }), null);
  assert.equal(saveTarget({ ...field, goto: { ...field.goto, page: 'override' } }), null);
  const list = gadgetItems().find((i) => i.type === ITEM_TYPE.RELATED_LIST_LABEL);
  assert.equal(saveTarget({ ...list, name: 'Demo_Gadget__c.acme__Owner__c' }), null);
  assert.equal(saveTarget({ ...list, name: 'Demo_Gadget__c.Owner' }), null);
  const section = gadgetItems().find((i) => i.type === ITEM_TYPE.LAYOUT_SECTION);
  assert.equal(saveTarget({ ...section, layout: 'Other Layout' }), null, 'the name and the layout must agree');
});

test('the typed text is checked before it is sent', () => {
  const t = { kind: SAVE_KIND.LABEL, max: 5 };
  assert.equal(checkValue(t, ''), 'Type a translation before saving.');
  assert.equal(checkValue(t, '   '), 'Type a translation before saving.');
  assert.equal(checkValue(t, 'Salut'), null);
  assert.equal(checkValue(t, 'Bonjour'), 'A translation holds at most 5 characters.');
  // A Workbench row names its kind's limit; the count is the typed length.
  const w = { kind: SAVE_KIND.WORKBENCH, max: 40, tooLong: 'Field label translations hold at most 40 characters.' };
  assert.equal(checkValue(w, 'x'.repeat(40)), null);
  assert.equal(checkValue(w, 'x'.repeat(41)), 'Field label translations hold at most 40 characters.');
  assert.equal(tooLongMessage(w), w.tooLong);
  assert.deepEqual(typedLength(w, 'x'.repeat(41)), { count: 41, over: true });
  assert.deepEqual(typedLength(w, ''), { count: 0, over: false });
});

test('a saved row turns translated with the text read back, and Open translation opens the new record', () => {
  const items = labelItems(labels, locs, 'fr');
  const [missing, other] = items;
  const table = new ReportRows(items, reportTexts());
  const before = table.save(new Map([[rowKey(missing), { value: 'Bonjour', existing: { fr: '0Hd000000000009AAA' } }]]));
  assert.equal(items[0].translated, true);
  assert.equal(items[0].translation, 'Bonjour');
  assert.equal(items[0].saved, true);
  assert.deepEqual(items[0].goto.existing, { fr: '0Hd000000000009AAA' });
  assert.equal(items[1], other, 'other rows stay the same objects');
  assert.deepEqual(before, [missing]);
  assert.equal(missing.translated, false, 'the row before the save is not changed');
  assert.equal(saveTarget(items[0]), null, 'a saved row has nothing left to save');
});

test('the same row in another language is not touched by a save', () => {
  const items = [...labelItems(labels, [], 'fr'), ...labelItems(labels, [], 'de')];
  new ReportRows(items, reportTexts()).save(new Map([[rowKey(items[0]), { value: 'Bonjour' }]]));
  assert.deepEqual(items.map((i) => i.translated), [true, false, false, false]);
});

test('the language cards count a save', () => {
  const langs = [{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }];
  const { languages: before, items } = summarize(langs, [...labelItems(labels, locs, 'fr'), ...labelItems(labels, [], 'de')]);
  assert.deepEqual(before.map((l) => l.missing), [1, 2]);
  const table = new ReportRows(items, reportTexts());
  const saved = new Map([[rowKey(items.find((i) => !i.translated)), { value: 'Bonjour' }]]);
  const after = countSaved(before, table.save(saved));
  assert.deepEqual(after, summarize(langs, items).languages, 'the same as counting every row again');
  assert.deepEqual(after.map((l) => [l.missing, l.checked, l.byType[ITEM_TYPE.CUSTOM_LABEL]]), [[0, 2, 0], [2, 2, 2]]);
  assert.equal(after[0].name, 'French');
  assert.equal(before[0].missing, 1, 'the old counts are not changed');
  assert.deepEqual(countSaved(after, table.save(saved)), after, 'a translated row saved again counts once');
});

test('saves run one at a time, in order, and a failure does not stop the next', async () => {
  const q = saveQueue();
  const seen = [];
  let running = 0;
  const task = (name, fail) => async () => {
    running++;
    assert.equal(running, 1, 'only one save at a time');
    seen.push(`start ${name}`);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(`end ${name}`);
    running--;
    if (fail) throw new Error(`${name} failed`);
    return name;
  };
  const a = q.add(task('a'));
  const b = q.add(task('b', true));
  const c = q.add(task('c'));
  assert.equal(q.size, 3);
  assert.equal(await a, 'a');
  await assert.rejects(b, /b failed/);
  assert.equal(await c, 'c');
  assert.deepEqual(seen, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(q.size, 0);
});

test('flow text rows save to the flow element in the Translations file', async () => {
  const { flowItems } = await import('../src/reportFlows.js');
  const master = {
    name: 'Demo_Intake-3',
    label: 'Intake v3',
    processType: 'Flow',
    screens: [{ name: 'Ask', label: 'Ask', helpText: 'Fill it in.', nextOrFinishButtonLabel: 'Go on', fields: [{ name: 'Serial', fieldType: 'InputField', fieldText: 'Serial', helpText: 'Under it.', errorMessage: 'Too short.' }, { name: 'Intro', fieldType: 'DisplayText', fieldText: '<p>Hi</p>' }] }],
    choices: [{ name: 'Pick_Other', choiceText: 'Other', promptText: 'Which one?', errorMessage: 'Letters only.' }],
    stages: [{ name: 'Start_Stage', label: 'Start' }],
    customErrors: [{ name: 'Block_It', messages: [{ errorMessage: 'Blocked.', field: null }, { errorMessage: 'Pick another.', field: 'Name' }] }],
  };
  // Listed and untranslated: every element is in the entry, with no text.
  const listed = { versionLabel: null, screens: new Map([['Ask', { helpText: null, nextOrFinishButtonLabel: null, fields: new Map([['Serial', {}], ['Intro', {}]]) }]]), choices: new Map([['Pick_Other', {}]]), stages: new Map([['Start_Stage', null]]), customErrors: new Map([['Block_It|', null], ['Block_It|Name', null]]) };
  const items = flowItems({ language: 'fr', flow: { name: 'Demo_Intake', label: 'Intake', version: 3, processType: 'Flow' }, master, translation: listed });
  const got = Object.fromEntries(items.map((i) => [i.name, saveTarget(i)?.target ?? null]));
  const t = (part, tag, more = {}) => ({ kind: 'flowText', flow: 'Demo_Intake', part, tag, ...more });
  assert.deepEqual(got, {
    'Demo_Intake: Version Label': t('version', 'label'),
    'Demo_Intake.Ask: Help Text': t('screen', 'helpText', { screen: 'Ask' }),
    'Demo_Intake.Ask: Next or Finish Button Label': t('screen', 'nextOrFinishButtonLabel', { screen: 'Ask' }),
    'Demo_Intake.Ask.Serial: Field Label': t('screenField', 'fieldText', { screen: 'Ask', field: 'Serial' }),
    'Demo_Intake.Ask.Serial: Help Text': t('screenField', 'helpText', { screen: 'Ask', field: 'Serial' }),
    'Demo_Intake.Ask.Serial: Error Message': t('screenField', 'errorMessage', { screen: 'Ask', field: 'Serial' }),
    'Demo_Intake.Ask.Intro: Display Text': t('screenField', 'fieldText', { screen: 'Ask', field: 'Intro' }),
    'Demo_Intake.Pick_Other: Choice Label': t('choice', 'choiceText', { name: 'Pick_Other' }),
    'Demo_Intake.Pick_Other: Input Label': t('choice', 'promptText', { name: 'Pick_Other' }),
    'Demo_Intake.Pick_Other: Error Message': t('choice', 'errorMessage', { name: 'Pick_Other' }),
    'Demo_Intake.Start_Stage: Stage Label': t('stage', 'label', { name: 'Start_Stage' }),
    'Demo_Intake.Block_It: Error Message': t('customError', 'errorMessage', { name: 'Block_It' }),
    'Demo_Intake.Block_It.Name: Error Message': t('customError', 'errorMessage', { name: 'Block_It', field: 'Name' }),
  });
  for (const i of items) assert.equal(workbenchEntry(saveTarget(i).target, 'fr', 'X').type, 'Translations', i.name);
});

test('a flow text entry is written in schema order and read back from the flow entry', () => {
  const e = (target) => workbenchEntry({ kind: 'flowText', flow: 'Demo_Intake', ...target }, 'fr', 'Texte & co');
  assert.equal(e({ part: 'screenField', tag: 'fieldText', screen: 'Ask', field: 'Serial' }).xml,
    '<s:flowDefinitions><s:flows><s:screens><s:fields><s:fieldText>Texte &amp; co</s:fieldText><s:name>Serial</s:name></s:fields><s:name>Ask</s:name></s:screens></s:flows><s:fullName>Demo_Intake</s:fullName></s:flowDefinitions>');
  assert.equal(e({ part: 'screenField', tag: 'errorMessage', screen: 'Ask', field: 'Serial' }).xml,
    '<s:flowDefinitions><s:flows><s:screens><s:fields><s:name>Serial</s:name><s:validationRule><s:errorMessage>Texte &amp; co</s:errorMessage></s:validationRule></s:fields><s:name>Ask</s:name></s:screens></s:flows><s:fullName>Demo_Intake</s:fullName></s:flowDefinitions>');
  assert.match(e({ part: 'screen', tag: 'nextOrFinishButtonLabel', screen: 'Ask' }).xml, /<s:name>Ask<\/s:name><s:nextOrFinishButtonLabel>/);
  assert.match(e({ part: 'screen', tag: 'backButtonLabel', screen: 'Ask' }).xml, /<s:backButtonLabel>Texte &amp; co<\/s:backButtonLabel><s:name>Ask/);
  assert.match(e({ part: 'choice', tag: 'promptText', name: 'Pick' }).xml, /<s:name>Pick<\/s:name><s:userInput><s:promptText>/);
  assert.match(e({ part: 'customError', tag: 'errorMessage', name: 'Block_It', field: 'Name' }).xml, /<s:developerName>Block_It<\/s:developerName><s:errorMessage>Texte &amp; co<\/s:errorMessage><s:field>Name<\/s:field>/);
  assert.throws(() => e({ part: 'screen', tag: 'fieldText', screen: 'Ask' }), /cannot be saved/);
  assert.throws(() => e({ part: 'screen', tag: 'helpText', screen: 'Ask</s:name>' }), /Unexpected screen/);
  const entry = e({ part: 'screenField', tag: 'fieldText', screen: 'Ask', field: 'Serial' });
  assert.equal(entry.fullName, 'fr');
  const record = '<fullName>fr</fullName><flowDefinitions><flows><screens><fields><fieldText>Numéro</fieldText><name>Serial</name></fields><name>Ask</name></screens></flows><fullName>Demo_Intake</fullName></flowDefinitions>';
  assert.equal(entry.read(record), 'Numéro');
  assert.equal(e({ part: 'screenField', tag: 'helpText', screen: 'Ask', field: 'Serial' }).read(record), null, 'listed, not translated');
  assert.equal(entry.read('<fullName>fr</fullName>'), undefined, 'the flow is not in the file');
});

test('hasTypedText: typed text of a row without a translation counts (#110)', () => {
  const row = { language: 'fr', type: 'Field label', object: 'Account', name: 'Tier__c', translated: false };
  const drafts = new Map([[rowKey(row), 'Niveau']]);
  assert.equal(hasTypedText(drafts, [row]), true);
  assert.equal(hasTypedText(drafts, undefined), true, 'while a run reads');
  assert.equal(hasTypedText(drafts, []), true, 'its language is not in this run');
  assert.equal(hasTypedText(drafts, [{ ...row, translated: true }]), false, 'translated elsewhere');
  assert.equal(hasTypedText(new Map([[rowKey(row), '  ']]), [row]), false);
  assert.equal(hasTypedText(new Map(), [row]), false);
});
