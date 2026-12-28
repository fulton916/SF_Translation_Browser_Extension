// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchingLabelIds, locate } from '../src/locator.js';
import { languageGap, rowFor } from '../src/pageCheck.js';
import { soqlLike, loadLabelTranslations, LABEL_ROWS_MAX, LABEL_IDS_MAX, CHECK_LABEL_LIMITS, stripAttributes, loadFlexiPageComponent, loadOrgData, utilityItems, loadUtilityApps, loadUtilityBar, loadPipelineMetrics, parsePipelineMetricTranslations, loadPipelineMetricTranslations, translationsTabIds, loadTranslationsTabIds, tabObject, loadPathStepTranslations, withPathStepTranslations, forgetOrgCaches, queryAll } from '../src/sfApi.js';

test('soqlLike escapes quotes, backslash, % and _', () => {
  assert.equal(soqlLike(String.raw`it's 50%_x\y`), String.raw`it\'s 50\%\_x\\y`);
});

test('label translations are searched by text and label ids, never loaded in full', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    urls.push(decodeURIComponent(u));
    return { ok: true, json: async () => ({ records: [], done: true }) };
  };
  await loadLabelTranslations({ host: 'x.my.salesforce.com', sid: 's' }, "Owner's  Name", ['000000000000001AAA']);
  assert.equal(urls.length, 2); // the matching labels first, then the search by text
  assert.match(urls[0], /\/tooling\/query\/\?q=SELECT Id, ExternalStringId, Language, Value FROM ExternalStringLocalization WHERE /);
  assert.match(urls[0], /ExternalStringId IN \('000000000000001AAA'\)$/);
  assert.match(urls[1], /Value LIKE '%Owner\\'s_Name%'$/);
});

test('short text uses an exact match', async () => {
  const urls = [];
  globalThis.fetch = async (u) => (urls.push(decodeURIComponent(u)), { ok: true, json: async () => ({ records: [], done: true }) });
  await loadLabelTranslations({ host: 'x', sid: 's' }, 'Ja', []);
  assert.match(urls[0], /WHERE Value = 'Ja'$/);
});

test('a short text with a number in brackets is searched with the number too (#189)', async () => {
  const search = async (text, withCount) => {
    const urls = [];
    globalThis.fetch = async (u) => (urls.push(decodeURIComponent(u).replace(/^.*WHERE /, '')), { ok: true, json: async () => ({ records: [], done: true }) });
    await loadLabelTranslations({ host: 'x', sid: 's' }, text, [], withCount ? { withCount } : {});
    return urls;
  };
  // "FY (2024)": "FY" alone is searched as a whole value, which the translation "FY (2024)" is not.
  assert.deepEqual(await search('FY', 'FY (2024)'), ["Value = 'FY'", "Value LIKE '%FY_(2024)%'"]);
  assert.deepEqual(await search('FY', '* FY  (2024): '), ["Value = 'FY'", "Value LIKE '%FY_(2024)%'"]);
  // Three characters or more: the search by a part of the value finds the translation with the number already.
  assert.deepEqual(await search('Accounts', 'Accounts (3)'), ["Value LIKE '%Accounts%'"]);
  assert.deepEqual(await search('FY'), ["Value = 'FY'"]);
});

test('stripAttributes keeps nested arrays as arrays', () => {
  const out = stripAttributes({ attributes: { type: 'X' }, Metadata: { flexiPageRegions: [{ itemInstances: [{ attributes: {}, a: 1 }] }] } });
  assert.ok(Array.isArray(out.Metadata.flexiPageRegions));
  assert.ok(Array.isArray(out.Metadata.flexiPageRegions[0].itemInstances));
  assert.deepEqual(out.Metadata.flexiPageRegions[0].itemInstances[0], { a: 1 });
});

