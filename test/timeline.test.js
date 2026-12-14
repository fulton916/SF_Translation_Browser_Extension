// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Industries Timeline names (issue #31). Element paths as seen live on a Health Cloud patient page (Contact Center
// app, Dec 2026), with made-up setup names and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, detectAreas, needsOrgWideSearch, SOURCE } from '../src/locator.js';
import { groupTimelines, loadTimelines } from '../src/sfApi.js';
import { ITEM_TYPE, ITEM_TYPES, summarize, timelineItems } from '../src/report.js';
import { itemScope } from '../src/accessScope.js';

const tl = (Id, DeveloperName, MasterLabel, translations = [], extra = {}) => ({ Id, DeveloperName, MasterLabel, BaseObject: 'Account', IsActive: true, NamespacePrefix: null, translations, ...extra });
const timelines = [
  tl('0sY000000000001AAA', 'Example_Care_Timeline', 'Example Care Timeline', [{ Language: 'fr', Value: 'Chronologie des soins' }]),
  tl('0sY000000000002AAA', 'Example_Billing_Timeline', 'Example Billing Timeline'),
  tl('0sY000000000003AAA', 'Example_Old_Timeline', 'Example Old Timeline', [], { IsActive: false }),
];
const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }],
  tabs: [],
  apps: [],
  validationRules: [],
  customLabels: [{ Id: '101000000000001', Name: 'Example_Care', MasterLabel: 'Example_Care', NamespacePrefix: null, Value: 'Example Care Timeline', Language: 'en_US' }],
  timelines,
};

// The title: h2.slds-text-heading_small inside the header's shadow root. The picker: a lightning-menu-item of the
// header's lightning-button-menu. The line under the title ("All Events • Most Recent Event") is a plain div.
const after = ['div', 'industries_common-timeline-header', 'div', 'industries_common-timeline-header-panel', 'div', 'industries_common-timeline-container', 'industries_common-timeline', 'div'];
const title = { tags: ['h2', ...after] };
const pickerItem = { tags: ['span', 'a', 'lightning-menu-item', 'div', 'div', 'lightning-button-menu', ...after] };
const subtitle = { tags: ['div', ...after.slice(1)] };
const run = (text, hints = title, extra = {}) => locate({ text, org: { ...org, ...extra }, hints }).results;

test('#31: the timeline title and its picker items are the setup name; the line under it is not', () => {
  assert.ok(detectAreas(title).has('timelineName'));
  assert.ok(detectAreas(pickerItem).has('timelineName'));
  assert.ok(!detectAreas(subtitle).has('timelineName'));
  assert.ok(detectAreas(subtitle).has('timelineHeader'));
  // Checked live: the line under the name is Salesforce text, in English and French.
  for (const text of ['All Events • Most Recent Event', 'Tous les événements • Événement le plus récent']) {
    const r = run(text, subtitle)[0];
    assert.equal(r.key, 'sfdctext:timelineHeader', text);
    assert.equal(r.source, SOURCE.SALESFORCE, text);
  }
  assert.ok(!detectAreas({ tags: ['h2', 'div', 'article'] }).has('timelineName'));
  // The picker's own button names the setup too.
  assert.ok(detectAreas({ tags: ['button', 'lightning-button-menu', ...after] }).has('timelineName'));
});

test('#31: a timeline name is its Timeline Object Definition row, first, above a custom label with the same text', () => {
  const r = run('Example Care Timeline');
  assert.equal(r[0].key, 'timeline:0sY000000000001AAA');
  assert.equal(r[0].confidence, 'confirmed');
  assert.equal(r[0].source, SOURCE.WORKBENCH);
  assert.equal(r[0].goto.component, 'TimelineObjectDefinition');
  assert.equal(r[0].goto.componentLabel, 'Timeline Object Definition');
  assert.deepEqual(r[0].goto.rows, ['Example Care Timeline', 'Example_Care_Timeline']);
  assert.ok(r[0].steps.includes('Setup Component: Timeline Object Definition'));
  assert.ok(r[0].notes.some((n) => /Translated into: French/.test(n)));
  // The custom label with the same words is demoted to partial, and partial cards are hidden under a confirmed one.
  assert.ok(!r.some((x) => x.source === SOURCE.CUSTOM_LABEL));
  assert.ok(run('Example Care Timeline', { tags: ['span', 'div'] }).some((x) => x.source === SOURCE.CUSTOM_LABEL));
  // From the picker too.
  assert.equal(run('Example Billing Timeline', pickerItem)[0].key, 'timeline:0sY000000000002AAA');
  assert.ok(run('Example Billing Timeline', pickerItem)[0].notes.includes('No translations yet.'));
});

