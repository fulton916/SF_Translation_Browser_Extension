// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Issue #3: import a filled-in report CSV. Parsing (Excel's files), matching, grouping into Metadata calls, saving.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/noNamespace.js';
import { ITEM_TYPE, labelItems, nameCheck, objectItems, parseObjectTranslation, renamedItems, toCsv } from '../src/report.js';
import { rowKey } from '../src/reportSave.js';
import { ReportRows, reportTexts } from '../src/reportRows.js';
import { IMPORT_MESSAGES, STATUS, checkCurrent, countStatuses, orgText, previousItems, skipSavedRows, skipTypedRows, westernLanguage, decodeCsvBytes, detectSeparator, matchImport, parseCsv, planBatches, readImportRows, saveImport, unguard, upsertBody, upsertResults } from '../src/reportImport.js';
import { SfError, WORKBENCH_MESSAGES, saveWorkbenchTranslation } from '../src/sfApi.js';
import { MESSAGES as LABEL_MESSAGES } from '../src/labelEdit.js';

// ---------- parsing ----------

test('a CSV with a BOM, quotes, "" and line breaks in cells reads back cell for cell', () => {
  const rows = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","line 1\r\nline 2"\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line 1\r\nline 2']]);
});

test('Excel in a French or German locale writes ; as the separator, and may start with sep=', () => {
  assert.equal(detectSeparator('Language code;Type;API name;Translation\r\n').sep, ';');
  assert.equal(detectSeparator('"a,b";c;d\n').sep, ';', 'commas inside quotes do not count');
  assert.equal(detectSeparator('a,b,c\n').sep, ',');
  assert.deepEqual(parseCsv('sep=;\r\na;b\r\n"1;2";3\r\n'), [['a', 'b'], ['1;2', '3']]);
});

test('LF and CR line ends, empty lines and a last row without a line end all read', () => {
  assert.deepEqual(parseCsv('a,b\n1,2\n\n3,4'), [['a', 'b'], ['1', '2'], ['3', '4']]);
  assert.deepEqual(parseCsv('a,b\r1,2\r'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']], 'an empty last cell stays');
});

test("our export's formula guard ' is taken off again; other text keeps its '", () => {
  assert.equal(unguard("'=SUM(A1)"), '=SUM(A1)');
  assert.equal(unguard("'-5 %"), '-5 %');
  assert.equal(unguard("'@home"), '@home');
  assert.equal(unguard("'tis"), "'tis");
  assert.equal(unguard('plain'), 'plain');
});

test("Excel's CSV UTF-8 (BOM) and plain CSV (Windows-1252) both keep their accents", () => {
  const utf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Translation\r\nPrénom\r\n')]);
  const a = decodeCsvBytes(utf8);
  assert.equal(a.encoding, 'utf-8');
  assert.deepEqual(parseCsv(a.text), [['Translation'], ['Prénom']]);
  // "Prénom" in Windows-1252: é is 0xE9, not valid UTF-8 alone.
  const ansi = new Uint8Array([...new TextEncoder().encode('Translation\r\nPr'), 0xe9, ...new TextEncoder().encode('nom\r\n')]);
  const b = decodeCsvBytes(ansi);
  assert.equal(b.encoding, 'windows-1252');
  assert.deepEqual(parseCsv(b.text), [['Translation'], ['Prénom']]);
  // UTF-8 without a BOM.
  assert.equal(decodeCsvBytes(new TextEncoder().encode('Größe')).text, 'Größe');
});

test('the import reads the export columns by name, in any order, and leaves out rows with no translation', () => {
  const text = 'API name;Translation;Type;Language code;Object;Master text\r\nObj__c.A__c;Nom;Field label;fr;Obj;Name\r\nObj__c.B__c;;Field label;fr;Obj;Other\r\nObj__c.C__c;  ;Field label;fr;Obj;Third\r\n';
  const out = readImportRows(text);
  assert.deepEqual(out.missing, []);
  assert.equal(out.total, 3);
  assert.equal(out.empty, 2);
  assert.deepEqual(out.records, [{ row: 2, language: 'fr', type: 'Field label', object: 'Obj', name: 'Obj__c.A__c', master: 'Name', translation: 'Nom' }]);
});

test('a file without the needed columns says which ones are missing', () => {
  assert.deepEqual(readImportRows('Name,Value\r\na,b\r\n').missing, ['Language code', 'Type', 'API name', 'Translation']);
});

test('our own export, filled in, reads back with the master text as it was (guard taken off)', () => {
  const items = [{ language: 'fr', type: ITEM_TYPE.CUSTOM_LABEL, objectLabel: '', name: 'Minus', master: '-5 %, "quoted"\nnext line', translation: null }];
  const csv = toCsv(items).replace('\r\n\r\n', '\r\n').replace(/,,,,\r\n$/, ',-5 % traduit,,,\r\n');
  const [r] = readImportRows(csv).records;
  assert.equal(r.master, '-5 %, "quoted"\nnext line');
  assert.equal(r.translation, '-5 % traduit');
});

// ---------- matching ----------

const LABEL = '101000000000001AAA';
const LABEL2 = '101000000000002AAA';
const labels = [
  { Id: LABEL, Name: 'Greeting', NamespacePrefix: null, Language: 'en_US', Value: 'Hello' },
  { Id: LABEL2, Name: 'Bye', NamespacePrefix: null, Language: 'en_US', Value: 'Goodbye' },
];
const locs = [{ Id: '0Hd000000000001AAA', ExternalStringId: LABEL2, Language: 'fr', Value: 'Au revoir' }];
const gadget =
  '<fullName>Demo_Gadget__c-fr</fullName>' +
  '<fields><label><!-- Gadget Owner --></label><name>Demo_Owner__c</name><relationshipLabel><!-- Owned Gadgets --></relationshipLabel></fields>' +
  '<fields><help><!-- Pick one. --></help><label><!-- Coat Color --></label><name>Demo_Color__c</name></fields>' +
  '<recordTypes><label><!-- Big Gadget --></label><name>Demo_Big</name></recordTypes>';
const gadgetItems = () => objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: parseObjectTranslation(gadget), master: parseObjectTranslation(gadget), hasTab: false, ownLayouts: new Set(), actions: new Map(), buttonLabels: new Map() });
const renamed = () => {
  const master = parseObjectTranslation('<caseValues><plural>false</plural><value>Client</value></caseValues><fields><caseValues><plural>false</plural><value>Customer Number</value></caseValues><name>account_number</name></fields>');
  const fr = parseObjectTranslation('<caseValues><plural>false</plural><value><!-- Client --></value></caseValues>');
  return renamedItems({ object: 'Account', language: 'fr', translation: fr, master, fieldNames: new Map([['account_number', 'AccountNumber']]) });
};
const report = () => ({
  orgDefault: 'en_US',
  languages: [{ code: 'fr', name: 'French' }],
  items: [...labelItems(labels, locs, 'fr'), ...gadgetItems(), ...renamed()],
});
const rec = (row, over) => ({ row, language: 'fr', type: ITEM_TYPE.FIELD_LABEL, object: 'Gadget', name: 'Demo_Gadget__c.Demo_Owner__c', master: 'Gadget Owner', translation: 'Propriétaire', ...over });

