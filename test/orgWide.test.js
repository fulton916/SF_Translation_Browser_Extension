// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Org-wide search (#24): page layout sections and buttons of every object, from the org index
// (src/orgIndex.js). Fake data in the shape loadOrgIndex returns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, needsOrgWideSearch, SOURCE } from '../src/locator.js';
import { workbenchTarget } from '../src/workbenchEdit.js';

const account = { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, quickActions: [], recordTypeInfos: [], fields: [{ name: 'Name', label: 'Account Name', type: 'string', picklistValues: [] }] };
const orgIndex = {
  at: Date.now() - 3 * 3600 * 1000,
  warnings: [],
  layouts: [
    // sections: names an admin typed (customLabel true); standardSections: Salesforce's own (customLabel false).
    { object: 'Account', layout: 'Account Layout', sections: ['SFTL Partner Info', 'Shared Notes'], standardSections: ['Account Information', 'System Information'] },
    { object: 'Account', layout: 'Account (Sales) Layout', sections: ['Shared Notes'], standardSections: ['Account Information', 'System Information'] },
    { object: 'SFTL_Widget__c', layout: 'Widget Layout', sections: ['Widget Basics', 'Shared Notes'], standardSections: ['System Information'] },
  ],
  // Shape of loadOrgIndex's flows (dev org SFTL_Widget_Intake, its active version read with readMetadata).
  flows: [
    {
      name: 'SFTL_Widget_Intake',
      label: 'SFTL Widget Intake',
      id: '300000000000001AAA',
      processType: 'Flow',
      version: 2,
      active: true,
      newest: true,
      screens: [
        {
          name: 'Intake_Screen',
          label: 'Widget Intake',
          fields: [
            { name: 'Intro_Text', fieldType: 'DisplayText', fieldText: '<p>Tell us about the widget.</p>', helpText: null, errorMessage: null },
            { name: 'Widget_Nickname', fieldType: 'InputField', fieldText: 'Widget Nickname', helpText: null, errorMessage: null },
          ],
          backButtonLabel: 'Go Back Now',
          nextOrFinishButtonLabel: 'Send Widget',
        },
      ],
      choices: [],
      stages: [],
      customErrors: [],
    },
  ],
  buttons: [
    { name: 'Ship_It', label: 'Ship It', object: 'SFTL_Widget__c', namespace: null },
    { name: 'Show_It', label: 'Show It', object: 'Account', namespace: 'acme' },
  ],
  // Shape of loadFieldSets (dev org, issue #18).
  fieldSets: [
    { name: 'SFTL_Contact_Info', label: 'SFTL Contact Info', object: 'Account', namespace: null },
    { name: 'SFTL_Widget_Summary', label: 'Widget Summary', object: 'SFTL_Widget__c', namespace: null },
    { name: 'Map_Fields', label: 'Map Fields', object: 'Account', namespace: 'acme' },
  ],
  // Shape of loadSharingReasons (dev org, issue #19).
  sharingReasons: [{ object: 'SFTL_Widget__c', name: 'SFTL_Partner_Access', label: 'SFTL Partner Access' }],
  // Shape of loadWorkflowTasks (dev org, issue #20).
  workflowTasks: [{ object: 'SFTL_Widget__c', name: 'SFTL_Review_Widget', subject: 'SFTL Review the widget' }],
};
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  customLabels: [],
  labelTranslations: [],
  objects: [
    { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false },
    { name: 'SFTL_Widget__c', label: 'Widget', labelPlural: 'Widgets', custom: true },
  ],
  orgIndex,
};
const headerHints = { tags: ['span', 'button', 'h3', 'records-record-layout-section', 'records-record-layout-block'] };
const run = (text, hints = {}, o = org) => locate({ text, hints, org: o, describes: [account], pageUrls: ['https://x.lightning.force.com/lightning/r/Account/001000000000001AAA/view'] });

