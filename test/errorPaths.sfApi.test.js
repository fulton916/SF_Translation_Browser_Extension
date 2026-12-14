// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// getSession: which host and sid the API calls use, for each kind of page (issue #80).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSession, SfError } from '../src/sfApi.js';

const ORG = '00D000000000001';
const OTHER_ORG = '00D000000000002';

/** A fake chrome.cookies. `cookies`: { [host]: sid } for cookies.get; `all`: the rows cookies.getAll returns. */
function browser({ cookies = {}, all = [] } = {}) {
  const calls = { get: [], getAll: [] };
  globalThis.chrome = {
    cookies: {
      get: async (q) => {
        calls.get.push(q);
        const host = new URL(q.url).hostname;
        return q.name === 'sid' && host in cookies ? { domain: host, value: cookies[host] } : null;
      },
      getAll: async (q) => (calls.getAll.push(q), all),
    },
  };
  return calls;
}

test('getSession: a My Domain page uses its own sid and looks no further', async () => {
  const calls = browser({ cookies: { 'demo.my.salesforce.com': `${ORG}!own` } });
  assert.deepEqual(await getSession('https://demo.my.salesforce.com/lightning/setup/Home'), { host: 'demo.my.salesforce.com', sid: `${ORG}!own` });
  assert.deepEqual(calls.getAll, []);
  assert.deepEqual(calls.get, [{ url: 'https://demo.my.salesforce.com', name: 'sid' }]);
});

test('getSession: a sandbox My Domain page is a My Domain page too', async () => {
  browser({ cookies: { 'demo--uat.sandbox.my.salesforce.com': `${ORG}!sb` } });
  assert.deepEqual(await getSession('https://demo--uat.sandbox.my.salesforce.com/'), { host: 'demo--uat.sandbox.my.salesforce.com', sid: `${ORG}!sb` });
});

test('getSession: a Lightning page uses the My Domain cookie of the same org, not another org\'s', async () => {
  const calls = browser({
    cookies: { 'demo.lightning.force.com': `${ORG}!lightning` },
    all: [
      { domain: '.other.my.salesforce.com', value: `${OTHER_ORG}!other` },
      { domain: 'help.salesforce.com', value: `${ORG}!help` },
      { domain: '.demo.my.salesforce.com', value: `${ORG}!api` },
    ],
  });
  assert.deepEqual(await getSession('https://demo.lightning.force.com/lightning/page/home'), { host: 'demo.my.salesforce.com', sid: `${ORG}!api` }, 'leading dot dropped');
  assert.deepEqual(calls.getAll, [{ name: 'sid', domain: 'salesforce.com', secure: true }]);
});

test('getSession: a Visualforce page finds the My Domain cookie of its org', async () => {
  browser({
    cookies: { 'demo--c.vf.force.com': `${ORG}!vf` },
    all: [{ domain: 'demo.my.salesforce.com', value: `${ORG}!api` }],
  });
  assert.deepEqual(await getSession('https://demo--c.vf.force.com/apex/Page'), { host: 'demo.my.salesforce.com', sid: `${ORG}!api` });
});

test('getSession: with no matching cookie in the list, Lightning and Setup hosts fall back to their My Domain host', async () => {
  browser({
    cookies: { 'demo.lightning.force.com': `${ORG}!l`, 'demo.my.salesforce.com': `${ORG}!guessed` },
    all: [{ domain: '.other.my.salesforce.com', value: `${OTHER_ORG}!other` }],
  });
  assert.deepEqual(await getSession('https://demo.lightning.force.com/'), { host: 'demo.my.salesforce.com', sid: `${ORG}!guessed` });

  const setup = browser({ cookies: { 'demo.my.salesforce-setup.com': `${ORG}!setup`, 'demo.my.salesforce.com': `${ORG}!guessed` } });
  assert.deepEqual(await getSession('https://demo.my.salesforce-setup.com/lightning/setup/Home'), { host: 'demo.my.salesforce.com', sid: `${ORG}!guessed` });
  assert.equal(setup.get[1].url, 'https://demo.my.salesforce.com');
});

test('getSession: a sandbox Lightning page falls back to the sandbox My Domain host', async () => {
  const calls = browser({ cookies: { 'demo--uat.sandbox.lightning.force.com': `${ORG}!l`, 'demo--uat.sandbox.my.salesforce.com': `${ORG}!sb` } });
  assert.deepEqual(await getSession('https://demo--uat.sandbox.lightning.force.com/'), { host: 'demo--uat.sandbox.my.salesforce.com', sid: `${ORG}!sb` });
  assert.equal(calls.get[1].url, 'https://demo--uat.sandbox.my.salesforce.com');
});

test('getSession: a Lightning page with no API cookie anywhere is a 401 that names the page host', async () => {
  browser({ cookies: { 'demo.lightning.force.com': `${ORG}!l` } });
  await assert.rejects(getSession('https://demo.lightning.force.com/'), (e) => {
    assert.ok(e instanceof SfError);
    assert.equal(e.status, 401);
    assert.match(e.message, /^Could not find an API session for demo\.lightning\.force\.com\. Open Setup once/);
    return true;
  });
});

test('getSession: a page with no sid cookie (a Salesforce site that is not an org) is a 401 before any cookie search', async () => {
  for (const url of ['https://help.salesforce.com/s/articleView?id=x', 'https://demo.lightning.force.com/']) {
    const calls = browser();
    await assert.rejects(getSession(url), (e) => e instanceof SfError && e.status === 401 && /^No Salesforce session found in this tab/.test(e.message));
    assert.deepEqual(calls.getAll, [], url);
  }
});