test('a row matches by language, type, object and API name: New for a missing row, Changed and Same for a translated one', () => {
  const rows = matchImport(
    [
      rec(2),
      rec(3, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Bye', master: 'Goodbye', translation: 'Salut' }),
      rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Bye', master: 'Goodbye', translation: 'Au revoir' }),
      rec(5, { type: ITEM_TYPE.RELATED_LIST_LABEL, master: 'Owned Gadgets', translation: 'Gadgets possédés' }),
    ],
    report()
  );
  assert.deepEqual(rows.map((r) => [r.row, r.status]), [[2, 'new'], [3, 'changed'], [4, 'skipped'], [5, 'new']]);
  assert.deepEqual(rows[0].target.target, { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Owner__c' });
  assert.equal(rows[1].old, 'Au revoir');
  assert.equal(rows[1].target.kind, 'label');
  assert.equal(rows[2].reason, IMPORT_MESSAGES.twice(3), 'the same item twice: only the first row');
  const same = matchImport([rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Bye', master: 'Goodbye', translation: 'Au revoir' })], report());
  assert.equal(same[0].status, STATUS.SAME);
  assert.deepEqual(countStatuses(rows), { new: 2, changed: 1, same: 0, skipped: 1 });
});

test('skipped rows say why: no match, language not run, org default, master changed, too long, cannot save', () => {
  const r = report();
  // A package's label keeps Go to translation only (reportSave.js saveTarget).
  r.items = r.items.map((i) => (i.name === 'Greeting' ? { ...i, goto: { ...i.goto, namespace: 'pkg' } } : i));
  const rows = matchImport(
    [
      rec(2, { name: 'Demo_Gadget__c.Nope__c' }),
      rec(3, { language: 'de' }),
      rec(4, { language: 'en_US' }),
      rec(5, { master: 'Gadget Holder' }),
      rec(6, { type: ITEM_TYPE.RELATED_LIST_LABEL, master: 'Owned Gadgets', translation: 'x'.repeat(81) }),
      rec(7, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' }),
    ],
    r
  );
  assert.ok(rows.every((x) => x.status === STATUS.SKIPPED));
  assert.deepEqual(rows.map((x) => x.reason), [
    IMPORT_MESSAGES.noMatch,
    IMPORT_MESSAGES.notRun('de'),
    IMPORT_MESSAGES.orgDefault,
    IMPORT_MESSAGES.masterChanged,
    'Related list label translations hold at most 80 characters.',
    IMPORT_MESSAGES.cannotSave,
  ]);
});

test('a plain-CSV file that lost characters (?) says to save as CSV UTF-8', () => {
  const r = report();
  r.items = r.items.map((i) => (i.name === 'Demo_Gadget__c.Demo_Owner__c' && i.type === ITEM_TYPE.FIELD_LABEL ? { ...i, master: 'Gadget 所有者' } : i));
  const [lost] = matchImport([rec(2, { master: 'Gadget ???' })], r, { encoding: 'windows-1252' });
  assert.equal(lost.reason, IMPORT_MESSAGES.lostCharacters);
  const [utf] = matchImport([rec(2, { master: 'Gadget ???' })], r, { encoding: 'utf-8' });
  assert.equal(utf.reason, IMPORT_MESSAGES.masterChanged);
});

test('line breaks match whatever kind Excel wrote; the Object column may be missing or renamed', () => {
  const r = report();
  r.items = r.items.map((i) => (i.type === ITEM_TYPE.HELP_TEXT ? { ...i, master: 'Pick\r\none.' } : i));
  const [a] = matchImport([rec(2, { type: ITEM_TYPE.HELP_TEXT, name: 'Demo_Gadget__c.Demo_Color__c', master: 'Pick\none.', translation: 'Choisissez' })], r);
  assert.equal(a.status, STATUS.NEW);
  const [b] = matchImport([rec(2, { object: null })], report());
  assert.equal(b.status, STATUS.NEW);
  const [c] = matchImport([rec(2, { object: 'Gadget (renamed)' })], report());
  assert.equal(c.status, STATUS.NEW, 'one row has this name: the renamed object label still finds it');
});

test('a Rename Tabs name in a language with no gender or article saved is skipped with the row Save message', () => {
  const [field] = matchImport([rec(2, { type: ITEM_TYPE.RENAMED, object: 'Account', name: 'Account.AccountNumber', master: 'Customer Number', translation: 'Numéro client' })], report());
  assert.equal(field.status, STATUS.SKIPPED);
  assert.equal(field.reason, WORKBENCH_MESSAGES.renameFirst);
  // With the grammar saved, the same row saves.
  const r = report();
  r.items = r.items.map((i) => (i.type === ITEM_TYPE.RENAMED ? { ...i, grammar: { text: 'Gender: masculine', missing: [] }, nameCheck: { other: true, missing: [] } } : i));
  const [ok] = matchImport([rec(2, { type: ITEM_TYPE.RENAMED, object: 'Account', name: 'Account.AccountNumber', master: 'Customer Number', translation: 'Numéro client' })], r);
  assert.equal(ok.status, STATUS.NEW);
  assert.deepEqual(ok.target.target, { kind: 'renamedField', object: 'Account', renameKey: 'account_number' });
});

test("an object's name whose other number (singular or plural) has no text in the language is skipped before any save", () => {
  // A custom object's tab is its plural: French has the gender and article, and no singular (dev org SFTL_Widget__c).
  const fr = '<caseValues><plural>true</plural><value><!-- Widgets --></value></caseValues><gender>Masculine</gender><startsWith>Consonant</startsWith>';
  const tabOnly = (xml) => objectItems({ object: 'Demo_Gadget__c', objectLabel: 'Gadget', language: 'fr', translation: parseObjectTranslation(xml), master: parseObjectTranslation('<caseValues><plural>true</plural><value>Gadgets</value></caseValues>'), hasTab: true, ownLayouts: new Set(), actions: new Map(), buttonLabels: new Map() }).filter((i) => i.type === ITEM_TYPE.TAB);
  const r = { ...report(), items: tabOnly(fr) };
  const tab = rec(2, { type: ITEM_TYPE.TAB, name: 'Demo_Gadget__c', master: 'Gadgets', translation: 'Gadgets' });
  const [noSingular] = matchImport([tab], r);
  assert.equal(noSingular.status, STATUS.SKIPPED);
  assert.equal(noSingular.reason, WORKBENCH_MESSAGES.renameFirst);
  r.items = tabOnly(fr + '<caseValues><plural>false</plural><value>Gadget</value></caseValues>');
  const [withSingular] = matchImport([tab], r);
  assert.equal(withSingular.status, STATUS.CHANGED, 'the tab shows the singular until the plural is saved');
  assert.deepEqual(withSingular.target.target, { kind: 'renamedObject', object: 'Demo_Gadget__c', form: 'plural' });
});

test('nameCheck: the other number counts only with text, in the nominative or with no case', () => {
  const forms = [{ plural: true, caseType: 'Accusative', value: { translation: 'Kunden' } }, { plural: false, caseType: null, value: { translation: '  ' } }];
  assert.deepEqual(nameCheck('de', forms, { gender: 'Masculine' }, true), { other: false, missing: [] });
  assert.deepEqual(nameCheck('de', [{ plural: true, caseType: 'Nominative', value: { translation: 'Kunden' } }], {}, true), { other: true, missing: ['gender'] });
  assert.deepEqual(nameCheck('fr', null, null), { other: true, missing: ['gender', 'starts-with'] }, 'a field needs no other number');
});

test('a file that is not UTF-8 imports only languages whose letters Windows-1252 holds', () => {
  assert.ok(['fr', 'fr_CA', 'de', 'es_MX', 'pt_BR', 'nl_NL', 'en_GB'].every(westernLanguage));
  assert.ok(!['pl', 'ru', 'ja', 'zh_CN', 'el', 'cs', 'tr'].some(westernLanguage));
  const r = { ...report(), languages: [{ code: 'fr', name: 'French' }, { code: 'pl', name: 'Polish' }] };
  r.items = [...r.items, ...gadgetItems().map((i) => ({ ...i, language: 'pl' }))];
  const rows = [rec(2), rec(3, { language: 'pl', translation: 'W³aœciciel' })];
  assert.deepEqual(matchImport(rows, r, { encoding: 'windows-1252' }).map((x) => [x.status, x.reason]), [[STATUS.NEW, null], [STATUS.SKIPPED, IMPORT_MESSAGES.notUtf8]]);
  assert.deepEqual(matchImport(rows, r, { encoding: 'utf-8' }).map((x) => x.status), [STATUS.NEW, STATUS.NEW]);
});

test('a row saved from its own Save box after the file was read keeps its text', () => {
  const rows = matchImport([rec(2), rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' })], report());
  const out = skipSavedRows(rows, new Set([rowKey(rows[0].item)]));
  assert.deepEqual(out.map((x) => [x.status, x.reason]), [[STATUS.SKIPPED, IMPORT_MESSAGES.savedFromRow], [STATUS.NEW, null]]);
  assert.equal(skipSavedRows(rows, new Set()), rows);
});

test('a row with other text typed in its box and not saved is skipped and says why (issue #183)', () => {
  const rows = matchImport([rec(2), rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' })], report());
  assert.deepEqual(rows.map((x) => x.status), [STATUS.NEW, STATUS.NEW]);
  const [k0, k1] = rows.map((x) => rowKey(x.item));
  // Other text typed in the first row's box: skipped, with no save target.
  const out = skipTypedRows(rows, new Map([[k0, 'Typed by hand']]));
  assert.deepEqual(out.map((x) => [x.status, x.reason, !!x.target]), [[STATUS.SKIPPED, IMPORT_MESSAGES.typedInRow, false], [STATUS.NEW, null, true]]);
  assert.equal(countStatuses(out).skipped, 1);
  // The same text as the file's (line ends and outer spaces aside), an empty box, or no typed text: imported as before.
  assert.deepEqual(skipTypedRows(rows, new Map([[k0, `  ${rows[0].translation}\r\n`], [k1, '   ']])), rows);
  assert.equal(skipTypedRows(rows, new Map()), rows);
  // A Same or Skipped row stays as it is.
  const same = [{ ...rows[0], status: STATUS.SAME, target: null }];
  assert.deepEqual(skipTypedRows(same, new Map([[k0, 'Typed by hand']])), same);
});

// ---------- grouping ----------

const save = (id, target, language = 'fr', value = `v${id}`) => ({ id, target, language, value });

test('saves of one record go in one call; two entries of the same field go in different calls', () => {
  const calls = planBatches([
    save(1, { kind: 'fieldLabel', object: 'A__c', field: 'X__c' }),
    save(2, { kind: 'fieldLabel', object: 'A__c', field: 'Y__c' }),
    save(3, { kind: 'fieldHelp', object: 'A__c', field: 'X__c' }),
    save(4, { kind: 'recordType', object: 'A__c', name: 'Big' }),
    save(5, { kind: 'fieldLabel', object: 'A__c', field: 'X__c' }, 'de'),
  ]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].records.map((r) => [r.fullName, r.entries.map((e) => e.id)]), [['A__c-fr', [1, 2, 4]], ['A__c-de', [5]]]);
  assert.deepEqual(calls[1].records.map((r) => [r.fullName, r.entries.map((e) => e.id)]), [['A__c-fr', [3]]]);
});

test('a call holds one type, at most 10 records and 200 entries', () => {
  const objects = Array.from({ length: 12 }, (_, n) => save(n, { kind: 'fieldLabel', object: `O${n}__c`, field: 'F__c' }));
  const tabs = [save(99, { kind: 'customTab', name: 'Docs' })];
  const calls = planBatches([...objects, ...tabs]);
  assert.deepEqual(calls.map((c) => [c.type, c.records.length]), [['CustomObjectTranslation', 10], ['CustomObjectTranslation', 2], ['Translations', 1]]);
  const many = Array.from({ length: 250 }, (_, n) => save(n, { kind: 'fieldLabel', object: 'Big__c', field: `F${n}__c` }));
  const big = planBatches(many);
  assert.deepEqual(big.map((c) => c.records.reduce((s, r) => s + r.entries.length, 0)), [200, 50]);
});

test('a record sends its entries in schema order (A to Z by element)', () => {
  const [call] = planBatches([
    save(1, { kind: 'recordType', object: 'A__c', name: 'Big' }),
    save(2, { kind: 'fieldLabel', object: 'A__c', field: 'X__c' }),
    save(3, { kind: 'layoutSection', object: 'A__c', layout: 'A Layout', section: 'Info' }),
  ]);
  const body = upsertBody(call);
  assert.ok(body.indexOf('<s:fields>') < body.indexOf('<s:layouts>') && body.indexOf('<s:layouts>') < body.indexOf('<s:recordTypes>'), body);
  assert.match(body, /^<s:upsertMetadata><s:metadata xsi:type="s:CustomObjectTranslation"><s:fullName>A__c-fr<\/s:fullName>/);
});

test('upsertMetadata results are read per record', () => {
  const xml = '<result><created>false</created><fullName>A__c-fr</fullName><success>true</success></result><result><errors><message>no CustomField named B__c.X__c found</message><statusCode>INVALID_CROSS_REFERENCE_KEY</statusCode></errors><fullName>B__c-fr</fullName><success>false</success></result>';
  const out = upsertResults(xml);
  assert.equal(out.get('A__c-fr'), null);
  assert.equal(out.get('B__c-fr').code, 'INVALID_CROSS_REFERENCE_KEY');
});

// ---------- saving ----------

const record = (fullName, inner) => `<records xsi:type="CustomObjectTranslation"><fullName>${fullName}</fullName>${inner}</records>`;
const imported = (rows) => matchImport(rows, report());

// `before`: the read before a write (the org as the run saw it: nothing translated); `read`: the read-back after it.
function fakeApi({ upsert, read, before, saveWorkbench, saveLabel } = {}) {
  const calls = [];
  let written = false;
  return {
    calls,
    read(type, names) {
      return this.soap('metadata', `<s:readMetadata><s:type>${type}</s:type>${names.map((n) => `<s:fullNames>${n}</s:fullNames>`).join('')}</s:readMetadata>`);
    },
    async soap(kind, body) {
      calls.push(body.slice(0, 40));
      if (body.startsWith('<s:upsertMetadata>')) {
        const answer = upsert ? upsert(body) : '<result><fullName>Demo_Gadget__c-fr</fullName><success>true</success></result>';
        written = !answer.includes('<success>false</success>');
        return answer;
      }
      if (!written) return before ? before(body) : record('Demo_Gadget__c-fr', '');
      written = false;
      return read ? read(body) : record('Demo_Gadget__c-fr', '<fields><label>Propriétaire</label><name>Demo_Owner__c</name><relationshipLabel>Possédés</relationshipLabel></fields><recordTypes><label>Grand</label><name>Demo_Big</name></recordTypes>');
    },
    saveWorkbench: saveWorkbench || (async () => ({ saved: 'x', readBack: true })),
    saveLabel: saveLabel || (async ({ language, value }) => ({ saved: value, editor: { languages: [{ code: language, id: '0Hd000000000009AAA' }] } })),
    forget() {},
  };
}

test('one upsert and one read save the rows of one record; labels save one at a time', async () => {
  const rows = imported([
    rec(2, { translation: 'Propriétaire' }),
    rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' }),
    rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' }),
  ]);
  const api = fakeApi();
  const progress = [];
  const out = await saveImport(rows, api, { onProgress: (d, t) => progress.push(`${d}/${t}`) });
  assert.deepEqual(api.calls.map((c) => c.slice(0, 18)), ['<s:readMetadata><s', '<s:upsertMetadata>', '<s:readMetadata><s']);
  assert.deepEqual(out.get(2), { ok: true, saved: 'Propriétaire', existing: null });
  assert.deepEqual(out.get(3), { ok: true, saved: 'Grand', existing: null });
  assert.deepEqual(out.get(4), { ok: true, saved: 'Bonjour', existing: { fr: '0Hd000000000009AAA' } });
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
});

test('a record refused as a whole saves its rows one by one, so each row gets its own answer', async () => {
  const rows = imported([rec(2), rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' })]);
  const api = fakeApi({
    upsert: () => '<result><errors><message>no CustomField named Demo_Gadget__c.Demo_Owner__c found</message><statusCode>INVALID_CROSS_REFERENCE_KEY</statusCode></errors><fullName>Demo_Gadget__c-fr</fullName><success>false</success></result>',
    saveWorkbench: async (t) => {
      if (t.kind === 'fieldLabel') throw new SfError(400, WORKBENCH_MESSAGES.noField, 'INVALID_CROSS_REFERENCE_KEY');
      return { saved: 'Grand', readBack: true };
    },
  });
  const out = await saveImport(rows, api);
  assert.deepEqual(out.get(2), { ok: false, reason: WORKBENCH_MESSAGES.noField });
  assert.deepEqual(out.get(3), { ok: true, saved: 'Grand', existing: null });
});

test('without the save permission, nothing is saved and every row gets the row Save message', async () => {
  const rows = imported([
    rec(2),
    rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' }),
    rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' }),
  ]);
  let labelCalls = 0;
  const api = fakeApi({
    upsert: () => {
      throw new SfError(500, 'INSUFFICIENT_ACCESS: use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions', 'INSUFFICIENT_ACCESS');
    },
    saveLabel: async () => {
      labelCalls++;
      throw new SfError(403, LABEL_MESSAGES.noSavePermission, 'INSUFFICIENT_ACCESS');
    },
  });
  const out = await saveImport(rows, api);
  assert.deepEqual([...out.values()].map((r) => r.ok), [false, false, false]);
  assert.equal(out.get(2).reason, WORKBENCH_MESSAGES.noPermission);
  assert.equal(out.get(3).reason, WORKBENCH_MESSAGES.noPermission);
  assert.equal(out.get(4).reason, LABEL_MESSAGES.noSavePermission);
  assert.equal(labelCalls, 1);
});

test('a translator for French only: German label rows are refused, French label rows after them still save (issue #81)', async () => {
  const twoLanguages = {
    orgDefault: 'en_US',
    languages: [{ code: 'de', name: 'German' }, { code: 'fr', name: 'French' }],
    items: [...labelItems(labels, [], 'de'), ...labelItems(labels, [], 'fr')],
  };
  const label = (row, language, name, master, translation) => ({ row, language, type: ITEM_TYPE.CUSTOM_LABEL, object: '', name, master, translation });
  const rows = matchImport([label(2, 'de', 'Greeting', 'Hello', 'Hallo'), label(3, 'de', 'Bye', 'Goodbye', 'Tschüss'), label(4, 'fr', 'Greeting', 'Hello', 'Bonjour'), label(5, 'fr', 'Bye', 'Goodbye', 'Salut')], twoLanguages);
  const tried = [];
  const api = fakeApi({
    saveLabel: async ({ language, value }) => {
      tried.push(language);
      if (language === 'de') throw new SfError(400, LABEL_MESSAGES.noSavePermission, 'INSUFFICIENT_ACCESS_OR_READONLY');
      return { saved: value, editor: { languages: [{ code: language, id: '0Hd000000000009AAA' }] } };
    },
  });
  const out = await saveImport(rows, api);
  assert.deepEqual([2, 3].map((n) => out.get(n)), [{ ok: false, reason: LABEL_MESSAGES.noSavePermission }, { ok: false, reason: LABEL_MESSAGES.noSavePermission }]);
  assert.deepEqual([4, 5].map((n) => out.get(n).ok), [true, true]);
  assert.deepEqual(tried, ['de', 'fr', 'fr'], 'the second German row is not sent');
});

test('no read access for custom labels stops every label row left, in every language', async () => {
  const twoLanguages = { orgDefault: 'en_US', languages: [{ code: 'de', name: 'German' }, { code: 'fr', name: 'French' }], items: [...labelItems(labels, [], 'de'), ...labelItems(labels, [], 'fr')] };
  const label = (row, language, translation) => ({ row, language, type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation });
  let calls = 0;
  const api = fakeApi({
    saveLabel: async () => {
      calls++;
      throw new SfError(403, LABEL_MESSAGES.noReadPermission, 'INSUFFICIENT_ACCESS');
    },
  });
  const out = await saveImport(matchImport([label(2, 'de', 'Hallo'), label(3, 'fr', 'Bonjour')], twoLanguages), api);
  assert.deepEqual([...out.values()].map((r) => r.reason), [LABEL_MESSAGES.noReadPermission, LABEL_MESSAGES.noReadPermission]);
  assert.equal(calls, 1);
});

test('Cancel stops before the next call; the rows not reached say so', async () => {
  const rows = imported([
    rec(2),
    rec(3, { type: ITEM_TYPE.RELATED_LIST_LABEL, master: 'Owned Gadgets', translation: 'Gadgets possédés' }),
    rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' }),
  ]);
  let stop = false;
  const api = fakeApi({ read: () => record('Demo_Gadget__c-fr', '<fields><label>Propriétaire</label><name>Demo_Owner__c</name></fields>') });
  const upsert = api.soap;
  api.soap = async (k, b) => {
    const x = await upsert(k, b);
    if (x.includes('Propriétaire')) stop = true; // Cancel clicked during the first call's read-back
    return x;
  };
  // Field label and related list label of one field: two calls.
  const out = await saveImport(rows, api, { stopped: () => stop });
  assert.equal(out.get(2).ok, true);
  assert.deepEqual(out.get(3), { ok: false, reason: IMPORT_MESSAGES.cancelled, cancelled: true });
  assert.equal(out.get(4).cancelled, true);
});

test('a row Salesforce did not keep, and a failed read-back, are not counted as saved', async () => {
  const rows = imported([rec(2), rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' })]);
  const out = await saveImport(rows, fakeApi({ read: () => record('Demo_Gadget__c-fr', '<fields><label>Propriétaire</label><name>Demo_Owner__c</name></fields>') }));
  assert.equal(out.get(2).ok, true);
  assert.deepEqual(out.get(3), { ok: false, reason: WORKBENCH_MESSAGES.notKept });
  const failing = await saveImport(rows, fakeApi({ read: () => Promise.reject(new SfError(500, 'boom')) }));
  assert.deepEqual(failing.get(2), { ok: false, reason: IMPORT_MESSAGES.notReadBack });
});

const SIGN_IN = { ok: false, reason: IMPORT_MESSAGES.signIn, signedOut: true };
// What Salesforce answers once the session ended: REST 401, SOAP HTTP 500 with a fault code (dev org, Dec 2026).
const ENDED = [new SfError(401, 'Session expired'), new SfError(500, 'INVALID_SESSION_ID: Invalid Session ID found in SessionHeader: Illegal Session', 'INVALID_SESSION_ID')];
const threeRows = () =>
  imported([
    rec(2),
    rec(3, { type: ITEM_TYPE.RELATED_LIST_LABEL, master: 'Owned Gadgets', translation: 'Gadgets possédés' }),
    rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' }),
  ]);
const OWNER = () => record('Demo_Gadget__c-fr', '<fields><label>Propriétaire</label><name>Demo_Owner__c</name></fields>');

test('a session that ends after one save keeps that row and marks the rest "sign in again" (issue #114)', async () => {
  for (const ended of ENDED) {
    let upserts = 0;
    let labelCalls = 0;
    const api = fakeApi({
      upsert: () => {
        if (++upserts > 1) throw ended;
        return '<result><fullName>Demo_Gadget__c-fr</fullName><success>true</success></result>';
      },
      read: OWNER,
      saveLabel: async () => void labelCalls++,
    });
    const out = await saveImport(threeRows(), api);
    assert.deepEqual(out.get(2), { ok: true, saved: 'Propriétaire', existing: null }, String(ended.status));
    assert.deepEqual([out.get(3), out.get(4)], [SIGN_IN, SIGN_IN]);
    assert.equal(labelCalls, 0, 'nothing is sent after the session ended');
  }
});

test('a session that ends before the read-back keeps the rows Salesforce took as saved', async () => {
  for (const ended of ENDED) {
    const api = fakeApi({ read: () => Promise.reject(ended) });
    const out = await saveImport(threeRows(), api);
    assert.deepEqual(out.get(2), { ok: true, saved: 'Propriétaire', existing: null, signedOut: true });
    assert.deepEqual([out.get(3), out.get(4)], [SIGN_IN, SIGN_IN]);
    assert.equal(api.calls.length, 3, 'no call after the read-back');
  }
});

test('a session that ends on a label save: the read-back after a write counts as saved, a refused write does not', async () => {
  const label = () => imported([rec(4, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' })]);
  const after = await saveImport(label(), fakeApi({ saveLabel: async () => { throw Object.assign(new SfError(401, 'Session expired'), { written: true }); } }));
  assert.deepEqual(after.get(4), { ok: true, saved: 'Bonjour', existing: null, signedOut: true });
  const before = await saveImport(label(), fakeApi({ saveLabel: async () => { throw new SfError(401, 'Session expired'); } }));
  assert.deepEqual(before.get(4), SIGN_IN);
});

test('a session that ends while rows are saved one by one stops there', async () => {
  const rows = () => imported([rec(2), rec(3, { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' })]);
  // The record refused as a whole, so each row goes alone.
  const upsert = () => '<result><errors><message>no</message><statusCode>UNKNOWN</statusCode></errors><fullName>Demo_Gadget__c-fr</fullName><success>false</success></result>';
  let calls = 0;
  const refused = await saveImport(rows(), fakeApi({ upsert, saveWorkbench: async () => { calls++; throw ENDED[1]; } }));
  assert.deepEqual([...refused.values()], [SIGN_IN, SIGN_IN]);
  assert.equal(calls, 1);
  const unreadBack = await saveImport(rows(), fakeApi({ upsert, saveWorkbench: async () => ({ saved: null, readBack: false, signedOut: true }) }));
  assert.equal(unreadBack.get(2).ok, true);
  assert.deepEqual(unreadBack.get(3), SIGN_IN);
});

test('an imported row turns translated in the report', () => {
  const items = report().items;
  const target = items.find((i) => i.type === ITEM_TYPE.CUSTOM_LABEL && !i.translated);
  const out = [...items];
  new ReportRows(out, reportTexts()).save(new Map([[rowKey(target), { value: 'Bonjour', existing: { fr: '0Hd000000000009AAA' } }]]));
  const now = out.find((i) => rowKey(i) === rowKey(target));
  assert.equal(now.translated, true);
  assert.equal(now.translation, 'Bonjour');
  assert.equal(now.saved, true);
  assert.equal(now.goto.existing.fr, '0Hd000000000009AAA');
  assert.equal(out.filter((i) => i !== items[out.indexOf(i)]).length, 1, 'other rows stay the same objects');
});

// ---------- changed in the org after the run, and the previous values (issue #142) ----------

// The field label is translated at run time, the record type is not.
const oneTranslated = () => {
  const r = report();
  r.items = r.items.map((i) => (i.type === ITEM_TYPE.FIELD_LABEL && i.name === 'Demo_Gadget__c.Demo_Owner__c' ? { ...i, translated: true, translation: 'Ancien' } : i));
  return r;
};
const owner = (label, big) =>
  record('Demo_Gadget__c-fr', `<fields><label>${label}</label><name>Demo_Owner__c</name></fields>${big ? `<recordTypes><label>${big}</label><name>Demo_Big</name></recordTypes>` : ''}`);
const BIG = { type: ITEM_TYPE.RECORD_TYPE, name: 'Demo_Gadget__c.Demo_Big', master: 'Big Gadget', translation: 'Grand' };
const bodies = (api) => {
  const sent = [];
  const soap = api.soap;
  api.soap = (kind, body) => (sent.push(body), soap(kind, body));
  return sent;
};

test('a text changed, added or removed in the org after the run is flagged and not written; the other rows save', async () => {
  const rows = matchImport([rec(2, { translation: 'Nouveau' }), rec(3, BIG)], oneTranslated());
  assert.deepEqual(rows.map((r) => r.status), [STATUS.CHANGED, STATUS.NEW]);
  // Someone else's newer field label: only the record type is sent.
  const api = fakeApi({ before: () => owner('Plus récent'), read: () => owner('Plus récent', 'Grand') });
  const sent = bodies(api);
  const out = await saveImport(rows, api);
  assert.deepEqual(out.get(2), { ok: false, reason: IMPORT_MESSAGES.changedSince('Plus récent'), changed: true });
  assert.deepEqual(out.get(3), { ok: true, saved: 'Grand', existing: null });
  const upsert = sent.find((b) => b.startsWith('<s:upsertMetadata>'));
  assert.ok(upsert.includes('Grand') && !upsert.includes('Nouveau'), upsert);
  // A missing row someone translated since, and a translated one someone removed: nothing is written at all.
  const none = fakeApi({ before: () => record('Demo_Gadget__c-fr', '<recordTypes><label>Gros</label><name>Demo_Big</name></recordTypes>') });
  const sentNone = bodies(none);
  const flagged = await saveImport(rows, none);
  assert.equal(flagged.get(2).reason, IMPORT_MESSAGES.changedSince(''));
  assert.equal(flagged.get(3).reason, IMPORT_MESSAGES.changedSince('Gros'));
  assert.ok(!sentNone.some((b) => b.startsWith('<s:upsertMetadata>')));
});

test('a text the org already has is not written again, and a failed read writes nothing', async () => {
  const rows = matchImport([rec(2, { translation: 'Nouveau' })], oneTranslated());
  const api = fakeApi({ before: () => owner('Nouveau') });
  const sent = bodies(api);
  assert.deepEqual((await saveImport(rows, api)).get(2), { ok: true, saved: 'Nouveau', existing: null, unchanged: true });
  assert.equal(sent.length, 1);
  const failing = fakeApi({ before: () => { throw new SfError(500, 'boom'); } });
  const sentFailing = bodies(failing);
  assert.deepEqual((await saveImport(rows, failing)).get(2), { ok: false, reason: IMPORT_MESSAGES.notChecked('boom') });
  assert.equal(sentFailing.length, 1);
});

test('a label and a row saved on its own are checked inside their save', async () => {
  const label = matchImport([rec(3, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Bye', master: 'Goodbye', translation: 'Salut' })], report());
  const org = (now) => fakeApi({ saveLabel: async ({ value, check }) => (check(now) ? { saved: now, skipped: true } : { saved: value, editor: { languages: [] } }) });
  assert.deepEqual((await saveImport(label, org('Adieu'))).get(3), { ok: false, reason: IMPORT_MESSAGES.changedSince('Adieu'), changed: true });
  assert.deepEqual((await saveImport(label, org('Au revoir'))).get(3), { ok: true, saved: 'Salut', existing: null, previous: 'Au revoir' });
  // A workflow task's save reads its record first: the check gets that record.
  const task = [{ row: 2, status: STATUS.CHANGED, translation: 'Neuf', item: { translated: true, translation: 'Vieux' }, target: { kind: 'workbench', language: 'fr', target: { kind: 'workflowTask', object: 'A__c', name: 'Call' } } }];
  const taskApi = (subject) =>
    fakeApi({ saveWorkbench: async (t, l, v, { check }) => (check(`<workflowTasks><name>Call</name><subject>${subject}</subject></workflowTasks>`) ? { skipped: true } : { saved: v, readBack: true }) });
  assert.equal((await saveImport(task, taskApi('Autre'))).get(2).changed, true);
  assert.deepEqual((await saveImport(task, taskApi('Vieux'))).get(2), { ok: true, saved: 'Neuf', existing: null, previous: 'Vieux' });
});

test('a row save that reads its record first sends nothing when the check says so', async () => {
  const calls = [];
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init) => (calls.push(init.body), { ok: true, status: 200, text: async () => record('A__c-fr', '<workflowTasks><name>Call</name><subject>Autre</subject></workflowTasks>') });
  try {
    let seen = '';
    const out = await saveWorkbenchTranslation({ host: 'x.my.salesforce.com', sid: 's' }, { kind: 'workflowTask', object: 'A__c', name: 'Call' }, 'fr', 'Neuf', { check: (x) => ((seen = x), true) });
    assert.deepEqual(out, { language: 'fr', skipped: true });
    assert.match(seen, /Autre/);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('<s:readMetadata>'));
  } finally {
    globalThis.fetch = before;
  }
});

test('the org text is compared as the report shows it: a tab without a plural, a rich prompt body', () => {
  const tab = { kind: 'renamedObject', object: 'Demo_Gadget__c', form: 'plural' };
  const singular = '<caseValues><plural>false</plural><value>Gadget</value></caseValues>';
  assert.deepEqual(orgText(tab, 'fr', singular), { raw: '', shown: 'Gadget' });
  const row = { translation: 'Gadgets', item: { translated: true, translation: 'Gadget' } };
  assert.equal(checkCurrent(row, orgText(tab, 'fr', singular)), 'write');
  assert.equal(checkCurrent(row, orgText(tab, 'fr', `${singular}<caseValues><plural>true</plural><value>Bidules</value></caseValues>`)), 'changed');
  const body = orgText({ kind: 'prompt', name: 'Tip', version: 'Tip', step: null, tag: 'body' }, 'fr', '<prompts><name>Tip</name><promptVersions><body>&lt;p&gt;Salut&lt;/p&gt;</body><name>Tip</name></promptVersions></prompts>');
  assert.deepEqual(body, { raw: '<p>Salut</p>', shown: '<p>Salut</p>', quote: 'Salut' });
  const run = { translated: true, translation: 'Salut', prompt: { raw: '<p>Salut</p>' } };
  assert.equal(checkCurrent({ translation: 'Bonjour', item: run }, body), 'write');
  // Only the formatting changed since the run: the plain text is the same, the body is not.
  assert.equal(checkCurrent({ translation: 'Bonjour', item: run }, { raw: '<p><b>Salut</b></p>' }), 'changed');
  // After an import, the saved row holds the text read back, not the run's.
  assert.equal(checkCurrent({ translation: 'Salut', item: { ...run, saved: true, translation: 'Bonjour' } }, { raw: 'Bonjour' }), 'write');
  // Excel's line breaks against Salesforce's are no change.
  assert.equal(checkCurrent({ translation: 'x', item: { translated: true, translation: 'a\nb' } }, { raw: 'a\r\nb' }), 'write');
});

test('the previous values export, imported again, puts the old text back', async () => {
  const run = oneTranslated();
  const rows = matchImport([rec(2, { translation: 'Nouveau' }), rec(3, BIG)], run);
  const first = fakeApi({ before: () => owner('Ancien'), read: () => owner('Nouveau', 'Grand') });
  const results = await saveImport(rows, first);
  const was = previousItems(rows, results);
  assert.deepEqual(was.map((i) => [i.name, i.translation]), [['Demo_Gadget__c.Demo_Owner__c', 'Ancien']], 'the new record type had no text before');
  // The report after the save, and the exported file read back.
  new ReportRows(run.items, reportTexts()).save(new Map(rows.map((r) => [rowKey(r.item), { value: results.get(r.row).saved, existing: null }])));
  const file = readImportRows(toCsv(was));
  assert.deepEqual(file.missing, []);
  const back = matchImport(file.records, run);
  assert.deepEqual(back.map((r) => [r.status, r.translation, r.old]), [[STATUS.CHANGED, 'Ancien', 'Nouveau']]);
  const second = fakeApi({ before: () => owner('Nouveau', 'Grand'), read: () => owner('Ancien', 'Grand') });
  const sent = bodies(second);
  assert.equal((await saveImport(back, second)).get(2).saved, 'Ancien');
  assert.match(sent.find((b) => b.startsWith('<s:upsertMetadata>')), /<s:label>Ancien<\/s:label>/);
});

test('a text written but not read back is in the previous values', async () => {
  const rows = matchImport([rec(2, { translation: 'Nouveau' })], oneTranslated());
  const results = await saveImport(rows, fakeApi({ before: () => owner('Ancien'), read: () => Promise.reject(new SfError(500, 'boom')) }));
  assert.deepEqual(results.get(2), { ok: false, reason: IMPORT_MESSAGES.notReadBack, previous: 'Ancien' });
});

test('after a group is refused, each row is read again before its own save', async () => {
  const rows = matchImport([rec(2, { translation: 'Nouveau' }), rec(3, BIG)], oneTranslated());
  let reads = 0;
  const saved = [];
  // The group's read finds the run's texts; someone changes the field label while the group is refused.
  const api = fakeApi({
    before: () => owner(++reads === 1 ? 'Ancien' : 'Entre-temps'),
    upsert: () => '<result><errors><message>no</message><statusCode>UNKNOWN</statusCode></errors><fullName>Demo_Gadget__c-fr</fullName><success>false</success></result>',
    saveWorkbench: async (t, l, v) => (saved.push(v), { saved: v, readBack: true }),
  });
  const out = await saveImport(rows, api);
  assert.deepEqual(out.get(2), { ok: false, reason: IMPORT_MESSAGES.changedSince('Entre-temps'), changed: true });
  assert.deepEqual(saved, ['Grand']);
  assert.equal(out.get(3).ok, true);
});

test('a write Salesforce took but did not give back, or may have taken, keeps the previous text', async () => {
  const rows = matchImport([rec(2, { translation: 'Nouveau' })], oneTranslated());
  const notBack = await saveImport(rows, fakeApi({ before: () => owner('Ancien'), read: () => record('Demo_Gadget__c-fr', '') }));
  assert.deepEqual(notBack.get(2), { ok: false, reason: WORKBENCH_MESSAGES.notKept, previous: 'Ancien' });
  const lost = await saveImport(rows, fakeApi({ before: () => owner('Ancien'), upsert: () => { throw new TypeError('Failed to fetch'); } }));
  assert.deepEqual(lost.get(2), { ok: false, reason: 'Failed to fetch', previous: 'Ancien' });
  const refused = await saveImport(rows, fakeApi({ before: () => owner('Ancien'), upsert: () => '<result><errors><message>no</message><statusCode>UNKNOWN</statusCode></errors><fullName>Demo_Gadget__c-fr</fullName><success>false</success></result>' }));
  assert.equal(refused.get(2).previous, undefined, 'a refused write replaced nothing');
});

test('a label someone else translated with the same text keeps its record Id', async () => {
  const label = matchImport([rec(3, { type: ITEM_TYPE.CUSTOM_LABEL, object: '', name: 'Greeting', master: 'Hello', translation: 'Bonjour' })], report());
  const api = fakeApi({ saveLabel: async ({ check }) => (check('Bonjour', '0Hd000000000009AAA') ? { skipped: true } : { saved: 'x' }) });
  assert.deepEqual((await saveImport(label, api)).get(3), { ok: true, saved: 'Bonjour', existing: { fr: '0Hd000000000009AAA' }, unchanged: true });
});