test('a section header from another object gets that object\'s Layout Section location', () => {
  const out = run('Widget Basics', headerHints);
  assert.equal(out.results.some((r) => r.key === 'area:layoutSection'), false, 'the card for this page\'s object is replaced');
  const r = out.results[0];
  assert.equal(r.key, 'section:SFTL_Widget__c.Widget Basics');
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.subtitle, 'In the Widget page layout Widget Layout');
  assert.ok(r.steps.includes('Setup Component: Layout Section'));
  assert.ok(r.steps.includes('Object: Widget'));
  assert.deepEqual([r.goto.component, r.goto.object, r.goto.rows], ['LayoutSection', 'SFTL_Widget__c', ['Widget Basics']]);
  assert.equal(r.notes[0], 'This section is not in the Account page layouts.');
});

test('a section header of this page\'s object keeps its card and names its layouts', () => {
  const out = run('Shared Notes', headerHints);
  const r = out.results.find((x) => x.key === 'area:layoutSection');
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.goto.object, 'Account');
  assert.equal(r.notes[0], 'In the Account page layouts: Account Layout, Account (Sales) Layout.');
  assert.equal(out.results.some((x) => x.key.startsWith('section:')), false);
});

test('a section name in several objects\' layouts: one card per object, none confirmed', () => {
  const out = run('Shared Notes', { tags: ['span', 'c-some-component'] });
  const cards = out.results.filter((x) => x.key.startsWith('section:'));
  assert.deepEqual(cards.map((c) => [c.goto.object, c.confidence]), [['Account', 'exact'], ['SFTL_Widget__c', 'exact']]);
  assert.match(cards[0].notes.join(' '), /Each layout has its own copy/);
});

test('a header with the same name on two other objects is not confirmed', () => {
  const two = { ...org, orgIndex: { ...orgIndex, layouts: [...orgIndex.layouts, { object: 'Case', layout: 'Case Layout', sections: ['Widget Basics'] }] } };
  const cards = run('Widget Basics', headerHints, two).results.filter((x) => x.key.startsWith('section:'));
  assert.deepEqual(cards.map((c) => c.confidence), ['exact', 'exact']);
});

test('a confirmed section card makes same-text custom labels partial', () => {
  const withLabel = { ...org, customLabels: [{ Id: '101000000000001AAA', Name: 'Widget_Basics', MasterLabel: 'Widget Basics', NamespacePrefix: null, Value: 'Widget Basics', Language: 'en_US' }] };
  const out = run('Widget Basics', headerHints, withLabel);
  const label = [...out.results, ...out.more].find((x) => x.source === SOURCE.CUSTOM_LABEL);
  assert.equal(label.confidence, 'partial');
});

test('a button label anywhere in the org gets its Button and Link Label location', () => {
  const r = run('Ship It').results.find((x) => x.key === 'btn:SFTL_Widget__c.Ship_It');
  assert.equal(r.confidence, 'exact');
  assert.deepEqual([r.goto.component, r.goto.object, r.goto.rows], ['WebLink', 'SFTL_Widget__c', ['Ship_It', 'Ship It']]);
  assert.ok(r.steps.includes('Find the row: Ship It (Ship_It)'));
});

test('a packaged button goes to Override, named with its namespace', () => {
  const r = run('Show It').results.find((x) => x.key === 'btn:Account.acme__Show_It');
  assert.equal(r.source, SOURCE.OVERRIDE);
  assert.equal(r.goto.package, 'acme');
});

test('the button you pointed at keeps its confirmed page-metadata card', () => {
  const out = run('Ship It', { selectionNames: ['sfdc:CustomButton.SFTL_Widget__c.Ship_It'] });
  const cards = out.results.filter((x) => x.key === 'btn:SFTL_Widget__c.Ship_It');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].confidence, 'confirmed');
});