test('#31: French: a translated name names its row; the name as typed with a French translation says the page does not use it', () => {
  const fr = run('Chronologie des soins', title, { userLanguage: 'fr' })[0];
  assert.equal(fr.key, 'timeline:0sY000000000001AAA');
  assert.match(fr.notes[0], /^The text is this row's French translation/);
  // Checked live: a French user sees the name as typed.
  const typed = run('Example Care Timeline', title, { userLanguage: 'fr' })[0];
  assert.equal(typed.key, 'timeline:0sY000000000001AAA');
  assert.match(typed.notes[0], /not its French translation "Chronologie des soins"/);
  // No French translation: nothing to say about one.
  const billing = run('Example Billing Timeline', title, { userLanguage: 'fr' })[0];
  assert.ok(!billing.notes.some((n) => /not its French/.test(n)));
});

test('#31: an inactive setup says so; unread setups or an unknown name give a context card', () => {
  assert.ok(run('Example Old Timeline')[0].notes.includes('This timeline setup is inactive.'));
  const unread = run('Example Care Timeline', title, { timelines: null })[0];
  assert.equal(unread.key, 'timeline:unread');
  assert.equal(unread.confidence, 'context');
  assert.match(unread.notes[0], /were not read/);
  const unknown = run('Some Other Timeline')[0];
  assert.equal(unknown.key, 'timeline:unread');
  assert.match(unknown.notes[0], /No timeline setup that you can read has this name/);
  // Never the org-wide layout, button and flow search, even with only a context card.
  assert.equal(needsOrgWideSearch(locate({ text: 'Some Other Timeline', org, hints: title }), 'Some Other Timeline'), false);
  assert.equal(needsOrgWideSearch(locate({ text: 'All Events', org, hints: subtitle }), 'All Events'), false);
  // Outside the timeline header the same text is not a timeline name.
  assert.ok(!run('Example Care Timeline', { tags: ['span', 'div'] }).some((x) => x.key.startsWith('timeline:')));
});

test('#31: groupTimelines and loadTimelines; an org without an Industries cloud has none', async () => {
  const g = groupTimelines([{ Id: 'T1', MasterLabel: 'A' }], [{ ParentId: 'T1', Language: 'fr', Value: 'Af' }, { ParentId: 'T9', Language: 'fr', Value: 'X' }]);
  assert.deepEqual(g, [{ Id: 'T1', MasterLabel: 'A', translations: [{ Language: 'fr', Value: 'Af' }] }]);
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const records = url.includes('FROM TimelineObjectDefinitionLocalization')
      ? [{ ParentId: 'T1', Language: 'fr', Value: 'Af' }]
      : [{ Id: 'T1', DeveloperName: 'A', MasterLabel: 'A', BaseObject: 'Account', IsActive: true, NamespacePrefix: null }];
    return { ok: true, json: async () => ({ done: true, records }) };
  };
  const loaded = await loadTimelines({ host: 'tl.my.salesforce.com', sid: 's' });
  assert.equal(loaded[0].translations[0].Value, 'Af');
  assert.equal(urls.length, 2);
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => '[{"message":"sObject type \'TimelineObjectDefinition\' is not supported.","errorCode":"INVALID_TYPE"}]' });
  assert.deepEqual(await loadTimelines({ host: 'tl-none.my.salesforce.com', sid: 's' }), []);
  // Setups read, translations refused: an error, not every name untranslated.
  globalThis.fetch = async (u) => decodeURIComponent(u).includes('Localization')
    ? { ok: false, status: 400, text: async () => '[{"message":"sObject type \'TimelineObjectDefinitionLocalization\' is not supported.","errorCode":"INVALID_TYPE"}]' }
    : { ok: true, json: async () => ({ done: true, records: [{ Id: 'T1', DeveloperName: 'A', MasterLabel: 'A' }] }) };
  await assert.rejects(loadTimelines({ host: 'tl-nolocal.my.salesforce.com', sid: 's' }));
});

test('#31: the report lists each timeline name per language, translated or missing; package setups are left out', () => {
  const rows = [...timelines, tl('0sY000000000009AAA', 'Pkg_Timeline', 'Package Timeline', [], { NamespacePrefix: 'acme' })];
  const fr = timelineItems(rows, 'fr');
  // The inactive setup and the package setup are left out.
  assert.deepEqual(fr.map((i) => i.name).sort(), ['Example_Billing_Timeline', 'Example_Care_Timeline']);
  const care = fr.find((i) => i.name === 'Example_Care_Timeline');
  assert.deepEqual(
    { type: care.type, master: care.master, translated: care.translated, translation: care.translation, objectLabel: care.objectLabel },
    { type: ITEM_TYPE.TIMELINE, master: 'Example Care Timeline', translated: true, translation: 'Chronologie des soins', objectLabel: 'Timeline on Account' }
  );
  assert.equal(care.goto.component, 'TimelineObjectDefinition');
  assert.deepEqual(care.goto.rows, ['Example Care Timeline', 'Example_Care_Timeline']);
  assert.equal(fr.find((i) => i.name === 'Example_Billing_Timeline').translated, false);
  const de = timelineItems(rows, 'de');
  assert.ok(de.every((i) => !i.translated));
  const s = summarize([{ code: 'fr', name: 'French' }, { code: 'de', name: 'German' }], [...fr, ...de]);
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.TIMELINE));
  assert.equal(s.languages[0].byType[ITEM_TYPE.TIMELINE], 1);
  assert.equal(s.languages[1].byType[ITEM_TYPE.TIMELINE], 2);
  // Access does not decide a timeline name row: it is kept, with the reason.
  const scope = itemScope(care, {}, {});
  assert.deepEqual([scope.keep, scope.scoped], [true, false]);
});
