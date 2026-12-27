// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// getSession: which host and sid the API calls use, for each kind of page (issue #80).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSession, sfFetch, SfError } from '../src/sfApi.js';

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

// Issue #84: an Experience Cloud site page uses the admin's session from the org's My Domain host.
const SITE = 'https://demo--uat.sandbox.my.site.com/help/s/';
const SITE_ORG = 'demo--uat.sandbox.my.salesforce.com';
const VISITOR = 'demo--uat.sandbox.my.site.com';

test('getSession: a site page uses the admin\'s session of its org, with or without a site login', async () => {
  const calls = browser({ cookies: { [SITE_ORG]: `${ORG}!admin` } });
  assert.deepEqual(await getSession(SITE), { host: SITE_ORG, sid: `${ORG}!admin`, site: true });
  assert.deepEqual(calls.getAll, [], 'no other org\'s cookies are read');
  browser({ cookies: { [SITE_ORG]: `${ORG}!admin`, [VISITOR]: `${ORG}!visitor` } });
  assert.equal((await getSession(SITE)).sid, `${ORG}!admin`, 'never the site user\'s');
});

test('getSession: a site page without the admin signed in says to sign in to the org', async () => {
  for (const cookies of [{}, { [VISITOR]: `${ORG}!visitor` }, { 'demo.my.salesforce.com': `${ORG}!production` }]) {
    browser({ cookies });
    await assert.rejects(getSession(SITE), { status: 401, message: `Sign in to the org in this Chrome first: open https://${SITE_ORG}, sign in, then try again here.` });
  }
});

test('getSession: on a site page, a cookie of a parent domain or of another org is not used', async () => {
  browser();
  chrome.cookies.get = async () => ({ domain: '.salesforce.com', value: `${ORG}!wide` });
  await assert.rejects(getSession(SITE), { status: 401, message: /^Sign in to the org/ });
  browser({ cookies: { [SITE_ORG]: `${ORG}!admin`, [VISITOR]: `${OTHER_ORG}!visitor` } });
  await assert.rejects(getSession(SITE), { status: 401, message: /^This site belongs to another org/ });
});

test('sfFetch: an ended session says to sign in to the org on a site page, and to reload on an org page', async () => {
  const real = globalThis.fetch;
  try {
    for (const [status, body] of [[401, '[{"message":"Session expired or invalid","errorCode":"INVALID_SESSION_ID"}]'], [403, 'Bad_OAuth_Token']]) {
      globalThis.fetch = async () => ({ ok: false, status, text: async () => body });
      await assert.rejects(sfFetch({ host: SITE_ORG, sid: 'x', site: true }, '/x'), { message: new RegExp(`^Sign in to the org in this Chrome first: open https://${SITE_ORG}`) });
      await assert.rejects(sfFetch({ host: SITE_ORG, sid: 'x' }, '/x'), { message: /Sign in to Salesforce again and retry/ });
    }
  } finally {
    globalThis.fetch = real;
  }
});