test('loadFlexiPageComponent reads a field section label (real shape)', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    urls.push(decodeURIComponent(u));
    return {
      ok: true,
      json: async () => ({
        done: true,
        records: [{
          attributes: { type: 'FlexiPage' }, DeveloperName: 'Demo_Account_Record_Page', MasterLabel: 'Demo Account Record Page',
          Metadata: { flexiPageRegions: [{ itemInstances: [
            { componentInstance: { identifier: 'flexipage_tabset', componentName: 'flexipage:tabset', componentInstanceProperties: [] } },
            { componentInstance: { identifier: 'flexipage_fieldSection6', componentName: 'flexipage:fieldSection',
              componentInstanceProperties: [{ name: 'columns', value: 'Facet-1' }, { name: 'label', value: '{!$Label.Demo_Team}' }] } },
          ] }] },
        }],
      }),
    };
  };
  const pc = await loadFlexiPageComponent({ host: 'x', sid: 's' },
    'forcegenerated-flexipage_demo_account_record_page_account__view_js___lmt___1', 'flexipage_fieldSection6', ['Account']);
  assert.equal(pc.label, '{!$Label.Demo_Team}');
  assert.equal(pc.page, 'Demo Account Record Page');
  assert.match(urls[0], /DeveloperName = 'demo_account_record_page' LIMIT 1/);
});

test('loadFlexiPageComponent reads the New form of a Dynamic Forms page (tag ends in __create_js)', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    urls.push(decodeURIComponent(u));
    return {
      ok: true,
      json: async () => ({
        done: true,
        records: [{
          DeveloperName: 'Demo_Part_Record_Page', MasterLabel: 'Demo Part Record Page',
          Metadata: { flexiPageRegions: [{ itemInstances: [
            { componentInstance: { identifier: 'flexipage_fieldSection2', componentName: 'flexipage:fieldSection',
              componentInstanceProperties: [{ name: 'label', value: 'System Information' }] } },
          ] }] },
        }],
      }),
    };
  };
  const pc = await loadFlexiPageComponent({ host: 'create-form', sid: 's' },
    'forcegenerated-flexipage_demo_part_record_page_demo_part__c__create_js___lmt___1', 'flexipage_fieldSection2', ['Demo_Part__c']);
  assert.equal(pc.label, 'System Information');
  assert.match(urls[0], /DeveloperName = 'demo_part_record_page' LIMIT 1/);
});

test('loadOrgData: path guidance queries fail → warnings only, other sources still load', async () => {
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    if (/FROM (PathAssistantStepInfo|PathAssistant)\b/.test(url)) {
      return { ok: false, status: 400, text: async () => JSON.stringify([{ message: "sObject type 'PathAssistant' is not supported." }]) };
    }
    if (url.includes('/userinfo')) return { ok: true, json: async () => ({ language: 'en_US' }) };
    if (url.endsWith('/sobjects')) return { ok: true, json: async () => ({ sobjects: [] }) };
    return { ok: true, json: async () => ({ records: [], done: true }) };
  };
  const org = await loadOrgData({ host: 'paths-fail.my.salesforce.com', sid: 's' }, { refresh: true });
  assert.equal(org.pathSteps, null);
  assert.equal(org.paths, null);
  assert.deepEqual(org.customLabels, []);
  assert.equal(org.userLanguage, 'en_US');
  assert.ok(org.warnings.some((w) => w.startsWith('Path guidance not searched')));
  assert.ok(org.warnings.some((w) => w.startsWith('Paths not searched')));
});

// Utility bar FlexiPage Metadata (dev org Sales app, Tooling, checked live): the label is a "decorator" property.
const salesBarPage = {
  DeveloperName: 'LightningSales_UtilityBar', MasterLabel: 'Sales App Utility Bar',
  Metadata: {
    flexiPageRegions: [{
      name: 'utilityItems', type: 'Region',
      itemInstances: [
        { componentInstance: { componentInstanceProperties: [], componentName: 'runtime_sales_todo_list:unifiedToDoListAuraWrapper', identifier: 'runtime_sales_todo_list_unifiedToDoListAuraWrapper' }, fieldInstance: null },
        { componentInstance: { componentInstanceProperties: [
          { name: 'icon', type: 'decorator', value: 'info', valueList: null },
          { name: 'label', type: 'decorator', value: 'Example Tips', valueList: null },
          { name: 'richTextValue', type: null, value: '<p>Example</p>', valueList: null },
        ], componentName: 'flexipage:richText', identifier: 'flexipage_richText' }, fieldInstance: null },
        { componentInstance: { componentInstanceProperties: [{ name: 'label', type: null, value: 'Chart title', valueList: null }], componentName: 'flexipage:reportChart', identifier: 'flexipage_reportChart' }, fieldInstance: null },
      ],
    }],
  },
};

