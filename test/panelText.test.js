// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/panelText.js';
import { dialogMessages, blockVersionId } from '../src/chatApi.js';

const P = globalThis.sftlPanelText;

test('panelText: statusText words, missing uses its note, unknown passes through', () => {
  assert.equal(P.statusText({ status: 'ok' }), 'Found');
  assert.equal(P.statusText({ status: 'admin' }), 'Admin work required');
  assert.equal(P.statusText({ status: 'missing', note: 'No French translation' }), 'No French translation');
  assert.equal(P.statusText({ status: 'weird' }), 'weird');
});

test('panelText: statusChoices keeps work-first order and drops empty statuses', () => {
  const rows = [{ status: 'ok' }, { status: 'admin' }, { status: 'ok' }, { status: 'missing' }];
  const c = P.statusChoices(rows, 'fr');
  assert.deepEqual(c.map((s) => [s.status, s.count]), [['admin', 1], ['missing', 1], ['ok', 2]]);
  assert.match(c[1].name, /^Not translated into French/);
  assert.deepEqual(P.statusChoices([], 'fr'), []);
});

test('panelText: languageOptions puts org default first, adds viewing once, ends with the page choice', () => {
  const o = P.languageOptions('de');
  assert.deepEqual(o[0], [`${P.langName('de')} (org default)`, 'de']);
  assert.deepEqual(o.at(-1), ['(choose on the page)', '']);
  assert.equal(o.filter((x) => x[1] === 'de').length, 1);
  const none = P.languageOptions(null, 'xx_YY');
  assert.ok(none.some((x) => x[1] === 'xx_YY'));
  assert.ok(!none[0][0].includes('org default'));
});

test('panelText: langName gives readable names and falls back to the code', () => {
  assert.match(P.langName('fr'), /French/);
  assert.equal(P.langName('!!'), '!!');
  assert.equal(P.KIND_TEXT.tab, 'Tab');
});

test('chatApi: dialogMessages keeps order and skips empty messages', () => {
  const xml = '<botDialogs><botSteps><botMessages><message>Hi</message><messageIdentifier>m1</messageIdentifier></botMessages></botSteps>'
    + '<botSteps><botMessages><messageIdentifier>m2</messageIdentifier></botMessages></botSteps>'
    + '<botSteps><botMessages><message>Bye</message><messageIdentifier>m3</messageIdentifier></botMessages></botSteps></botDialogs>';
  assert.deepEqual(dialogMessages(xml), [{ id: 'm1', text: 'Hi' }, { id: 'm3', text: 'Bye' }]);
  assert.deepEqual(dialogMessages(''), []);
});

test('chatApi: blockVersionId needs exactly one block version holding every dialog', () => {
  const rows = [
    { DeveloperName: 'A', ParentId: '0xR000000000001' }, { DeveloperName: 'B', ParentId: '0xR000000000001' },
    { DeveloperName: 'A', ParentId: '0xR000000000002' },
    { DeveloperName: 'A', ParentId: '0Xx000000000009' },
  ];
  assert.equal(blockVersionId(['A', 'B'], rows), '0xR000000000001');
  assert.equal(blockVersionId(['A'], rows), null); // two versions fit
  assert.equal(blockVersionId([], rows), null);
  assert.equal(blockVersionId(['Z'], rows), null);
  assert.equal(blockVersionId(['A'], undefined), null);
});

test('panelText: Hebrew is Salesforce\'s iw, listed once even when it is viewed or the org default (issue #123)', () => {
  for (const [orgDefault, viewing] of [['en_US', null], ['en_US', 'iw'], ['iw', 'iw']]) {
    const hebrew = P.languageOptions(orgDefault, viewing).filter(([text]) => text.startsWith('Hebrew'));
    assert.deepEqual(hebrew.map(([, code]) => code), ['iw']);
  }
});
