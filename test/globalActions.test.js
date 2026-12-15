// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Global quick actions in the report (issue #5): their labels are in the Translations file ("quickActions"), their
// master text is QuickActionDefinition.MasterLabel (SobjectType "Global"). Shapes as the dev org gave them (Dec 2026):
// SFTL_Log_Visit "Log Widget Visit", untranslated in French: <label><!-- Log Widget Visit --></label>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, parseTranslations, globalActionItems, objectItems, parseObjectTranslation, GLOBAL_ACTION_OBJECT } from '../src/report.js';
import { saveTarget, SAVE_KIND } from '../src/reportSave.js';
import { scopeTargets } from '../src/reportApi.js';
import { itemScope } from '../src/accessScope.js';
import { workbenchEntry } from '../src/sfApi.js';

const action = (name, label, aspect = '') => `<quickActions>${aspect ? `<aspect>${aspect}</aspect>` : ''}<label>${label}</label><name>${name}</name></quickActions>`;
const FR =
  '<fullName>fr</fullName>' +
  '<customApplications><label><!-- Field Ops --></label><name>Demo_Ops</name></customApplications>' +
  action('SFTL_Log_Visit', '<!-- Log Widget Visit -->') +
  action('Demo_New_Gadget', 'Nouveau gadget', 'Master') +
  action('Demo_New_Gadget', 'Gadget créé', 'SuccessMessage') +
  action('Old_Action', '<!-- Old -->') +
  action('acme__Pkg_Action', '<!-- Pkg -->');
const ACTIONS = new Map([
  ['SFTL_Log_Visit', 'Log Widget Visit'],
  ['Demo_New_Gadget', 'New Gadget'],
  ['acme__Pkg_Action', 'Pkg'],
]);

test('parseTranslations: each global action with its label slot; of a translated one, the Master aspect only', () => {
  const t = parseTranslations(FR);
  assert.deepEqual(
    t.quickActions.map((a) => [a.name, a.label.master, a.label.translation]),
    [
      ['SFTL_Log_Visit', 'Log Widget Visit', null],
      ['Demo_New_Gadget', null, 'Nouveau gadget'],
      ['Old_Action', 'Old', null],
      ['acme__Pkg_Action', 'Pkg', null],
    ]
  );
  // Apps are still read apart.
  assert.deepEqual(t.customApplications.map((a) => a.name), ['Demo_Ops']);
});

test('report: one row per global action and language, under the object Global; gone and package actions left out', () => {
  const rows = ['fr', 'de'].flatMap((language) => globalActionItems({ language, translation: parseTranslations(FR), actions: ACTIONS }));
  assert.deepEqual(
    rows.map((r) => [r.language, r.type, r.object, r.objectLabel, r.name, r.master, r.translated, r.translation]),
    [
      ['fr', ITEM_TYPE.QUICK_ACTION, 'Global', 'Global', 'Global.SFTL_Log_Visit', 'Log Widget Visit', false, null],
      ['fr', ITEM_TYPE.QUICK_ACTION, 'Global', 'Global', 'Global.Demo_New_Gadget', 'New Gadget', true, 'Nouveau gadget'],
      ['de', ITEM_TYPE.QUICK_ACTION, 'Global', 'Global', 'Global.SFTL_Log_Visit', 'Log Widget Visit', false, null],
      ['de', ITEM_TYPE.QUICK_ACTION, 'Global', 'Global', 'Global.Demo_New_Gadget', 'New Gadget', true, 'Nouveau gadget'],
    ]
  );
  // Go to translation opens Action, Object Global, as the lookup card does.
  const g = rows[0].goto;
  assert.deepEqual([g.page, g.component, g.componentLabel, g.object, g.objectLabel, g.aspect, g.rows], ['workbench', 'QuickActionDefinition', 'Action', 'Global', 'Global', 'master', ['Log Widget Visit', 'SFTL_Log_Visit']]);
  // No file read (null), no rows; no org actions, no rows.
  assert.deepEqual(globalActionItems({ language: 'fr', translation: null, actions: ACTIONS }), []);
  assert.deepEqual(globalActionItems({ language: 'fr', translation: parseTranslations(FR) }), []);
});

