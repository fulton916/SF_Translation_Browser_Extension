// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Custom report types in the report (issue #7): their texts are in the Translations file ("reportTypes"), their
// master texts in the ReportType file. Shapes as the dev org gave them (Dec 2026): SFTL_Widgets_Accounts
// "SFTL Widgets Paint", sections "Widget Basics" (renamed column "Widget Paint Shade") and "Widget Extras"
// (renamed column "Widget Build Notes").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, parseTranslations, parseReportType, reportTypeItems, masterItems } from '../src/report.js';
import { saveTarget, SAVE_KIND } from '../src/reportSave.js';
import { ownReportTypes, scopeTargets } from '../src/reportApi.js';
import { itemScope } from '../src/accessScope.js';
import { workbenchEntry, readsFirst, reportTypeLabel, REPORT_TYPE_NAME_FIRST } from '../src/sfApi.js';
import { planBatches } from '../src/reportImport.js';
import { buildGotoUrl } from '../src/locator.js';

const API = 'SFTL_Widgets_Accounts';
const entry = ({ label = '<!-- SFTL Widgets Paint -->', description = '<!-- SFTL Widgets Paint -->', basics = '<!-- Widget Basics -->', shade = '<!-- Widget Paint Shade -->' } = {}) =>
  `<reportTypes>${description == null ? '' : `<description>${description}</description>`}<label>${label}</label><name>${API}</name>` +
  `<sections><columns><label>${shade}</label><name>Widget Paint Shade</name></columns><label>${basics}</label><name>Widget Basics</name></sections>` +
  '<sections><columns><label><!-- Widget Build Notes --></label><name>Widget Build Notes</name></columns><label><!-- Widget Extras --></label><name>Widget Extras</name></sections></reportTypes>';
const OTHER = '<reportTypes><description><!-- Opptys --></description><label><!-- Opptys --></label><name>AP_Opptys_2024_07_02</name><sections><label><!-- Opportunities --></label><name>Opportunities</name></sections></reportTypes>';
const PKG = '<reportTypes><label><!-- Pkg --></label><name>acme__Pkg_Type</name></reportTypes>';
const FR_NEW = `<fullName>fr</fullName><customApplications><label><!-- Field Ops --></label><name>Demo_Ops</name></customApplications>${OTHER}${entry()}${PKG}`;
const FR_DONE = entry({ label: 'Widgets et peintures', description: 'Widgets et leur peinture', basics: 'Bases du widget', shade: 'Teinte de peinture' });

const RT_FILE =
  '<baseObject>SFTL_Widget__c</baseObject><category>other</category><deployed>true</deployed>' +
  '<description>Widgets and their paint, for translation tests</description><label>SFTL Widgets Paint</label>' +
  '<sections><columns><checkedByDefault>true</checkedByDefault><field>Name</field><table>SFTL_Widget__c</table></columns>' +
  '<columns><checkedByDefault>true</checkedByDefault><displayNameOverride>Widget Paint Shade</displayNameOverride><field>SFTL_Color__c</field><table>SFTL_Widget__c</table></columns>' +
  '<masterLabel>Widget Basics</masterLabel></sections>' +
  '<sections><columns><checkedByDefault>false</checkedByDefault><displayNameOverride>Widget Build Notes</displayNameOverride><field>SFTL_Notes__c</field><table>SFTL_Widget__c</table></columns>' +
  '<masterLabel>Widget Extras</masterLabel></sections>';
const MASTERS = new Map([[API, parseReportType(RT_FILE)]]);

const rowsOf = (body, opts = {}) => reportTypeItems({ language: 'fr', translation: parseTranslations(body), names: [API], masters: MASTERS, ...opts });

test('parseTranslations: report types with their label, description, sections and renamed columns', () => {
  const t = parseTranslations(FR_NEW).reportTypes;
  assert.deepEqual(t.map((r) => r.name), ['AP_Opptys_2024_07_02', API, 'acme__Pkg_Type']);
  const w = t[1];
  assert.deepEqual([w.label, w.description], [{ translation: null, master: 'SFTL Widgets Paint' }, { translation: null, master: 'SFTL Widgets Paint' }]);
  assert.deepEqual(
    w.sections.map((s) => [s.name, s.label.master, s.columns.map((c) => [c.name, c.label.translation])]),
    [['Widget Basics', 'Widget Basics', [['Widget Paint Shade', null]]], ['Widget Extras', 'Widget Extras', [['Widget Build Notes', null]]]]
  );
  // A section's label is not taken for the report type's, nor a column's for the section's.
  const done = parseTranslations(FR_DONE).reportTypes[0];
  assert.deepEqual([done.label.translation, done.description.translation, done.sections[0].label.translation, done.sections[0].columns[0].label.translation], ['Widgets et peintures', 'Widgets et leur peinture', 'Bases du widget', 'Teinte de peinture']);
  // Apps are still read apart.
  assert.deepEqual(parseTranslations(FR_NEW).customApplications.map((a) => a.name), ['Demo_Ops']);
});

