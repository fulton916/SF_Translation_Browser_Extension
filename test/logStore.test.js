// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READ_MESSAGES } from '../src/readErrors.js';
import { WORKBENCH_MESSAGES } from '../src/sfApi.js';
import { sanitize, makeEntry, addEntry, getEntries, clearEntries, formatEntries, pathDetails, publicEntry, formatPublicEntries, publicCopy, PUBLIC_COPY_MAX, LOG_KEY, LOG_MAX } from '../src/logStore.js';

function fakeStorage() {
  const data = {};
  return {
    data,
    get: async (k) => ({ [k]: data[k] }),
    set: async (o) => Object.assign(data, structuredClone(o)),
    remove: async (k) => delete data[k],
  };
}

test('sanitize removes session ids, bearer tokens and query strings', () => {
  const s = sanitize('sid 00D000000000001!AQ8AQ.x_y-z and Bearer abc.def at https://x.my.salesforce.com/a/b?sid=123&x=1 end');
  assert.ok(!s.includes('AQ8AQ'));
  assert.ok(!s.includes('abc.def'));
  assert.ok(!s.includes('sid=123'));
  assert.match(s, /https:\/\/x\.my\.salesforce\.com\/a\/b\?…/);
});

test('makeEntry normalizes level and truncates', () => {
  const e = makeEntry({ level: 'bogus', where: 'w', message: 'x'.repeat(5000), details: { a: 1 } }, 0);
  assert.equal(e.level, 'info');
  assert.equal(e.at, '1970-01-01T00:00:00.000Z');
  assert.equal(e.message.length, 1000);
  assert.equal(e.details, '{"a":1}');
});

test('entries are appended in order and capped', async () => {
  const st = fakeStorage();
  await Promise.all(Array.from({ length: LOG_MAX + 5 }, (_, i) => addEntry({ level: 'info', where: 't', message: `m${i}` }, st)));
  const list = await getEntries(st);
  assert.equal(list.length, LOG_MAX);
  assert.equal(list[0].message, 'm5');
  assert.equal(list.at(-1).message, `m${LOG_MAX + 4}`);
  await clearEntries(st);
  assert.equal(st.data[LOG_KEY], undefined);
});

test('formatEntries makes pasteable text', () => {
  const txt = formatEntries([makeEntry({ level: 'error', where: 'auto-fill', message: 'Stopped: boom', page: 'h/p', details: { rows: ['A'] } }, 0)], '0.1.0');
  assert.match(txt, /^SF Translation Locator log v0\.1\.0 \(1 entries\)/);
  assert.match(txt, /ERROR \[auto-fill\] Stopped: boom/);
  assert.match(txt, /page: h\/p/);
});

test('pathDetails keeps the element path short and drops empty hints', () => {
  const d = pathDetails({
    tags: ['span', 'th', 'lightning-datatable'], auraClasses: ['runtime_pipeline_inspectorPipelineInspectorHome'],
    componentIds: [], sfComponents: ['runtime_sales_todo_list'], dialogTitle: 'Add Opportunity Team Members',
    flexipage: null, fieldPart: null, helpIcon: false, recordTitle: true, listHeader: null,
  });
  assert.deepEqual(d, {
    tags: 'span < th < lightning-datatable', aura: 'runtime_pipeline_inspectorPipelineInspectorHome',
    sfComponents: ['runtime_sales_todo_list'], dialogTitle: 'Add Opportunity Team Members', recordTitle: true,
  });
  assert.deepEqual(pathDetails(undefined), {});
});

// ---------- "Copy for a public issue" (#140) ----------
const EMAIL = 'jane.doe@acme.example';
const ID = '001Dn00000AbCdEFGH';
const TITLE = 'Acme Holdings Renewal';
const SECRETS = [EMAIL, ID, ID.slice(0, 15), TITLE, 'Acme', 'jane', 'Widget__c'];
const assertClean = (text) => {
  for (const s of SECRETS) assert.ok(!text.toLowerCase().includes(s.toLowerCase()), `public copy holds "${s}":\n${text}`);
};
const stored = (raw) => makeEntry(raw, 0);

