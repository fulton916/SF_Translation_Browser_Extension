// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Pipeline Inspection (/lightning/o/Opportunity/pipelineInspection, checked live Nov 2026): Salesforce's
// own page. Paths below are the real element paths with made-up names and Ids.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locate, detectAreas, SOURCE } from '../src/locator.js';

const lbl = (Id, Name, Value, NamespacePrefix = null) => ({ Id, Name, MasterLabel: Name, NamespacePrefix, Value, Language: 'en_US' });

const org = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  // Metric names read: one renamed metric, not the text of any tile below.
  pipelineMetrics: [{ Id: '0ZZ000000000999', DeveloperName: 'Example_Other', MasterLabel: 'Example Other Metric', Language: 'en_US', Metric: 'MostLikely' }],
  objects: [{ name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false }],
  tabs: [{ Name: 'standard-Opportunity', Label: 'Opportunities', IsCustom: false, SobjectName: 'Opportunity' }],
  apps: [],
  validationRules: [],
  customLabels: [
    lbl('101D00000000050', 'Example_Won', 'Won', 'acme'),
    lbl('101D00000000051', 'Example_Opportunities', 'Opportunities'),
    lbl('101D00000000052', 'Example_Close_Date', 'Close Date'),
  ],
};
const opp = {
  name: 'Opportunity', label: 'Opportunity', labelPlural: 'Opportunities', custom: false, recordTypeInfos: [],
  quickActions: [{ label: 'New', name: 'NewOpportunity', type: 'Create' }],
  fields: [
    { name: 'CloseDate', label: 'Close Date', custom: false, type: 'date' },
    { name: 'Demo_Team__c', label: 'Demo Team', custom: true, type: 'picklist', picklistValues: [{ label: 'Blue', value: 'Blue', active: true }] },
  ],
};
const HOME = 'runtime_pipeline_inspectorPipelineInspectorHome';
const run = (text, hints) =>
  locate({ text, org, describes: [opp], hints, pageUrls: ['https://example.lightning.force.com/lightning/o/Opportunity/pipelineInspection?filterName=00B000000000001'] });

// p < div < div < button < div[tsn=<id>ChangeWon] < div < runtime_pipeline_inspector-kpi-panel < ... < div[HOME]
const kpi = { tags: ['p', 'div', 'button', 'runtime_pipeline_inspector-kpi-panel'], auraClasses: ['runtime_pipeline_inspectorKpiPanelWrapper', HOME, 'lafPageHost'] };
const filter = { tags: ['div'], auraClasses: ['runtime_pipeline_inspectorHighlightPanel', HOME] };
const button = { tags: ['button', 'lightning-button', 'lightning-button-group', 'div'], auraClasses: ['runtime_pipeline_inspectorPipelineInspectorRecordsView', HOME] };
const viewName = { tags: ['span', 'button', 'lst-list-view-picker', 'lst-list-view-picker-wrapper', 'div'], auraClasses: [HOME] };
const objectName = { tags: ['h1', 'div'], auraClasses: [HOME] };

test('Pipeline Inspection: metric tiles, filters, tabs and buttons are Salesforce text', () => {
  for (const [text, hints] of [['Moved In', kpi], ['Open Pipeline', kpi], ['Changes Since', filter], ['Analyze with Grid', button], ['Inspection', { tags: ['a', 'li', 'ul'], auraClasses: [HOME] }]]) {
    const out = locate({ text, org, describes: [opp], hints });
    assert.ok(out.areas.includes('pipelineInspection'), text);
    assert.equal(out.results[0].key, 'sfdctext:pipelineInspection', text);
    assert.equal(out.results[0].source, SOURCE.SALESFORCE, text);
    assert.equal(out.results[0].confidence, 'confirmed', text);
  }
});

test('Pipeline Inspection: a same-text custom label on a metric tile drops to similar text', () => {
  const out = run('Won', kpi);
  assert.equal(out.results[0].key, 'sfdctext:pipelineInspection');
  assert.equal(out.results[0].confidence, 'confirmed');
  assert.ok(!out.results.some((r) => r.source === SOURCE.CUSTOM_LABEL), 'same-text label is partial and hidden');
});