test('report: global action rows are apart from an object\'s action rows', () => {
  const obj = parseObjectTranslation('<quickActions><label><!-- Check It --></label><name>Demo_Check</name></quickActions>');
  const objectRows = objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: obj, master: obj, actions: new Map([['Demo_Gadget__c.Demo_Check', 'Check It']]) });
  const globalRows = globalActionItems({ language: 'fr', translation: parseTranslations(FR), actions: ACTIONS });
  assert.deepEqual(objectRows.map((r) => [r.object, r.name]), [['Demo_Gadget__c', 'Demo_Gadget__c.Demo_Check']]);
  assert.ok(globalRows.every((r) => r.object === GLOBAL_ACTION_OBJECT && r.name.startsWith('Global.')));
});

test('Save: a global action saves to the Translations file of its language, 80 characters at most', () => {
  const [row] = globalActionItems({ language: 'fr', translation: parseTranslations(FR), actions: ACTIONS });
  const t = saveTarget(row);
  assert.deepEqual([t.kind, t.target, t.language, t.max], [SAVE_KIND.WORKBENCH, { kind: 'globalQuickAction', name: 'SFTL_Log_Visit' }, 'fr', 80]);
  const e = workbenchEntry(t.target, 'fr', 'Noter une visite');
  assert.deepEqual([e.type, e.fullName, e.xml], ['Translations', 'fr', '<s:quickActions><s:label>Noter une visite</s:label><s:name>SFTL_Log_Visit</s:name></s:quickActions>']);
  // Read back: the label of the action's block in the saved file.
  assert.equal(e.read('<Translations>' + action('SFTL_Log_Visit', 'Noter une visite') + '</Translations>'), 'Noter une visite');
  // A row that does not point at Global's Action list keeps Go to translation only.
  assert.equal(saveTarget({ ...row, goto: { ...row.goto, object: 'Account' } }), null);
  assert.equal(saveTarget({ ...row, name: 'Global.acme__Pkg_Action' }), null);
});

test('"Only what users can see": the global publisher layout decides, so the row is kept and Global is no object to check', () => {
  const [row] = globalActionItems({ language: 'fr', translation: parseTranslations(FR), actions: ACTIONS });
  assert.deepEqual(scopeTargets([row]), { objects: [], tabs: [], layouts: [], layoutContents: [] });
  assert.equal(itemScope(row, { objects: new Map() }, { objects: new Set(['Global']) }).keep, true);
});

test('an action whose success message alone is translated still gets a row, untranslated, and no "left out" gap', () => {
  const t = parseTranslations(action('SFTL_Log_Visit', 'Visite notée', 'SuccessMessage'));
  assert.deepEqual(t.quickActions, [{ name: 'SFTL_Log_Visit', label: { master: null, translation: null } }]);
  const [row] = globalActionItems({ language: 'fr', translation: t, actions: ACTIONS });
  assert.deepEqual([row.name, row.master, row.translated, row.translation], ['Global.SFTL_Log_Visit', 'Log Widget Visit', false, null]);
});

test('Save read-back takes the label block, not another aspect\'s block that comes first (global and object actions)', () => {
  const saved = action('Demo_New_Gadget', 'Gadget créé', 'SuccessMessage') + action('Demo_New_Gadget', 'Nouveau gadget', 'Master');
  const g = workbenchEntry({ kind: 'globalQuickAction', name: 'Demo_New_Gadget' }, 'fr', 'Nouveau gadget');
  assert.equal(g.read(`<Translations>${saved}</Translations>`), 'Nouveau gadget');
  const o = workbenchEntry({ kind: 'quickAction', object: 'Demo_Gadget__c', name: 'Demo_New_Gadget' }, 'fr', 'Nouveau gadget');
  assert.equal(o.read(`<CustomObjectTranslation>${saved}</CustomObjectTranslation>`), 'Nouveau gadget');
});
