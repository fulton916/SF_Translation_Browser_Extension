// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// In-App Guidance prompts and walkthroughs (issue #139, dev org checked live Dec 2026). Page hints are what
// content.js sends for the real element paths; names and Ids are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, detectAreas, needsOrgWideSearch, SOURCE } from '../src/locator.js';
import { groupPrompts, loadPrompts } from '../src/sfApi.js';

const version = (Id, ParentId, fields, translations = []) => ({ Id, ParentId, Title: null, Header: null, Body: null, ActionButtonLabel: null, DismissButtonLabel: null, StepNumber: null, ...fields, translations });
const prompts = [
  {
    Id: '0bs000000000001AAA', DeveloperName: 'Demo_Floating_Tip', MasterLabel: 'Demo Floating Tip', NamespacePrefix: null,
    versions: [version('0bt000000000001AAA', '0bs000000000001AAA', { Title: 'Gadget tip', Body: '<p>Check the gadget <b>color</b> first.</p>', ActionButtonLabel: 'Read the guide', DismissButtonLabel: 'Got it' }, [
      { Language: 'fr', Value: 'Astuce gadget' },
      { Language: 'fr', Value: 'Compris' },
    ])],
  },
  {
    Id: '0bs000000000002AAA', DeveloperName: 'Demo_Docked_Help', MasterLabel: 'Demo Docked Help', NamespacePrefix: null,
    versions: [version('0bt000000000002AAA', '0bs000000000002AAA', { Title: 'Docked help', Header: 'Gadget help', Body: 'Docked body.', ActionButtonLabel: 'Open help', DismissButtonLabel: 'Got it' })],
  },
  {
    Id: '0bs000000000003AAA', DeveloperName: 'Demo_Tour', MasterLabel: 'Demo Tour', NamespacePrefix: null,
    versions: [
      version('0bt000000000003AAA', '0bs000000000003AAA', { Title: 'Tour step one', Body: 'First step.', DismissButtonLabel: 'Skip tour', StepNumber: 1 }),
      version('0bt000000000004AAA', '0bs000000000003AAA', { Title: 'Tour step two', Body: 'Second step.', DismissButtonLabel: 'Back', StepNumber: 2 }),
    ],
  },
];
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }],
  tabs: [],
  apps: [],
  validationRules: [],
  customLabels: [{ Id: '101D00000000060', Name: 'Demo_Got_It', MasterLabel: 'Demo_Got_It', NamespacePrefix: null, Value: 'Got it', Language: 'en_US' }],
  prompts,
};
// The paths content.js walks (dev org): floating prompt h2.slds-popover_prompt__heading < … < section.slds-popover_prompt
// < one-floating-panel-content; docked prompt h3.header < … < force-declarative-docked-content < … < div.slds-docked-composer.
const floating = (promptPart, promptTitle = 'Gadget tip') => ({ tags: ['h2', 'div', 'one-floating-panel-content-layout', 'section', 'one-floating-panel-content'], auraClasses: ['uiPanel--floatingPanel'], prompt: 'floating', promptPart, promptTitle });
const docked = (promptPart) => ({ tags: ['h3', 'div', 'force-declarative-docked-content', 'div'], auraClasses: ['forceFeatureDiscoveryDockedContent', 'forceDockingPanel--xlarge'], prompt: 'docked', promptPart, promptTitle: 'Docked help' });
const run = (text, hints, o = org) => locate({ text, org: o, describes: [], hints });

test('detectAreas: a prompt hint is In-App Guidance; no hint, no area', () => {
  assert.ok(detectAreas(floating('title')).has('inAppGuidance'));
  assert.ok(detectAreas(docked('header')).has('inAppGuidance'));
  assert.ok(!detectAreas({ tags: ['h2', 'section', 'one-floating-panel-content'] }).has('inAppGuidance'));
});

test('floating prompt title: its Prompt Version row, Aspect Title, found by Id', () => {
  const r = run('Gadget tip', floating('title')).results[0];
  assert.equal(r.key, 'prompt:0bt000000000001AAA.title');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.title, 'In-App Guidance prompt Demo Floating Tip');
  assert.equal(r.subtitle, 'The title of this prompt');
  assert.deepEqual(r.steps, ['Setup → Translation Workbench → Translate', 'Language: the language you want to translate into', 'Setup Component: Prompt Version', 'Aspect: Title', 'Find the row: Gadget tip']);
  assert.equal(r.goto.component, 'PromptVersion');
  assert.equal(r.goto.aspect, 'title');
  assert.equal(r.goto.rowId, '0bt000000000001AAA');
  assert.deepEqual(r.goto.rows, ['Gadget tip']);
  assert.ok(r.notes.includes('Translated into: French.'));
});