test('parseReportType: master texts, sections by masterLabel, only renamed columns', () => {
  assert.deepEqual(parseReportType(RT_FILE), {
    label: 'SFTL Widgets Paint',
    description: 'Widgets and their paint, for translation tests',
    sections: [{ name: 'Widget Basics', columns: ['Widget Paint Shade'] }, { name: 'Widget Extras', columns: ['Widget Build Notes'] }],
  });
  assert.equal(parseReportType(null), null);
});

test('report: one row per text and language, the description from the ReportType file', () => {
  const rows = rowsOf(FR_NEW);
  assert.deepEqual(
    rows.map((r) => [r.type, r.objectLabel, r.name, r.master, r.translated]),
    [
      [ITEM_TYPE.REPORT_TYPE, 'Report type: SFTL Widgets Paint', API, 'SFTL Widgets Paint', false],
      [ITEM_TYPE.REPORT_TYPE, 'Report type: SFTL Widgets Paint', `${API}: Description`, 'Widgets and their paint, for translation tests', false],
      [ITEM_TYPE.REPORT_TYPE, 'Report type: SFTL Widgets Paint', `${API}: Section Widget Basics`, 'Widget Basics', false],
      [ITEM_TYPE.REPORT_TYPE, 'Report type: SFTL Widgets Paint', `${API}: Column Widget Paint Shade (Widget Basics)`, 'Widget Paint Shade', false],
      [ITEM_TYPE.REPORT_TYPE, 'Report type: SFTL Widgets Paint', `${API}: Section Widget Extras`, 'Widget Extras', false],
      [ITEM_TYPE.REPORT_TYPE, 'Report type: SFTL Widgets Paint', `${API}: Column Widget Build Notes (Widget Extras)`, 'Widget Build Notes', false],
    ]
  );
  const done = rowsOf(FR_DONE);
  assert.deepEqual(done.slice(0, 4).map((r) => [r.translated, r.translation]), [[true, 'Widgets et peintures'], [true, 'Widgets et leur peinture'], [true, 'Bases du widget'], [true, 'Teinte de peinture']]);
  // Not read (null), no rows; a report type the file does not list, or a package one, no rows.
  assert.deepEqual(reportTypeItems({ language: 'fr', translation: null, names: [API], masters: MASTERS }), []);
  assert.deepEqual(rowsOf(FR_NEW, { names: ['Gone_Type', 'acme__Pkg_Type'] }), []);
  // The org default's rows: each text once, its master as the translation.
  assert.equal(masterItems(rows, 'en_US').length, 6);
});

test('report: without the ReportType file, texts come from the Translations file and the description is left out', () => {
  const rows = rowsOf(FR_NEW, { masters: new Map() });
  assert.deepEqual(rows.map((r) => [r.name, r.master]), [
    [API, 'SFTL Widgets Paint'],
    [`${API}: Section Widget Basics`, 'Widget Basics'],
    [`${API}: Column Widget Paint Shade (Widget Basics)`, 'Widget Paint Shade'],
    [`${API}: Section Widget Extras`, 'Widget Extras'],
    [`${API}: Column Widget Build Notes (Widget Extras)`, 'Widget Build Notes'],
  ]);
});

test('Go to translation: Custom Report Type, the right second list, aspect, row and API name column', () => {
  const [label, desc, section, column] = rowsOf(FR_NEW);
  const g = (r) => [r.goto.page, r.goto.component, r.goto.componentLabel, r.goto.crtEntity, r.goto.crtEntityLabel, r.goto.aspect, r.goto.rows, r.goto.rowWith || null];
  assert.deepEqual(g(label), ['workbench', 'CustomReportType', 'Custom Report Type', 'CustomReportType', 'Custom Report Type', 'master', ['SFTL Widgets Paint'], null]);
  assert.deepEqual(g(desc), ['workbench', 'CustomReportType', 'Custom Report Type', 'CustomReportType', 'Custom Report Type', 'description', ['Widgets and their paint, for translation tests'], API]);
  assert.deepEqual(g(section), ['workbench', 'CustomReportType', 'Custom Report Type', 'CrtLayoutSection', 'Custom Report Type Layout Section', null, ['Widget Basics'], API]);
  assert.deepEqual(g(column), ['workbench', 'CustomReportType', 'Custom Report Type', 'CrtColumn', 'Custom Report Type Column', null, ['Widget Paint Shade'], API]);
  // The auto-fill gets the second list with the rest.
  const built = buildGotoUrl(column.goto, 'fr', 'en_US');
  assert.deepEqual([built.autofill.page, built.autofill.lang, built.autofill.crtEntity, built.autofill.rowWith], ['workbench', 'fr', 'CrtColumn', API]);
});

