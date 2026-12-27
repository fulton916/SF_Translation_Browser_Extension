// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Issue #132: a refused Data Translation read is a warning, not "no translation".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDataTranslation } from '../src/sfApi.js';
import { locate } from '../src/locator.js';

const session = { host: 'demo.my.salesforce.com', sid: 's' };
const ORG = { objects: [{ name: 'Product2DataTranslation' }] };
const ID = '01t000000000001AAA';
const DESCRIBE = { fields: [{ name: 'Name', label: 'Product Name', type: 'string' }, { name: 'Language', label: 'Language', type: 'picklist' }] };
const reply = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body), json: async () => body });
const refused = (status, code) => reply(status, [{ errorCode: code, message: 'refused' }]);

/** `fail` answers the part it names ('describe', 'parent' or 'rows'); the others succeed, with no translation rows. */
function load(fail = {}) {
  globalThis.fetch = async (u) => {
    const url = String(u);
    const part = url.includes('/describe') ? 'describe' : url.includes(`/Product2/${ID}`) ? 'parent' : 'rows';
    return fail[part] || reply(200, { describe: DESCRIBE, parent: { Name: 'Gadget' }, rows: { done: true, records: [] } }[part]);
  };
  return loadDataTranslation(session, ORG, 'Product2', ID);
}
const NEEDS = 'Data Translation for Product2 not read: this needs Read access on Product2.';

test('no translations: no warning', async () => {
  const dt = await load();
  assert.deepEqual(dt.rows, []);
  assert.equal(dt.warning, undefined);
  assert.equal(dt.rowsUnread, undefined);
});

test('403 on the translations: the warning names what is needed, and the card does not say there are none', async () => {
  const dt = await load({ rows: refused(403, 'INSUFFICIENT_ACCESS') });
  assert.equal(dt.warning, NEEDS);
  assert.equal(dt.rowsUnread, true);
  const card = locate({ text: 'Gadget', dataTranslations: [dt] }).results.find((r) => r.key.startsWith('data:'));
  assert.ok(card.notes.includes('The translations of this record were not read.'));
  assert.ok(!card.notes.some((n) => /no translations yet/.test(n)));
});

test('a refused describe or record read warns', async () => {
  assert.equal((await load({ describe: refused(404, 'NOT_FOUND') })).warning, NEEDS);
  assert.equal((await load({ parent: refused(403, 'INSUFFICIENT_ACCESS_OR_READONLY') })).warning, NEEDS);
});

test('a failure that is not about access keeps its own message', async () => {
  const dt = await load({ rows: refused(403, 'REQUEST_LIMIT_EXCEEDED') });
  assert.equal(dt.warning, 'Data Translation for Product2 not read: refused');
});

test('a record that is not found is not blamed on access; a named permission is kept over another failure', async () => {
  assert.equal((await load({ parent: refused(404, 'NOT_FOUND') })).warning, 'Data Translation for Product2 not read: refused');
  const both = await load({ parent: refused(403, 'INSUFFICIENT_ACCESS'), rows: refused(403, 'REQUEST_LIMIT_EXCEEDED') });
  assert.equal(both.warning, NEEDS);
});

test('401 is thrown from each read', async () => {
  for (const part of ['describe', 'parent', 'rows']) {
    await assert.rejects(load({ [part]: refused(401, 'INVALID_SESSION_ID') }), { status: 401 }, part);
  }
});
