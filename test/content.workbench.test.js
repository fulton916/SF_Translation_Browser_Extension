// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Auto-fill on the Translation Workbench Translate page (src/autofill.js fillWorkbench), run on the saved page: the
// lists it picks, the row it marks and what its message says. The panel's "Go to translation" opens this page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTranslatePage, target } from './helpers/translatePage.js';

const field = (pages, extra) => ({ CustomFieldDefinition: { label: 'Custom Field', objects: { Account: { label: 'Account', pages: [['Account Tier']] }, Widget__c: { label: 'Widget', pages } }, aspects: [['master', 'Field Label'], ['help', 'Help Text']], ...extra } });
const widgetField = (row, extra) => target({ component: 'Custom Field', object: 'Widget__c', objectLabel: 'Widget', aspect: 'Field Label', row }, extra);
const logs = (page) => page.sentOf('sftl:log').map((m) => `${m.level}: ${m.message}`);

test('sets the language, component and object, then marks the row', async () => {
  const page = await openTranslatePage({ components: field([['Color', 'Paint Color', 'Size']]), pending: widgetField('Paint Color') });
  assert.equal(await page.finished(), 'Found "Paint Color" (marked). Double-click its translation cell, type the translation, then Save.');
  assert.deepEqual(page.changes, ['lang=fr', 'component=CustomFieldDefinition', 'object=Widget__c']);
  assert.deepEqual(page.marked(), ['Paint Color']);
  assert.equal(page.scrolled.length, 1);
  page.close();
});

test('the row is on the third page of the grid', async () => {
  const pages = [['Color', 'Height'], ['Length', 'Material'], ['Paint Color', 'Size']];
  const page = await openTranslatePage({ components: field(pages), pending: widgetField('Paint Color') });
  assert.match(await page.finished(), /^Found "Paint Color" \(marked\)/);
  assert.deepEqual(page.marked(), ['Paint Color']);
  assert.equal(page.state.page, 2);
  page.close();
});

test('case, spaces and a required star do not matter; a row that only holds the text does not count', async () => {
  const page = await openTranslatePage({ components: field([['Paint Color Code', 'Old Paint Color', '* paint   COLOR']]), pending: widgetField('Paint Color') });
  await page.finished();
  assert.deepEqual(page.marked(), ['* paint   COLOR']);
  page.close();
});

test('a row that is not there: no row is marked, the message and the log say so', async () => {
  const page = await openTranslatePage({ components: field([['Color'], ['Size']]), pending: widgetField('Paint Color') });
  assert.match(await page.finished(), /^Filters are set\. Row "Paint Color" was not found; scroll to it\./);
  assert.deepEqual(page.marked(), []);
  assert.ok(logs(page).includes('warn: Row not found after 2 grid page(s)'), logs(page).join('\n'));
  page.close();
});

test('two rows of the same text: the third column tells them apart', async () => {
  const components = { FlowDefinition: { label: 'Flow', objects: { x: { label: 'x', pages: [[['Next', 'Screen One'], ['Next', 'Screen Two']]] } } } };
  const page = await openTranslatePage({ components, pending: target({ component: 'Flow', row: 'Next' }, { rowWith: 'Screen Two' }) });
  await page.finished();
  const rows = [...page.document.querySelectorAll('.x-grid3-row')].map((r) => !!r.style.outline);
  assert.deepEqual(rows, [false, true]);
  page.close();
});

test('a report is found by its Id, not by the first row of the same name', async () => {
  const components = { Report: { label: 'Report', objects: { x: { label: 'x', pages: [['Pipeline', 'Pipeline', 'Won']] } } } };
  const pending = target({ component: 'Report', row: 'Pipeline', rowId: '00O000000000001' });
  const byId = await openTranslatePage({ components, pending, replies: { 'sftl:gridRowIndex': { index: 1, count: 3 } } });
  await byId.finished();
  assert.deepEqual([...byId.document.querySelectorAll('.x-grid3-row')].map((r) => !!r.style.outline), [false, true, false]);
  byId.close();

  // The page's store holds another number of rows than the page shows: its index could mark another row, so the text decides.
  const other = await openTranslatePage({ components, pending, replies: { 'sftl:gridRowIndex': { index: 2, count: 9 } } });
  await other.finished();
  assert.deepEqual([...other.document.querySelectorAll('.x-grid3-row')].map((r) => !!r.style.outline), [true, false, false]);
  other.close();
});

test('path guidance: the row shows HTML, cut off, and is found by its words', async () => {
  const components = { PathAssistantStepInfo: { label: 'Path Step Rich Text', objects: { x: { label: 'x', pages: [['<p>Call the customer first</p>', '<p>Agree on the price&nbsp;and the ter...']] } } } };
  const page = await openTranslatePage({ components, pending: target({ component: 'Path Step Rich Text', row: 'Agree on the price and the terms.' }, { rowMatch: 'richText', rowLabel: 'Agree on the price' }) });
  assert.match(await page.finished(), /^Found "Agree on the price" \(marked\)/);
  assert.deepEqual(page.marked(), ['<p>Agree on the price&nbsp;and the ter...']);
  page.close();
});

