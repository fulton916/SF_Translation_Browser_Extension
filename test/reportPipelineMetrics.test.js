// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Report rows for renamed Pipeline Inspection metrics and Forecast Category values (issue #8): rows and Go to
// translation only, no Save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, NO_SAVE, metadataRecords, parseTranslations, parseValueSetTranslation, pipelineMetricItems, standardValueSetField, standardValueSetItems } from '../src/report.js';
import { saveTarget } from '../src/reportSave.js';
import { matchImport, STATUS } from '../src/reportImport.js';
import { itemScope } from '../src/accessScope.js';

// The French Translations file of the sftl-pipeline scratch org (Dec 2026), retrieved with PipelineInspMetricConfig:*.
// A metric with no translation has no <label> at all.
const FR = `<?xml version="1.0" encoding="UTF-8"?>
<Translations xmlns="http://soap.sforce.com/2006/04/metadata">
    <customTabs>
        <label><!-- Getting Started --></label>
        <name>Getting_Started</name>
    </customTabs>
    <pipelineInspMetricConfigs>
        <name>BestCaseCumulative</name>
    </pipelineInspMetricConfigs>
    <pipelineInspMetricConfigs>
        <label>Engagement ROUTE-B</label>
        <name>CommitCumulative</name>
    </pipelineInspMetricConfigs>
    <pipelineInspMetricConfigs>
        <label>Total &amp; plus</label>
        <name>TotalPipelineCumulative</name>
    </pipelineInspMetricConfigs>
</Translations>`;

// PipelineInspMetricConfig rows as loadPipelineMetrics reads them (scratch org, Dec 2026).
const METRICS = [
  { Id: '7FT1', DeveloperName: 'BestCaseCumulative', MasterLabel: 'Best Case Renamed', Language: 'en_US', Metric: 'BestCase' },
  { Id: '7FT2', DeveloperName: 'CommitCumulative', MasterLabel: 'Commit Renamed', Language: 'en_US', Metric: 'Commit' },
  { Id: '7FT3', DeveloperName: 'TotalPipelineCumulative', MasterLabel: 'Total Renamed', Language: 'en_US', Metric: 'TotalPipeline' },
];

const rows = (language = 'fr', metrics = METRICS, xml = FR) => pipelineMetricItems({ language, translation: parseTranslations(xml), metrics });

test('Translations file: the renamed metrics, translated or not', () => {
  const t = parseTranslations(FR).pipelineInspMetricConfigs;
  assert.deepEqual(t.map((m) => m.name), ['BestCaseCumulative', 'CommitCumulative', 'TotalPipelineCumulative']);
  assert.equal(t[0].label, null, 'no <label>: no translation');
  assert.equal(t[1].label.translation, 'Engagement ROUTE-B');
  assert.equal(t[2].label.translation, 'Total & plus');
});

test('metric rows: one per renamed metric, missing when the file has no label', () => {
  const out = rows();
  assert.equal(out.length, 3);
  const best = out.find((r) => r.name === 'BestCaseCumulative');
  assert.equal(best.type, ITEM_TYPE.PIPELINE_METRIC);
  assert.equal(best.language, 'fr');
  assert.equal(best.master, 'Best Case Renamed');
  assert.equal(best.translated, false);
  assert.equal(best.translation, null);
  assert.equal(best.objectLabel, 'Pipeline Inspection: Best Case metric');
  const commit = out.find((r) => r.name === 'CommitCumulative');
  assert.equal(commit.translated, true);
  assert.equal(commit.translation, 'Engagement ROUTE-B');
});

test('metric rows: Go to translation opens the metric row of Pipeline Inspection Metric Configuration', () => {
  const g = rows().find((r) => r.name === 'BestCaseCumulative').goto;
  assert.equal(g.page, 'workbench');
  assert.equal(g.component, 'PipelineInspMetricConfig');
  assert.equal(g.componentLabel, 'Pipeline Inspection Metric Configuration');
  assert.deepEqual(g.rows, ['Best Case Renamed', 'BestCaseCumulative']);
  assert.equal(g.object, null);
});

test('metric rows: no Save, with the reason', () => {
  const best = rows().find((r) => r.name === 'BestCaseCumulative');
  assert.equal(best.noSave, NO_SAVE.pipelineMetric);
  assert.match(best.noSave, /Go to translation/);
  assert.equal(saveTarget(best), null);
});

