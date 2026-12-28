// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// #63: tabs of the record page Salesforce provides (no Lightning record page of its own) and utility items that show
// Salesforce's name. Element paths and page tags are the real ones from the dev org (Dec 2026), checked with the user
// language set to French: the tabs showed Activité, Détails, Associé; To Do List and History stayed in English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, SOURCE } from '../src/locator.js';
import { rowFor } from '../src/pageCheck.js';

const lbl = (Id, Name, Value) => ({ Id, Name, MasterLabel: Name, NamespacePrefix: null, Value, Language: 'en_US' });
const org = {
  userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], tabs: [], apps: [], validationRules: [],
  objects: [{ name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false }],
  customLabels: [lbl('101D00000000070', 'Demo_Details', 'Details')],
};
const DEFAULT_TAG = 'forcegenerated-flexipage_opportunity_rec_l_opportunity__view_js___lmt___946684800000';
const tabPath = ['a', 'li', 'ul', 'lightning-tab-bar', 'div', 'lightning-tabset', 'div', 'flexipage-tabset2', 'flexipage-component2'];
const tabHints = (id, flexipage = DEFAULT_TAG) => ({ tags: tabPath, tabRole: 'tab', flexipage, componentIds: [id, 'flexipage_tabset'] });

test('#63: a tab on the record page Salesforce provides is Salesforce text, not Admin work required', () => {
  for (const [text, id] of [['Activity', 'activityTabTab'], ['Details', 'detailTabTab'], ['Related', 'relatedListTabTab'], ['Related', 'relatedListsTabTab'], ['Feed', 'collaborateTabTab']]) {
    const out = locate({ text, org, describes: [], hints: tabHints(id) });
    const r = out.results[0];
    assert.equal(r.key, 'sfdcname:defaultPageTab', text);
    assert.equal(r.source, SOURCE.SALESFORCE, text);
    assert.equal(r.confidence, 'confirmed', text);
    assert.ok(![...out.results, ...out.more].some((x) => x.key === 'area:lightningPageTab'), text);
    assert.ok(![...out.results, ...out.more].some((x) => x.source === SOURCE.NOT_TRANSLATABLE), text);
  }
});

test('#63: a custom label with the same words is not the source of a default page tab', () => {
  const out = locate({ text: 'Details', org, describes: [], hints: tabHints('detailTabTab') });
  assert.equal(out.results[0].key, 'sfdcname:defaultPageTab');
  const label = [...out.results, ...out.more].find((x) => x.source === SOURCE.CUSTOM_LABEL);
  assert.ok(!label || label.confidence !== 'confirmed');
});

test('#63: either sign is enough (page tag, or a standard tab id when the tag was not seen)', () => {
  assert.equal(locate({ text: 'Details', org, describes: [], hints: tabHints('detailTabTab', null) }).results[0].key, 'sfdcname:defaultPageTab');
  assert.equal(locate({ text: 'Details', org, describes: [], hints: tabHints('someTab', DEFAULT_TAG) }).results[0].key, 'sfdcname:defaultPageTab');
});

test('#63: a tab on a custom Lightning page whose metadata was not read keeps the Lightning page tab card', () => {
  const out = locate({ text: 'Workshop', org, describes: [], hints: tabHints('flexipage_tab2Tab', 'forcegenerated-flexipage_demo_opportunity_page_opportunity__view_js___lmt___1796748786000') });
  assert.ok(out.results.some((r) => r.key === 'area:lightningPageTab'));
});

test('#63: Check this page shows a default page tab as Owned by Salesforce', () => {
  const out = locate({ text: 'Activity', org, describes: [], hints: tabHints('activityTabTab') });
  assert.equal(rowFor({ text: 'Activity' }, out).status, 'salesforce');
});

// Utility bar: span.itemTitle < button < div[oneUtilityBarItem] < … (the bar button), and the open panel's title.
const barItem = (id) => ({
  tags: ['span', 'button', 'div', 'ul', 'div', 'section'],
  auraClasses: ['uiButton', 'oneUtilityBarItem', 'flexipageComponent', 'oneUtilityBarContent', 'oneUtilityBarContainer', 'flexipagePage'],
  sfComponents: id.startsWith('runtime_') ? [id] : [], componentIds: [id],
});
const salesBar = {
  app: 'Sales Console', page: 'Sales Console Utility Bar', current: true,
  items: [
    { id: 'runtime_sales_todo_list_unifiedToDoListAuraWrapper', component: 'runtime_sales_todo_list:unifiedToDoListAuraWrapper', label: null },
    { id: 'console_history', component: 'console:history', label: null },
  ],
};
const NOT_TRANSLATED = /does not translate it: it shows in English whatever the user's language/;

test('#63: utility bar buttons with Salesforce\'s name say Salesforce does not translate them', () => {
  for (const [text, id, o] of [['To Do List', 'runtime_sales_todo_list_unifiedToDoListAuraWrapper', org], ['To Do List', 'runtime_sales_todo_list_unifiedToDoListAuraWrapper', { ...org, utilityBars: [salesBar] }], ['History', 'console_history', { ...org, utilityBars: [salesBar] }]]) {
    const r = locate({ text, org: o, describes: [], hints: barItem(id) }).results[0];
    assert.equal(r.key, 'sfdctext:utilityBar', text);
    assert.equal(r.source, SOURCE.SALESFORCE, text);
    assert.equal(r.steps.length, 1, text);
    assert.match(r.steps[0], NOT_TRANSLATED, text);
    assert.doesNotMatch(r.steps[0], /writes and translates/, text);
  }
});

test('#63: the open To Do List panel title says the same (French: still "To Do List")', () => {
  const panel = { tags: ['h2', 'div', 'div', 'div', 'section'], auraClasses: ['oneUtilityBarPanel', 'oneUtilityBarContainer', 'flexipagePage'], utilityPanelComponent: 'runtime_sales_todo_listUnifiedToDoListAuraWrapper' };
  const r = locate({ text: 'To Do List', org: { ...org, userLanguage: 'fr' }, describes: [], hints: panel }).results[0];
  assert.equal(r.key, 'sfdctext:utilityBar');
  assert.match(r.steps[0], NOT_TRANSLATED);
});

test('#63: a translated name on screen keeps the plain Salesforce text step (no "sees it in English")', () => {
  const panel = { tags: ['h2', 'div', 'div', 'div', 'section'], auraClasses: ['oneUtilityBarPanel', 'oneUtilityBarContainer', 'flexipagePage'], utilityPanelComponent: 'runtime_sales_todo_listUnifiedToDoListAuraWrapper' };
  const r = locate({ text: 'Liste de tâches', org: { ...org, userLanguage: 'fr' }, describes: [], hints: panel }).results[0];
  assert.equal(r.key, 'sfdctext:utilityBar');
  assert.doesNotMatch(r.steps[0], NOT_TRANSLATED);
  // An item whose English name is not known: the plain step too.
  const bar = { ...salesBar, items: [{ id: 'example_item', component: 'example:item', label: null }] };
  const other = locate({ text: 'Example Item', org: { ...org, utilityBars: [bar] }, describes: [], hints: barItem('example_item') }).results[0];
  assert.equal(other.key, 'sfdctext:utilityBar');
  assert.doesNotMatch(other.steps[0], NOT_TRANSLATED);
});

test('#63: the standard tab id is found even when a nearer component id comes first', () => {
  const hints = { ...tabHints('detailTabTab', null), componentIds: ['someInnerId', 'detailTabTab', 'flexipage_tabset'] };
  assert.equal(locate({ text: 'Details', org, describes: [], hints }).results[0].key, 'sfdcname:defaultPageTab');
});