test('Pipeline Inspection: the "New" button is Salesforce text, not the New Opportunity quick action', () => {
  const out = run('New', button);
  assert.equal(out.results[0].key, 'sfdctext:pipelineInspection');
  assert.ok(!out.results.some((r) => r.key.startsWith('qa:')), 'the quick action is partial and hidden');
});

test('Pipeline Inspection: a filter named like a field still lists the field label, and the card stays below it', () => {
  const out = run('Close Date', filter);
  assert.ok(out.results.some((r) => r.key === 'field:Opportunity.CloseDate'));
  const card = out.results.find((r) => r.key === 'sfdctext:pipelineInspection');
  assert.equal(card.confidence, 'context');
});

test('Pipeline Inspection: the view name is a list view name, not translatable', () => {
  const out = run('Example Team Summary', viewName);
  assert.ok(out.areas.includes('pipelineView'));
  assert.equal(out.results[0].key, 'sfdctext:pipelineView');
  assert.equal(out.results[0].source, SOURCE.NOT_TRANSLATABLE);
  assert.ok(!out.results.some((r) => r.key === 'sfdctext:pipelineInspection'));
});

test('Pipeline Inspection: the heading above the view name is the object name (Rename Tabs and Labels)', () => {
  const out = run('Opportunities', objectName);
  assert.ok(out.areas.includes('pipelineObjectName'));
  assert.equal(out.results[0].confidence, 'confirmed');
  assert.ok(/^(object|tab):/.test(out.results[0].key), out.results[0].key);
  assert.ok(!out.results.some((r) => r.key === 'sfdctext:pipelineInspection'));
  assert.ok(!out.results.some((r) => r.source === SOURCE.CUSTOM_LABEL), 'same-text label is partial and hidden');
});

test('Pipeline Inspection: a list column header is the field label; rows get no Salesforce text card', () => {
  const header = run('Demo Team', { tags: ['span', 'div', 'th', 'tr', 'thead', 'table', 'lightning-datatable', 'div'], auraClasses: ['runtime_pipeline_inspectorPipelineInspectorRecordsView', HOME] });
  assert.ok(header.areas.includes('pipelineGrid'));
  assert.equal(header.results[0].key, 'field:Opportunity.Demo_Team__c');
  assert.equal(header.results[0].confidence, 'confirmed');
  const cell = run('Example Deal 42', { tags: ['span', 'div', 'td', 'tr', 'tbody', 'table', 'lightning-datatable'], auraClasses: ['runtime_pipeline_inspectorPipelineInspectorRecordsView', HOME] });
  assert.ok(!cell.results.some((r) => r.key === 'sfdctext:pipelineInspection'));
});

test('Pipeline Inspection: the list status line is Salesforce text with org filter names', () => {
  const out = run('0 items • Filtered by Close Date, My Team, Open Pipeline - Demo Team', { tags: ['span', 'force-list-view-manager-status-info', 'div'], auraClasses: ['runtime_pipeline_inspectorPipelineInspectorRecordsView', HOME] });
  const card = out.results.find((r) => r.key === 'sfdctext:pipelineInspection');
  assert.ok(card);
  assert.equal(card.confidence, 'context');
});

test('Pipeline Inspection is not detected elsewhere', () => {
  assert.ok(!detectAreas({ tags: ['span', 'button', 'lst-list-view-picker'], auraClasses: ['forceListViewManager'] }).has('pipelineInspection'));
});

test('Pipeline Inspection: a metric tile says where an admin-set metric name is translated', () => {
  const r = run('Moved In', kpi).results[0];
  assert.ok(r.notes.some((n) => n.includes('Pipeline Inspection Metric Configuration')));
});

// List rows as read live from a list view with records.
const GRID = ['lightning-datatable', 'lst-primary-display-grid', 'lst-primary-display', 'lst-primary-display-manager', 'lst-common-list-internal', 'lst-common-list', 'runtime_pipeline_inspector-pipeline-inspector-common-list'];
const gridAura = ['runtime_pipeline_inspectorPipelineInspectorRecordsView', HOME];
const header = { tags: ['span', 'a', 'lightning-primitive-header-factory', 'th', 'tr', 'thead', 'table', 'div', ...GRID], auraClasses: gridAura };
const cell = (inner) => ({ tags: [...inner, 'lightning-primitive-custom-cell', 'lightning-primitive-cell-factory', 'td', 'tr', 'tbody', 'table', 'div', ...GRID], auraClasses: gridAura });