test('the public copy of a lookup keeps counts and page markers, not the text, titles, Ids or address', () => {
  const entry = stored({
    level: 'info', where: 'lookup', message: `"${TITLE}": 2 result(s)`,
    page: `acme.lightning.force.com/lightning/r/Widget__c/${ID}/view`,
    details: {
      objects: ['Account', 'Widget__c'], selectionNames: [`sfdc:RecordField.Widget__c.${TITLE}`], hidden: 1,
      top: [`confirmed | Data Translation | ${TITLE}`],
      path: pathDetails({
        tags: ['lightning-formatted-text', 'c-acme-card', 'records-highlights2'], auraClasses: ['forcePageBlockSection', 'cAcmeCard'],
        componentIds: ['flexipage_fieldSection6', 'acme_tab'], objectApiNames: ['Widget__c'], dialogTitle: `Edit ${TITLE}`,
        highlightsLabel: EMAIL, helpLabel: TITLE, relatedListApi: 'Acme__r', flexipage: 'Acme_Record_Page', recordTitle: true,
      }),
    },
  });
  const out = publicEntry(entry);
  assert.equal(out.message, '"[left out]": 2 result(s)');
  assert.equal(out.page, '/lightning/r/…/…/view');
  assert.deepEqual(JSON.parse(out.details), {
    hidden: 1, objects: ['Account', '…'], top: ['confirmed | Data Translation'],
    path: {
      tags: 'lightning-formatted-text < custom-element < records-highlights2', aura: 'forcePageBlockSection',
      componentIds: ['flexipage_fieldSection6'], objectApiNames: ['…'], recordTitle: true,
    },
  });
  assertClean(JSON.stringify(out));
});

test('the public copy cuts generated page tags and keeps Salesforce page names (seen in a real org)', () => {
  const out = publicEntry(stored({
    where: 'auto-fill', message: 'Started renameStage',
    page: 'acme.my.salesforce-setup.com/_ui/common/i18n/RenameTabStageManager',
    details: {
      path: pathDetails({
        tags: [
          'lightning-formatted-name', 'forcegenerated-highlightspanel_widget__c___012dn0000009zzzaaa___compact___view___recordlayout2',
          'forcegenerated-flexipage_acme_holdings_page_widget__c__view_js___lmt___946684800000', 'record_flexipage-desktop-record-page-decorator',
          'acme__card', 'acme-card', 'div',
        ],
        auraClasses: ['forceBrandBand', 'runtime_sales_todo_list', 'acme__card', 'oneAcme__c'],
      }),
    },
  }));
  assert.equal(out.page, '/_ui/common/i18n/RenameTabStageManager');
  assert.equal(publicEntry(stored({ page: 'jifpfcgbbfogimflonc/src/report.html' })).page, '/src/report.html');
  assert.deepEqual(JSON.parse(out.details).path, {
    tags: 'lightning-formatted-name < forcegenerated-highlightspanel < forcegenerated-flexipage < record_flexipage-desktop-record-page-decorator < custom-element < custom-element < div',
    aura: 'forceBrandBand < runtime_sales_todo_list',
  });
  assertClean(JSON.stringify(out));
});

test('the public copy drops free text in error messages, details and stacks, and keeps codes and code lines', () => {
  const out = publicEntry(stored({
    level: 'error', where: 'lookup', message: `INSUFFICIENT_ACCESS_OR_READONLY: no access to ${TITLE} (${ID}) for ${EMAIL}`,
    page: `acme.my.site.com/s/account/${ID}/acme-holdings-renewal`,
    details: { text: TITLE, hints: { dialogTitle: TITLE, tags: ['span'], recordTitle: true } },
    stack: `SfError: no access to ${TITLE}\n    at async lookup (chrome-extension://abcdefghij/src/background.js:620:9)\n    at chrome-extension://abcdefghij/src/sfApi.js:200:5\n    at ${TITLE} (https://acme.my.salesforce.com/x.js:1:1)`,
  }));
  assert.equal(out.message, 'INSUFFICIENT_ACCESS_OR_READONLY [left out]');
  assert.equal(out.page, '/s/…/…/…');
  assert.deepEqual(JSON.parse(out.details), { path: { tags: 'span', recordTitle: true } });
  assert.equal(out.stack, 'SfError\nlookup background.js:620:9\nsfApi.js:200:5');
  assertClean(JSON.stringify(out));
});

