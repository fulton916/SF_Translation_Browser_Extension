// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Reports, dashboards and report types (#138). The describes below have the shape of the dev org's Analytics REST
// replies (checked live, Dec 2026) with made-up names and Ids. hints.analytics is what content.js analyticsTarget
// sends: the part its page marker names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, buildGotoUrl, SOURCE } from '../src/locator.js';
import { reportShape, dashboardShape, reportTypesShape } from '../src/analyticsApi.js';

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
  const out = run('Amount', { part: 'column', reportId: REPORT_ID, column: 'AMOUNT' }, { report });
  assert.ok(!out.results.some((r) => /^(bucket|summaryFormula|rowFormula|report):/.test(r.key)));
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
  const std = run('Report: Opportunities', { part: 'reportType', reportId: REPORT_ID }, { report }).results[0];
  assert.equal(std.source, SOURCE.SALESFORCE);
  assert.equal(std.confidence, 'confirmed');
  const custom = { ...report, reportType: { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true } };
  const r = run('Rapport : Comptes avec activités', { part: 'reportType', reportId: REPORT_ID }, { report: custom, reportType: { master: 'Accounts with Activities' } }, 'fr').results[0];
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
  const crt = run('Comptes avec activités', { part: 'reportTypeRow' }, { reportType: { type: 'Accounts_with_Activities__c', label: 'Comptes avec activités', custom: true, master: 'Accounts with Activities' } }, 'fr').results[0];
  assert.equal(crt.key, 'reportType:Accounts_with_Activities__c');
  const std = run('Tâches et événements', { part: 'reportTypeRow' }, { reportType: { type: 'Task', label: 'Tâches et événements', custom: false } }, 'fr').results[0];
  assert.equal(std.source, SOURCE.SALESFORCE);
  // Not found in the list: no report type card.
  assert.ok(!run('Something else', { part: 'reportTypeRow' }, {}).results.some((r) => r.key.startsWith('reportType:')));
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

test('nothing read (no describe): no report card, the other lookups still run', () => {
  const out = run('Sales Overview', { part: 'dashboardTitle', dashboardId: DASH_ID }, null);
  assert.ok(!out.results.some((r) => r.key.startsWith('dashboard:')));
  assert.ok(out.results.some((r) => r.source === SOURCE.CUSTOM_LABEL));
});