test('Pipeline Inspection list: a field column header is the Opportunity field label', () => {
  const out = run('Close Date', header);
  assert.ok(out.areas.includes('pipelineGrid'));
  assert.equal(out.results[0].key, 'field:Opportunity.CloseDate');
  assert.equal(out.results[0].confidence, 'confirmed');
  assert.ok(!out.results.some((r) => r.key === 'sfdctext:pipelineColumn'));
});

test('Pipeline Inspection list: Alerts, Contacts, Activity columns are Salesforce text', () => {
  for (const text of ['Alerts', 'Activity', 'Important']) {
    const r = run(text, { ...header, tags: ['span', 'div', ...header.tags.slice(2)] }).results[0];
    assert.equal(r.key, 'sfdctext:pipelineColumn', text);
    assert.equal(r.confidence, 'confirmed', text);
  }
});

test('Pipeline Inspection list: "No recent activity" is the Salesforce activity chart', () => {
  const r = run('No recent activity', cell(['p', 'div', 'runtime_sales_activities-activity-stacked-bar-chart-empty-state', 'runtime_sales_activities-activity-stacked-bar-chart'])).results[0];
  assert.equal(r.key, 'sfdctext:pipelineInspection');
  assert.equal(r.confidence, 'confirmed');
});

test('Pipeline Inspection list: an account name cell is record data; a count gets no card', () => {
  const out = run('Example Shop', cell(['span', 'slot', 'a', 'div', 'force-lookup']));
  assert.equal(out.results[0].key, 'value:pipelineList');
  assert.equal(out.results[0].source, SOURCE.NOT_TRANSLATABLE);
  assert.ok(!out.results.some((r) => r.source === SOURCE.SALESFORCE));
  assert.equal(run('2', cell(['span', 'div'])).results.length, 0);
  // A picklist value in a cell is the picklist value, not record data.
  const value = run('Blue', cell(['lightning-base-formatted-text']));
  assert.equal(value.results[0].key.startsWith('picklist:Opportunity.Demo_Team__c'), true, value.results[0].key);
  assert.ok(!value.results.some((r) => r.key === 'value:pipelineList'));
});

// Metric names an admin set (Pipeline Inspection Setup → Define How Metrics Are Grouped): PipelineInspMetricConfig rows (its describe:
// MasterLabel = the tile name, Metric = which tile).
const metricOrg = (rows) => ({ ...org, pipelineMetrics: rows });
const renamed = { Id: '0ZZ000000000001', DeveloperName: 'Example_Open', MasterLabel: 'Example Open Deals', Language: 'en_US', Metric: 'OpenPipeline' };

test('Pipeline Inspection: a metric tile an admin renamed is its Translation Workbench row', () => {
  const out = locate({ text: 'Example Open Deals', org: metricOrg([renamed]), describes: [opp], hints: kpi });
  const r = out.results[0];
  assert.equal(r.key, 'pipelineMetric:0ZZ000000000001');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.confidence, 'confirmed');
  assert.match(r.subtitle, /Open Pipeline metric/);
  assert.ok(r.steps.includes('Setup Component: Pipeline Inspection Metric Configuration'));
  assert.ok(r.steps.includes('Find the row: Example Open Deals'));
  assert.ok(r.steps.includes('Column: Pipeline Inspection Metric Custom Label'));
  assert.equal(r.goto.componentLabel, 'Pipeline Inspection Metric Configuration');
  assert.deepEqual(r.goto.rows, ['Example Open Deals', 'Example_Open']);
  assert.ok(!out.results.some((x) => x.key === 'sfdctext:pipelineInspection'));
});

