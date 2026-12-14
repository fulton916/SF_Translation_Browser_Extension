// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locate, buildGotoUrl } from '../src/locator.js';
import '../src/renameRow.js';

// Issue #109: Go to translation from "Account Record Type" opened Rename Tabs and Labels Step 2 and marked no row.
const { find } = globalThis.sftlRenameRow;

// Real Step 2 rows (dev org, Dec 2026): [input id, first column, value].
const rows = (list) => list.map(([id, cell, value = cell]) => ({ id, cell, value }));
const ACCOUNT = rows([
  ['faccount_actionvisibility0', 'Action Visibility'],
  ['faccount_name0', 'Account Name'],
  ['faccount_number', 'Account Number', 'Customer Number'],
  ['faccount_owner0', 'Account Owner'],
  ['faccount_owner1', 'Account Owner', 'Account Owners'],
  ['faccount_site0', 'Account Site'],
  ['fbilling_address_account', 'Billing Address'],
  ['fphone_account', 'Phone'],
  ['fsite_account', 'Site'],
  ['faccount_phone', 'Account Phone'],
  ['faccount_record_type0', 'Account Record Type'],
  ['faccount_record_type1', 'Account Record Type', 'Account Record Types'],
]);
const LEAD = rows([['fname_lead', 'Name'], ['flead_name0', 'Lead Name'], ['flead_owner0', 'Lead Owner'], ['flead_status', 'Lead Status'], ['flead_record_type0', 'Lead Record Type']]);

const field = (name, label, type = 'string') => ({ name, label, custom: false, type, picklistValues: [] });
const describe = (name, label, fields) => ({ name, label, labelPlural: `${label}s`, custom: false, recordTypeInfos: [], quickActions: [], fields });
const ACCOUNT_FIELDS = [
  field('Name', 'Account Name'), field('AccountNumber', 'Customer Number'), field('OwnerId', 'Owner ID', 'reference'), field('Site', 'Account Site'),
  field('BillingAddress', 'Billing Address/Main Address', 'address'), field('Phone', 'Account Phone'), field('RecordTypeId', 'Record Type ID', 'reference'),
];
const org = { defaultLanguage: 'en_US', userLanguage: 'en_US' };

/** The id of the row marked after a click on the field's label `text`; `card` is the field's card. */
function marked(d, name, text, stepRows, { orgData = org, lang = 'en_US' } = {}) {
  const hints = { tags: [], selectionNames: [`sfdc:RecordField.${d.name}.${name}`], fieldPart: 'label' };
  const card = locate({ text, hints, org: orgData, describes: [d], record: { object: d.name } }).results.find((r) => r.key === `field:${d.name}.${name}`);
  const a = buildGotoUrl(card.goto, lang, 'en_US').autofill;
  return { id: stepRows[find(stepRows, a.candidates, a.fieldLabel)]?.id || null, card };
}

test('#109: Account Record Type and Account Owner find their rows, and the card names them', () => {
  const d = describe('Account', 'Account', ACCOUNT_FIELDS);
  const rt = marked(d, 'RecordTypeId', 'Account Record Type', ACCOUNT);
  assert.equal(rt.id, 'faccount_record_type0');
  assert.ok(rt.card.steps.includes('Step 2 page: find "Account Record Type", change it, then Save'));
  assert.equal(marked(d, 'OwnerId', 'Account Owner', ACCOUNT).id, 'faccount_owner0');
});

test('#109: a renamed object (Account is "Customer") keeps Salesforce\'s own row names', () => {
  const d = describe('Account', 'Customer', ACCOUNT_FIELDS);
  const rt = marked(d, 'RecordTypeId', 'Customer Record Type', ACCOUNT);
  assert.equal(rt.id, 'faccount_record_type0');
  assert.ok(rt.card.steps.at(-1).includes('find "Account Record Type"'));
});

test('#109: the row named by the label on the page wins over the API label\'s row', () => {
  const d = describe('Account', 'Account', ACCOUNT_FIELDS);
  const phone = marked(d, 'Phone', 'Phone', ACCOUNT);
  assert.equal(phone.id, 'fphone_account');
  assert.equal(phone.card.steps.at(-1), 'Step 2 page: find "Phone" (API label "Account Phone"), change it, then Save');
  assert.equal(marked(d, 'Site', 'Account Site', ACCOUNT).card.steps.at(-1), 'Step 2 page: find "Account Site", change it, then Save');
  assert.equal(marked(d, 'Site', 'Account Site', ACCOUNT).id, 'faccount_site0');
  assert.equal(marked(d, 'Name', 'Account Name', ACCOUNT).id, 'faccount_name0');
  assert.equal(marked(d, 'AccountNumber', 'Customer Number', ACCOUNT).id, 'faccount_number');
  assert.equal(marked(d, 'BillingAddress', 'Billing Address/Main Address', ACCOUNT).id, 'fbilling_address_account');
});

test('#109: a page label no rule knows ("Lead Status", API label "Status") finds its row', () => {
  const d = describe('Lead', 'Lead', [field('Name', 'Full Name'), field('Status', 'Status', 'picklist')]);
  assert.equal(marked(d, 'Status', 'Lead Status', LEAD).id, 'flead_status');
  assert.equal(marked(d, 'Name', 'Name', LEAD).id, 'fname_lead');
});

test('#109: the clicked label wins over a shorter label the rules guess; a highlighted part of it does not', () => {
  const d = describe('Account', 'Account', [field('Rating', 'Account Rating'), field('Phone', 'Account Phone')]);
  const both = rows([['frating_account', 'Rating'], ['faccount_rating', 'Account Rating'], ['fphone_account', 'Phone']]);
  assert.equal(marked(d, 'Rating', 'Account Rating', both).id, 'faccount_rating');
  assert.equal(marked(d, 'Rating', 'Rating', both).id, 'frating_account');
  const part = marked(d, 'Phone', 'hone', both);
  assert.equal(part.id, 'fphone_account');
  assert.ok(!part.card.steps.at(-1).includes('"hone"'));
});