test('Save: each text saves to the Translations file of its language, with the Translate page limits', () => {
  const rows = rowsOf(FR_NEW);
  const t = rows.map(saveTarget);
  assert.ok(t.every((x) => x.kind === SAVE_KIND.WORKBENCH && x.language === 'fr'));
  assert.deepEqual(t.map((x) => [x.target, x.max]), [
    [{ kind: 'reportType', name: API, part: 'label' }, 255],
    [{ kind: 'reportType', name: API, part: 'description' }, 1000],
    [{ kind: 'reportType', name: API, part: 'section', section: 'Widget Basics' }, 80],
    [{ kind: 'reportType', name: API, part: 'column', section: 'Widget Basics', column: 'Widget Paint Shade' }, 40],
    [{ kind: 'reportType', name: API, part: 'section', section: 'Widget Extras' }, 80],
    [{ kind: 'reportType', name: API, part: 'column', section: 'Widget Extras', column: 'Widget Build Notes' }, 40],
  ]);
  // A row whose save target does not match its own text keeps Go to translation only.
  assert.equal(saveTarget({ ...rows[2], master: 'Other' }), null);
  assert.equal(saveTarget({ ...rows[0], reportType: { ...rows[0].reportType, name: 'acme__Pkg_Type' }, name: 'acme__Pkg_Type' }), null);
  assert.equal(saveTarget({ ...rows[0], goto: { ...rows[0].goto, componentLabel: 'Report' } }), null);
  assert.equal(saveTarget(rowsOf(FR_DONE)[0]), null); // translated
});

test('Save entries: the XML sent (as tested live) and the read-back of each text', () => {
  const x = (target, v) => workbenchEntry({ kind: 'reportType', name: API, ...target }, 'fr', v);
  const label = x({ part: 'label' }, 'Widgets et peintures');
  assert.deepEqual([label.type, label.fullName, label.xml], ['Translations', 'fr', `<s:reportTypes><s:label>Widgets et peintures</s:label><s:name>${API}</s:name></s:reportTypes>`]);
  assert.equal(x({ part: 'description' }, 'Widgets & peinture').xml, `<s:reportTypes><s:description>Widgets &amp; peinture</s:description><s:name>${API}</s:name></s:reportTypes>`);
  assert.equal(x({ part: 'section', section: 'Widget Basics' }, 'Bases du widget').xml, `<s:reportTypes><s:name>${API}</s:name><s:sections><s:label>Bases du widget</s:label><s:name>Widget Basics</s:name></s:sections></s:reportTypes>`);
  const column = x({ part: 'column', section: 'Widget Basics', column: 'Widget Paint Shade' }, 'Teinte de peinture');
  assert.equal(column.xml, `<s:reportTypes><s:name>${API}</s:name><s:sections><s:columns><s:label>Teinte de peinture</s:label><s:name>Widget Paint Shade</s:name></s:columns><s:name>Widget Basics</s:name></s:sections></s:reportTypes>`);
  // Read back from the record after the save, each text its own (not another section's or column's).
  const saved = `<Translations>${OTHER}${FR_DONE}</Translations>`;
  assert.equal(label.read(saved), 'Widgets et peintures');
  assert.equal(x({ part: 'description' }, '').read(saved), 'Widgets et leur peinture');
  assert.equal(x({ part: 'section', section: 'Widget Basics' }, '').read(saved), 'Bases du widget');
  assert.equal(x({ part: 'section', section: 'Widget Extras' }, '').read(saved), null);
  assert.equal(column.read(saved), 'Teinte de peinture');
  assert.equal(x({ part: 'column', section: 'Widget Extras', column: 'Widget Build Notes' }, '').read(saved), null);
  // Not in the record: undefined (Salesforce did not keep it).
  assert.equal(x({ part: 'section', section: 'Gone' }, '').read(saved), undefined);
  assert.equal(workbenchEntry({ kind: 'reportType', name: 'Gone_Type', part: 'label' }, 'fr', 'x').read(saved), undefined);
  assert.throws(() => workbenchEntry({ kind: 'reportType', name: API, part: 'other' }, 'fr', 'x'), /cannot be saved/);
  assert.throws(() => workbenchEntry({ kind: 'reportType', name: API, part: 'column', section: 'Widget Basics' }, 'fr', 'x'), /Unexpected column/);
});