test('button and link cards get the panel edit box (issue #13)', () => {
  const want = { kind: 'webLink', object: 'SFTL_Widget__c', name: 'Ship_It' };
  // The org-wide card and the confirmed page-metadata card give the same save target.
  assert.deepEqual(workbenchTarget(run('Ship It').results.find((x) => x.key === 'btn:SFTL_Widget__c.Ship_It')), want);
  const pointed = run('Ship It', { selectionNames: ['sfdc:CustomButton.SFTL_Widget__c.Ship_It'] }).results.find((x) => x.key === 'btn:SFTL_Widget__c.Ship_It');
  assert.deepEqual(workbenchTarget(pointed), want);
  // A package's button keeps Go to translation (Override page).
  assert.equal(workbenchTarget(run('Show It').results.find((x) => x.key === 'btn:Account.acme__Show_It')), null);
  const card = (key, object, componentLabel = 'Button and Link Label') => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel, object } });
  assert.equal(workbenchTarget(card('btn:Account.acme__Show_It', 'Account')), null, 'package prefix');
  assert.equal(workbenchTarget(card('btn:Account.Ship_It', 'Contact')), null, 'the card names another object');
  assert.equal(workbenchTarget(card('btn:Account.Ship_It', 'Account', 'Action')), null, 'another Workbench component');
  assert.equal(workbenchTarget(card('btn:Account.Bad Name', 'Account')), null, 'not an API name');
  assert.equal(workbenchTarget(card('btn:Ship_It', 'Account')), null, 'no object in the key');
  // Home page links and activity buttons keep Go to translation (WebLink.PageOrSobjectType is not an object file).
  for (const page of ['CustomPageItem', 'Activity', 'Task', 'Event']) assert.equal(workbenchTarget(card(`btn:${page}.Wiki`, page)), null, page);
  assert.deepEqual(workbenchTarget(card('btn:Account.Wiki', 'Account')), { kind: 'webLink', object: 'Account', name: 'Wiki' }, 'a standard object');
});

test('no org-wide data: no org-wide cards, and the help names Layout Section and buttons', () => {
  assert.equal(run('Widget Basics', {}, { ...org, orgIndex: null }).results.some((x) => x.key.startsWith('section:')), false);
  const out = run('zzqx nothing here', {}, { ...org, orgIndex: null });
  assert.match(out.notFoundHelp[1], /Layout Section, Flow, Lookup Filter, Button and Link Label/);
});

test('org-wide data searched and nothing found: the help says so', () => {
  const out = run('zzqx nothing here');
  assert.equal(out.results.length, 0);
  assert.match(out.notFoundHelp[0], /path guidance, or the page layout sections, custom buttons, screen flows, field sets, Apex sharing reasons and workflow task subjects of the whole org\.$/);
  assert.equal(out.notFoundHelp[1], 'Other places to check in Translation Workbench: Lookup Filter, Report, Dashboard.');
});

test('needsOrgWideSearch: nothing confirmed, or a layout section header', () => {
  assert.equal(needsOrgWideSearch({ results: [{ confidence: 'exact' }], areas: [] }, 'Ship It'), true);
  assert.equal(needsOrgWideSearch({ results: [{ confidence: 'confirmed' }], areas: [] }, 'Ship It'), false);
  assert.equal(needsOrgWideSearch({ results: [{ confidence: 'confirmed' }], areas: ['layoutSection'] }, 'Widget Basics'), true);
  assert.equal(needsOrgWideSearch({ results: [], areas: [] }, '  '), false);
});

test("this object's layouts not read: its card stays, other objects are listed next to it", () => {
  const noAccount = { ...org, orgIndex: { ...orgIndex, layouts: orgIndex.layouts.filter((l) => l.object !== 'Account') } };
  const out = run('Widget Basics', headerHints, noAccount);
  assert.equal(out.results.find((x) => x.key === 'area:layoutSection').confidence, 'confirmed');
  assert.equal(out.results.find((x) => x.key === 'section:SFTL_Widget__c.Widget Basics').confidence, 'exact');
});

test('layouts not read: the help does not say they were searched', () => {
  const out = run('zzqx nothing here', {}, { ...org, orgIndex: { ...orgIndex, layouts: null } });
  assert.doesNotMatch(out.notFoundHelp[0], /page layout sections/);
  assert.match(out.notFoundHelp[1], /Layout Section/);
});

const flowHints = { tags: ['p', 'lightning-formatted-rich-text', 'flowruntime-display-text-lwc', 'flowruntime-screen-field', 'flowruntime-flow'] };

