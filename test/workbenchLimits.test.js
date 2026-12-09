// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The length limit of each kind of Translation Workbench text (issue #101).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { workbenchEntry } from '../src/sfApi.js';

const O = { object: 'Demo_Widget__c' };
const flow = (part, tag, more = {}) => ({ kind: 'flowText', flow: 'Demo_Intake', part, tag, ...more });

// [target, limit, message start]: every kind sfApi.js workbenchEntry saves.
const CASES = [
  [{ kind: 'fieldLabel', ...O, field: 'Demo_Color__c' }, 40, 'Field label'],
  [{ kind: 'relationshipLabel', ...O, field: 'Demo_Account__c' }, 80, 'Related list label'],
  [{ kind: 'fieldHelp', ...O, field: 'Demo_Color__c' }, 510, 'Help text'],
  [{ kind: 'picklistValue', ...O, field: 'Demo_Finish__c', value: 'Gloss' }, 255, 'Picklist value'],
  [{ kind: 'globalValueSetValue', valueSet: 'Demo_Regions', value: 'North Zone' }, 40, 'Global value set value'],
  [{ kind: 'standardValueSetValue', valueSet: 'LeadSource', value: 'Web' }, 255, 'Picklist value'],
  [{ kind: 'recordType', ...O, name: 'Demo_Standard' }, 80, 'Record type'],
  [{ kind: 'layoutSection', ...O, layout: 'Widget Layout', section: 'Basics' }, 80, 'Layout section'],
  [{ kind: 'quickAction', ...O, name: 'Demo_Archive' }, 80, 'Action label'],
  [{ kind: 'globalQuickAction', name: 'Demo_Log_Visit' }, 80, 'Action label'],
  [{ kind: 'webLink', ...O, name: 'Demo_Open_Docs' }, 240, 'Button and link label'],
  [{ kind: 'validationRule', ...O, name: 'Demo_Color_Required' }, 765, 'Validation error message'],
  [{ kind: 'customTab', name: 'Demo_Docs_Tab' }, 40, 'Web tab label'],
  [{ kind: 'customApplication', name: 'Demo_App' }, 40, 'App label'],
  [flow('version', 'label'), 255, 'Flow version name'],
  [flow('screen', 'helpText', { screen: 'S1' }), 1000, 'Flow screen help text'],
  [flow('screen', 'pausedText', { screen: 'S1' }), 1000, 'Flow paused message'],
  [flow('screen', 'nextOrFinishButtonLabel', { screen: 'S1' }), 1000, 'Flow button label'],
  [flow('screen', 'backButtonLabel', { screen: 'S1' }), 1000, 'Flow button label'],
  [flow('screen', 'pauseButtonLabel', { screen: 'S1' }), 1000, 'Flow button label'],
  [flow('screenField', 'fieldText', { screen: 'S1', field: 'F1' }), 1000, 'Flow screen component label'],
  [flow('screenField', 'helpText', { screen: 'S1', field: 'F1' }), 1000, 'Flow screen component help text'],
  [flow('screenField', 'errorMessage', { screen: 'S1', field: 'F1' }), 1000, 'Flow screen component error message'],
  [flow('choice', 'choiceText', { name: 'C1' }), 1000, 'Flow choice label'],
  [flow('choice', 'promptText', { name: 'C1' }), 1000, 'Flow choice input label'],
  [flow('choice', 'errorMessage', { name: 'C1' }), 1000, 'Flow choice error message'],
  [flow('stage', 'label', { name: 'Intake_Stage' }), 255, 'Flow stage label'],
  [flow('customError', 'errorMessage', { name: 'Block_Name' }), 255, 'Flow custom error message'],
  [flow('customError', 'errorMessage', { name: 'Block_Name', field: 'Name' }), 255, 'Flow custom error message'],
];

for (const [target, max, what] of CASES) {
  const name = target.kind === 'flowText' ? `flowText ${target.part}.${target.tag}` : target.kind;
  test(`${name}: at most ${max} characters`, () => {
    // A kind the save takes always has a limit.
    assert.ok(workbenchEntry(target, 'fr', 'x'));
    assert.deepEqual(workbenchLimit(target), { max, message: `${what} translations hold at most ${max} characters.` });
  });
}

test('a target that is no Workbench kind has no limit', () => {
  assert.equal(workbenchLimit(null), null);
  assert.equal(workbenchLimit({}), null);
  assert.equal(workbenchLimit({ kind: 'customLabel' }), null);
  assert.equal(workbenchLimit({ kind: 'toString' }), null, 'no inherited name counts as a kind');
  assert.equal(workbenchLimit(flow('screen', 'label')), null, 'a tag the part does not have');
  assert.equal(workbenchLimit(flow('nope', 'label')), null);
});
