// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Issue #94: labels on Experience Cloud site pages. The markup is from a live LWR site (Build Your Own) and a live Aura
// site (Customer Service), Dec 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteLanguage, siteRecord, inSiteLanguage, markSiteFields } from '../src/sitePage.js';
import { locate, detectAreas } from '../src/locator.js';
import { pageScope } from '../src/pageCheck.js';
import { uiLayoutLabels, loadMasterDescribe, loadLayoutLabelsIn } from '../src/sfApi.js';

test('siteLanguage: the page\'s lang attribute as a Salesforce language', () => {
  const cases = { 'en-US': 'en_US', en: 'en_US', 'en-GB': 'en_GB', fr: 'fr', 'fr-FR': 'fr', 'fr-CA': 'fr_CA', 'es-AR': 'es', pt: 'pt_BR', 'pt-PT': 'pt_PT', 'zh-CN': 'zh_CN', nl: 'nl_NL', he: 'iw', id: 'in', DE: 'de' };
  for (const [lang, code] of Object.entries(cases)) assert.equal(siteLanguage(lang), code, lang);
  for (const bad of ['', null, undefined, 'x', 'french', "fr'--"]) assert.equal(siteLanguage(bad), null, String(bad));
});

const objects = [
  { name: 'Account', keyPrefix: '001' },
  { name: 'Case', keyPrefix: '500' },
  { name: 'AccountPartner', keyPrefix: '00I' },
  { name: 'Partner', keyPrefix: '00I' },
  { name: 'Stay__c', keyPrefix: 'a00' },
  { name: 'NoPrefix', keyPrefix: null },
];
const at = (path) => siteRecord(`https://demo.my.site.com${path}`, objects);

test('siteRecord: the object and record of LWR and Aura site addresses', () => {
  assert.deepEqual(at('/coralcloud/account/001gL00002JUhneQAD/edge-communications'), { object: 'Account', id: '001gL00002JUhneQAD' });
  assert.deepEqual(at('/coralcloud/fr/account/001gL00002JUhneQAD'), { object: 'Account', id: '001gL00002JUhneQAD' });
  assert.deepEqual(at('/SelfService/s/detail/a00hk00000DgFRN'), { object: 'Stay__c', id: 'a00hk00000DgFRN' });
  assert.deepEqual(at('/SelfService/s/case/500hk000005tnxRAAQ/a-title'), { object: 'Case', id: '500hk000005tnxRAAQ' });
  assert.deepEqual(at('/SelfService/s/case/Case/Default'), { object: 'Case', id: null });
});

test('siteRecord: no object for other pages, page names with 15 letters and prefixes two objects share', () => {
  for (const path of ['/', '/s/', '/s/contactsupport', '/s/001settingspage-x', '/s/accountsettings', '/s/detail/00Ihk00000DgFRNAA3', '/s/detail/zzzhk00000DgFRNAA3']) assert.equal(at(path), null, path);
  assert.equal(siteRecord('not a url', objects), null);
  assert.equal(siteRecord('https://demo.my.site.com/s/detail/001gL00002JUhneQAD', null), null);
});

const account = {
  name: 'Account', label: 'Account', labelPlural: 'Accounts',
  fields: [
    { name: 'SFTL_Stay_Tier__c', label: 'Stay Tier', custom: true, type: 'string', picklistValues: [] },
    { name: 'Rating', label: 'Rating', custom: false, type: 'picklist', picklistValues: [{ value: 'Hot', label: 'Hot', active: true }] },
    { name: 'Phone', label: 'N° de téléphone du compte', custom: false, type: 'phone', picklistValues: [] },
    { name: 'Hidden__c', label: 'Hidden', custom: true, type: 'string', picklistValues: [] },
  ],
};
const shown = {
  label: 'Compte', labelPlural: 'Comptes',
  fields: [
    { name: 'SFTL_Stay_Tier__c', label: 'Niveau de séjour', picklistValues: [] },
    { name: 'Rating', label: 'Evaluation', picklistValues: [{ value: 'Hot', label: 'Chaud' }] },
  ],
};

test('inSiteLanguage: field labels and values in the site\'s language, the object\'s name in the admin\'s', () => {
  const d = inSiteLanguage(account, shown);
  assert.deepEqual([d.label, d.labelPlural], ['Account', 'Accounts']);
  assert.deepEqual(d.fields.map((f) => f.label), ['Niveau de séjour', 'Evaluation', 'N° de téléphone du compte', 'Hidden']);
  assert.deepEqual(d.fields[1].picklistValues, [{ value: 'Hot', label: 'Chaud', active: true }]);
  assert.equal(account.fields[0].label, 'Stay Tier', 'the cached describe is not changed');
  assert.equal(inSiteLanguage(account, null), account);
  assert.equal(inSiteLanguage(null, shown), null);
});

