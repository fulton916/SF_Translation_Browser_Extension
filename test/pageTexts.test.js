// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/pageTexts.js';

const { collect, isDataText, textKey, ownText, isRecordLink } = globalThis.sftlPageTexts;

/** A fake element: E('div', { class: 'x', role: 'tab' }, 'own text', E(...)). `hidden: true` makes it invisible. */
function E(tag, attrs = {}, ...kids) {
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: attrs.class || '',
    id: attrs.id || '',
    hidden: !!attrs.hidden,
    value: attrs.value,
    getAttribute: (n) => (n in attrs ? String(attrs[n]) : null),
    childNodes: [],
    children: [],
    shadowRoot: null,
  };
  for (const k of kids) {
    if (typeof k === 'string') el.childNodes.push({ nodeType: 3, nodeValue: k });
    else {
      el.childNodes.push(k);
      el.children.push(k);
    }
  }
  return el;
}
const doc = (...kids) => ({ body: E('body', {}, ...kids) });
const visible = (el) => !el.hidden;
const texts = (d, opts = {}) => collect(d, { isVisible: visible, ...opts }).map(({ text, kind, field }) => (field ? `${kind}:${text}@${field}` : `${kind}:${text}`));

test('collects labels, headers, buttons, tabs, sections and picklist options in page order', () => {
  const d = doc(
    E('h1', { class: 'slds-page-header__title' }, 'Accounts'),
    E('ul', { role: 'tablist' }, E('li', {}, E('a', { role: 'tab' }, 'Details')), E('li', {}, E('a', { role: 'tab' }, 'Related'))),
    E('h3', { class: 'slds-section__title' }, E('span', {}, 'Address Information')),
    E('div', { 'data-target-selection-name': 'sfdc:RecordField.Account.Industry' }, E('span', { class: 'test-id__field-label' }, 'Industry')),
    E('button', { class: 'slds-button' }, 'Edit'),
    E('input', { type: 'submit', value: 'Save' }),
    E('div', { role: 'listbox' }, E('div', { role: 'option' }, E('span', {}, 'Prospect'))),
    E('p', {}, 'Plain text on the page')
  );
  assert.deepEqual(texts(d), [
    'header:Accounts',
    'tab:Details',
    'tab:Related',
    'section:Address Information',
    'label:Industry@Account.Industry',
    'button:Edit',
    'button:Save',
    'picklist value:Prospect',
    'text:Plain text on the page',
  ]);
});

test('record data values are skipped; a record field value is kept with its field', () => {
  const d = doc(
    // The record name in the highlights panel.
    E('lightning-formatted-text', { slot: 'primaryField' }, 'Acme Corporation'),
    // A record field: the value with its field (a picklist is kept later, by background.js).
    E(
      'div',
      { 'data-target-selection-name': 'sfdc:RecordField.Account.Industry' },
      E('span', { class: 'test-id__field-label' }, 'Industry'),
      E('span', { class: 'test-id__field-value' }, E('lightning-formatted-text', {}, 'Banking'))
    ),
    // A value with no field (highlights panel): record data.
    E('p', { class: 'fieldComponent' }, E('span', {}, 'Jane Doe')),
    // Related list tile values.
    E('dl', {}, E('dt', {}, 'Phone'), E('dd', {}, 'Call me later')),
    // Grid cells, links to records, rich text, assistive text.
    E('table', {}, E('tr', {}, E('th', { scope: 'col' }, 'Opportunity Name'), E('td', { role: 'gridcell' }, 'Big Deal'))),
    E('a', { href: '/lightning/r/Contact/0035g00000AbCdEFGH/view' }, 'Joe Bloggs'),
    E('a', { href: '/001A000001abcde' }, 'Classic Record'),
    E('div', { class: 'test-id__field-value' }, E('lightning-formatted-rich-text', {}, E('p', {}, 'Some typed notes'))),
    E('div', { class: 'cuf-body' }, E('p', {}, 'A feed post')),
    E('span', { class: 'slds-assistive-text' }, 'Show more actions'),
    E('lightning-formatted-email', {}, 'someone@example.com'),
    E('tr', { class: 'dataRow' }, E('th', {}, 'Row record')),
    E('td', { class: 'labelCol' }, 'Classic Label'),
    E('td', { class: 'dataCol' }, 'Classic value'),
    E('div', { id: 'sftl-panel-host' }, E('div', {}, 'Where to translate')),
    E('div', { id: 'sftl-toast' }, E('span', { role: 'status' }, 'Change the translation, then Save.'), E('button', {}, 'Close'))
  );
  assert.deepEqual(texts(d), ['label:Industry@Account.Industry', 'value:Banking@Account.Industry', 'label:Phone', 'label:Opportunity Name', 'label:Classic Label']);
});

