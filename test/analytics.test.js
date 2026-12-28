// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Reports, dashboards and report types (#138). The describes below have the shape of the dev org's Analytics REST
// replies (checked live, Dec 2026) with made-up names and Ids. hints.analytics is what targetCapture.js analyticsTarget
// sends: the part its page marker names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, buildGotoUrl, SOURCE } from '../src/locator.js';
import { reportShape, dashboardShape, reportTypesShape } from '../src/analyticsApi.js';
import { workbenchTarget } from '../src/workbenchEdit.js';

const REPORT_ID = '00OD0000000AAAAAA1';
const DASH_ID = '01ZD0000000AAAAAA1';
const COMP_ID = '01aD0000000AAAAAA1';

const reportDescribe = {
  reportMetadata: {
    id: REPORT_ID,
    name: 'Pipeline by Deal Size',
    developerName: 'Pipeline_by_Deal_Size',
    description: 'Open deals grouped by size',
    reportType: { type: 'Opportunity', label: 'Opportunities' },
    buckets: [{ developerName: 'BucketField_Size', label: 'Deal Size Band', values: [{ label: 'Small Deals' }] }],
    customSummaryFormula: { FORMULA1: { label: 'Average Deal Amount', formula: 'AMOUNT:SUM/RowCount' } },
    customDetailFormula: { CDF1: { label: 'Doubled Amount', formula: 'AMOUNT * 2' } },
    chart: { title: 'Deals Grouped by Size' },
  },
  reportExtendedMetadata: {
    detailColumnInfo: {
      AMOUNT: { label: 'Amount', fullyQualifiedName: 'Opportunity.Amount' },
      CREATED: { label: 'Created By', fullyQualifiedName: 'Opportunity.CreatedBy.Name' },
      CDF1: { label: 'Doubled Amount' },
    },
    groupingColumnInfo: { BucketField_Size: { label: 'Deal Size Band', entityColumnName: 'BucketField_Size' } },
  },
};
const dashboardDescribe = {
  id: DASH_ID,
  name: 'Sales Overview',
  developerName: 'Sales_Overview',
  description: 'Pipeline at a glance',
  components: [
    { id: COMP_ID, header: 'Open Pipeline by Size', title: 'All open deals', footer: 'Amounts in USD', reportId: REPORT_ID, properties: { useReportChart: false } },
    { id: '01aD0000000AAAAAA2', header: 'Chart from the Report', title: null, footer: null, reportId: REPORT_ID, properties: { useReportChart: true } },
  ],
};
const report = reportShape(reportDescribe);
const dashboard = dashboardShape(dashboardDescribe);

const org = (analytics, lang = 'en_US') => ({
  userLanguage: lang,
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [{ name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false }],
  tabs: [],
  apps: [],
  validationRules: [],
  // A label with the same words is a coincidence on these pages.
  customLabels: [{ Id: '101D00000000060', Name: 'Sales_Overview', MasterLabel: 'Sales Overview', NamespacePrefix: null, Value: 'Sales Overview', Language: 'en_US' }],
  analytics,
});
const run = (text, analyticsHint, analytics, lang) => locate({ text, org: org(analytics, lang), hints: { tags: ['span'], analytics: analyticsHint } });

