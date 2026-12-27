// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The panel's Workbench editor when a read fails (issue #80).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { forgetMetadataRefusals, SfError, WORKBENCH_MESSAGES } from '../src/sfApi.js';
import { loadWorkbenchEditor, saveWorkbenchEdit } from '../src/workbenchEdit.js';

const session = { host: 'wb.my.salesforce.com', sid: 's' };
beforeEach(forgetMetadataRefusals);
const SECTION = { kind: 'layoutSection', object: 'Demo_Gadget__c', section: 'Gadget Basics' };
const FIELD = { kind: 'fieldLabel', object: 'Demo_Gadget__c', field: 'Demo_Color__c' };
const ok = (records) => ({ ok: true, status: 200, json: async () => ({ done: true, records }) });
const restError = (status, errorCode, message) => ({ ok: false, status, text: async () => JSON.stringify([{ errorCode, message }]) });
const soapFault = (status, code, message) => ({ ok: false, status, text: async () => `<soapenv:Fault><faultcode>sf:${code}</faultcode><faultstring>${message}</faultstring></soapenv:Fault>` });
const soapOk = (inner) => ({ ok: true, status: 200, text: async () => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result>${inner}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>` });

/**
 * A fake org: `translation` answers the Translation query (rows, or a reply object for an error);
 * `soap` answers every readMetadata. Returns the calls made.
 */
function org({ translation = [{ Language: 'fr', IsActive: true }], soap = () => soapOk('') } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = decodeURIComponent(String(url));
    calls.push({ url: u, body: init.body || '' });
    if (/FROM Organization/.test(u)) return ok([{ LanguageLocaleKey: 'en_US' }]);
    if (/FROM Translation/.test(u)) return Array.isArray(translation) ? ok(translation) : translation;
    if (init.method === 'POST') return soap(init.body);
    throw new Error(`unexpected call ${u}`);
  };
  return calls;
}
const soapCalls = (calls) => calls.filter((c) => /readMetadata/.test(c.body));

test('Workbench off (the Translation object is INVALID_TYPE): a plain message, no metadata read', async () => {
  const calls = org({ translation: restError(400, 'INVALID_TYPE', "sObject type 'Translation' is not supported.") });
  await assert.rejects(loadWorkbenchEditor(session, SECTION), (e) => {
    assert.ok(e instanceof SfError);
    assert.equal(e.status, 400);
    assert.equal(e.message, 'Translation Workbench is off in this org, so there are no translation languages.');
    return true;
  });
  assert.deepEqual(soapCalls(calls), []);
});

test('another failure of the language query is passed on unchanged, not called "Workbench off"', async () => {
  org({ translation: restError(403, 'INSUFFICIENT_ACCESS', 'no access to Translation') });
  await assert.rejects(loadWorkbenchEditor(session, FIELD), (e) => e.status === 403 && e.code === 'INSUFFICIENT_ACCESS' && e.message === 'no access to Translation');
});

test('no active language besides the org default: an empty editor, nothing else read', async () => {
  for (const translation of [[], [{ Language: 'en_US', IsActive: true }], [{ Language: 'fr', IsActive: false }]]) {
    const calls = org({ translation });
    assert.deepEqual(await loadWorkbenchEditor(session, SECTION), { languages: [], items: [] });
    assert.deepEqual(soapCalls(calls), [], JSON.stringify(translation));
  }
});

test('a section that no page layout has: a 404 that says to refresh org data', async () => {
  const cot = '<records><fullName>Demo_Gadget__c-fr</fullName><layouts><layout>Gadget Layout</layout><sections><label>Autre</label><section>Other</section></sections></layouts></records>';
  for (const inner of [cot, '']) {
    org({ soap: () => soapOk(inner) });
    await assert.rejects(loadWorkbenchEditor(session, SECTION), (e) => {
      assert.ok(e instanceof SfError);
      assert.equal(e.status, 404);
      assert.equal(e.message, 'No page layout of Demo_Gadget__c has a section named "Gadget Basics". Click Refresh org data.');
      return true;
    });
  }
});

test('a section of an object whose name is not an API name is refused before any read', async () => {
  const calls = org();
  await assert.rejects(loadWorkbenchEditor(session, { ...SECTION, object: 'Bad Name</s:fullNames>' }), { message: 'Unexpected object for a Workbench translation.' });
  assert.deepEqual(soapCalls(calls), []);
});

test('a failed readMetadata of the layouts comes back in plain words', async () => {
  org({ soap: () => soapFault(500, 'INSUFFICIENT_ACCESS', 'use of the Metadata API requires a user with the ModifyAllData or ModifyMetadata permissions') });
  await assert.rejects(loadWorkbenchEditor(session, SECTION), (e) => {
    assert.ok(e instanceof SfError);
    assert.equal(e.status, 500);
    assert.equal(e.code, 'INSUFFICIENT_ACCESS');
    assert.equal(e.message, WORKBENCH_MESSAGES.noPermission);
    return true;
  });

  forgetMetadataRefusals(); // a refusal is kept a while (issue #86)
  org({ soap: () => soapFault(500, 'UNKNOWN_EXCEPTION', 'An unexpected error occurred.') });
  await assert.rejects(loadWorkbenchEditor(session, SECTION), (e) => e instanceof SfError && e.status === 500 && e.message === 'An unexpected error occurred.');
});

test('an expired session during the layout read (HTTP 500 fault) is a 401 that says so, on load and on save; a lost reply is passed on as the same error', async () => {
  org({ soap: () => soapFault(500, 'INVALID_SESSION_ID', 'INVALID_SESSION_ID: Invalid Session ID found in SessionHeader: Illegal Session') });
  const ended = (e) => e.status === 401 && e.code === 'INVALID_SESSION_ID' && /^Session expired .* Sign in to Salesforce again/.test(e.message);
  await assert.rejects(loadWorkbenchEditor(session, SECTION), ended);
  await assert.rejects(saveWorkbenchEdit(session, FIELD, 'fr', 'Couleur'), ended);

  const lost = new TypeError('Failed to fetch');
  org({
    soap: () => {
      throw lost;
    },
  });
  await assert.rejects(loadWorkbenchEditor(session, SECTION), (e) => e === lost);
});

test('a save that went through still answers when the editor cannot be read back', async () => {
  let saved = false;
  org({
    translation: restError(400, 'INVALID_TYPE', 'gone'),
    soap: (body) => {
      if (/upsertMetadata/.test(body)) return (saved = true), { ok: true, status: 200, text: async () => '<upsertMetadataResponse><result><success>true</success><created>false</created></result></upsertMetadataResponse>' };
      return soapOk('<records><fullName>Demo_Gadget__c-fr</fullName><fields><label>Couleur</label><name>Demo_Color__c</name></fields></records>');
    },
  });
  const res = await saveWorkbenchEdit(session, FIELD, 'fr', 'Couleur');
  assert.equal(saved, true);
  assert.equal(res.saved, 'Couleur');
  assert.equal(res.editor, null);
});