test('flow screen text from a flow that is not on a Lightning page gets its Flow location', () => {
  const out = run('Tell us about the widget.', flowHints);
  assert.equal(out.results.some((r) => r.key === 'area:flow'), false, 'the generic flow card is replaced');
  const r = out.results[0];
  assert.equal(r.key, 'flow:SFTL_Widget_Intake.Intake_Screen.Intro_Text: Display Text');
  assert.equal(r.confidence, 'confirmed');
  assert.ok(r.steps.includes('Setup Component: Flow'));
  assert.ok(r.steps.includes('Flow Type: Screen Flow'));
  assert.ok(r.steps.includes('Flow Version: 2'));
  assert.ok(r.steps.includes('Flow: SFTL Widget Intake'));
  assert.ok(r.steps.includes('Screen Component: Intro_Text'));
  assert.ok(r.steps.includes('Aspect: Description'));
  assert.deepEqual([r.goto.component, r.goto.flow.name, r.goto.flow.screen], ['FlowDefinition', 'SFTL_Widget_Intake', 'Widget Intake']);
  assert.deepEqual(r.notes, ['This text is the Display Text of Intake_Screen.Intro_Text in the flow SFTL Widget Intake.', 'Found by the org-wide search of screen flows.']);
});

test('a flow input label found anywhere in the org is an exact match', () => {
  const r = run('Widget Nickname').results.find((x) => x.key === 'flow:SFTL_Widget_Intake.Intake_Screen.Widget_Nickname: Field Label');
  assert.equal(r.confidence, 'exact');
  assert.ok(r.steps.includes('Aspect: Field Label'));
});

test('a few words of a flow text are not matched org-wide', () => {
  assert.equal(run('about the widget').results.some((x) => x.key.startsWith('flow:')), false);
});

test('the flow on this page already explained the text: no org-wide flow cards', () => {
  const pageFlow = { page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: 'SFTL_Widget_Intake' }, flow: orgIndex.flows[0] };
  const out = locate({ text: 'Widget Nickname', hints: flowHints, org, describes: [account], pageComponent: pageFlow });
  const cards = out.results.filter((x) => x.key.startsWith('flow:'));
  assert.equal(cards.length, 1);
  assert.match(cards[0].notes[0], /^The flow on this page is SFTL Widget Intake/);
});

const otherFlow = {
  name: 'SFTL_Other',
  label: 'SFTL Other',
  screens: [{ name: 'S1', label: 'Other Screen', fields: [{ name: 'Nick', fieldType: 'InputField', fieldText: 'Widget Nickname', helpText: null }] }],
};

test('text from a subflow: the page flow was read and lacks it, so the other flow is confirmed', () => {
  const emptyFlow = { name: 'SFTL_Parent', label: 'SFTL Parent', screens: [] };
  const pageFlow = { page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: 'SFTL_Parent' }, flow: emptyFlow };
  const out = locate({ text: 'Tell us about the widget.', hints: flowHints, org, describes: [account], pageComponent: pageFlow });
  assert.equal(out.results.some((r) => r.key === 'area:flow'), false);
  assert.equal(out.results[0].key, 'flow:SFTL_Widget_Intake.Intake_Screen.Intro_Text: Display Text');
  assert.equal(out.results[0].confidence, 'confirmed');
});

test('the same text in two flows: the flow the page names is confirmed', () => {
  const two = { ...org, orgIndex: { ...orgIndex, flows: [...orgIndex.flows, otherFlow] } };
  const pageFlow = { page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: 'SFTL_Other' }, flow: null };
  const cards = locate({ text: 'Widget Nickname', hints: flowHints, org: two, describes: [account], pageComponent: pageFlow }).results.filter((r) => r.key.startsWith('flow:'));
  assert.deepEqual(cards.map((c) => [c.goto.flow.name, c.confidence]), [['SFTL_Other', 'confirmed'], ['SFTL_Widget_Intake', 'exact']]);
  const none = run('Widget Nickname', flowHints, two).results.filter((r) => r.key.startsWith('flow:'));
  assert.deepEqual(none.map((c) => c.confidence), ['exact', 'exact']);
});