test('metric rows: a metric named in the language checked has no row there; a file not read gives none', () => {
  const own = [{ ...METRICS[0], Language: 'fr' }, METRICS[1]];
  assert.deepEqual(rows('fr', own).map((r) => r.name), ['CommitCumulative']);
  assert.deepEqual(pipelineMetricItems({ language: 'fr', translation: null, metrics: METRICS }), []);
  assert.deepEqual(rows('fr', []), []);
  assert.deepEqual(rows('fr', null), []);
});

test('metric rows: a metric the file leaves out is missing', () => {
  const extra = [...METRICS, { Id: '7FT4', DeveloperName: 'ClosedWonCumulative', MasterLabel: 'Won Renamed', Language: 'en_US', Metric: 'ClosedWon' }];
  const won = rows('fr', extra).find((r) => r.name === 'ClosedWonCumulative');
  assert.equal(won.translated, false);
  assert.equal(won.objectLabel, 'Pipeline Inspection: Closed Won metric');
});

test('metric rows: an import names the reason it skips them', () => {
  const report = { items: rows(), languages: [{ code: 'fr' }], orgDefault: 'en_US' };
  const [r] = matchImport([{ row: 2, language: 'fr', type: ITEM_TYPE.PIPELINE_METRIC, object: 'Pipeline Inspection: Best Case metric', name: 'BestCaseCumulative', master: 'Best Case Renamed', translation: 'Meilleur cas' }], report);
  assert.equal(r.status, STATUS.SKIPPED);
  assert.equal(r.reason, NO_SAVE.pipelineMetric);
});

test('metric rows: access does not decide them', () => {
  const s = itemScope(rows()[0], {}, {});
  assert.equal(s.keep, true);
  assert.equal(s.scoped, false);
});

// StandardValueSetTranslation "ForecastCategoryName-fr" of the same org.
const FORECAST_FR = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><readMetadataResponse><result>
<records xsi:type="StandardValueSetTranslation" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><fullName>ForecastCategoryName-fr</fullName>
<valueTranslation><masterLabel>Commit</masterLabel><translation>Engagement ROUTE-A</translation></valueTranslation>
<valueTranslation><masterLabel>Omitted</masterLabel><translation><!-- Omitted --></translation></valueTranslation>
</records></result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;

test('Forecast Category: its set is Opportunity.ForecastCategoryName', () => {
  assert.deepEqual(standardValueSetField('ForecastCategoryName', ['Account', 'Opportunity']), { object: 'Opportunity', field: 'ForecastCategoryName' });
  assert.equal(standardValueSetField('ForecastCategoryName', ['Account']), null);
});

test('Forecast Category rows: per value, Go to translation on the Opportunity field, no Save', () => {
  const values = parseValueSetTranslation(metadataRecords(FORECAST_FR)['ForecastCategoryName-fr']);
  const out = standardValueSetItems({ language: 'fr', valueSet: { name: 'ForecastCategoryName', object: 'Opportunity', objectLabel: 'Opportunity', fieldLabels: ['Forecast Category'] }, values });
  assert.equal(out.length, 2);
  const omitted = out.find((r) => r.master === 'Omitted');
  assert.equal(omitted.translated, false);
  assert.equal(omitted.type, ITEM_TYPE.PICKLIST_VALUE);
  assert.equal(omitted.goto.componentLabel, 'Picklist Value');
  assert.equal(omitted.goto.object, 'Opportunity');
  assert.equal(omitted.goto.parent, 'Forecast Category');
  assert.deepEqual(omitted.goto.rows, ['Omitted']);
  assert.equal(omitted.noSave, NO_SAVE.forecastCategory);
  assert.equal(saveTarget(omitted), null);
  assert.equal(out.find((r) => r.master === 'Commit').translation, 'Engagement ROUTE-A');
});

test('other standard value sets keep their Save', () => {
  const values = [{ masterLabel: 'Web', translation: { translation: null, master: 'Web' } }];
  const [row] = standardValueSetItems({ language: 'fr', valueSet: { name: 'LeadSource', object: 'Lead', objectLabel: 'Lead', fieldLabels: ['Lead Source'] }, values });
  assert.equal(row.noSave, undefined);
  assert.ok(saveTarget(row));
});