test('Import CSV: texts of one report type go in separate calls, other report types share one', () => {
  const saves = [0, 2, 3].map((n) => rowsOf(FR_NEW)[n]).map((r, i) => ({ id: i, target: saveTarget(r).target, language: 'fr', value: `v${i}` }));
  saves.push({ id: 9, target: { kind: 'reportType', name: 'Other_Type', part: 'label' }, language: 'fr', value: 'x' });
  const calls = planBatches(saves);
  assert.deepEqual(calls.map((c) => c.records.map((r) => r.entries.map((e) => e.id))), [[[0, 9]], [[1]], [[2]]]);
});

test('A description is saved with its name: read first, the name\'s translation sent along (live: alone it is not kept)', () => {
  const desc = { kind: 'reportType', name: API, part: 'description' };
  assert.equal(readsFirst(desc), true);
  assert.equal(readsFirst({ ...desc, part: 'label' }), false);
  assert.equal(readsFirst({ kind: 'workflowTask' }), true);
  // The name's translation in the record: none when untranslated (a comment) or not listed.
  assert.equal(reportTypeLabel(`<Translations>${OTHER}${FR_DONE}</Translations>`, API), 'Widgets et peintures');
  assert.equal(reportTypeLabel(`<Translations>${FR_NEW}</Translations>`, API), null);
  assert.equal(reportTypeLabel('', API), null);
  // A section's label is not the report type's.
  assert.equal(reportTypeLabel(entry({ label: '<!-- x -->', basics: 'Bases' }), API), null);
  assert.equal(
    workbenchEntry({ ...desc, label: 'Widgets & peintures' }, 'fr', 'Widgets et leur peinture').xml,
    `<s:reportTypes><s:description>Widgets et leur peinture</s:description><s:label>Widgets &amp; peintures</s:label><s:name>${API}</s:name></s:reportTypes>`
  );
  assert.throws(() => workbenchEntry({ ...desc, label: 5 }, 'fr', 'x'), /Unexpected label/);
  assert.match(REPORT_TYPE_NAME_FIRST, /Translate the name first/);
});

test('ownReportTypes: package and Salesforce-made report types are left out; one an admin changed is kept', () => {
  const r = (name, created, modified, extra = '') => `<result><createdById>${created}</createdById><fullName>${name}</fullName><lastModifiedById>${modified}</lastModifiedById><manageableState>unmanaged</manageableState>${extra}</result>`;
  const xml =
    r('SFTL_Widgets_Accounts', '005aj00000i809ZAAQ', '005aj00000i809ZAAQ') +
    r('Program_Definition_sfdcSESv61', '005aj00000hmKTWAA2', '005aj00000hmKTWAA2') +
    r('AP_Opptys_2024_07_02', '005aj00000hmKTWAA2', '005aj00000i809ZAAQ') +
    r('acme__Pkg_Type', '005aj00000i809ZAAQ', '005aj00000i809ZAAQ', '<namespacePrefix>acme</namespacePrefix>');
  assert.deepEqual(ownReportTypes(xml, new Set(['005aj00000hmKTW'])), { names: ['AP_Opptys_2024_07_02', 'SFTL_Widgets_Accounts'], salesforce: ['Program_Definition_sfdcSESv61'] });
  // The Automated Process users not read: every own report type is kept.
  assert.deepEqual(ownReportTypes(xml).names, ['AP_Opptys_2024_07_02', 'Program_Definition_sfdcSESv61', 'SFTL_Widgets_Accounts']);
  assert.deepEqual(ownReportTypes(''), { names: [], salesforce: [] });
});

test('"Only what users can see": report permissions decide, so the row is kept and names no object', () => {
  const [row] = rowsOf(FR_NEW);
  assert.deepEqual(scopeTargets([row]), { objects: [], tabs: [], layouts: [], layoutContents: [] });
  const s = itemScope(row, { objects: new Map() }, { objects: new Set() });
  assert.equal(s.keep, true);
  assert.match(s.why, /Report permissions/);
});