test('Pipeline Inspection: a Salesforce metric name stays Salesforce text; the note goes when no metric is renamed', () => {
  const some = locate({ text: 'Moved In', org: metricOrg([renamed]), describes: [opp], hints: kpi }).results[0];
  assert.equal(some.key, 'sfdctext:pipelineInspection');
  assert.equal(some.confidence, 'confirmed');
  assert.ok(some.notes.some((n) => /Pipeline Inspection Metric Configuration/.test(n)));
  const none = locate({ text: 'Open Pipeline', org: metricOrg([]), describes: [opp], hints: kpi }).results[0];
  assert.equal(none.key, 'sfdctext:pipelineInspection');
  assert.deepEqual(none.notes, []);
});

// ---------- Forecast category tiles and Forecasts page columns (issue #137, checked live in a scratch org) ----------
// A tile carries button[data-api-name] (targetCapture.js: hints.attrs), the same in every language and both rollups.
const tileHints = (api) => ({ ...kpi, attrs: { 'data-api-name': api } });
const fcField = {
  name: 'ForecastCategoryName', label: 'Forecast Category', custom: false, type: 'picklist',
  picklistValues: [['Omitted', 'Omitted'], ['Pipeline', 'Pipeline'], ['Best Case', 'Best Case'], ['Commit', 'Commit'], ['Closed', 'Closed']].map(([value, label]) => ({ value, label, active: true })),
};
const stage = { name: 'StageName', label: 'Stage', custom: false, type: 'picklist', picklistValues: [{ value: 'Closed Won', label: 'Closed Won', active: true }] };
const oppFc = { ...opp, fields: [...opp.fields, fcField, stage] };
const tileRun = (text, api, extra = {}) => locate({ text, org: { ...org, ...extra }, describes: [oppFc], hints: tileHints(api) }).results;
const cumRow = { Id: '0ZZ000000000101', DeveloperName: 'CommitCumulative', MasterLabel: 'Example Commit', Language: 'en_US', Metric: 'Commit' };

test('#137: single category rollups: Commit, Best Case and Pipeline tiles are the Forecast Category values', () => {
  for (const [text, api, value] of [['Commit', 'Commit', 'Commit'], ['Best Case', 'Best_Case', 'Best Case'], ['Pipeline', 'Open_Pipeline', 'Pipeline']]) {
    const out = tileRun(text, api, { pipelineRollup: 'single', pipelineMetrics: [cumRow] });
    const r = out[0];
    assert.equal(r.key, `picklist:Opportunity.ForecastCategoryName.${value}`, text);
    assert.equal(r.confidence, 'confirmed', text);
    assert.equal(r.goto.componentLabel, 'Picklist Value', text);
    assert.equal(r.goto.object, 'Opportunity', text);
    assert.ok(r.notes.some((n) => /Forecasts page columns/.test(n)), text);
    assert.ok(!out.some((x) => x.key.startsWith('pipelineMetric')), text);
  }
});

test('#137: single category rollups: Total, Closed Won, Closed Lost are Salesforce text; the Stage value is same words only', () => {
  for (const [text, api] of [['Total', 'Total_Pipeline'], ['Closed Won', 'Closed'], ['Closed Lost', 'Closed_Lost']]) {
    const out = tileRun(text, api, { pipelineRollup: 'single' });
    assert.equal(out[0].source, SOURCE.SALESFORCE, text);
    assert.equal(out[0].confidence, 'confirmed', text);
  }
  // The Stage value "Closed Won" is the same words only: kept out of the cards behind the confirmed one.
  const won = locate({ text: 'Closed Won', org: { ...org, pipelineRollup: 'single' }, describes: [oppFc], hints: tileHints('Closed') });
  assert.deepEqual(won.results.map((r) => r.key), ['sfdctext:pipelineMetric.ClosedWon']);
  assert.ok(won.droppedPartial >= 1);
});

test('#137: cumulative rollups: a renamed metric is its Pipeline Inspection Metric Configuration row', () => {
  const out = tileRun('Example Commit', 'Commit', { pipelineRollup: 'cumulative', pipelineMetrics: [cumRow] });
  const r = out[0];
  assert.equal(r.key, 'pipelineMetric:0ZZ000000000101');
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.goto.component, 'PipelineInspMetricConfig');
  assert.deepEqual(r.goto.rows, ['Example Commit', 'CommitCumulative']);
  assert.ok(r.notes.some((n) => /Forecasts page and the Forecast Category field do not/.test(n)));
  // The Forecast Category value with the same words is not what the tile shows.
  assert.notEqual(out.find((x) => x.key === 'picklist:Opportunity.ForecastCategoryName.Commit')?.confidence, 'confirmed');
});