const picklists = (tree) => ({ PicklistMaster: { label: 'Picklist Value', objects: { Account: { label: 'Account', tree: [['Rating', ['Hot', 'Cold']]] }, Widget__c: { label: 'Widget', tree } } } });

test('a picklist value is found under its own field, which is opened first', async () => {
  const components = picklists([['Finish', ['Matte', 'Red']], ['Paint Color', ['Blue', 'Red']]]);
  const pending = target({ component: 'Picklist Value', object: 'Widget__c', objectLabel: 'Widget', row: 'Red', parent: 'Paint Color' });
  const page = await openTranslatePage({ components, pending });
  assert.match(await page.finished(), /^Found "Red" \(marked\)/);
  assert.deepEqual(page.marked(), ['Red']);
  const marked = page.document.querySelector('.x-tree-node-el[style*="outline"]');
  assert.equal(marked.closest('ul').closest('li').querySelector('.x-tree-node-anchor').textContent, 'Paint Color');
  page.close();
});

test('a picklist value that is not under its field: nothing is marked', async () => {
  const components = picklists([['Paint Color', ['Blue']]]);
  const page = await openTranslatePage({ components, pending: target({ component: 'Picklist Value', object: 'Widget__c', objectLabel: 'Widget', row: 'Red', parent: 'Paint Color' }) });
  assert.match(await page.finished(), /Row "Red" was not found/);
  assert.deepEqual(page.marked(), []);
  page.close();
});

const layouts = (tree) => ({ LayoutSection: { label: 'Layout Section', objects: { Account: { label: 'Account', tree: [['Account Layout', ['System Information']]] }, Widget__c: { label: 'Widget', tree } } } });

test('a layout section in several layouts: every layout is opened, the first is marked, the others are named', async () => {
  const components = layouts([['Sales Layout', ['Details']], ['Support Layout', ['Shipping']], ['Partner Layout', ['Shipping', 'Details']]]);
  const page = await openTranslatePage({ components, pending: target({ component: 'Layout Section', object: 'Widget__c', objectLabel: 'Widget', row: 'Shipping' }) });
  assert.match(await page.finished(), /^Found "Shipping" \(marked\).* Also in: Partner Layout\. Each layout has its own copy, so translate each one\.$/);
  assert.deepEqual(page.marked(), ['Shipping']);
  const closed = [...page.document.querySelectorAll('#rows > li')].filter((li) => li.firstElementChild.classList.contains('x-tree-node-collapsed')).map((li) => li.querySelector('.x-tree-node-anchor').textContent);
  assert.deepEqual(closed, ['Sales Layout'], 'the layout opened for nothing is closed again');
  page.close();
});

test('removing a layout section: only the copy in the named layout is marked', async () => {
  const components = layouts([['Sales Layout', ['Shipping']], ['Support Layout', ['Shipping']]]);
  const page = await openTranslatePage({ components, pending: target({ component: 'Layout Section', object: 'Widget__c', objectLabel: 'Widget', row: 'Shipping', parent: 'Support Layout' }, { remove: true }) });
  assert.match(await page.finished(), /^Found "Shipping" \(marked\)\. Double-click its translation cell, delete all the text, then click Save\./);
  assert.equal(page.document.querySelector('.x-tree-node-el[style*="outline"]').closest('ul').closest('li').querySelector('.x-tree-node-anchor').textContent, 'Support Layout');
  page.close();
});

// ---------- Flow: its own lists, each filled after the one before it ----------

const FLOWS = [['300000000000001', 'Order Intake'], ['300000000000002', 'Order Intake'], ['300000000000003', 'Survey']];
// What the lists after Flow Component are depends on it; a screen's components depend on the screen.
const flowComponent = {
  FlowDefinition: {
    label: 'Flow',
    lists: ({ flowTypeSelect: type, flowCompSelect: part, flowScreenSelect: screen }) => [
      ['flowTypeSelect', [['Auto', 'Autolaunched Flow'], ['Flow', 'Screen Flow']]],
      ['flowDefSelect', type === 'Flow' ? FLOWS : [['300000000000009', 'Nightly Job']]],
      ['flowCompSelect', [['ver', 'Version Name'], ['scr', 'Screen Info'], ['fld', 'Screen Component']]],
      ...(part === 'scr' ? [['flowVersionSelect', [['1', '1'], ['2', '2'], ['3', '3']]]] : []),
      ...(part === 'fld' ? [['flowScreenSelect', [['s1', 'Welcome'], ['s2', 'Survey']]], ['flowScreenFieldSelect', screen === 's2' ? [['f4', 'Reason'], ['f3', 'Rating']] : [['f1', 'Intro'], ['f2', 'Name']]]] : []),
      ...(part === 'ver' ? [] : [['aspectSelect', [['label', 'Field Label'], ['desc', 'Description']]]]),
    ],
    rows: (picked) => (picked.flowScreenFieldSelect === 'f3' && picked.aspectSelect === 'desc' ? ['How was it?', 'Other'] : ['Finish', 'Back']),
  },
};
const flowText = (flow, row, extra) => ({ ...target({ component: 'Flow', row }, extra), flow: { label: 'Order Intake', name: 'Order_Intake', id: '300000000000002AAA', type: 'Screen Flow', version: null, ...flow } });
const ON_SCREEN = { component: 'Screen Component', screen: 'Survey', screenName: 'Survey_Screen', screenComponent: 'Rating', aspect: 'Description' };