test("a standard section name of this page's object is Salesforce text, not a Layout Section row", () => {
  const out = run('Account Information', headerHints);
  assert.equal(out.results.some((x) => x.key === 'area:layoutSection' || x.key.startsWith('section:')), false);
  const r = out.results[0];
  assert.equal(r.key, 'sfsection:Account.account information');
  assert.equal(r.source, SOURCE.SALESFORCE);
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.subtitle, 'A standard section name in the Account page layouts');
  assert.match(r.steps[1], /rename the section\. A renamed section is listed in Translation Workbench → Layout Section\.$/);
});

test('standard section names are not matched on other objects', () => {
  assert.equal(run('System Information', { tags: ['span', 'c-some-component'] }).results.some((x) => x.key.startsWith('section:')), false);
});

test('another language: a translated section header finds its master name and layouts', () => {
  const fr = { ...org, userLanguage: 'fr', orgIndex: { ...orgIndex, sectionTranslations: [{ object: 'SFTL_Widget__c', layout: 'Widget Layout', section: 'Widget Basics', label: 'Bases du widget' }] } };
  const out = run('Bases du widget', headerHints, fr);
  const r = out.results[0];
  assert.equal(r.key, 'section:SFTL_Widget__c.Widget Basics');
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.title, 'Page layout section: Widget Basics');
  assert.deepEqual(r.goto.rows, ['Widget Basics', 'Bases du widget']);
  assert.equal(r.notes[0], `"Bases du widget" is the French translation of this section's master name "Widget Basics".`);
});

test('a custom flow footer button label gets its Flow → Screen Info location', () => {
  const r = run('Send Widget').results.find((x) => x.key.startsWith('flow:'));
  assert.equal(r.key, 'flow:SFTL_Widget_Intake.Intake_Screen: Next or Finish Button Label');
  assert.equal(r.confidence, 'exact');
  assert.equal(r.title, 'Flow text: Next or Finish Button Label');
  assert.equal(r.subtitle, 'Flow SFTL Widget Intake, active version 2 · SFTL_Widget_Intake.Intake_Screen: Next or Finish Button Label');
  assert.deepEqual(r.steps.slice(-6), ['Flow Type: Screen Flow', 'Flow: SFTL Widget Intake', 'Flow Component: Screen Info', 'Flow Version: 2', 'Aspect: Next or Finish Button Label', 'Find the row: Send Widget']);
  assert.deepEqual(r.goto.flow, { label: 'SFTL Widget Intake', name: 'SFTL_Widget_Intake', id: '300000000000001AAA', type: 'Screen Flow', version: 2, component: 'Screen Info', aspect: 'Next or Finish Button Label' });
  assert.deepEqual(r.goto.rows, ['Send Widget']);
  assert.equal(r.goto.rowWith, 'Widget Intake', 'the screen picks the row when several share the text');
});

test('pointed at a custom footer button in the running flow: its card is confirmed', () => {
  const navHints = { tags: ['button', 'flowruntime-navigation-bar', 'flowruntime-flow'] };
  const pageFlow = { page: 'P', id: 'c1', component: 'flowruntime:interview', props: { flowName: 'SFTL_Widget_Intake' }, flow: orgIndex.flows[0] };
  const out = locate({ text: 'Go Back Now', hints: navHints, org, describes: [account], pageComponent: pageFlow });
  assert.equal(out.results.some((r) => r.key === 'area:flow' || r.key === 'sfdctext:flowNavigation'), false);
  assert.equal(out.results[0].key, 'flow:SFTL_Widget_Intake.Intake_Screen: Back Button Label');
  assert.equal(out.results[0].confidence, 'confirmed');
});

test('a flow run on its own page (/flow/Name): a custom footer button label replaces the Salesforce text card', () => {
  const navHints = { tags: ['button', 'flowruntime-navigation-bar', 'flowruntime-flow'] };
  const out = run('Send Widget', navHints);
  assert.equal(out.results.some((r) => r.key === 'sfdctext:flowNavigation'), false);
  assert.equal(out.results[0].key, 'flow:SFTL_Widget_Intake.Intake_Screen: Next or Finish Button Label');
  assert.equal(out.results[0].confidence, 'confirmed');
});