test('a plain table of records: its td cells are skipped, its headers are kept (issue #145)', () => {
  const row = (...cells) => E('tr', {}, ...cells);
  const d = doc(
    // Column headers in a thead; a td there is a header too.
    E('table', {}, E('thead', {}, row(E('th', {}, 'Widget Name'), E('td', {}, 'Widget Color'))), E('tbody', {}, row(E('td', {}, 'Acme Widget'), E('td', {}, E('button', {}, 'Red'))))),
    // No thead: the header row, or a header beside its value.
    E('table', {}, row(E('th', {}, 'Stage'), E('th', {}, 'Owner')), row(E('td', {}, 'Closed Deal'), E('td', {}, 'Jane Doe'))),
    E('table', {}, E('tbody', {}, row(E('th', {}, 'Manager'), E('td', {}, E('span', {}, 'Joe Bloggs'))))),
    // SLDS tables and ARIA grids, with no header at all.
    E('table', { class: 'slds-table' }, row(E('td', {}, 'Big Account'))),
    E('table', { role: 'grid' }, row(E('td', {}, 'Big Contact')))
  );
  assert.deepEqual(texts(d), ['label:Widget Name', 'text:Widget Color', 'button:Red', 'label:Stage', 'label:Owner', 'label:Manager']);
});

test('in a record cell, buttons and form labels are still read (issue #145)', () => {
  const d = doc(
    // A wrapper styled as a label does not turn the record cells inside it into labels.
    E('div', { class: 'slds-text-title' },
      E('table', {},
        E('tr', {},
          E('th', {}, 'Shipping'),
          E('td', {}, E('span', {}, 'Acme Freight'), E('button', {}, E('span', {}, 'Recalculate rates'))),
          E('td', {}, E('label', {}, 'Delivery speed'), E('span', { class: 'slds-form-element__label' }, 'Carrier'), E('input', { type: 'submit', value: 'Remove' }))
        )
      )
    ),
    // An empty corner header heads nothing: the table is a layout.
    E('table', {}, E('tr', {}, E('th', {}), E('td', {}, E('h2', {}, 'Payment options'))))
  );
  assert.deepEqual(texts(d), ['label:Shipping', 'button:Recalculate rates', 'label:Delivery speed', 'label:Carrier', 'button:Remove', 'header:Payment options']);
});

test('layout tables keep their cells: no headers, section titles, Classic detail pages (issue #145)', () => {
  const row = (...cells) => E('tr', {}, ...cells);
  const d = doc(
    E('table', {}, row(E('td', { class: 'pbTitle' }, E('h2', {}, 'Widget Detail')), E('td', { class: 'pbButton' }, E('input', { type: 'submit', value: 'Save' })))),
    E('table', {}, row(E('th', { colspan: '2' }, 'Your details')), row(E('td', {}, E('label', {}, 'Nickname')))),
    E('table', { role: 'presentation' }, row(E('th', {}, 'Heading'), E('td', {}, 'Help text'))),
    E('table', { class: 'detailList' }, row(E('th', { class: 'labelCol' }, 'Phone'), E('td', { class: 'dataCol' }, 'Some value'), E('td', { class: 'data2Col' }, E('a', {}, 'Show map')))),
    // A table of records inside a layout table is still skipped; a label cell in a table of records is kept.
    E('table', {}, row(E('td', {}, E('table', {}, row(E('th', {}, 'Size'), E('td', {}, 'Large one'), E('td', { class: 'labelCol' }, 'Weight'))))))
  );
  assert.deepEqual(texts(d), ['header:Widget Detail', 'button:Save', 'label:Your details', 'label:Nickname', 'label:Heading', 'text:Help text', 'label:Phone', 'text:Show map', 'label:Size', 'label:Weight']);
});