test('Analytics REST describes: the texts of a report, a dashboard and the report types', () => {
  assert.equal(report.name, 'Pipeline by Deal Size');
  assert.deepEqual(report.reportType, { type: 'Opportunity', label: 'Opportunities', custom: false });
  assert.deepEqual(report.buckets, [{ key: 'BucketField_Size', label: 'Deal Size Band' }]);
  assert.deepEqual(report.summaryFormulas, [{ key: 'FORMULA1', label: 'Average Deal Amount' }]);
  assert.deepEqual(report.rowFormulas, [{ key: 'CDF1', label: 'Doubled Amount' }]);
  assert.equal(report.chartTitle, 'Deals Grouped by Size');
  // A column that shows a field names it; a bucket field or formula does not.
  assert.deepEqual(report.columns, { AMOUNT: 'Opportunity.Amount', CREATED: 'Opportunity.CreatedBy.Name' });
  assert.equal(dashboard.components[0].footer, 'Amounts in USD');
  assert.equal(dashboard.components[1].useReportChart, true);
  assert.equal(reportShape({}), null);
  assert.equal(dashboardShape(null), null);
  const types = reportTypesShape([
    { label: 'Activities', reportTypes: [{ type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', isCustomReportType: true }, { type: 'Task', label: 'Tâches et événements', isCustomReportType: false }] },
  ]);
  assert.deepEqual(types, [
    { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true },
    { type: 'Task', label: 'Tâches et événements', custom: false },
  ]);
});

test('report name: Translation Workbench → Report, Name Field Label, row found by the report Id', () => {
  const out = run('Pipeline by Deal Size', { part: 'reportName', reportId: REPORT_ID }, { report });
  const r = out.results[0];
  assert.equal(r.key, `report:${REPORT_ID}`);
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.confidence, 'confirmed');
  assert.ok(r.steps.includes('Setup Component: Report'));
  assert.ok(r.steps.includes('Aspect: Name Field Label'));
  assert.ok(r.steps.includes('Find the row: Pipeline by Deal Size'));
  assert.equal(r.goto.component, 'Report');
  assert.equal(r.goto.aspect, 'namefieldlabel');
  assert.equal(r.goto.rowId, REPORT_ID);
  assert.deepEqual(r.goto.rows, ['Pipeline by Deal Size']);
  // Go to translation hands the Id and the aspect to the Translate page.
  const built = buildGotoUrl(r.goto, 'fr', 'en_US');
  assert.equal(built.autofill.rowId, REPORT_ID);
  assert.equal(built.autofill.aspect, 'namefieldlabel');
  assert.equal(built.autofill.lang, 'fr');
});

test('viewing French: the page shows the translation, the card names the master row', () => {
  // The describe holds the master text; the clicked text is the French translation.
  const out = run("Pipeline par taille d'affaire", { part: 'reportName', reportId: REPORT_ID }, { report }, 'fr');
  const r = out.results[0];
  assert.equal(r.key, `report:${REPORT_ID}`);
  assert.ok(r.steps.includes('Find the row: Pipeline by Deal Size'));
  assert.ok(r.steps.some((s) => /French \(the language you are viewing now\)/.test(s)));
  assert.match(r.notes[0], /by its American English text: "Pipeline by Deal Size"/);
});

test('report description and the description aspect', () => {
  const r = run('Open deals grouped by size', { part: 'reportDescription', reportId: REPORT_ID }, { report }).results[0];
  assert.equal(r.key, `report:${REPORT_ID}:description`);
  assert.equal(r.goto.aspect, 'description');
  assert.equal(r.goto.rowId, REPORT_ID);
});

test('bucket field, custom summary formula and row-level formula column headers', () => {
  const cases = [
    ['BucketField_Size', 'Deal Size Band', 'ReportBucketField', null, 'bucket:'],
    ['FORMULA1', 'Average Deal Amount', 'ReportAggregate', 'namefieldlabel', 'summaryFormula:'],
    ['CDF1', 'Doubled Amount', 'ReportCustomDetailField', null, 'rowFormula:'],
  ];
  for (const [column, text, component, aspect, key] of cases) {
    const r = run(text, { part: 'column', reportId: REPORT_ID, column }, { report }).results[0];
    assert.ok(r.key.startsWith(key), column);
    assert.equal(r.confidence, 'confirmed', column);
    assert.equal(r.goto.component, component, column);
    assert.equal(r.goto.aspect, aspect, column);
    assert.deepEqual(r.goto.rows, [text], column);
    assert.equal(r.goto.rowId, undefined, `${column}: no Id to find the row by`);
    assert.ok(r.notes.some((n) => /Each report has its own row/.test(n)), column);
  }
});

test('a field column is no report part: the other lookups answer it', () => {
  const reportPart = () => (r) => /^(bucket|summaryFormula|rowFormula|report):/.test(r.key);
  const hint = (column) => ({ part: 'column', reportId: REPORT_ID, column });
  // The same text on the bucket column is a report part, so the lookup of report parts runs.
  assert.ok(run('Deal Size Band', hint('BucketField_Size'), { report }).results.some(reportPart()));
  assert.ok(!run('Deal Size Band', hint('AMOUNT'), { report }).results.some(reportPart()));
  const describes = [{ name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false, recordTypeInfos: [], quickActions: [], fields: [{ name: 'Amount', label: 'Amount', custom: false, type: 'currency' }] }];
  const out = locate({ text: 'Amount', org: org({ report }), describes, hints: { tags: ['span'], analytics: hint('AMOUNT') } });
  assert.ok(out.results.some((r) => r.key === 'field:Opportunity.Amount'), JSON.stringify(out.results.map((r) => r.key)));
  assert.ok(!out.results.some(reportPart()));
});

test('custom summary formula in the summary strip, matched by its text', () => {
  const r = run('Average Deal Amount', { part: 'metric', reportId: REPORT_ID }, { report }).results[0];
  assert.equal(r.key, `summaryFormula:${REPORT_ID}.FORMULA1`);
  const other = run('Total Amount', { part: 'metric', reportId: REPORT_ID }, { report });
  assert.ok(!other.results.some((x) => x.key.startsWith('summaryFormula:')));
});

test('report chart title: only the chart title, not its axis or values', () => {
  const r = run('Deals Grouped by Size', { part: 'chart', reportId: REPORT_ID, chartTitle: 'Deals Grouped by Size' }, { report }).results[0];
  assert.equal(r.key, `reportChart:${REPORT_ID}`);
  assert.equal(r.goto.component, 'ReportChart');
  assert.deepEqual(r.goto.rows, ['Deals Grouped by Size']);
  // French: the page's own title element holds the same translated text as the clicked one.
  const fr = run('Affaires groupées par taille', { part: 'chart', reportId: REPORT_ID, chartTitle: 'Affaires groupées par taille' }, { report }, 'fr').results[0];
  assert.equal(fr.key, `reportChart:${REPORT_ID}`);
  const axis = run('Deal Size Band', { part: 'chart', reportId: REPORT_ID, chartTitle: 'Deals Grouped by Size' }, { report });
  assert.ok(!axis.results.some((x) => x.key.startsWith('reportChart:')));
});

test('report type line: a standard type is Salesforce text, a custom one is Translation Workbench', () => {
  const std = run('Report: Opportunities', { part: 'reportType', reportId: REPORT_ID }, { report, reportType: report.reportType }).results[0];
  assert.equal(std.source, SOURCE.SALESFORCE);
  assert.equal(std.confidence, 'confirmed');
  const custom = { ...report, reportType: { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true } };
  const r = run('Rapport : Comptes avec activités', { part: 'reportType', reportId: REPORT_ID }, { report: custom, reportType: { ...custom.reportType, master: 'Accounts with Activities' } }, 'fr').results[0];
  assert.equal(r.key, 'reportType:Accounts_with_Activities__c');
  assert.equal(r.goto.component, 'CustomReportType');
  assert.equal(r.goto.crtEntity, 'CustomReportType');
  assert.equal(r.goto.aspect, 'master');
  assert.deepEqual(r.goto.rows, ['Accounts with Activities']);
  // The second list comes right after Setup Component.
  const at = r.steps.indexOf('Setup Component: Custom Report Type');
  assert.equal(r.steps[at + 1], 'Custom Report Type: Custom Report Type');
  assert.equal(buildGotoUrl(r.goto, 'fr', 'en_US').autofill.crtEntity, 'CustomReportType');
});

test('report type picker row: the type whose label is the clicked text', () => {
  const crtType = { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true, master: 'Accounts with Activities' };
  const crt = run('Comptes avec activités', { part: 'reportTypeRow' }, { reportTypes: [crtType] }, 'fr').results[0];
  assert.equal(crt.key, 'reportType:Accounts_with_Activities__c');
  assert.equal(crt.confidence, 'confirmed');
  const std = run('Tâches et événements', { part: 'reportTypeRow' }, { reportTypes: [{ type: 'Task', label: 'Tâches et événements', custom: false }] }, 'fr').results[0];
  assert.equal(std.source, SOURCE.SALESFORCE);
  assert.equal(std.confidence, 'confirmed');
  // Not in the list: no report type card.
  assert.ok(!run('Something else', { part: 'reportTypeRow' }, { reportTypes: [] }).results.some((r) => /^(reportType|sfdctext:reportType)/.test(r.key)));
});

test('report type picker row: a label shared by several report types lists each, none confirmed', () => {
  const types = [
    { type: 'Opps_A__c', label: 'Opportunities', custom: true, master: null },
    { type: 'Opps_B__c', label: 'Opportunities', custom: true, master: null },
    { type: 'Opportunity', label: 'Opportunities', custom: false },
  ];
  const out = run('Opportunities', { part: 'reportTypeRow' }, { reportTypes: types });
  const cards = out.results.filter((r) => /^(reportType:|sfdctext:reportType)/.test(r.key));
  assert.equal(cards.length, 3);
  assert.ok(cards.every((r) => r.confidence === 'context'));
  assert.ok(cards.every((r) => r.notes.some((n) => /3 report types are named "Opportunities": .*\(standard\)/.test(n))));
  // A standard type keeps its Salesforce card, never a Workbench one.
  assert.equal(cards.find((r) => r.key === 'sfdctext:reportType:Opportunity').source, SOURCE.SALESFORCE);
});

test('custom report type cards get the panel edit box: the name, saved without "__c" (issue #14)', () => {
  const want = { kind: 'reportType', name: 'Accounts_with_Activities', part: 'label' };
  const crtType = { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true, master: 'Accounts with Activities' };
  // The New Report picker row, the report's type line, and a card whose master label was not read.
  assert.deepEqual(workbenchTarget(run('Comptes avec activités', { part: 'reportTypeRow' }, { reportTypes: [crtType] }, 'fr').results[0]), want);
  const line = run('Rapport : Comptes avec activités', { part: 'reportType', reportId: REPORT_ID }, { report: { ...report, reportType: crtType }, reportType: crtType }, 'fr').results[0];
  assert.deepEqual(workbenchTarget(line), want);
  assert.deepEqual(workbenchTarget(run('Comptes avec activités', { part: 'reportTypeRow' }, { reportTypes: [{ ...crtType, master: null }] }, 'fr').results[0]), want);
  // Several report types share the label: each card saves its own type.
  const types = [{ type: 'Opps_A__c', label: 'Opportunities', custom: true, master: null }, { type: 'Opps_B__c', label: 'Opportunities', custom: true, master: null }, { type: 'Opportunity', label: 'Opportunities', custom: false }];
  const cards = run('Opportunities', { part: 'reportTypeRow' }, { reportTypes: types }).results;
  assert.deepEqual(workbenchTarget(cards.find((r) => r.key === 'reportType:Opps_A__c')), { kind: 'reportType', name: 'Opps_A', part: 'label' });
  assert.deepEqual(workbenchTarget(cards.find((r) => r.key === 'reportType:Opps_B__c')), { kind: 'reportType', name: 'Opps_B', part: 'label' });
  // A standard report type is Salesforce text: no edit box.
  assert.equal(workbenchTarget(cards.find((r) => r.key === 'sfdctext:reportType:Opportunity')), null);
  // A package's report type, a key that is not a custom type, or a card of another Workbench component: no edit box.
  const card = (key, componentLabel = 'Custom Report Type', crtEntity = 'CustomReportType') => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel, crtEntity } });
  assert.deepEqual(workbenchTarget(card('reportType:Widgets__c')), { kind: 'reportType', name: 'Widgets', part: 'label' });
  assert.equal(workbenchTarget(card('reportType:acme__Widgets__c')), null, 'package prefix');
  assert.equal(workbenchTarget(card('reportType:Opportunity')), null, 'not a custom report type');
  assert.equal(workbenchTarget(card('reportType:Bad Name__c')), null, 'not an API name');
  assert.equal(workbenchTarget(card('reportType:Widgets__c', 'Report')), null, 'another Workbench component');
  assert.equal(workbenchTarget(card('reportType:Widgets__c', 'Custom Report Type', 'CustomReportTypeColumn')), null, 'a column, not the report type');
});