test('utilityItems: the label decorator is the item label; a component property named label is not', () => {
  assert.deepEqual(utilityItems(salesBarPage), [
    { id: 'runtime_sales_todo_list_unifiedToDoListAuraWrapper', component: 'runtime_sales_todo_list:unifiedToDoListAuraWrapper', label: null },
    { id: 'flexipage_richText', component: 'flexipage:richText', label: 'Example Tips' },
    { id: 'flexipage_reportChart', component: 'flexipage:reportChart', label: null },
  ]);
});

test('loadUtilityApps puts the current app first; loadUtilityBar reads a package bar by namespace', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const body = /userinfo/.test(url)
      ? { user_id: '005000000000001AAA' }
      : /FROM AppDefinition/.test(url)
        ? { done: true, records: [{ DurableId: '06m000000000001', Label: 'Sales', UtilityBar: 'LightningSales_UtilityBar' }, { DurableId: '06m000000000002', Label: 'Example Edition', UtilityBar: 'exns__Example_UtilityBar' }] }
        : /FROM UserAppInfo/.test(url)
          ? { done: true, records: [{ AppDefinitionId: '06m000000000002' }] }
          : { done: true, records: [salesBarPage] };
    return { ok: true, json: async () => body };
  };
  const session = { host: 'utility.example.com', sid: 's' };
  const apps = await loadUtilityApps(session);
  assert.deepEqual(apps.map((a) => [a.app, a.current]), [['Example Edition', true], ['Sales', false]]);
  assert.ok(urls.some((u) => /UserAppInfo WHERE UserId = '005000000000001AAA' AND FormFactor = 'Large'/.test(u)));
  await loadUtilityBar(session, apps[0]);
  assert.match(urls.at(-1), /\/tooling\/query\/.*FROM FlexiPage WHERE DeveloperName = 'Example_UtilityBar' AND NamespacePrefix = 'exns' LIMIT 1/);
  const bar = await loadUtilityBar(session, apps[1]);
  assert.match(urls.at(-1), /DeveloperName = 'LightningSales_UtilityBar' AND NamespacePrefix = null/);
  assert.equal(bar.app, 'Sales');
  assert.equal(bar.items[1].label, 'Example Tips');
});

test('loadPipelineMetrics: an org without Pipeline Inspection has no metric names, not an error', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 400, text: async () => JSON.stringify([{ message: "sObject type 'PipelineInspMetricConfig' is not supported.", errorCode: 'INVALID_TYPE' }]) });
  assert.deepEqual(await loadPipelineMetrics({ host: 'nopipeline.example.com', sid: 's' }), []);
  const urls = [];
  globalThis.fetch = async (u) => (urls.push(decodeURIComponent(u)), { ok: true, json: async () => ({ done: true, records: [{ Id: '0ZZ000000000001', MasterLabel: 'Example Open Deals', Metric: 'OpenPipeline' }] }) });
  const rows = await loadPipelineMetrics({ host: 'pipeline.example.com', sid: 's' });
  assert.equal(rows[0].MasterLabel, 'Example Open Deals');
  assert.match(urls[0], /\/services\/data\/v\d+\.0\/query\/\?q=SELECT Id, DeveloperName, MasterLabel, Language, Metric FROM PipelineInspMetricConfig$/);
});

// Issue #23. Shapes as read live in the dev org (Nov 2026): readMetadata Translations "fr" (a row with no
// translation has a comment as its label) and the FlexiPage of a Product2 page with a Translations tab.
const translationsXml =
  '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="http://soap.sforce.com/2006/04/metadata"><soapenv:Body><readMetadataResponse><result><records xsi:type="Translations"><fullName>fr</fullName>' +
  '<customLabels><label>Bienvenue à l&apos;atelier</label><name>SFTL_Greeting</name></customLabels>' +
  '<pipelineInspMetricConfigs><label>Affaires perdues</label><name>LostDeals</name></pipelineInspMetricConfigs>' +
  '<pipelineInspMetricConfigs><description><!-- x --></description><label><!-- Open Deals --></label><name>OpenDeals</name></pipelineInspMetricConfigs>' +
  '<pipelineInspMetricConfigs><label>L&apos;entonnoir</label><name>Funnel</name></pipelineInspMetricConfigs>' +
  '</records></result></readMetadataResponse></soapenv:Body></soapenv:Envelope>';