test('a page too large to read to its end says so (issue #145)', () => {
  const d = doc(...Array.from({ length: 20 }, (_, i) => E('label', {}, `Label number ${String.fromCharCode(65 + i)}`)));
  assert.equal(collect(d, { isVisible: visible }).cut, false);
  assert.equal(collect(d, { isVisible: visible, maxNodes: 10 }).cut, true);
  assert.equal(collect(d, { isVisible: visible, max: 5 }).cut, true);
  assert.equal(collect(d, { isVisible: visible, maxNodes: 21 }).cut, false, 'the body and its 20 labels');
  const tail = doc(E('label', {}, 'Last label'), E('script', {}), E('div', { id: 'sftl-panel-host' }));
  assert.equal(collect(tail, { isVisible: visible, max: 1 }).cut, false, 'only what is never read is left');
});

test('flow screens: labels and display text drawn as rich text are kept (seen live)', () => {
  const d = doc(
    E('flowruntime-screen-field', {},
      E('lightning-formatted-rich-text', { class: 'slds-rich-text-editor__output' }, E('p', {}, 'Tell us about the widget.')),
      E('div', { class: 'flowruntime-input-label' }, E('lightning-formatted-rich-text', { class: 'slds-form-element__label slds-rich-text-editor__output' }, E('span', {}, 'Widget Nickname'))),
      E('input', { type: 'text', value: 'typed by the user' })
    ),
    E('button', { class: 'slds-button' }, 'Next')
  );
  assert.deepEqual(texts(d), ['text:Tell us about the widget.', 'label:Widget Nickname', 'button:Next']);
});

test('hidden elements, aria-hidden parts, scripts and data-like texts are skipped', () => {
  const d = doc(
    E('div', { hidden: true }, 'Hidden label'),
    E('div', { 'aria-hidden': 'true' }, E('span', {}, 'Decoration')),
    E('script', {}, 'var x = "Not text";'),
    E('span', {}, '1,200.00'),
    E('span', {}, '12 Dec 2026'),
    E('span', {}, '10:30 AM'),
    E('span', {}, 'https://example.com/page'),
    E('span', {}, '•'),
    E('span', {}, 'Kept')
  );
  assert.deepEqual(texts(d), ['text:Kept']);
});

test('walks open shadow roots and keeps one row per text (first wins)', () => {
  const host = E('records-record-layout', {});
  host.shadowRoot = { children: [E('span', { class: 'test-id__field-label' }, 'Account Name')] };
  const d = doc(host, E('label', {}, 'Account Name:'), E('h2', { class: 'slds-card__header-title' }, 'Contacts (3)'), E('span', {}, 'contacts'), E('button', {}, '  Account   name '));
  // A list's count stays in the key (issue #188): background.js merges "Contacts (3)" with "Contacts", knowing the org's texts.
  assert.deepEqual(texts(d), ['label:Account Name', 'header:Contacts (3)', 'text:contacts']);
});

test('two labels that differ only in a number in brackets are two texts (issue #188)', () => {
  const d = doc(E('label', {}, 'Tier (1)'), E('label', {}, 'Tier (2)'), E('label', {}, 'tier (1):'));
  assert.deepEqual(texts(d), ['label:Tier (1)', 'label:Tier (2)']);
});

test('stops at max texts', () => {
  const d = doc(...Array.from({ length: 20 }, (_, i) => E('label', {}, `Label number ${String.fromCharCode(65 + i)}`)));
  assert.equal(collect(d, { isVisible: visible, max: 5 }).length, 5);
  assert.deepEqual(collect(null), []);
});

test('helpers: data-like text, text key, own text, record links', () => {
  assert.equal(isDataText('Industry'), false);
  assert.equal(isDataText('Step 2: Review'), false);
  assert.equal(isDataText('Top 10'), false);
  assert.equal(isDataText('Q4'), false);
  assert.equal(isDataText('USD 1,200.00'), true);
  assert.equal(isDataText('42'), true);
  assert.equal(isDataText('a'.repeat(201)), true);
  assert.equal(isDataText('jane@example.com'), true);
  assert.equal(isDataText('Société'), false);
  assert.equal(isDataText('取引先'), false);
  assert.equal(textKey('  *Account  Name: '), 'account name');
  assert.equal(textKey('Cases (10+)'), 'cases (10+)');
  assert.equal(ownText(E('span', {}, ' Hello ', E('b', {}, 'inner'), ' world ')), 'Hello world');
  assert.equal(ownText(E('input', { type: 'text', value: 'typed' })), '');
  assert.equal(isRecordLink(E('a', { href: '/lightning/r/Account/001A000001abcdeAAA/view' })), true);
  assert.equal(isRecordLink(E('a', { href: '/lightning/o/Account/list' })), false);
  assert.equal(isRecordLink(E('span', { href: '/001A000001abcde' })), false);
});
