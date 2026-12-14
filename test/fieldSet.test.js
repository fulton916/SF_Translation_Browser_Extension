// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Field set labels (issue #18). XML shapes as read in the dev org (Dec 2026: field sets Account.SFTL_Contact_Info
// and SFTL_Widget__c.SFTL_Widget_Summary), with made-up names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFieldSetTranslations, workbenchEntry } from '../src/sfApi.js';
import { workbenchTarget, ORG_WIDE_KINDS } from '../src/workbenchEdit.js';
import { ITEM_TYPE, ITEM_TYPES, parseObjectTranslation, objectItems } from '../src/report.js';
import { workbenchSaveTarget } from '../src/reportSave.js';
import { workbenchLimit } from '../src/workbenchLimits.js';
import { itemScope } from '../src/accessScope.js';
import { buildGotoUrl, SOURCE } from '../src/locator.js';

// readMetadata CustomObjectTranslation: untranslated, the label holds the master label as a comment.
const COT = (summary, card) => `<records xsi:type="CustomObjectTranslation"><fullName>Demo_Gadget__c-fr</fullName>
<fieldSets><label>${summary}</label><name>Demo_Summary</name></fieldSets>
<fieldSets><label>${card}</label><name>Demo_Card</name></fieldSets>
<fieldSets><label><!-- Map Fields --></label><name>acme__Map_Fields</name></fieldSets>
<fields><label><!-- Color --></label><name>Demo_Color__c</name></fields>
<nameFieldLabel><!-- Gadget Name --></nameFieldLabel></records>`;
const COT_FR = COT('Résumé &amp; plus', '<!-- Gadget Card -->');
const COT_EN = COT('<!-- Summary & More -->', '<!-- Gadget Card -->');

test('parseObjectTranslation: each field set with its label slot; the object\'s own name tags are not mixed in', () => {
  const t = parseObjectTranslation(COT_FR);
  assert.deepEqual(t.fieldSets, [
    { name: 'Demo_Summary', label: { translation: 'Résumé & plus', master: null } },
    { name: 'Demo_Card', label: { translation: null, master: 'Gadget Card' } },
    { name: 'acme__Map_Fields', label: { translation: null, master: 'Map Fields' } },
  ]);
  assert.equal(t.fields.length, 1);
  assert.equal(t.nameFieldLabel.master, 'Gadget Name');
});

test('parseFieldSetTranslations: translated labels only', () => {
  assert.deepEqual(parseFieldSetTranslations(COT_FR), [{ name: 'Demo_Summary', label: 'Résumé & plus' }]);
  assert.deepEqual(parseFieldSetTranslations(COT_EN), []);
});

test('report: one row per field set and language, translated or not; a package field set is left out', () => {
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.FIELD_SET));
  const items = objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: parseObjectTranslation(COT_FR), master: parseObjectTranslation(COT_EN) }).filter((i) => i.type === ITEM_TYPE.FIELD_SET);
  assert.deepEqual(
    items.map((i) => [i.name, i.objectLabel, i.master, i.translated, i.translation]),
    [
      ['Demo_Gadget__c.Demo_Summary', 'Gadget', 'Summary & More', true, 'Résumé & plus'],
      ['Demo_Gadget__c.Demo_Card', 'Gadget', 'Gadget Card', false, null],
    ]
  );
  // Translate → Field Set: Object picks the object, no Aspect, the row is the master label.
  const g = items[0].goto;
  assert.deepEqual([g.page, g.component, g.componentLabel, g.object, g.objectLabel, g.aspect, g.rows], ['workbench', 'FieldSet', 'Field Set', 'Demo_Gadget__c', 'Gadget', null, ['Summary & More']]);
  const url = buildGotoUrl(g, 'fr', 'en_US');
  assert.deepEqual([url.autofill.page, url.autofill.lang, url.autofill.component, url.autofill.rows], ['workbench', 'fr', 'FieldSet', ['Summary & More']]);
  assert.deepEqual(items.map(workbenchSaveTarget), [
    { kind: 'fieldSet', object: 'Demo_Gadget__c', name: 'Demo_Summary' },
    { kind: 'fieldSet', object: 'Demo_Gadget__c', name: 'Demo_Card' },
  ]);
});

test('report: without the org default file, the master label is the comment in this language\'s file', () => {
  const items = objectItems({ object: 'Account', language: 'fr', translation: parseObjectTranslation(COT_FR), master: null }).filter((i) => i.type === ITEM_TYPE.FIELD_SET);
  assert.deepEqual(items.map((i) => [i.name, i.master]), [['Account.Demo_Summary', 'Demo_Summary'], ['Account.Demo_Card', 'Gadget Card']]);
});

test('workbenchEntry fieldSet: the entry sent (label before name) and the value read back', () => {
  const e = workbenchEntry({ kind: 'fieldSet', object: 'Demo_Gadget__c', name: 'Demo_Card' }, 'fr', 'Carte <gadget>');
  assert.equal(e.type, 'CustomObjectTranslation');
  assert.equal(e.fullName, 'Demo_Gadget__c-fr');
  assert.equal(e.xml, '<s:fieldSets><s:label>Carte &lt;gadget&gt;</s:label><s:name>Demo_Card</s:name></s:fieldSets>');
  assert.equal(e.read(COT_FR), null, 'untranslated');
  assert.equal(workbenchEntry({ kind: 'fieldSet', object: 'Demo_Gadget__c', name: 'Demo_Summary' }, 'fr').read(COT_FR), 'Résumé & plus');
  assert.equal(workbenchEntry({ kind: 'fieldSet', object: 'Demo_Gadget__c', name: 'Gone' }, 'fr').read(COT_FR), undefined, 'not in the record');
  assert.throws(() => workbenchEntry({ kind: 'fieldSet', object: 'Demo_Gadget__c', name: 'Bad name' }, 'fr', 'x'), /Unexpected name/);
  assert.deepEqual(workbenchLimit({ kind: 'fieldSet' }), { max: 80, message: 'Field set label translations hold at most 80 characters.' });
});

test('panel: a field set card saves its label; a package field set keeps Go to translation only', () => {
  const card = (key, object) => ({ key, source: SOURCE.WORKBENCH, goto: { page: 'workbench', componentLabel: 'Field Set', object } });
  assert.deepEqual(workbenchTarget(card('fs:Account.SFTL_Contact_Info', 'Account')), { kind: 'fieldSet', object: 'Account', name: 'SFTL_Contact_Info' });
  assert.equal(workbenchTarget(card('fs:Account.acme__Map_Fields', 'Account')), null);
  assert.equal(workbenchTarget(card('fs:Account.SFTL_Contact_Info', 'Contact')), null, 'the card names another object');
  assert.ok(ORG_WIDE_KINDS.has('fieldSet') && ORG_WIDE_KINDS.has('layoutSection'), 'a save drops the org-wide copy of its translations');
});

test('report "Only what users can see": custom pages decide who sees a field set label, so the row is kept', () => {
  const row = { type: ITEM_TYPE.FIELD_SET, object: 'Account', name: 'Account.SFTL_Contact_Info' };
  const s = itemScope(row, { objects: new Map([['Account', { read: false }]]) }, { objects: new Set(['Account']) });
  assert.deepEqual(s, { keep: true, scoped: false, why: 'The custom pages and components that show a field set decide who sees its label' });
});