test('#109: a field with no row on the page marks nothing', () => {
  const d = describe('Lead', 'Lead', [field('IsPriorityRecord', 'Important', 'boolean')]);
  assert.equal(marked(d, 'IsPriorityRecord', 'Important', LEAD).id, null);
});

test('#109: the input id finds the row when the first column is in another language (and German cases)', () => {
  const fr = rows([['faccount_owner0', 'Propriétaire du compte'], ['faccount_record_type0-n', "Type d'enregistrement du compte"]]);
  assert.equal(find(fr, ['Account Record Type'], 'Record Type ID'), 1);
  assert.equal(find(fr, ['Account Owner'], 'Owner ID'), 0);
});

test('#109: last resort is the longest row name that starts the label at a word break', () => {
  const list = rows([['a', 'Billing'], ['b', 'Billing Address'], ['c', 'Bill']]);
  assert.equal(find(list, [], 'Billing Address/Main Address'), 1);
  assert.equal(find(list, [], 'Billings'), -1);
  assert.equal(find([], ['Phone'], 'Phone'), -1);
});

// Issue #122: labels another object's Step 2 row holds (dev org: the row was renamed and these labels changed).
test('#122: Account Name on a Contact opens Account\'s page and finds its row', () => {
  const objects = [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }];
  for (const o of ['Contact', 'Opportunity', 'Case', 'Contract', 'Order']) {
    const d = describe(o, o, [field('AccountId', 'Account ID', 'reference')]);
    const r = marked(d, 'AccountId', 'Account Name', ACCOUNT, { orgData: { ...org, objects } });
    assert.equal(r.id, 'faccount_name0', o);
    assert.match(decodeURIComponent(buildGotoUrl(r.card.goto, 'fr', 'en_US').path), /RenameTabStageManager\?id=Account&l=fr/, o);
    assert.ok(r.card.steps.some((s) => s.includes('find the "Accounts" row')), o);
    assert.equal(r.card.steps.at(-1), 'Step 2 page: find "Account Name", change it, then Save', o);
    assert.ok(r.card.notes.some((n) => n.startsWith('This label belongs to the Account object.')), o);
  }
});

test('#122: the other borrowed labels open the object that holds them', () => {
  const cases = [
    ['Case', 'ContactId', 'Contact ID', 'Contact Name', 'Contact'],
    ['Case', 'ContactPhone', 'Contact Phone', 'Contact Phone', 'Contact'],
    ['Case', 'ContactEmail', 'Contact Email', 'Contact Email', 'Contact'],
    ['Case', 'ContactMobile', 'Contact Mobile', 'Contact Mobile', 'Contact'],
    ['Contact', 'LeadSource', 'Lead Source', 'Lead Source', 'Lead'],
    ['Opportunity', 'LeadSource', 'Lead Source', 'Lead Source', 'Lead'],
    ['Order', 'ContractId', 'Contract ID', 'Contract Number', 'Contract'],
  ];
  const list = rows([['fphone_contact', 'Phone'], ['femail_contact', 'Email'], ['fname_contact', 'Name'], ['x', 'Contact Account'], ...[...new Set(cases.map((c) => c[3]))].map((l) => [l, l])]);
  for (const [o, name, api, shown, owner] of cases) {
    const r = marked(describe(o, o, [field(name, api)]), name, shown, list);
    assert.equal(r.id, shown, `${o}.${name}`);
    assert.equal(r.card.goto.object, owner, `${o}.${name}`);
  }
});

test('#122: a renamed borrowed label still names the row by the original name', () => {
  const r = marked(describe('Order', 'Order', [field('ContractId', 'SAP Contract Number')]), 'ContractId', 'SAP Contract Number', rows([['fcontract_number', 'Contract Number', 'SAP Contract Number']]));
  assert.equal(r.id, 'fcontract_number');
  assert.equal(r.card.steps.at(-1), 'Step 2 page: find "Contract Number", change it, then Save');
});

// Issue #2: Asset's "Account" is the Account object's own name (dev org: renaming Account renamed it).
test('issue #2: Asset Account opens Account\'s Step 1 page for its Singular name', () => {
  const objects = [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }];
  const card = marked(describe('Asset', 'Asset', [field('AccountId', 'Account ID', 'reference')]), 'AccountId', 'Account', [], { orgData: { ...org, objects } }).card;
  assert.deepEqual(card.goto, { page: 'rename', object: 'Account', custom: false, tabLabel: 'Accounts', plural: false });
  assert.equal(card.steps.at(-1), 'Step 1 page: change the Singular name, then Save');
  assert.equal(card.title, 'Standard field label: Asset → Account ID');
  assert.ok(card.notes[0].startsWith("This label is the Account object's own name"));
});

test('#122: where it is not proven (Lead itself) the card keeps its own object', () => {
  assert.equal(marked(describe('Lead', 'Lead', [field('LeadSource', 'Lead Source')]), 'LeadSource', 'Lead Source', []).card.goto.object, 'Lead');
});

test('#109: renameRow.js is loaded before content.js, in the manifest and for Check this page', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const js = JSON.parse(read('manifest.json')).content_scripts[0].js;
  assert.ok(js.includes('src/renameRow.js') && js.indexOf('src/renameRow.js') < js.indexOf('src/content.js'));
  for (const f of js) assert.ok(read('src/background.js').includes(`'${f}'`), f);
});