test('dashboard title and description: Translation Workbench → Dashboard, row found by the dashboard Id', () => {
  const out = run('Sales Overview', { part: 'dashboardTitle', dashboardId: DASH_ID }, { dashboard });
  const r = out.results[0];
  assert.equal(r.key, `dashboard:${DASH_ID}`);
  assert.equal(r.goto.component, 'Dashboard');
  assert.equal(r.goto.aspect, 'namefieldlabel');
  assert.equal(r.goto.rowId, DASH_ID);
  // The custom label with the same words is a coincidence.
  assert.ok(!out.results.some((x) => x.source === SOURCE.CUSTOM_LABEL && x.confidence !== 'partial'));
  const d = run('Pipeline at a glance', { part: 'dashboardDescription', dashboardId: DASH_ID }, { dashboard }).results[0];
  assert.equal(d.key, `dashboard:${DASH_ID}:description`);
  assert.equal(d.goto.aspect, 'description');
});

test('dashboard component title and subtitle: row found by the component Id; the footer is not translatable', () => {
  const h = run('Open Pipeline by Size', { part: 'componentHeader', dashboardId: DASH_ID, componentId: COMP_ID }, { dashboard }).results[0];
  assert.equal(h.goto.component, 'DashboardComponent');
  assert.equal(h.goto.aspect, 'namefieldlabel');
  assert.equal(h.goto.rowId, COMP_ID);
  assert.match(h.subtitle, /Sales Overview/);
  const t = run('All open deals', { part: 'componentTitle', dashboardId: DASH_ID, componentId: COMP_ID }, { dashboard }).results[0];
  assert.equal(t.goto.aspect, 'title');
  assert.deepEqual(t.goto.rows, ['All open deals']);
  const f = run('Amounts in USD', { part: 'componentFooter', dashboardId: DASH_ID, componentId: COMP_ID }, { dashboard }).results[0];
  assert.equal(f.source, SOURCE.NOT_TRANSLATABLE);
  assert.equal(f.confidence, 'confirmed');
  assert.equal(f.goto, undefined);
});