test('body is rich text: matched without its tags, row found as rich text', () => {
  const r = run('Check the gadget color first.', floating('body')).results[0];
  assert.equal(r.key, 'prompt:0bt000000000001AAA.body');
  assert.equal(r.goto.aspect, 'body');
  assert.equal(r.goto.rowMatch, 'richText');
  assert.equal(r.copyLabel, 'text');
  assert.equal(r.goto.rowLabel, 'Check the gadget color first.');
  assert.deepEqual(r.goto.rows, ['Check the gadget color first.', '<p>Check the gadget <b>color</b> first.</p>']);
});

test('the same button text in two prompts: the prompt title picks the one showing; the custom label is same words only', () => {
  const found = run('Got it', floating('dismiss'));
  const out = found.results;
  const hits = out.filter((r) => r.key.startsWith('prompt:'));
  assert.deepEqual(hits.map((r) => r.key), ['prompt:0bt000000000001AAA.dismiss']);
  assert.equal(hits[0].confidence, 'confirmed');
  assert.equal(hits[0].goto.aspect, 'dismissbuttonlabel');
  // Behind "Show more": a closer match exists.
  assert.ok(!out.some((r) => r.source === SOURCE.CUSTOM_LABEL));
  const label = found.more.find((r) => r.source === SOURCE.CUSTOM_LABEL);
  assert.equal(label.confidence, 'partial');
  assert.match(label.notes[0], /^Same words only: prompt text is typed in Setup → In-App Guidance/);
});

test('docked prompt: header and action button', () => {
  const h = run('Gadget help', docked('header')).results[0];
  assert.equal(h.key, 'prompt:0bt000000000002AAA.header');
  assert.equal(h.goto.aspect, 'header');
  assert.equal(h.subtitle, 'The header of this prompt');
  const a = run('Open help', docked('action')).results[0];
  assert.equal(a.key, 'prompt:0bt000000000002AAA.action');
  assert.equal(a.goto.aspect, 'actionbuttonlabel');
});

test('walkthrough step: its own row, named with its step', () => {
  const r = run('Tour step two', floating('title', 'Tour step two')).results[0];
  assert.equal(r.key, 'prompt:0bt000000000004AAA.title');
  assert.equal(r.title, 'Walkthrough Demo Tour, step 2');
  assert.equal(r.subtitle, 'The title of this walkthrough step');
  assert.ok(r.notes.includes('Step 2 of the walkthrough. Each step is its own row.'));
  assert.ok(r.notes.includes('No translations yet: the step shows this text in every language.'));
});

test('walkthrough Next and the step count: Salesforce text in the org\'s walkthrough', () => {
  const next = run('Next', floating('action', 'Tour step one')).results[0];
  assert.equal(next.source, SOURCE.SALESFORCE);
  assert.equal(next.confidence, 'confirmed');
  assert.equal(next.subtitle, "Text Salesforce adds to your org's prompt Demo Tour (walkthrough buttons Next, Back, Done)");
  const steps = run('Step 1 of 2', floating('steps', 'Tour step one')).results[0];
  assert.equal(steps.source, SOURCE.SALESFORCE);
  assert.equal(steps.subtitle, 'The step count of a walkthrough ("Step 1 of 2")');
});

test('a prompt Salesforce ships: Owned by Salesforce', () => {
  const out = run('Try the New Analytics Tab', floating('title', 'Try the New Analytics Tab')).results;
  assert.equal(out[0].source, SOURCE.SALESFORCE);
  assert.equal(out[0].confidence, 'confirmed');
  assert.equal(out[0].subtitle, 'A prompt Salesforce ships (In-App Guidance)');
});