test('#23: renamed metric translations are read from Translations, untranslated rows left out', async () => {
  assert.deepEqual(parsePipelineMetricTranslations(translationsXml), [
    { name: 'LostDeals', label: 'Affaires perdues' },
    { name: 'Funnel', label: "L'entonnoir" },
  ]);
  const bodies = [];
  globalThis.fetch = async (u, init) => {
    bodies.push(init.body);
    return { ok: true, status: 200, text: async () => translationsXml };
  };
  const session = { host: 'metrics23.my.salesforce.com', sid: 'x' };
  const rows = await loadPipelineMetricTranslations(session, 'fr');
  assert.equal(rows.length, 2);
  assert.match(bodies[0], /<s:type>Translations<\/s:type><s:fullNames>fr<\/s:fullNames>/);
  assert.equal(await loadPipelineMetricTranslations(session, "fr'); x"), null);
});

const productPage = {
  DeveloperName: 'SFTL_Product_Record_Page',
  MasterLabel: 'SFTL Product Record Page',
  Metadata: {
    flexiPageRegions: [
      {
        name: 'Facet-p-tabs',
        type: 'Facet',
        itemInstances: [
          { componentInstance: { componentName: 'flexipage:tab', identifier: 'flexipage_tab1', componentInstanceProperties: [{ name: 'title', value: 'Standard.Tab.detail' }] } },
          { componentInstance: { componentName: 'flexipage:tab', identifier: 'flexipage_tab2', componentInstanceProperties: [{ name: 'body', value: 'Facet-p-tr' }, { name: 'title', value: 'Standard.Tab.translations' }] } },
        ],
      },
      { name: 'main', type: 'Region', itemInstances: [{ componentInstance: { componentName: 'flexipage:tabset', identifier: 'flexipage_tabset' } }] },
    ],
  },
};

test('#23: the Translations tab is found by its title key in the page metadata, in any language', async () => {
  assert.deepEqual(translationsTabIds(productPage), ['flexipage_tab2']);
  assert.deepEqual(translationsTabIds({ Metadata: { flexiPageRegions: [] } }), []);
  // A title the admin typed: the same text in every language.
  const typed = { componentInstance: { componentName: 'flexipage:tab', identifier: 'sftl_tab_tr', componentInstanceProperties: [{ name: 'title', value: 'Translations' }] } };
  assert.deepEqual(translationsTabIds({ Metadata: { flexiPageRegions: [{ itemInstances: [typed] }] } }), ['sftl_tab_tr']);
  const urls = [];
  globalThis.fetch = async (u) => {
    urls.push(decodeURIComponent(u));
    return { ok: true, status: 200, json: async () => ({ records: [productPage], done: true }) };
  };
  const session = { host: 'tabs23.my.salesforce.com', sid: 'x' };
  const ids = await loadTranslationsTabIds(session, 'forcegenerated-flexipage_sftl_product_record_page_product2__view_js', ['Product2']);
  assert.deepEqual(ids, ['flexipage_tab2']);
  assert.match(urls[0], /FROM FlexiPage WHERE DeveloperName = 'sftl_product_record_page'/);
  assert.deepEqual(await loadTranslationsTabIds(session, 'not-a-page', []), []);
});

test('tabObject: an object tab names its object; web and Lightning component tabs name none (issue #2)', () => {
  // TabDefinition.SobjectName as the dev org sends it (Dec 2026): never empty.
  assert.equal(tabObject('Account'), 'Account');
  assert.equal(tabObject('SFTL_Widget__c'), 'SFTL_Widget__c');
  assert.equal(tabObject('000000000000000'), null); // web tab
  assert.equal(tabObject('0Rbaj000006bo8r'), null); // Lightning component tab
  assert.equal(tabObject(null), null);
  assert.equal(tabObject(''), null);
});

// ---------- Path guidance translations (issue #82) ----------
const stepRows = (n) => Array.from({ length: n }, (_, i) => ({ Id: `1CF${String(i).padStart(12, '0')}`, Info: `<p>Step ${i}</p>` }));

