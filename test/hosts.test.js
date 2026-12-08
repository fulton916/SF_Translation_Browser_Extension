// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Issue #77: one list of Salesforce org hosts (src/hosts.js) for the report button, the report page and the
// right-click menu, and it agrees with manifest.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ORG_PAGES, orgOrigin } from '../src/hosts.js';
import { reportPath } from '../src/report.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

const ORG_URLS = [
  'https://acme.my.salesforce.com/001/o',
  'https://acme.lightning.force.com/lightning/r/Account/001/view',
  'https://acme.my.salesforce-setup.com/lightning/setup/SetupOneHome/home',
  // sandbox
  'https://acme--uat.sandbox.my.salesforce.com/setup/forcecomHomepage.apexp',
  'https://acme--uat.sandbox.lightning.force.com/lightning/page/home',
  'https://acme--uat.sandbox.my.salesforce-setup.com/lightning/setup/Home',
  // scratch
  'https://site-ability-1234-dev-ed.scratch.my.salesforce.com/',
  'https://site-ability-1234-dev-ed.scratch.lightning.force.com/lightning/page/home',
  // Developer Edition
  'https://acme-dev-ed.develop.my.salesforce.com/',
  'https://acme-dev-ed.develop.lightning.force.com/lightning/page/home',
  'https://acme-dev-ed.develop.my.salesforce-setup.com/lightning/setup/Home',
  // Visualforce
  'https://acme--c.vf.force.com/apex/MyPage',
  'https://acme--uat--c.sandbox.vf.force.com/apex/MyPage',
];

const NOT_ORG_URLS = [
  'https://help.salesforce.com/s/articleView?id=sf.workbench.htm',
  'https://trailhead.salesforce.com/',
  'https://developer.salesforce.com/docs',
  'https://www.salesforce.com/',
  'https://appexchange.salesforce.com/',
  'https://salesforce-setup.com/',
  'https://force.com/',
  'https://example.com/acme.my.salesforce.com',
  'https://acme.my.salesforce.com.example.com/',
  'http://acme.my.salesforce.com/',
  'not a url',
  '',
  undefined,
];

test('org hosts: org pages in every form are accepted', () => {
  for (const url of ORG_URLS) {
    const origin = new URL(url).origin;
    assert.equal(orgOrigin(url), origin, url);
    assert.equal(reportPath(url), `src/report.html?org=${encodeURIComponent(origin)}`, url);
  }
});

test('org hosts: Salesforce sites that are not orgs, and other pages, are refused', () => {
  for (const url of NOT_ORG_URLS) {
    assert.equal(orgOrigin(url), null, url);
    assert.equal(reportPath(url), null, url);
  }
});

test('org hosts: manifest content_scripts match the shared list', () => {
  const matches = manifest.content_scripts.flatMap((c) => c.matches);
  assert.deepEqual([...new Set(matches)].sort(), [...ORG_PAGES].sort());
});

test('org hosts: manifest host_permissions cover every org page pattern', () => {
  // A permission pattern https://*.<domain>/* covers https://*.<sub>.<domain>/* and https://*.<domain>/*.
  const covers = (perm, page) => {
    const p = /^https:\/\/\*(\.[^/]+)\/\*$/.exec(perm);
    const q = /^https:\/\/\*(\.[^/]+)\/\*$/.exec(page);
    return Boolean(p && q && q[1].endsWith(p[1]));
  };
  for (const page of ORG_PAGES) assert.ok(manifest.host_permissions.some((perm) => covers(perm, page)), page);
});