test('viewed in French: the translation names the row; the part pointed at gives the Aspect', () => {
  const fr = { ...org, userLanguage: 'fr' };
  const t = run('Astuce gadget', floating('title', 'Astuce gadget'), fr).results[0];
  assert.equal(t.key, 'prompt:0bt000000000001AAA.title');
  assert.equal(t.confidence, 'confirmed');
  assert.equal(t.notes[0], "You view Salesforce in French: the prompt shows this row's French translation.");
  assert.deepEqual(t.goto.rows, ['Gadget tip']);
  assert.equal(t.goto.rowId, '0bt000000000001AAA');
  // "Compris" is a dismiss label of the prompt titled "Astuce gadget" in French.
  const d = run('Compris', floating('dismiss', 'Astuce gadget'), fr).results[0];
  assert.equal(d.key, 'prompt:0bt000000000001AAA.dismiss');
  assert.deepEqual(d.goto.rows, ['Got it']);
  // Not known which text was pointed at: the row is the prompt's, the Aspect is for you to pick.
  const any = run('Compris', { ...floating(null, 'Astuce gadget') }, fr).results[0];
  assert.equal(any.key, 'prompt:0bt000000000001AAA.text');
  assert.equal(any.goto.aspect, null);
  assert.equal(any.goto.rowId, undefined);
  assert.equal(any.steps.at(-1), 'Aspect: the text you pointed at (Title, Body, Action Button Label, Dismiss Button Label or Header)');
});

test('prompts not read: a context card, never Salesforce text', () => {
  const out = run('Gadget tip', floating('title'), { ...org, prompts: null }).results;
  const r = out.find((x) => x.key === 'area:inAppGuidance');
  assert.equal(r.confidence, 'context');
  assert.equal(r.goto.component, 'PromptVersion');
  assert.ok(!out.some((x) => x.source === SOURCE.SALESFORCE));
});

test('a packaged prompt says so; Edit translations is not offered (no save target)', async () => {
  const { workbenchTarget } = await import('../src/workbenchEdit.js');
  const pkg = [{ ...prompts[0], NamespacePrefix: 'acme' }];
  const r = run('Gadget tip', floating('title'), { ...org, prompts: pkg }).results[0];
  assert.match(r.notes[0], /^Comes from the "acme" package/);
  assert.equal(r.prompt, undefined);
  assert.equal(workbenchTarget(r), null);
});

test('Edit translations on a prompt card: the text\'s Translations entry, named by version label and step (issue #15)', async () => {
  const { workbenchTarget } = await import('../src/workbenchEdit.js');
  // The version's MasterLabel is the name the Translations file gives it; without one, the prompt's label.
  const labelled = [{ ...prompts[0], versions: [{ ...prompts[0].versions[0], MasterLabel: 'Demo Floating Tip v2' }] }, prompts[1], prompts[2]];
  const at = (text, hints, o = org) => workbenchTarget(run(text, hints, o).results[0]);
  assert.deepEqual(at('Gadget tip', floating('title'), { ...org, prompts: labelled }), { kind: 'prompt', name: 'Demo_Floating_Tip', tag: 'title', version: 'Demo Floating Tip v2', step: null });
  assert.deepEqual(at('Gadget tip', floating('title')), { kind: 'prompt', name: 'Demo_Floating_Tip', tag: 'title', version: 'Demo Floating Tip', step: null });
  // Each part saves its own tag: the rich-text body, the buttons, a docked prompt's header.
  assert.equal(at('Check the gadget color first.', floating('body')).tag, 'body');
  assert.equal(at('Read the guide', floating('action')).tag, 'actionButtonLabel');
  assert.equal(at('Got it', floating('dismiss')).tag, 'dismissButtonLabel');
  assert.deepEqual(at('Gadget help', docked('header')), { kind: 'prompt', name: 'Demo_Docked_Help', tag: 'header', version: 'Demo Docked Help', step: null });
  // A walkthrough step is named by its number.
  assert.deepEqual(at('Tour step two', floating('title', 'Tour step two')), { kind: 'prompt', name: 'Demo_Tour', tag: 'title', version: 'Demo Tour', step: 2 });
  // Viewed in French: the translation found names the version and the part pointed at gives the tag.
  const fr = { ...org, userLanguage: 'fr' };
  assert.deepEqual(at('Compris', floating('dismiss', 'Astuce gadget'), fr), { kind: 'prompt', name: 'Demo_Floating_Tip', tag: 'dismissButtonLabel', version: 'Demo Floating Tip', step: null });
  // Not known which text was pointed at: no edit box, Go to translation only.
  assert.equal(at('Compris', floating(null, 'Astuce gadget'), fr), null);
  // A card from elsewhere, or with a bad name, step or tag: no edit box.
  const card = (prompt, componentLabel = 'Prompt Version') => ({ key: 'prompt:0bt000000000001AAA.title', source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel }, prompt });
  const good = { name: 'Demo_Floating_Tip', version: 'Demo Floating Tip', step: null, tag: 'title' };
  assert.deepEqual(workbenchTarget(card(good)), { kind: 'prompt', ...good });
  assert.equal(workbenchTarget(card(good, 'Custom Report Type')), null, 'another Workbench component');
  assert.equal(workbenchTarget(card(undefined)), null, 'no save data');
  assert.equal(workbenchTarget(card({ ...good, name: 'acme__Tip' })), null, 'package prefix');
  assert.equal(workbenchTarget(card({ ...good, name: 'Bad Name' })), null, 'not an API name');
  assert.equal(workbenchTarget(card({ ...good, version: ' ' })), null, 'no version name');
  assert.equal(workbenchTarget(card({ ...good, step: 0 })), null, 'step 0');
  assert.equal(workbenchTarget(card({ ...good, step: '2' })), null, 'step not a number');
  assert.equal(workbenchTarget(card({ ...good, tag: 'imageAltText' })), null, 'a text the panel does not save');
});