test('siteLanguage: a country the org uses is kept, another one is the plain language', () => {
  assert.equal(siteLanguage('es-AR', ['en_US', 'es_AR']), 'es_AR');
  assert.equal(siteLanguage('es-AR', ['en_US', 'es']), 'es');
  assert.equal(siteLanguage('en-IN', ['en_IN', null]), 'en_IN');
});

test('a refresh reads the labels in the site\'s language again', async () => {
  const was = globalThis.fetch;
  let calls = 0;
  const reply = '<r><result><fields><name>Phone</name><label>Téléphone</label></fields><label>Compte</label><name>Account</name></result></r>';
  globalThis.fetch = async () => (calls++, { ok: true, status: 200, text: async () => reply, json: async () => ({ sections: [] }) });
  try {
    const s = { host: 'refresh.my.salesforce.com', sid: 'x' };
    for (const load of [(o) => loadMasterDescribe(s, 'Account', 'fr', o), (o) => loadLayoutLabelsIn(s, 'Account', 'fr', null, o)]) {
      calls = 0;
      await load();
      await load();
      assert.equal(calls, 1, 'kept');
      await load({ refresh: true });
      assert.equal(calls, 2, 'read again');
    }
  } finally {
    globalThis.fetch = was;
  }
});

test('inSiteLanguage: "Account Owner" and "Account Record Type" on an English site, for a French admin', () => {
  const field = (name, label) => ({ name, label, custom: false, type: 'reference', picklistValues: [] });
  const d = inSiteLanguage({ name: 'Account', label: 'Compte', labelPlural: 'Comptes', fields: [field('OwnerId', 'ID du propriétaire'), field('RecordTypeId', "ID du type d'enregistrement")] }, { label: 'Account', fields: [field('OwnerId', 'Owner ID'), field('RecordTypeId', 'Record Type ID')] });
  for (const [text, key] of [['Account Owner', 'field:Account.OwnerId'], ['Account Record Type', 'field:Account.RecordTypeId']]) {
    const { results } = locate({ text, org: { userLanguage: 'en_US', defaultLanguage: 'en_US' }, describes: [d] });
    assert.equal(results[0]?.key, key, text);
  }
});

test('inSiteLanguage: "Account Phone" on an English site is found as "Phone" for a French admin', () => {
  const d = inSiteLanguage({ ...account, label: 'Compte' }, { label: 'Account', fields: [{ name: 'Phone', label: 'Account Phone' }] });
  const r = locate({ text: 'Phone', org: { userLanguage: 'en_US', defaultLanguage: 'en_US' }, describes: [d] });
  assert.equal(r.results[0].key, 'field:Account.Phone');
});

// ---------- markSiteFields: fake elements ----------
const el = (tagName, props = {}, ...children) => {
  const attrs = {};
  return { tagName, children, attrs, setAttribute: (k, v) => (attrs[k] = v), removeAttribute: (k) => delete attrs[k], ...props };
};
const mark = (...children) => markSiteFields({ body: el('BODY', {}, ...children) });

test('markSiteFields: names a record form\'s fields, through shadow roots, text or schema import', () => {
  const a = el('LIGHTNING-OUTPUT-FIELD', { fieldName: 'SFTL_Stay_Tier__c' });
  const b = el('LIGHTNING-INPUT-FIELD', { fieldName: { fieldApiName: 'Industry', objectApiName: 'Account' } });
  const form = el('LIGHTNING-RECORD-VIEW-FORM', { objectApiName: 'Account' }, el('DIV', {}, a));
  const edit = el('LIGHTNING-RECORD-EDIT-FORM', { objectApiName: { objectApiName: 'Case' } }, b);
  mark(el('C-SFTL-SITE-RECORD', { shadowRoot: { children: [form, edit] } }));
  assert.equal(a.attrs['data-sftl-field'], 'Account.SFTL_Stay_Tier__c');
  assert.equal(b.attrs['data-sftl-field'], 'Case.Industry');
});