test('#137: cumulative rollups: a metric nobody renamed says how to create its Workbench row', () => {
  for (const [text, api, tile] of [['Closed Lost', 'Closed_Lost', 'Closed Lost'], ['Engager', 'Commit', 'Commit'], ['Total', 'Total_Pipeline', 'Total']]) {
    const r = tileRun(text, api, { pipelineRollup: 'cumulative', pipelineMetrics: [] })[0];
    assert.equal(r.key, `pipelineMetricUnnamed:${tile}`, text);
    assert.equal(r.source, SOURCE.NOT_TRANSLATABLE, text);
    assert.equal(r.url, '/lightning/setup/PipelineInspectionSettings/home', text);
    assert.ok(r.steps.some((s) => s.includes(`Define How Metrics Are Grouped → Edit → ${tile} → Edit Metric`)), text);
    assert.ok(r.steps.some((s) => s.includes('Pipeline Inspection Metric Configuration')), text);
  }
});

test('#137: rollup not read: both places are listed, each with its rollup', () => {
  const out = tileRun('Commit', 'Commit', { pipelineRollup: null, pipelineMetrics: [cumRow] });
  const pick = out.find((r) => r.key === 'picklist:Opportunity.ForecastCategoryName.Commit');
  const metric = out.find((r) => r.key === 'pipelineMetric:0ZZ000000000101');
  assert.equal(pick.confidence, 'context');
  assert.equal(metric.confidence, 'context');
  assert.match(pick.notes[0], /single category rollups/);
  assert.match(metric.notes[0], /cumulative rollups/);
});

test('#137: pipeline change tiles (Moved In, Open Pipeline of Pipeline Changes) stay Owned by Salesforce', () => {
  for (const [text, api] of [['Moved In', 'ChangeMovedIn'], ['Open Pipeline', 'ChangeOpenPipelineToday'], ['Won', 'ChangeClosedWon']]) {
    const out = tileRun(text, api, { pipelineRollup: 'cumulative', pipelineMetrics: [cumRow] });
    assert.equal(out[0].key, 'sfdctext:pipelineInspection', text);
    assert.equal(out[0].confidence, 'confirmed', text);
    assert.ok(!out.some((r) => r.key.startsWith('pipelineMetric')), text);
  }
});

test('#137: forecastTile reads the marker; unknown markers fall back to the text', async () => {
  const { forecastTile } = await import('../src/locator.js');
  assert.deepEqual(forecastTile({ attrs: { 'data-api-name': 'Closed' } }), { metric: 'ClosedWon' });
  assert.deepEqual(forecastTile({ attrs: { 'data-api-name': 'Most_Likely' } }), { metric: 'MostLikely' });
  assert.deepEqual(forecastTile({ attrs: { 'data-api-name': 'ChangeNew' } }), { change: true });
  assert.equal(forecastTile({ attrs: { 'data-api-name': 'Something_Else' } }), null);
  assert.equal(forecastTile({}), null);
});

// Forecasts page: th < tr < thead < table[forceVirtualTreeGrid] < … < div[runtime_sales_forecastingForecastingTreeView]
const fcHeader = { tags: ['span', 'span', 'div', 'th', 'tr', 'thead', 'table'], auraClasses: ['forceVirtualTreeGrid', 'uiScroller', 'runtime_sales_forecastingForecastingSummaryViewPanel'] };
const FC_URL = ['https://example.lightning.force.com/lightning/page/forecasting?c__forecastingTypeId=0Db000000000001'];
const gap = { Id: '0vv000000000001', DeveloperName: 'FCD_Example', MasterLabel: 'Example Gap', translations: [{ Language: 'fr', Value: 'Écart exemple' }] };
const fcRun = (text, extra = {}) => locate({ text, org: { ...org, ...extra }, describes: [oppFc], hints: fcHeader, pageUrls: FC_URL }).results;