test('a saved Workbench translation drops the prompts read, so the next lookup reads them again (issue #15)', async () => {
  const { forgetOrgCaches } = await import('../src/sfApi.js');
  let calls = 0;
  globalThis.fetch = async (u) => {
    calls++;
    const url = decodeURIComponent(u);
    const records = url.includes('FROM PromptVersionLocalization') ? [] : url.includes('FROM PromptVersion') ? [{ Id: 'V1', ParentId: 'P1', MasterLabel: 'A v1', Title: 'T' }] : [{ Id: 'P1', DeveloperName: 'A', MasterLabel: 'A' }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const session = { host: 'iag-forget.my.salesforce.com', sid: 's' };
  assert.equal((await loadPrompts(session))[0].versions[0].MasterLabel, 'A v1');
  await loadPrompts(session);
  assert.equal(calls, 3, 'read once, then from the cache');
  forgetOrgCaches(session.host);
  await loadPrompts(session);
  assert.equal(calls, 6);
});

test('groupPrompts and loadPrompts: versions and translations under their prompt; no In-App Guidance is an empty list', async () => {
  const g = groupPrompts(
    [{ Id: 'P1', DeveloperName: 'A' }],
    [{ Id: 'V1', ParentId: 'P1', Title: 'T' }, { Id: 'V9', ParentId: 'P9', Title: 'X' }],
    [{ ParentId: 'V1', Language: 'fr', Value: 'Tf' }, { ParentId: 'V9', Language: 'fr', Value: 'Xf' }]
  );
  assert.deepEqual(g, [{ Id: 'P1', DeveloperName: 'A', versions: [{ Id: 'V1', ParentId: 'P1', Title: 'T', translations: [{ Language: 'fr', Value: 'Tf' }] }] }]);
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const records = url.includes('FROM Prompt ') || url.endsWith('FROM Prompt')
      ? [{ Id: 'P1', DeveloperName: 'A', MasterLabel: 'A', NamespacePrefix: null }]
      : url.includes('FROM PromptVersionLocalization') ? [{ ParentId: 'V1', Language: 'fr', Value: 'Tf' }] : [{ Id: 'V1', ParentId: 'P1', Title: 'T', StepNumber: null }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadPrompts({ host: 'iag.my.salesforce.com', sid: 's' });
  assert.equal(loaded[0].versions[0].translations[0].Value, 'Tf');
  assert.equal(urls.length, 3);
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"sObject type \'Prompt\' is not supported.","errorCode":"INVALID_TYPE"}]' });
  assert.deepEqual(await loadPrompts({ host: 'iag-none.my.salesforce.com', sid: 's' }), []);
});

test('a title, body or header of the org prompt not read as typed: still that part of the prompt showing', () => {
  // A rich-text body with a list reads differently on the page than its text: the prompt title says whose it is.
  const r = run('Check the gadget color first. One. Two.', floating('body')).results[0];
  assert.equal(r.key, 'prompt:0bt000000000001AAA.body');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.confidence, 'exact');
  assert.equal(r.goto.rowId, '0bt000000000001AAA');
  // A button text no prompt has stays Salesforce text (a walkthrough's Next is the action button).
  assert.equal(run('Next', floating('action')).results[0].source, SOURCE.SALESFORCE);
});

