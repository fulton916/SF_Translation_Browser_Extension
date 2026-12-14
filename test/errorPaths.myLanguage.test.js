// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The panel language switch when the session expires during the save (issue #80).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchMyLanguage } from '../src/myLanguage.js';

const NAME = 'me@example.com';
const ME = '005000000000001AAA';
let n = 0;

/** A fake org whose user is on `language`; the PATCH answers `patch` (a status). A fake chrome.storage.local over `mem`. */
function fake({ language = 'en_US', patch = 204, mem = {} } = {}) {
  const f = { session: { host: `lang401-${++n}.my.salesforce.com`, sid: 's' }, mem, patches: 0 };
  f.key = `languageBefore:${f.session.host}|${ME}`;
  f.store = {
    get: async (k) => (k in f.mem ? { [k]: f.mem[k] } : {}),
    set: async (o) => void Object.assign(f.mem, o),
    remove: async (k) => void delete f.mem[k],
  };
  globalThis.fetch = async (u, init = {}) => {
    const reply = (status, body) => ({ ok: status < 300, status, text: async () => (body == null ? '' : JSON.stringify(body)), json: async () => body });
    if (init.method === 'PATCH') return f.patches++, reply(patch, patch === 204 ? null : [{ errorCode: 'INVALID_SESSION_ID', message: 'Session expired or invalid' }]);
    if (/userinfo$/.test(u)) return reply(200, { user_id: ME });
    if (/describe$/.test(u)) return reply(200, { fields: [{ name: 'LanguageLocaleKey', updateable: true, picklistValues: ['en_US', 'fr', 'de'].map((value) => ({ value, active: true })) }] });
    return reply(200, { Username: NAME, LanguageLocaleKey: language });
  };
  return f;
}

test('a 401 on the first switch: the session error is passed on as it is, and nothing is left to switch back to', async () => {
  const f = fake({ patch: 401 });
  await assert.rejects(switchMyLanguage(f.session, f.store, 'fr', NAME), (e) => {
    assert.equal(e.status, 401);
    assert.match(e.message, /^Session expired or API access is off/, 'not wrapped as "Salesforce did not save your language"');
    return true;
  });
  assert.equal(f.patches, 1);
  assert.deepEqual(f.mem, {}, 'the memory written before the save is removed again');
});

test('a 401 after an earlier switch keeps the language to switch back to', async () => {
  const f = fake({ language: 'fr', patch: 401 });
  f.mem[f.key] = 'en_US';
  await assert.rejects(switchMyLanguage(f.session, f.store, 'de', NAME), (e) => e.status === 401);
  assert.deepEqual(f.mem, { [f.key]: 'en_US' });
  await assert.rejects(switchMyLanguage(f.session, f.store, null, NAME), (e) => e.status === 401, 'Switch back');
  assert.deepEqual(f.mem, { [f.key]: 'en_US' });
});
