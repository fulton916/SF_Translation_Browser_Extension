// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locate, pageLinkText, SETUP, SOURCE, buildGotoUrl } from '../src/locator.js';

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('every page the cards link to has a named button', () => {
  for (const [name, page] of Object.entries(SETUP)) {
    const url = typeof page === 'function' ? page('Account', '001000000000001AAA') : page;
    assert.match(pageLinkText({ url }) || '', /^Open \S/, `SETUP.${name}`);
  }
  assert.equal(pageLinkText({ url: SETUP.customLabels }), 'Open Custom Labels');
  assert.equal(pageLinkText({ url: SETUP.customLabel('101000000000001') }), 'Open custom label');
  assert.equal(pageLinkText({ url: SETUP.renameTabs }), 'Open Rename Tabs and Labels');
  assert.equal(pageLinkText({ url: SETUP.objectFields('Account') }), 'Open Object Manager');
  assert.equal(pageLinkText({ url: SETUP.appManager }), 'Open App Manager');
  assert.equal(pageLinkText({ url: '/lightning/r/Product2/01t000000000001AAA/related/Demo_Translations__r/view' }), 'Open related list');
});

test('every url written out in locator.js has a named button', () => {
  const urls = [...src('locator.js').matchAll(/\burl(?::| =)[^\n]*?['`](\/lightning\/[^'`]+)['`]/g)].map((m) => m[1]);
  assert.ok(urls.length >= 2);
  for (const url of urls) assert.ok(pageLinkText({ url: url.replace(/\$\{[^}]+\}/g, 'x') }), url);
  assert.doesNotMatch(src('content.js'), /["'`]Open page["'`]/);
});

test('no page link next to Go to translation, except on a custom label', () => {
  assert.equal(pageLinkText({ url: SETUP.workbench, goto: { page: 'workbench' } }), null);
  assert.equal(pageLinkText({ url: SETUP.override, goto: { page: 'override' } }), null);
  assert.equal(pageLinkText({ url: SETUP.renameTabs, goto: { page: 'rename' } }), null);
  assert.equal(pageLinkText({ url: SETUP.record('Product2', '01t'), goto: { page: 'dataTranslation' } }), null);
  assert.equal(pageLinkText({ url: SETUP.customLabel('101'), goto: { page: 'label' } }), 'Open custom label');
  assert.equal(pageLinkText({ url: null }), null);
});

test('no page link on an Owned by Salesforce card (Follow, Clone, Created By)', () => {
  assert.equal(pageLinkText({ url: SETUP.objectDetails('Opportunity'), source: SOURCE.SALESFORCE }), null);
  assert.equal(pageLinkText({ url: SETUP.objectFields('Opportunity'), source: SOURCE.SALESFORCE }), null);
  assert.equal(pageLinkText({ url: SETUP.objectFields('Opportunity'), source: SOURCE.NOT_TRANSLATABLE }), 'Open Object Manager');
});

test('Go to translation opens the screen of the link it replaces', () => {
  assert.equal(buildGotoUrl({ page: 'workbench' }, 'fr').path, SETUP.workbench);
  assert.equal(buildGotoUrl({ page: 'override' }, 'fr').path, SETUP.override);
  assert.equal(buildGotoUrl({ page: 'dataTranslation', object: 'Product2', recordId: '01t' }, 'fr').path, SETUP.record('Product2', '01t'));
  assert.match(buildGotoUrl({ page: 'rename', object: 'Account', custom: false }, 'fr').path, /\/setup\/RenameTab\//);
});

test('locate sets the link text on its cards', () => {
  const org = {
    userLanguage: 'en_US',
    defaultLanguage: 'en_US',
    customLabels: [{ Id: '101000000000001', Name: 'Demo_Delivery', MasterLabel: 'Demo_Delivery', NamespacePrefix: null, Value: 'Demo Delivery', Language: 'en_US' }],
    labelTranslations: [],
    objects: [],
    tabs: [],
  };
  const describes = [{ name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', fields: [{ name: 'Demo_Delivery__c', label: 'Demo Delivery', custom: true, type: 'string' }] }];
  const { results } = locate({ text: 'Demo Delivery', org, describes });
  const label = results.find((r) => r.source === SOURCE.CUSTOM_LABEL);
  const field = results.find((r) => r.key === 'field:Opportunity.Demo_Delivery__c');
  assert.equal(label.linkText, 'Open custom label');
  assert.equal(field.goto.page, 'workbench');
  assert.equal(field.linkText, null);
  const richText = locate({ text: 'Hello', hints: { tags: ['flexipage-rich-text'] }, org, describes }).results.find((r) => r.key === 'area:richText');
  assert.equal(richText.confidence, 'confirmed');
  assert.equal(richText.goto, undefined);
  assert.equal(richText.linkText, 'Open Custom Labels');
});