test('inside a prompt, no card of another kind is confirmed; no org-wide search', () => {
  // A field on the list's object with the prompt title's words (the prompt shows on the Account list).
  const describes = [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, fields: [{ name: 'Gadget_Tip__c', label: 'Gadget tip', type: 'string', custom: true }] }];
  const located = locate({ text: 'Gadget tip', org, describes, hints: floating('title'), listObject: 'Account' });
  const confirmed = located.results.filter((r) => r.confidence === 'confirmed').map((r) => r.key);
  assert.deepEqual(confirmed, ['prompt:0bt000000000001AAA.title']);
  assert.equal(needsOrgWideSearch({ ...located, results: [] }, 'Gadget tip'), false);
});

test('groupPrompts: only the newest version of each step; a single-step prompt with two versions is no walkthrough', () => {
  const rows = [
    { Id: '0bs000000000009AAA', DeveloperName: 'Tip', MasterLabel: 'Tip', NamespacePrefix: null },
  ];
  const versions = [
    { Id: '0bt000000000091AAA', ParentId: '0bs000000000009AAA', Title: 'Tip title', DismissButtonLabel: 'Got it', StepNumber: null, VersionNumber: 1 },
    { Id: '0bt000000000092AAA', ParentId: '0bs000000000009AAA', Title: 'Tip title', DismissButtonLabel: 'Got it', StepNumber: null, VersionNumber: 2 },
  ];
  const grouped = groupPrompts(rows, versions, []);
  assert.deepEqual(grouped[0].versions.map((v) => v.Id), ['0bt000000000092AAA']);
  const r = run('Got it', floating('dismiss', 'Tip title'), { ...org, customLabels: [], prompts: grouped }).results[0];
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.goto.rowId, '0bt000000000092AAA');
  assert.equal(r.title, 'In-App Guidance prompt Tip');
});

test('the editor names the version and step as the Translations file does (issue #15)', async () => {
  const { promptFileVersion } = await import('../src/workbenchEdit.js');
  const rec = (inner) => `<records><fullName>fr</fullName>${inner}</records>`;
  const tour = rec('<prompts><label>Tour</label><name>Demo_Tour</name><promptVersions><name>Tour v3</name><stepNumber>1</stepNumber><title>Un</title></promptVersions><promptVersions><name>Tour v3</name><stepNumber>2</stepNumber></promptVersions></prompts>');
  const tip = rec('<prompts><name>Demo_Tip</name><promptVersions><name>Tip file name</name><title>T</title></promptVersions></prompts>');
  assert.deepEqual(promptFileVersion([tour], { name: 'Demo_Tour', version: 'Demo Tour', step: 2 }), { version: 'Tour v3', step: 2 });
  // The file's own name wins over the card's label; a single prompt the API numbered as step 1 has no step in the file.
  assert.deepEqual(promptFileVersion([tip], { name: 'Demo_Tip', version: 'Other label', step: null }), { version: 'Tip file name', step: null });
  assert.deepEqual(promptFileVersion([tip], { name: 'Demo_Tip', version: 'Other label', step: 1 }), { version: 'Tip file name', step: null });
  // Another prompt's entry, a step the file does not have, or no record: the card's own values stay.
  assert.equal(promptFileVersion([tour, tip], { name: 'Demo_Other', step: null }), null);
  assert.equal(promptFileVersion([tour], { name: 'Demo_Tour', step: 3 }), null);
  assert.equal(promptFileVersion([], { name: 'Demo_Tour', step: 1 }), null);
  // The first language without the prompt is passed over.
  assert.deepEqual(promptFileVersion([rec(''), tour], { name: 'Demo_Tour', step: 1 }), { version: 'Tour v3', step: 1 });
});

test('an org that refuses PromptVersion.MasterLabel still gets its prompts (issue #15)', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    if (url.includes('MasterLabel, Title')) return { ok: false, status: 400, text: async () => '[{"message":"No such column \'MasterLabel\' on entity \'PromptVersion\'.","errorCode":"INVALID_FIELD"}]' };
    const records = url.includes('FROM PromptVersionLocalization') ? [] : url.includes('FROM PromptVersion') ? [{ Id: 'V1', ParentId: 'P1', Title: 'T' }] : [{ Id: 'P1', DeveloperName: 'A', MasterLabel: 'A' }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadPrompts({ host: 'iag-nolabel.my.salesforce.com', sid: 's' });
  assert.equal(loaded[0].versions[0].Title, 'T');
  assert.ok(urls.some((u) => u.includes('FROM PromptVersion') && !u.includes('MasterLabel')));
});