test('loadPathStepTranslations: one LocalizedValue read per language and step list, cached, steps in chunks of 100', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    const ids = [...url.matchAll(/'(1CF\d{12})'/g)].map((m) => m[1]);
    return { ok: true, json: async () => ({ done: true, records: ids.filter((id) => id.endsWith('1') || id.endsWith('105')).map((id) => ({ attributes: {}, ParentId: id, Value: `<p>fr ${id}</p>` })) }) };
  };
  const session = { host: 'path-tr.my.salesforce.com', sid: 's' };
  const steps = stepRows(150);
  const tr = await loadPathStepTranslations(session, steps, 'fr');
  assert.equal(urls.length, 2, '150 steps = 2 queries');
  assert.ok(urls.every((u) => u.includes('/tooling/query') && /FROM LocalizedValue WHERE Language = 'fr' AND ParentId IN \('1CF/.test(u)));
  assert.equal(tr['1CF000000000001'], '<p>fr 1CF000000000001</p>');
  assert.equal(tr['1CF000000000105'], '<p>fr 1CF000000000105</p>');
  assert.equal(tr['1CF000000000002'], undefined, 'a step with no translation is absent');
  await loadPathStepTranslations(session, steps, 'fr');
  assert.equal(urls.length, 2, 'cached');
  await loadPathStepTranslations(session, steps, 'de');
  assert.equal(urls.length, 4, 'another language reads again');
  await loadPathStepTranslations(session, steps, 'fr', { refresh: true });
  assert.equal(urls.length, 6, 'Refresh org data reads again');
  forgetOrgCaches(session.host);
  await loadPathStepTranslations(session, steps, 'fr');
  assert.equal(urls.length, 8, 'a saved translation drops it');
});

test('loadPathStepTranslations: no steps or an odd language code → no query; a failed read throws', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: false, status: 400, text: async () => JSON.stringify([{ message: 'nope' }]) };
  };
  const session = { host: 'path-tr2.my.salesforce.com', sid: 's' };
  assert.deepEqual(await loadPathStepTranslations(session, [], 'fr'), {});
  assert.deepEqual(await loadPathStepTranslations(session, stepRows(2), "fr' OR Id != null"), {});
  assert.deepEqual(await loadPathStepTranslations(session, [{ Id: "x'y" }], 'fr'), {});
  assert.equal(calls, 0);
  await assert.rejects(loadPathStepTranslations(session, stepRows(2), 'fr'), /nope/);
  await assert.rejects(loadPathStepTranslations(session, stepRows(2), 'fr'), /nope/, 'the failure is kept for a minute: no second query');
  assert.equal(calls, 1);
  await assert.rejects(loadPathStepTranslations(session, stepRows(2), 'fr', { refresh: true }), /nope/, 'Refresh org data tries again');
  assert.equal(calls, 2);
});

test('loadPathStepTranslations: a step list with another step but the same count and last Id is read again; chunks run 3 at a time', async () => {
  let running = 0;
  let most = 0;
  const urls = [];
  globalThis.fetch = async (u) => {
    urls.push(decodeURIComponent(u));
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return { ok: true, json: async () => ({ done: true, records: [] }) };
  };
  const session = { host: 'path-tr3.my.salesforce.com', sid: 's' };
  const a = stepRows(1000);
  await loadPathStepTranslations(session, a, 'fr');
  assert.equal(urls.length, 10);
  assert.equal(most, 3, 'at most 3 queries at once');
  const b = a.map((s, i) => (i === 500 ? { Id: '1CF999999999999' } : s)).sort((x, y) => x.Id.localeCompare(y.Id));
  b[b.length - 1] = a[a.length - 1];
  await loadPathStepTranslations(session, b, 'fr');
  assert.equal(urls.length, 20, 'a replaced step in the middle changes the key');
});

test('withPathStepTranslations adds translation only where there is one', () => {
  const steps = stepRows(2);
  assert.deepEqual(withPathStepTranslations(steps, { [steps[1].Id]: '<p>x</p>' }), [steps[0], { ...steps[1], translation: '<p>x</p>' }]);
  assert.equal(withPathStepTranslations(steps, null), steps);
  assert.equal(withPathStepTranslations(null, {}), null);
});

// ---------- issue #138: no label translation is missed without a word ----------

const labelId = (i) => `101${String(i).padStart(12, '0')}AAA`;
const trRow = (i, lang = 'fr') => ({ Id: `0B${lang}${String(i).padStart(11, '0')}AAA`, ExternalStringId: labelId(i), Language: lang, Value: `Texte ${i}` });
const reply = (body) => ({ ok: true, json: async () => body });
const idsIn = (url) => [...url.matchAll(/'(101\d{12}AAA)'/g)].map((m) => Number(m[1].slice(3, 15)));
const session138 = { host: 'i138.my.salesforce.com', sid: 's' };