test("a footer label that is one of Salesforce's own button names keeps the Salesforce text card", () => {
  const navHints = { tags: ['button', 'flowruntime-navigation-bar', 'flowruntime-flow'] };
  const flow = orgIndex.flows[0];
  const withNext = { ...org, orgIndex: { ...orgIndex, flows: [{ ...flow, screens: [{ ...flow.screens[0], backButtonLabel: null, nextOrFinishButtonLabel: 'Next' }] }] } };
  const out = run('Next', navHints, withNext);
  assert.ok(out.results.some((r) => r.key === 'sfdctext:flowNavigation'));
  assert.equal(out.results.find((r) => r.key.startsWith('flow:')).confidence, 'exact');
});

test('a standard section name you pointed at makes same-text custom labels partial', () => {
  const withLabel = { ...org, customLabels: [{ Id: '101000000000002AAA', Name: 'Account_Information', MasterLabel: 'Account Information', NamespacePrefix: null, Value: 'Account Information', Language: 'en_US' }] };
  const out = run('Account Information', headerHints, withLabel);
  assert.equal(out.results[0].key, 'sfsection:Account.account information');
  const label = [...out.results, ...out.more].find((x) => x.source === SOURCE.CUSTOM_LABEL);
  assert.equal(label.confidence, 'partial');
});

// ---------- field set labels (issue #18) ----------

test('a field set label gets its Translate → Field Set row, by object and master label', () => {
  const out = run('Widget Summary');
  const r = out.results.find((x) => x.key === 'fs:SFTL_Widget__c.SFTL_Widget_Summary');
  assert.ok(r, out.results.map((x) => x.key).join(', '));
  assert.equal(r.confidence, 'exact');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.title, 'Field set: Widget Summary');
  assert.equal(r.subtitle, 'A field set on Widget (SFTL_Widget_Summary)');
  assert.deepEqual([r.goto.page, r.goto.component, r.goto.componentLabel, r.goto.object, r.goto.objectLabel, r.goto.aspect, r.goto.rows], ['workbench', 'FieldSet', 'Field Set', 'SFTL_Widget__c', 'Widget', null, ['Widget Summary']]);
  assert.ok(r.steps.includes('Setup Component: Field Set') && r.steps.includes('Object: Widget') && r.steps.includes('Find the row: Widget Summary'));
  assert.equal(r.copy, 'SFTL_Widget__c.SFTL_Widget_Summary');
  assert.equal(r.notes.at(-1), 'Found by the org-wide search of field sets.');
});

test('a field set label in another language matches its translation and names the master label', () => {
  const fr = { ...org, userLanguage: 'fr', orgIndex: { ...orgIndex, fieldSetTranslations: [{ object: 'Account', name: 'SFTL_Contact_Info', label: 'Coordonnées SFTL' }] } };
  const r = run('Coordonnées SFTL', {}, fr).results.find((x) => x.key === 'fs:Account.SFTL_Contact_Info');
  assert.ok(r);
  assert.deepEqual(r.goto.rows, ['SFTL Contact Info'], 'the Translate page lists the master label');
  assert.equal(r.notes[0], '"Coordonnées SFTL" is the French translation of this field set\'s label "SFTL Contact Info".');
  // The master label still matches when viewing French, with no translation note.
  const m = run('SFTL Contact Info', {}, fr).results.find((x) => x.key === 'fs:Account.SFTL_Contact_Info');
  assert.ok(m && !/translation of this field set/.test(m.notes[0]));
});

test('a package field set: its namespaced name, and Translate with the package note', () => {
  const r = run('Map Fields').results.find((x) => x.key === 'fs:Account.acme__Map_Fields');
  assert.ok(r);
  assert.equal(r.copy, 'Account.acme__Map_Fields');
  assert.ok(r.notes.some((n) => /"acme" package/.test(n)));
});

test('field sets not read: not named as searched, and Field Set is a place to check', () => {
  const out = run('zzqx nothing here', {}, { ...org, orgIndex: { ...orgIndex, fieldSets: null } });
  assert.match(out.notFoundHelp[0], /custom buttons, screen flows, Apex sharing reasons and workflow task subjects of the whole org\.$/);
  assert.equal(out.notFoundHelp[1], 'Other places to check in Translation Workbench: Lookup Filter, Field Set, Report, Dashboard.');
});

