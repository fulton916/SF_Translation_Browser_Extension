// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// #98: field labels in related list tiles ("Stage:", "Amount:", "Close Date:") of the standard Related Lists
// component. Its page metadata names no list (force_relatedListContainer), and the row's path does not hold the
// title link, so the list was unknown and the labels found no match. Markup as seen on the dev org Account page
// (Dec 2026); made-up record Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/pointerTarget.js';
import { locate, rowListName, SOURCE } from '../src/locator.js';

const { relatedListApiNear } = globalThis.sftlPointer;

// Fake elements: tagName, attributes, children and an optional shadow root, parents linked for the path.
function el(tag, attrs = {}, children = [], shadow = null) {
  const e = { nodeType: 1, tagName: tag.toUpperCase(), children, getAttribute: (n) => attrs[n] ?? null };
  if (shadow) e.shadowRoot = { children: shadow };
  for (const c of [...children, ...(shadow || [])]) c.parent = e;
  return e;
}
const pathOf = (e) => {
  const out = [];
  for (let n = e; n; n = n.parent) out.push(n);
  return out;
};

/** One related list as the Related Lists component draws it: header link, View All link, one tile. */
function relatedList(api, label) {
  const dt = el('dt', {}, []);
  const tile = el('lst-related-preview-card', {}, [el('article', {}, [el('div', {}, [el('dl', {}, [dt])])])], [
    el('a', { href: `/lightning/r/Opportunity/006000000000001AAA/view` }),
  ]);
  const header = el('lst-list-view-manager-header', {}, [], [el('h2', {}, [el('a', { href: `/lightning/r/Account/001000000000001AAA/related/${api}/view`, title: label })])]);
  const viewAll = el('a', { href: `/lightning/r/Account/001000000000001AAA/related/${api}/view` });
  const manager = el('lst-related-list-view-manager', {}, [], [el('lst-common-list-internal', {}, [header, el('lst-template-list', {}, [tile]), viewAll])]);
  const single = el('lst-related-list-single-container', {}, [manager]);
  return { single, dt };
}

test('#98: a tile label finds its related list by the list title link, inside shadow roots', () => {
  const opps = relatedList('Opportunities', 'Opportunities');
  const widgets = relatedList('SFTL_Widgets__r', 'Account Widgets');
  el('lst-related-list-container', {}, [opps.single, widgets.single]);
  assert.equal(relatedListApiNear(pathOf(opps.dt)), 'Opportunities');
  assert.equal(relatedListApiNear(pathOf(widgets.dt)), 'SFTL_Widgets__r');
});

test('issue #2: the empty part of a list title bar (beside the title link) finds the list by its link', () => {
  const widgets = relatedList('SFTL_Widgets__r', 'Account Widgets');
  el('lst-related-list-container', {}, [relatedList('Opportunities', 'Opportunities').single, widgets.single]);
  // An element on the title bar that is not the link itself (the h2's padding or count badge).
  const h2 = widgets.single.children[0].shadowRoot.children[0].children[0].shadowRoot.children[0];
  const badge = el('span', {}, []);
  h2.children.push(badge);
  badge.parent = h2;
  assert.equal(relatedListApiNear(pathOf(badge)), 'SFTL_Widgets__r');
});

test('#98: the whole Related Lists component (two lists) or no list element gives no name', () => {
  const a = relatedList('Opportunities', 'Opportunities');
  const b = relatedList('AccountPartnersFrom', 'Partners');
  const container = el('lst-related-list-container', {}, [a.single, b.single]);
  // A text right in the container, in no single list.
  const loose = el('span', {}, []);
  container.children.push(loose);
  loose.parent = container;
  assert.equal(relatedListApiNear(pathOf(loose)), null);
  // Not in a related list at all, and record links only.
  const dt = el('dt');
  el('records-record-layout-section', {}, [dt]);
  assert.equal(relatedListApiNear(pathOf(dt)), null);
  const recOnly = el('dt');
  el('lst-related-list-view-manager', {}, [recOnly, el('a', { href: '/lightning/r/Opportunity/006000000000001AAA/view' })]);
  assert.equal(relatedListApiNear(pathOf(recOnly)), null);
  assert.equal(relatedListApiNear(null), null);
});

test('#98: a list too large to search gives no name, never the next list\'s name', () => {
  // The big list's own link comes last in the walk, after more elements than the search reads.
  const dt = el('dt');
  const rows = Array.from({ length: 6000 }, () => el('div'));
  const big = el('lst-related-list-view-manager', {}, [el('a', { href: '/lightning/r/Account/001000000000001AAA/related/Big_Items__r/view' }), ...rows, dt]);
  const other = relatedList('Opportunities', 'Opportunities');
  el('lst-related-list-container', {}, [big, other.single]);
  assert.equal(relatedListApiNear(pathOf(dt)), null);
  // A found name is kept for the list element: the second ask does not search it again.
  assert.equal(relatedListApiNear(pathOf(other.dt)), 'Opportunities');
  other.single.children[0].shadowRoot.children.length = 0; // its title link is gone
  assert.equal(relatedListApiNear(pathOf(other.dt)), 'Opportunities');
});