test('Flow: sets each list in turn, the flow by its Id, then marks the row', async () => {
  const page = await openTranslatePage({ components: flowComponent, pending: flowText(ON_SCREEN, 'How was it?') });
  assert.match(await page.finished(), /^Found "How was it\?" \(marked\)\. Double-click/);
  assert.deepEqual(page.changes, [
    'lang=fr', 'component=FlowDefinition', 'flowTypeSelect=Flow', 'flowDefSelect=300000000000002', 'flowCompSelect=fld', 'flowScreenSelect=s2', 'flowScreenFieldSelect=f3', 'aspectSelect=desc',
  ]);
  assert.deepEqual(page.marked(), ['How was it?']);
  page.close();
});

test('Flow: a footer button needs its version; without one, the lists from there on are left to the user', async () => {
  const button = { component: 'Screen Info', aspect: 'Field Label' };
  const page = await openTranslatePage({ components: flowComponent, pending: flowText({ ...button, version: 3 }, 'Finish') });
  assert.match(await page.finished(), /^Found "Finish" \(marked\)/);
  assert.equal(page.state.picked.flowVersionSelect, '3');
  page.close();

  const unread = await openTranslatePage({ components: flowComponent, pending: flowText(button, 'Send') });
  assert.equal(
    await unread.finished(),
    'Set: Language, Setup Component "Flow", Flow Type "Screen Flow", Flow "Order Intake", Flow Component "Screen Info". Pick Flow Version (the newest one), Aspect "Field Label" yourself. Then find the row "Send".'
  );
  assert.deepEqual([unread.state.picked.flowVersionSelect, unread.marked()], ['1', []]);
  unread.close();
});

test('Flow: a flow that is not in the list: stops there and names every list still to pick', async () => {
  const page = await openTranslatePage({ components: flowComponent, pending: flowText({ ...ON_SCREEN, label: 'Old Flow', name: 'Old_Flow', id: '300000000000007AAA' }, 'How was it?') });
  assert.equal(
    await page.finished(),
    'Set: Language, Setup Component "Flow", Flow Type "Screen Flow". Pick Flow "Old Flow", Flow Component "Screen Component", Screen "Survey", Screen Component "Rating", Aspect "Description" yourself. Then find the row "How was it?".'
  );
  assert.deepEqual(page.marked(), []);
  page.close();
});

test('a language and an object that are not in the lists are named in the message', async () => {
  const components = field([['Paint Color']]);
  const page = await openTranslatePage({ components, pending: target({ component: 'Custom Field', object: 'Gadget__c', objectLabel: 'Gadget', row: 'Paint Color' }, { lang: 'ja' }) });
  const said = await page.finished();
  assert.match(said, /You are not a translator for ja\./);
  assert.match(said, /Object "Gadget" is not listed for Custom Field\./);
  page.close();
});

test('a component the org does not list stops auto-fill with the reason', async () => {
  const page = await openTranslatePage({ components: {}, pending: widgetField('Paint Color') });
  assert.equal(await page.finished(), 'Auto-fill stopped: Setup Component "Custom Field" is not in this org\'s list.');
  assert.ok(logs(page).some((l) => l.startsWith('error: Stopped: Setup Component')));
  page.close();
});

test('the page opened by hand (nothing pending) is left alone', async () => {
  const page = await openTranslatePage({ components: field([['Paint Color']]), pending: null });
  await page.advance(30000);
  assert.deepEqual(page.changes, []);
  assert.equal(page.toast(), null);
  page.close();
});

test('the message stays until its Close button is used', async () => {
  const page = await openTranslatePage({ components: field([['Paint Color']]), pending: widgetField('Paint Color') });
  await page.finished();
  await page.advance(60000);
  assert.match(page.toast(), /^Found "Paint Color"/);
  page.document.querySelector('#sftl-toast button').click();
  assert.equal(page.document.getElementById('sftl-toast'), null);
  page.close();
});