test('markSiteFields: no mark without a form, for a path or for a property that throws; an old mark goes', () => {
  const alone = el('LIGHTNING-OUTPUT-FIELD', { fieldName: 'Name' });
  alone.attrs['data-sftl-field'] = 'Old.Name';
  const path = el('LIGHTNING-OUTPUT-FIELD', { fieldName: 'Owner.Name' });
  const throws = el('LIGHTNING-OUTPUT-FIELD');
  Object.defineProperty(throws, 'fieldName', { get: () => { throw new Error('no access'); } });
  mark(alone, el('LIGHTNING-RECORD-VIEW-FORM', { objectApiName: 'Account' }, path, throws));
  assert.deepEqual([alone.attrs, path.attrs, throws.attrs], [{}, {}, {}]);
});

// ---------- the lookup with the live hints ----------
// h2 < section < c-sftl-site-record < … community_layout-section … (LWR).
const LWR_TAGS = ['section', 'c-sftl-site-record', 'div', 'community_layout-column', 'community_layout-section', 'community_layout-slds-flexible-layout', 'webruntime-app', 'body', 'html'];
const org = {
  userLanguage: 'fr', defaultLanguage: 'en_US', objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts' }],
  customLabels: [{ Id: '101A', Name: 'SFTL_Site_Heading', MasterLabel: 'SFTL site heading', Value: 'Your stay at a glance', Language: 'en_US' }, { Id: '101B', Name: 'Tier', MasterLabel: 'Tier', Value: 'Stay Tier', Language: 'en_US' }],
  labelTranslations: [{ ExternalStringId: '101A', Language: 'fr', Value: 'Votre séjour en bref' }, { ExternalStringId: '101B', Language: 'fr', Value: 'Niveau de séjour' }],
  masterDescribes: { Account: { fields: [{ name: 'SFTL_Stay_Tier__c', label: 'Stay Tier' }] } },
};

test('LWR: a translated custom label on a French site page gets its card', () => {
  const { results } = locate({ text: 'Votre séjour en bref', hints: { tags: ['h2', ...LWR_TAGS] }, org });
  assert.equal(results[0].title.includes('SFTL_Site_Heading') || results[0].copy === 'SFTL_Site_Heading', true, results[0].title);
  assert.equal(results[0].confidence, 'exact');
});

for (const [site, tags] of [['LWR', ['span', 'lightning-output-field', 'slot', 'div', 'lightning-record-view-form', ...LWR_TAGS]], ['Aura', ['span', 'div', 'records-record-layout-item', 'records-record-layout-row', 'records-lwc-detail-panel', 'body', 'html']]]) {
  test(`${site}: a field label is confirmed, above a custom label with the same words`, () => {
    const hints = { tags, fieldPart: 'label', selectionNames: ['sfdc:RecordField.Account.SFTL_Stay_Tier__c'] };
    const { results } = locate({ text: 'Niveau de séjour', hints, org, describes: [inSiteLanguage(account, shown)] });
    assert.deepEqual([results[0].key, results[0].confidence], ['field:Account.SFTL_Stay_Tier__c', 'confirmed']);
    assert.ok(results[0].steps.some((s) => /Object: Account/.test(s)), 'Setup shows the object in the admin\'s language');
    assert.ok(results[0].steps.some((s) => /Stay Tier/.test(s)), 'Workbench lists rows by the master label');
  });
}

test('an LWR page\'s own grid is no page layout section; the record page\'s still is', () => {
  assert.equal(detectAreas({ tags: ['a', 'community_builder-html-editor', ...LWR_TAGS] }).has('layoutSection'), false);
  assert.equal(detectAreas({ tags: ['span', 'button', 'h3', 'records-record-layout-section', 'community_layout-section'] }).has('layoutSection'), true);
});

test('Check this page keeps two objects\' records apart on a site, not two records of one object', () => {
  const s = (id) => pageScope(`https://demo.my.site.com/s/detail/${id}`);
  assert.notEqual(s('001hk00000DgFRNAA3'), s('500hk000005tnxRAAQ'));
  assert.equal(s('001hk00000DgFRNAA3'), s('001hk00000ZZZZZAA3'));
});

test('uiLayoutLabels: highlights panel labels by field, unescaped, without compound rows', () => {
  const item = (label, ...names) => ({ label, layoutComponents: names.map((apiName) => ({ apiName })) });
  const layout = { sections: [{ layoutRows: [{ layoutItems: [item('Téléphone', 'Phone'), item('Secteur d&#39;activité', 'Industry'), item('Créé par', 'CreatedById', 'CreatedDate'), item('')] }] }] };
  assert.deepEqual(uiLayoutLabels(layout), { Phone: ['Téléphone'], Industry: ["Secteur d'activité"] });
  assert.deepEqual(uiLayoutLabels(null), {});
});