test('every kind of logged message with a name or a text in it is rebuilt without it', () => {
  const cases = [
    ['label-edit', `Saved fr translation of label ${TITLE}`, 'Saved fr translation of label [left out]'],
    ['workbench-edit', `Saved fr translation of picklist Widget__c / ${TITLE}`, 'Saved fr translation of picklist [left out]'],
    ['report', `Report: saved fr translation of Field label ${TITLE}`, 'Report: saved fr translation of [left out]'],
    ['go-to-translation', `Opened /lightning/r/Widget__c/${ID}/view (auto-fill: dataTranslation)`, 'Opened [left out] (auto-fill: dataTranslation)'],
    ['report', `Report: opened /lightning/r/${ID}/view`, 'Report: opened [left out]'],
    ['auto-fill', 'Started workbench / Custom Field / Widget__c', 'Started workbench'],
    ['auto-fill', `Found "${TITLE}" (marked). Double-click its translation cell.`, 'Found the row [left out] (marked).'],
    ['auto-fill', `Filters are set. Row "${TITLE}" was not found; scroll to it. `, 'Filters are set. The row was not found.'],
    ['auto-fill', `Could not find the "${TITLE}" field on Step 2. Look for it in the list.`, 'Could not find the [left out] field.'],
    ['auto-fill', `Set: Language, Object "${TITLE}". `, '[left out]'],
    ['auto-fill', `Stopped: Setup Component "${TITLE}" is not in this org's list.`, "Stopped: is not in this org's list [left out]"],
    ['panel', `Go to translation failed: ${EMAIL} ${ID}`, 'Go to translation failed: [left out]'],
    ['panel', 'Label save failed: Failed to fetch', 'Label save failed: Failed to fetch [left out]'],
    ['background', `Cannot read properties of undefined (reading '${TITLE}')`, 'Cannot read properties of undefined [left out]'],
    ['check-page', `${TITLE} is locked`, '[left out]'],
  ];
  for (const [where, message, want] of cases) {
    const out = publicEntry(stored({ where, message }));
    assert.equal(out.message, want);
    assertClean(out.message);
  }
});

test('a lookup warning keeps what was not read; another warning with that shape does not', () => {
  const warn = (where, message) => publicEntry(stored({ level: 'warn', where, message })).message;
  assert.equal(warn('lookup', `Lightning page not read: ${TITLE}`), 'Lightning page not read: [left out]');
  assert.equal(
    warn('lookup', "Items with your org's own namespace not searched: this needs the View All Data permission."),
    "Items with your org's own namespace not searched: this needs the View All Data permission [left out]"
  );
  assert.equal(warn('auto-fill', `${TITLE} not read: x`), '[left out]');
});

test('messages with only counts and language codes are kept whole', () => {
  for (const message of [
    'Checked 5 of 10 texts in 2.4 s (stopped)', 'Report: fr 3 of 100 missing, es_MX 0 of 100 missing',
    'Report scope: fr 4 users, 12 hidden, not checked', 'Report compare (all rows): fr +1 -2 gone 0, de first',
    'Report import: saved 3 of 4, 1 not saved, 0 cancelled', 'Your Salesforce language is now fr', 'Section found in 2 layouts',
  ]) assert.equal(publicEntry(stored({ message })).message, message);
});

test('formatPublicEntries names itself a public copy, holds no org data, and takes an empty or cut-off log', () => {
  const cut = stored({ where: 'lookup', message: 'No text found under the right-click', details: { text: TITLE.repeat(1000) } });
  const txt = formatPublicEntries([cut], '0.1.0');
  assert.match(txt, /^SF Translation Locator log v0\.1\.0 \(1 entries\) \(public copy\)\nLeft out: /);
  assert.match(txt, /No text found under the right-click/);
  assert.match(txt, /details: \[left out\]: too long to read/);
  assertClean(txt);
  assert.match(formatPublicEntries([], '0.1.0'), /\(0 entries\) \(public copy\)\nLeft out: /);
});