test('#98: rowListName takes the page metadata first, else the title link name', () => {
  assert.equal(rowListName({ props: { relatedListApiName: 'Demo_Contracts__r' } }, { relatedListApi: 'Opportunities' }), 'Demo_Contracts__r');
  assert.equal(rowListName({ props: {} }, { relatedListApi: 'Opportunities' }), 'Opportunities');
  assert.equal(rowListName(null, { relatedListApi: 'SFTL_Widgets__r' }), 'SFTL_Widgets__r');
  assert.equal(rowListName(null, { relatedListApi: 'bad/name' }), null);
  assert.equal(rowListName(null, {}), null);
});

// ---------- locate: the tile labels give the field cards of the list's object ----------

const FLEXI = 'forcegenerated-flexipage_account_rec_l_account__view_js___lmt___1';
// Hints a tile label gives now (dev org path, Related Lists component on the Related tab).
const rowHints = (api) => ({
  tags: ['dt', 'dl', 'div', 'article', 'lst-related-preview-card', 'lst-template-list', 'lst-common-list-internal', 'lst-related-list-view-manager', 'lst-related-list-single-container', 'lst-related-list-container', 'flexipage-component2', FLEXI],
  listHeader: false, componentIds: ['force_relatedListContainer', 'flexipage_tabset'], flexipage: FLEXI, tabRole: 'tabpanel', relatedListApi: api,
});
const account = { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false, recordTypeInfos: [], quickActions: [], fields: [] };
const opp = {
  name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false, recordTypeInfos: [], quickActions: [],
  fields: [
    { name: 'StageName', label: 'Stage', custom: false, type: 'picklist', picklistValues: [] },
    { name: 'Amount', label: 'Amount', custom: false, type: 'currency', picklistValues: [] },
    { name: 'CloseDate', label: 'Close Date', custom: false, type: 'date', picklistValues: [] },
  ],
};
const widget = {
  name: 'SFTL_Widget__c', label: 'Widget', labelPlural: 'Widgets', custom: true, recordTypeInfos: [], quickActions: [],
  fields: [
    { name: 'Name', label: 'Widget Name', custom: false, type: 'string', picklistValues: [] },
    { name: 'SFTL_Paint_Color__c', label: 'Paint Color', custom: true, type: 'picklist', picklistValues: [] },
  ],
};
const org = {
  userLanguage: 'en_US', defaultLanguage: 'en_US', customLabels: [], labelTranslations: [],
  objects: [account, opp, widget].map(({ name, label, labelPlural, custom }) => ({ name, label, labelPlural, custom })),
  tabs: [
    { Name: 'standard-Account', Label: 'Accounts', IsCustom: false, SobjectName: 'Account' },
    { Name: 'standard-Opportunity', Label: 'Opportunities', IsCustom: false, SobjectName: 'Opportunity' },
    { Name: 'SFTL_Widget__c', Label: 'Widgets', IsCustom: true, SobjectName: 'SFTL_Widget__c' },
  ],
  // A validation message that only shares a word (the dev org's closest text for "Amount:" before the fix).
  validationRules: [{ Id: '03d000000000001', ValidationName: 'Not_Negative', ErrorMessage: 'Amount cannot be negative.', EntityDefinition: { QualifiedApiName: 'Opportunity' } }],
};
const record = { object: 'Account', id: '001000000000001AAA' };

test('#98: Opportunities tile labels give the Opportunity field cards (Rename Tabs and Labels)', () => {
  for (const [text, field] of [['Stage:', 'StageName'], ['Amount:', 'Amount'], ['Close Date:', 'CloseDate']]) {
    const out = locate({ text, org, describes: [account, opp], hints: rowHints('Opportunities'), listObject: 'Opportunity', record });
    assert.ok(out.areas.includes('relatedListRow'), text);
    const top = out.results[0];
    assert.equal(top.key, `field:Opportunity.${field}`, text);
    assert.equal(top.confidence, 'confirmed', text);
    assert.equal(top.source, SOURCE.RENAME_TABS, text);
  }
  // Without the list's object (the bug): no confirmed card for "Close Date:".
  const before = locate({ text: 'Close Date:', org, describes: [account], hints: rowHints(null), record });
  assert.ok(!before.results.some((r) => r.confidence === 'confirmed'));
});

test('#98: a custom object tile label gives its Workbench custom field card', () => {
  const out = locate({ text: 'Paint Color', org, describes: [account, widget], hints: rowHints('SFTL_Widgets__r'), listObject: 'SFTL_Widget__c', record });
  const top = out.results[0];
  assert.equal(top.key, 'field:SFTL_Widget__c.SFTL_Paint_Color__c');
  assert.equal(top.confidence, 'confirmed');
  assert.equal(top.source, SOURCE.WORKBENCH);
});