test('a link to a report: its name, also with Salesforce words around it', () => {
  const r = run('View Report (Pipeline by Deal Size)', { part: 'reportLink', reportId: REPORT_ID }, { report }).results[0];
  assert.equal(r.key, `report:${REPORT_ID}`);
  assert.ok(r.notes.some((n) => /Salesforce's words around it/.test(n)));
  const d = run('Sales Overview', { part: 'dashboardLink', dashboardId: DASH_ID }, { dashboard }).results[0];
  assert.equal(d.key, `dashboard:${DASH_ID}`);
});

test('buttons and menus of the report and dashboard pages are Salesforce text', () => {
  const r = run('Edit', { part: 'salesforce', reportId: REPORT_ID }, { report }).results[0];
  assert.equal(r.source, SOURCE.SALESFORCE);
  assert.equal(r.confidence, 'confirmed');
});

test('the report or dashboard could not be read: the Workbench page and aspect from the page marker alone', () => {
  const unread = { report: null, dashboard: null, unread: 'Insufficient privileges' };
  const name = run('Pipeline by Deal Size', { part: 'reportName', reportId: REPORT_ID }, unread).results[0];
  assert.equal(name.key, `report:${REPORT_ID}`);
  assert.equal(name.confidence, 'confirmed');
  assert.equal(name.goto.component, 'Report');
  assert.equal(name.goto.rowId, REPORT_ID, 'Go to translation still finds the row by the Id');
  assert.ok(name.steps.includes('Find the row: Pipeline by Deal Size'), 'default language: the text you see is the row');
  assert.match(name.notes[0], /was not read \(Insufficient privileges\)/);
  // Another language: the master text is not known.
  const fr = run("Pipeline par taille d'affaire", { part: 'reportName', reportId: REPORT_ID }, unread, 'fr').results[0];
  assert.ok(fr.steps.includes('Find the row: its American English text'));
  assert.ok(!fr.steps.some((st) => /taille/.test(st)));
  // Column keys Salesforce gives report parts.
  for (const [column, component] of [['FORMULA1', 'ReportAggregate'], ['CDF2', 'ReportCustomDetailField'], ['BucketField_Size', 'ReportBucketField']]) {
    assert.equal(run('X', { part: 'column', reportId: REPORT_ID, column }, unread).results[0].goto.component, component, column);
  }
  assert.ok(!run('Amount', { part: 'column', reportId: REPORT_ID, column: 'AMOUNT' }, unread).results.some((r) => r.goto?.component === 'Report'));
  const comp = run('Open Pipeline by Size', { part: 'componentHeader', dashboardId: DASH_ID, componentId: COMP_ID }, unread).results[0];
  assert.equal(comp.goto.component, 'DashboardComponent');
  assert.equal(comp.goto.rowId, COMP_ID);
  const footer = run('Amounts in USD', { part: 'componentFooter', dashboardId: DASH_ID, componentId: COMP_ID }, unread).results[0];
  assert.equal(footer.source, SOURCE.NOT_TRANSLATABLE);
  // The same-text custom label is still a coincidence.
  const dash = run('Sales Overview', { part: 'dashboardTitle', dashboardId: DASH_ID }, unread);
  assert.equal(dash.results[0].key, `dashboard:${DASH_ID}`);
  assert.ok(!dash.results.some((r) => r.source === SOURCE.CUSTOM_LABEL && r.confidence !== 'partial'));
});

test('report type line when the report was not read: the report type named by the end of the line', () => {
  const crtType = { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true, master: 'Accounts with Activities' };
  const r = run('Rapport : Comptes avec activités', { part: 'reportType', reportId: REPORT_ID }, { report: null, unread: 'Insufficient privileges', reportTypes: [crtType] }, 'fr').results[0];
  assert.equal(r.key, 'reportType:Accounts_with_Activities__c');
  assert.equal(r.goto.crtEntity, 'CustomReportType');
  assert.ok(r.notes.some((n) => /"Report:"/.test(n)));
});

test('custom report type in another language with its master label not read: no translated label as the row', () => {
  const t = { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true, master: null };
  const r = run('Comptes avec activités', { part: 'reportTypeRow' }, { reportTypes: [t] }, 'fr').results[0];
  assert.equal(r.key, 'reportType:Accounts_with_Activities__c');
  assert.ok(!r.steps.some((st) => /Comptes/.test(st)));
  assert.ok(r.steps.includes('Find the row: its American English text'));
  assert.ok(!r.notes.some((n) => /lists the row by/.test(n)));
  assert.deepEqual(r.goto.rows, []);
});

test('a chart drawn on a canvas: the chart title card, with the bucket field it groups by', () => {
  const rep = { ...report, chartGroupings: ['BucketField_Size'] };
  const out = run('Deals Grouped by Size', { part: 'chart', reportId: REPORT_ID, chartTitle: 'Deals Grouped by Size', canvas: true }, { report: rep });
  assert.equal(out.results[0].key, `reportChart:${REPORT_ID}`);
  assert.match(out.results[0].notes[0], /drawn as one picture.*"Deal Size Band"/);
  const axis = out.results.find((r) => r.key === `bucket:${REPORT_ID}.BucketField_Size`);
  assert.equal(axis.confidence, 'context');
  // A dashboard component's own chart is not its report's chart.
  const own = run('Open Pipeline by Size', { part: 'chart', dashboardId: DASH_ID, componentId: COMP_ID, chartTitle: 'Open Pipeline by Size', canvas: true }, { dashboard });
  assert.ok(!own.results.some((r) => r.key.startsWith('reportChart:')));
});

test('folder links: an admin folder name is not translatable; Salesforce folders are its text', () => {
  const custom = run('Sales Reports', { part: 'folderLink', folderId: '00lD0000000AAAAAA1' }, { folder: { id: '00lD0000000AAAAAA1', name: 'Sales Reports', custom: true } }).results[0];
  assert.equal(custom.source, SOURCE.NOT_TRANSLATABLE);
  assert.equal(custom.confidence, 'confirmed');
  const std = run('Public Reports', { part: 'folderLink', folderId: '00lD0000000AAAAAA2' }, { folder: { id: '00lD0000000AAAAAA2', name: 'Public Reports', custom: false } }).results[0];
  assert.equal(std.source, SOURCE.SALESFORCE);
});

test('a page marker with nothing to read for it (a report type line, a metric): the other lookups answer', () => {
  const out = run('Sales Overview', { part: 'metric', reportId: REPORT_ID }, { report });
  assert.ok(out.results.some((r) => r.source === SOURCE.CUSTOM_LABEL));
});