test('138: more than 300 labels are read in several queries, every translation kept', async () => {
  const urls = [];
  globalThis.fetch = async (u) => {
    const url = decodeURIComponent(u);
    urls.push(url);
    return reply({ done: true, records: idsIn(url).flatMap((i) => [trRow(i, 'fr'), trRow(i, 'de')]) });
  };
  const warnings = [];
  const ids = Array.from({ length: 700 }, (_, i) => labelId(i));
  const rows = await loadLabelTranslations(session138, 'Save', ids, { onWarning: (w) => warnings.push(w) });
  assert.equal(rows.length, 1400);
  assert.deepEqual(urls.map((u) => idsIn(u).length), [300, 300, 100, 0]); // the last one searches by text
  assert.deepEqual(warnings, []);
});

test('138: a result over one page is followed to its end', async () => {
  globalThis.fetch = async (u) =>
    String(u).includes('next-1')
      ? reply({ done: true, records: [trRow(2)] })
      : reply({ done: false, nextRecordsUrl: '/next-1', records: [trRow(1)] });
  const rows = await loadLabelTranslations(session138, '', [labelId(1), labelId(2)]);
  assert.equal(rows.length, 2);
});

test('138: more rows than the limit are cut with a warning', async () => {
  let n = 0;
  globalThis.fetch = async () => reply({ done: false, nextRecordsUrl: '/next', records: Array.from({ length: 2000 }, () => trRow(n++)) });
  const warnings = [];
  const rows = await loadLabelTranslations(session138, 'Texte', [], { onWarning: (w) => warnings.push(w) });
  assert.equal(rows.length, LABEL_ROWS_MAX);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^Not all custom label translations were read: there are too many/);
});

test('138: more labels than the limit are cut with a warning, the first ones read', async () => {
  const asked = [];
  globalThis.fetch = async (u) => (asked.push(...idsIn(decodeURIComponent(u))), reply({ done: true, records: [] }));
  const warnings = [];
  const ids = Array.from({ length: LABEL_IDS_MAX + 1 }, (_, i) => labelId(i));
  await loadLabelTranslations(session138, '', ids, { onWarning: (w) => warnings.push(w) });
  assert.equal(asked.length, LABEL_IDS_MAX);
  assert.equal(asked[0], 0);
  assert.equal(warnings.length, 1);
});

test('138: a search by text that finds too much does not push out the matching labels', async () => {
  let n = 100;
  globalThis.fetch = async (u) =>
    /Value LIKE|next/.test(decodeURIComponent(String(u)))
      ? reply({ done: false, nextRecordsUrl: '/next', records: Array.from({ length: 2000 }, () => trRow(n++)) })
      : reply({ done: true, records: [trRow(1)] });
  let read = null;
  const rows = await loadLabelTranslations(session138, 'Texte', [labelId(1)], { onWarning: (_, r) => (read = r) });
  assert.equal(rows.length, LABEL_ROWS_MAX);
  assert.equal(rows[0].ExternalStringId, labelId(1));
  assert.ok(read.has(labelId(1)));
});

test('138: a later page that fails keeps the pages read and says so', async () => {
  globalThis.fetch = async (u) =>
    String(u).includes('next-1')
      ? { ok: false, status: 503, text: async () => 'Server busy' }
      : reply({ done: false, nextRecordsUrl: '/next-1', records: [trRow(1)] });
  const warnings = [];
  const rows = await loadLabelTranslations(session138, 'Texte 1', [], { onWarning: (w) => warnings.push(w) });
  assert.equal(rows.length, 1);
  assert.equal(warnings.length, 1);
});

test('138: Check this page reads fewer labels for one text', async () => {
  const asked = [];
  globalThis.fetch = async (u) => (asked.push(...idsIn(decodeURIComponent(u))), reply({ done: true, records: [] }));
  await loadLabelTranslations(session138, '', Array.from({ length: 900 }, (_, i) => labelId(i)), CHECK_LABEL_LIMITS);
  assert.equal(asked.length, 300);
});

test('138: a later query that fails keeps the rows read and says so', async () => {
  globalThis.fetch = async (u) =>
    /Value LIKE/.test(decodeURIComponent(u))
      ? { ok: false, status: 503, text: async () => 'Server busy' }
      : reply({ done: true, records: [trRow(1)] });
  const warnings = [];
  const rows = await loadLabelTranslations(session138, 'Texte 1', [labelId(1)], { onWarning: (w) => warnings.push(w) });
  assert.equal(rows.length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^Not all custom label translations were read: /);
});