// Issue #137: one kind shows 5 cards; the rest are kept with their count, for the panel to list on request.
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1));
const buttonsNamed = (n) => many(n, (i) => ({ name: `Details_${i}`, label: 'Details', object: 'Account', namespace: null }));
const withIndex = (over) => ({ ...org, orgIndex: { ...orgIndex, layouts: [], flows: [], buttons: [], fieldSets: [], sharingReasons: [], workflowTasks: [], ...over } });

test('9 matching buttons: 5 cards, and the other 4 kept with the count of 9 (#137)', () => {
  const out = run('Details', {}, withIndex({ buttons: buttonsNamed(9) }));
  assert.equal(out.results.length, 5);
  assert.deepEqual(out.overflow.map((k) => [k.kind, k.total, k.cards.length]), [['custom buttons and links', 9, 4]]);
  const all = [...out.results, ...out.overflow[0].cards];
  assert.equal(new Set(all.map((r) => r.key)).size, 9, 'every button can be listed');
  assert.ok(all.every((r) => r.goto && r.linkText !== undefined && !('group' in r)), 'a held-back card is a whole card');
});

test('5 matches of a kind are all shown, with nothing held back (#137)', () => {
  const out = run('Details', {}, withIndex({ buttons: buttonsNamed(5) }));
  assert.equal(out.results.length, 5);
  assert.deepEqual(out.overflow, []);
});

test('the button pointed at is shown first and counts as one of the 9 (#137)', () => {
  const out = run('Details', { selectionNames: ['sfdc:CustomButton.Account.Details_9'] }, withIndex({ buttons: buttonsNamed(9) }));
  assert.equal(out.results[0].key, 'btn:Account.Details_9');
  assert.equal(out.results[0].confidence, 'confirmed');
  assert.equal(out.overflow[0].total, 9);
  assert.equal(out.results.filter((r) => r.key.startsWith('btn:')).length, 5);
});

test('every org-wide kind has its own count: sections, flows, field sets, sharing reasons, workflow tasks (#137)', () => {
  const objects = many(6, (i) => `SFTL_O${i}__c`);
  const out = run('Details', {}, withIndex({
    layouts: objects.map((object) => ({ object, layout: `${object} Layout`, sections: ['Details'], standardSections: [] })),
    flows: many(7, (i) => ({ ...orgIndex.flows[0], name: `SFTL_Flow_${i}`, screens: [{ name: 'S', label: 'S', fields: [{ name: 'T', fieldType: 'DisplayText', fieldText: 'Details', helpText: null, errorMessage: null }] }] })),
    fieldSets: objects.map((object) => ({ object, name: 'Details_Set', label: 'Details', namespace: null })),
    sharingReasons: objects.map((object) => ({ object, name: 'Details_Reason', label: 'Details' })),
    workflowTasks: many(8, (i) => ({ object: 'SFTL_Widget__c', name: `Task_${i}`, subject: 'Details' })),
  }));
  assert.deepEqual(out.overflow.map((k) => `${k.total - k.cards.length} of ${k.total} ${k.kind}`).sort(), [
    '5 of 6 Apex sharing reasons',
    '5 of 6 field sets',
    '5 of 6 page layout sections',
    '5 of 7 screen flows',
    '5 of 8 workflow task subjects',
  ]);
  assert.equal(out.results.length, 25);
});

test("a match on the page's object is among the 5 shown, however late it sorts (#137)", () => {
  const others = many(8, (i) => ({ name: `Details_${i}`, label: 'Details', object: `AAA_${i}__c`, namespace: null }));
  const out = run('Details', {}, withIndex({ buttons: [...others, { name: 'Details_9', label: 'Details', object: 'Account', namespace: null }] }));
  assert.equal(out.results.length, 5);
  assert.ok(out.results.some((r) => r.key === 'btn:Account.Details_9'));
  assert.equal(out.overflow[0].total, 9);
  assert.equal(out.overflow[0].cards.length, 4);
});