test('a full log of 500 long entries: the public copy fits in a GitHub issue and says how many were left out (#192)', () => {
  const GITHUB_MAX = 65536;
  const long = Array.from({ length: LOG_MAX }, (_, i) =>
    makeEntry({ level: 'warn', where: 'check-page', message: `Checked ${i} of 500 texts in 9.5 s`, page: '/lightning/r/Account/001A000001abcdeAAA/view', details: { counts: { ok: i }, objects: Array.from({ length: 120 }, (_, n) => `Object${'x'.repeat(20)}${n}`) }, stack: 'Error: x\n    at a (chrome-extension://abc/src/background.js:1:1)' }, Date.UTC(2026, 0, 1) + i * 1000)
  );
  assert.ok(formatEntries(long).length > GITHUB_MAX, 'the test log is longer than GitHub takes');
  const { text, shown, total } = publicCopy(long, '0.1.0');
  assert.ok(text.length <= PUBLIC_COPY_MAX && PUBLIC_COPY_MAX < GITHUB_MAX - 10000, `${text.length} characters, with room for the rest of the template`);
  assert.equal(total, LOG_MAX);
  assert.ok(shown > 0 && shown < total);
  const lines = text.split('\n');
  assert.equal(lines[0], 'SF Translation Locator log v0.1.0 (500 entries) (public copy)');
  assert.equal(lines[2], `Too long for one GitHub issue, so the ${total - shown} oldest of the 500 entries are left out too: these are the newest ${shown}.`);
  // The newest entries, oldest first, the last one whole.
  const kept = lines.filter((l) => /^2026-/.test(l));
  assert.equal(kept.length, shown);
  assert.match(kept.at(-1), /Checked 499 of 500/);
  assert.match(kept[0], new RegExp(`Checked ${total - shown} of 500`));
  // One more entry would not fit.
  assert.ok(publicCopy(long.slice(total - shown - 1), '0.1.0').shown === shown);
  assert.equal(formatPublicEntries(long, '0.1.0'), text);
  // A log that fits is whole, with no such line; "Copy all" stays complete.
  const few = publicCopy(long.slice(0, 20), '0.1.0');
  assert.deepEqual([few.shown, few.total, /Too long/.test(few.text)], [20, 20, false]);
  assert.equal(formatEntries(long).split('\n').filter((l) => /^2026-/.test(l)).length, LOG_MAX);
  // Even a tiny limit keeps the heading and says what is left out.
  assert.deepEqual([publicCopy(long, '0.1.0', 10).shown, /the 500 oldest of the 500/.test(publicCopy(long, '0.1.0', 10).text)], [0, true]);
});

test('a package namespace that starts like a Salesforce one is left out of the element path', () => {
  const out = publicEntry(stored({ details: { path: pathDetails({
    tags: ['onespan-sign-card', 'forceacme-card', 'one-record-home-flexipage2', 'runtime_sales_activities-timeline'],
    auraClasses: ['uiacmeCard', 'onespanCard', 'oneContent', 'runtime_sales_pathassistantPathAssistantInfo'],
  }) } }));
  assert.deepEqual(JSON.parse(out.details).path, {
    tags: 'custom-element < custom-element < one-record-home-flexipage2 < runtime_sales_activities-timeline',
    aura: 'oneContent < runtime_sales_pathassistantPathAssistantInfo',
  });
});

test("the extension's own error sentences and toasts stay readable", () => {
  const message = (m) => publicEntry(stored({ where: 'auto-fill', message: m })).message;
  assert.equal(message(`Stopped: ${WORKBENCH_MESSAGES.notFound}`), `Stopped: ${WORKBENCH_MESSAGES.notFound}`);
  assert.equal(message('Salesforce did not answer within 30 seconds'), 'Salesforce did not answer within 30 seconds [left out]');
  assert.match(message('No Salesforce session found in this tab. Log in, reload the page, and try again.'), /^No Salesforce session found in this tab/);
  const toast = 'Your text is in the Plural name (marked). Fill in the other name, check the gender and other choices, then Save.';
  assert.equal(message(toast), toast);
  assert.equal(message(`Your text is in "${TITLE}" (marked). Check its gender and other choices, then Save.`), 'Your text is in [left out] (marked).');
});

test("a report's warnings say which part was not checked, without the org's names", () => {
  const out = publicEntry(stored({ level: 'warn', where: 'report', details: { seconds: 6, warnings: [
    `Flow text of ${TITLE} not checked: each has a version newer than its active one.`,
    `Custom labels not checked: ${READ_MESSAGES.noAccess}`,
    `Report types ${TITLE} not checked: Salesforce left it out of the translation files it sent.`,
    `${TITLE} is something new`,
  ] } }));
  assert.deepEqual(JSON.parse(out.details).warnings, [
    'Flow text not checked: each has a version newer than its active one [left out]',
    `Custom labels not checked: ${READ_MESSAGES.noAccess}`,
    'Report types not checked: Salesforce left it out of the translation files it sent [left out]',
    '[left out]',
  ]);
  assertClean(out.details);
});