test('138: a space finds a non-breaking space in the translation', async () => {
  const urls = [];
  globalThis.fetch = async (u) => (urls.push(decodeURIComponent(u)), reply({ done: true, records: [] }));
  await loadLabelTranslations(session138, 'Question\u00a0: prêt\u202f?', []);
  assert.match(urls[0], /Value LIKE '%Question_:_prêt_\?%'/);
});

test('138: exact label matches come before partial ones', () => {
  const labels = [{ Id: 'a', Value: 'Save all' }, { Id: 'b', Value: 'Cancel' }, { Id: 'c', Value: 'Save' }, { Id: 'd', Value: 'Save now' }];
  assert.deepEqual(matchingLabelIds('save', labels), ['c', 'a', 'd']);
});

test('138: after a cut, the labels whose translations were all read are named', async () => {
  globalThis.fetch = async (u) => reply({ done: true, records: idsIn(decodeURIComponent(u)).map((i) => trRow(i)) });
  let read = null;
  const ids = Array.from({ length: LABEL_IDS_MAX + 1 }, (_, i) => labelId(i));
  await loadLabelTranslations(session138, '', ids, { onWarning: (_, r) => (read = r) });
  assert.equal(read.size, LABEL_IDS_MAX);
  assert.ok(read.has(labelId(0)) && !read.has(labelId(LABEL_IDS_MAX)));
});

test('138: a label whose translations were not read is not called untranslated', () => {
  const label = (i) => ({ Id: labelId(i), Name: `L${i}`, MasterLabel: `L${i}`, NamespacePrefix: null, Value: 'Save', Language: 'en_US' });
  const org = {
    userLanguage: 'fr', defaultLanguage: 'en_US', objects: [], tabs: [], apps: [], validationRules: [],
    customLabels: [label(1), label(2)], labelTranslations: [], labelsRead: new Set([labelId(1)]),
  };
  const [read, unread] = locate({ text: 'Save', org, describes: [] }).results;
  assert.ok(read.notes.includes('No translations yet.'));
  assert.ok(unread.notes.includes('Its translations were not read.'));
  const language = { user: 'fr', orgDefault: 'en_US' };
  assert.equal(languageGap('Save', read, language), 'No French translation');
  assert.equal(languageGap('Save', unread, language), 'French translation not read');
  const status = (card) => rowFor({ text: 'Save' }, { results: [card], language }).status;
  assert.equal(status(read), 'missing');
  assert.equal(status(unread), 'error');
});

// ---------- issue #113: query paging ----------

// Answers one query page per call: `pages` holds each page's records. `failAt`: the index of the page that fails.
const pagedFetch = (urls, pages, failAt = -1) => async (u) => {
  const i = urls.push(String(u)) - 1;
  if (i === failAt) return { ok: false, status: 503, text: async () => JSON.stringify([{ message: 'Server busy' }]) };
  const last = i === pages.length - 1;
  return reply({ done: last, ...(last ? {} : { nextRecordsUrl: `/next-${i + 1}` }), records: pages[i] });
};
const row = (n) => ({ attributes: { type: 'X' }, Id: n });
const session113 = { host: 'i113.my.salesforce.com', sid: 's' };

test('113: queryAll returns the rows of two pages', async () => {
  const urls = [];
  globalThis.fetch = pagedFetch(urls, [[row(1), row(2)], [row(3)]]);
  assert.deepEqual(await queryAll(session113, 'SELECT Id FROM X'), [{ Id: 1 }, { Id: 2 }, { Id: 3 }]);
  assert.equal(urls.length, 2);
  assert.equal(urls[1], 'https://i113.my.salesforce.com/next-1');
});

test('113: queryAll follows three pages in order', async () => {
  const urls = [];
  globalThis.fetch = pagedFetch(urls, [[row(1)], [row(2)], [row(3)]]);
  assert.deepEqual(await queryAll(session113, 'SELECT Id FROM X'), [{ Id: 1 }, { Id: 2 }, { Id: 3 }]);
  assert.deepEqual(urls.slice(1), ['https://i113.my.salesforce.com/next-1', 'https://i113.my.salesforce.com/next-2']);
});

test('113: a second page that fails reaches the caller', async () => {
  const urls = [];
  globalThis.fetch = pagedFetch(urls, [[row(1)], [row(2)]], 1);
  await assert.rejects(queryAll(session113, 'SELECT Id FROM X'), { status: 503, message: 'Server busy' });
  assert.equal(urls.length, 2);
});
