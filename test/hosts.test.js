// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Issue #77: one list of Salesforce org hosts (src/hosts.js) for the report button, the report page and the
// right-click menu, and it agrees with manifest.json.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ORG_PAGES, SITE_PAGES, orgOrigin, siteOrgHost } from '../src/hosts.js';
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
  for (const script of manifest.content_scripts) assert.deepEqual([...script.matches].sort(), [...ORG_PAGES].sort());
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

// Issue #84: Experience Cloud site pages (*.my.site.com), an optional host.
const SITES = [
  ['https://acme.my.site.com/SelfService/s/', 'acme.my.salesforce.com'],
  ['https://acme--uat.sandbox.my.site.com/', 'acme--uat.sandbox.my.salesforce.com'],
  ['https://acme-dev-ed.develop.my.site.com/shop', 'acme-dev-ed.develop.my.salesforce.com'],
  ['https://site-ability-1234.scratch.my.site.com/s/login/?language=fr', 'site-ability-1234.scratch.my.salesforce.com'],
];

test('site hosts: a site page belongs to the org with the same My Domain name', () => {
  for (const [url, org] of SITES) {
    assert.equal(siteOrgHost(new URL(url).hostname), org, url);
    assert.equal(orgOrigin(url), `https://${org}`, url);
    assert.equal(reportPath(url), `src/report.html?org=${encodeURIComponent(`https://${org}`)}`, url);
  }
});

test('site hosts: other hosts are no site', () => {
  for (const host of ['my.site.com', 'site.com', 'acme.site.com', 'acme.my.site.com.example.com', 'acme.my.salesforce.com', 'acme.my.salesforce-sites.com', 'help.acme.com']) assert.equal(siteOrgHost(host), null, host);
  assert.equal(orgOrigin('http://acme.my.site.com/'), null);
});

test('site hosts: an optional permission only, so current users are not asked again', () => {
  assert.deepEqual(manifest.optional_host_permissions, SITE_PAGES);
  // The hosts of v0.3.99: a host added to either list turns the extension off until the user accepts it.
  assert.deepEqual(manifest.host_permissions, ['https://*.force.com/*', 'https://*.salesforce.com/*', 'https://*.salesforce-setup.com/*']);
  for (const m of manifest.content_scripts.flatMap((s) => s.matches)) assert.ok(!m.includes('site.com'), m);
});