test('#137: Forecasts page detection and the Opportunity describe', async () => {
  const { contextObjects } = await import('../src/locator.js');
  assert.ok(detectAreas(fcHeader).has('forecastColumn'));
  assert.ok(!detectAreas({ tags: ['span', 'td'], auraClasses: ['forceVirtualTreeGrid', 'runtime_sales_forecastingForecastingSummaryViewPanel'] }).has('forecastColumn'));
  assert.deepEqual(contextObjects(FC_URL), ['Opportunity']);
});

test('#137: a Forecasts custom column is its Forecasting Column Definition row, in English and French', () => {
  const en = fcRun('Example Gap', { forecastColumns: [gap] })[0];
  assert.equal(en.key, 'forecastColumn:0vv000000000001');
  assert.equal(en.goto.component, 'ForecastingColumnDefinition');
  assert.deepEqual(en.goto.rows, ['Example Gap', 'FCD_Example']);
  assert.ok(en.notes.some((n) => /Translated into: French/.test(n)));
  const fr = fcRun('Écart exemple', { userLanguage: 'fr', forecastColumns: [gap] })[0];
  assert.equal(fr.key, 'forecastColumn:0vv000000000001');
  assert.match(fr.notes[0], /French translation/);
});

test('#137: Forecasts single category columns are Forecast Category values; cumulative ones are Salesforce text', () => {
  const single = fcRun('Commit', { forecastColumns: [gap] })[0];
  assert.equal(single.key, 'picklist:Opportunity.ForecastCategoryName.Commit');
  assert.equal(single.confidence, 'confirmed');
  for (const text of ['Commit Forecast', 'Closed Only', 'Open Pipeline']) {
    const r = fcRun(text, { forecastColumns: [] })[0];
    assert.equal(r.key, 'sfdctext:forecastColumn', text);
    assert.equal(r.source, SOURCE.SALESFORCE, text);
  }
});

test('#128: metric names not read: the card names them and says nothing about a name of its own', () => {
  const r = tileRun('Commit', 'Commit', { pipelineRollup: 'cumulative', pipelineMetrics: null })[0];
  assert.equal(r.key, 'pipelineMetricUnread:Commit');
  assert.equal(r.confidence, 'context');
  assert.equal(r.source, SOURCE.CONTEXT);
  assert.equal(r.steps[0], 'The Pipeline Inspection metric names could not be read.');
  assert.doesNotMatch(JSON.stringify(r), /none yet|own name|Until then/);
});

test('#128: metric names not read: a tile with no marker is not confirmed Salesforce text', () => {
  const r = locate({ text: 'Example Open Deals', org: { ...org, pipelineMetrics: null }, describes: [opp], hints: kpi }).results[0];
  assert.equal(r.confidence, 'context');
  assert.equal(r.notes[0], 'The Pipeline Inspection metric names could not be read.');
});

test('#128: Forecast Category values not read: Commit, Best Case and Open Pipeline stay translatable', () => {
  for (const [api, value] of [['Commit', 'Commit'], ['Best_Case', 'Best Case'], ['Open_Pipeline', 'Pipeline']]) {
    for (const describes of [[], [opp]]) {
      const r = locate({ text: 'Engager', org: { ...org, pipelineRollup: 'single' }, describes, hints: tileHints(api) }).results[0];
      assert.match(r.key, /^pipelineCategoryUnread:/, api);
      assert.equal(r.source, SOURCE.WORKBENCH, api);
      assert.equal(r.confidence, 'context', api);
      assert.equal(r.steps[0], "The Opportunity's Forecast Category values could not be read.", api);
      assert.ok(r.steps.includes('Setup Component: Picklist Value'), api);
      assert.ok(r.steps.at(-1).includes(`API name "${value}"`), api);
      assert.doesNotMatch(JSON.stringify(r), /cannot (rename|translate)/, api);
    }
  }
});

test('#137: when custom columns were not read, the card is context', () => {
  const c = fcRun('Example Gap', { forecastColumns: null })[0];
  assert.equal(c.key, 'sfdctext:forecastColumn');
  assert.equal(c.confidence, 'context');
  assert.ok(c.notes.some((n) => /Forecasting Column Definition/.test(n)));
  const fr = fcRun('Écart exemple', { forecastColumns: [gap] })[0];
  assert.match(fr.notes[0], /^The text is this row's French translation/);
});
