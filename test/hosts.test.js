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

// Issue #1: Gov Cloud Plus - Defense (.mil) and Salesforce on Alibaba Cloud (China, .cn) org pages.
import { OPTIONAL_ORG_PAGES, OPTIONAL_ORIGINS, ALL_ORG_PAGES, cloudOf, isMyDomainHost, isSetupHost, myDomainGuess } from '../src/hosts.js';

const GOV_CN_URLS = [
  'https://acme.my.salesforce.mil/001/o',
  'https://acme.lightning.force.mil/lightning/r/Account/001/view',
  'https://acme.lightning.crmforce.mil/lightning/page/home',
  'https://acme.my.salesforce-setup.mil/lightning/setup/SetupOneHome/home',
  'https://acme--uat.sandbox.lightning.force.mil/lightning/page/home',
  'https://acme--c.vf.force.mil/apex/MyPage',
  'https://acme.my.sfcrmproducts.cn/001/o',
  'https://acme.lightning.sfcrmapps.cn/lightning/r/Account/001/view',
  'https://acme.setup.sfcrmproducts.cn/lightning/setup/SetupOneHome/home',
  'https://acme--uat.sandbox.my.sfcrmproducts.cn/',
];

test('org hosts: Gov Cloud and China org pages are accepted', () => {
  for (const url of GOV_CN_URLS) {
    const origin = new URL(url).origin;
    assert.equal(orgOrigin(url), origin, url);
    assert.equal(reportPath(url), `src/report.html?org=${encodeURIComponent(origin)}`, url);
  }
  assert.equal(cloudOf('acme.lightning.force.mil').id, 'gov');
  assert.equal(cloudOf('acme.setup.sfcrmproducts.cn').id, 'china');
  assert.equal(cloudOf('acme.lightning.force.com').id, 'commercial');
});

test('org hosts: .mil and .cn hosts that are not org pages are refused', () => {
  for (const url of [
    'https://login.sfcrmproducts.cn/',
    'https://sfcrmproducts.cn/',
    'https://www.salesforce.mil/',
    'https://example.mil/',
    'https://force.mil/',
    'https://acme.my.salesforce.mil.example.com/',
    'http://acme.my.salesforce.mil/',
  ]) {
    assert.equal(orgOrigin(url), null, url);
  }
});

test('org hosts: My Domain, Setup and the My Domain host of a Lightning or Setup page, in every cloud', () => {
  for (const h of ['demo.my.salesforce.com', 'demo--uat.sandbox.my.salesforce.com', 'demo.my.salesforce.mil', 'demo.my.sfcrmproducts.cn']) assert.ok(isMyDomainHost(h), h);
  for (const h of ['demo.lightning.force.com', 'demo.my.salesforce-setup.com', 'demo.lightning.force.mil', 'demo.setup.sfcrmproducts.cn', 'help.salesforce.com']) assert.ok(!isMyDomainHost(h), h);
  for (const h of ['demo.my.salesforce-setup.com', 'demo.my.salesforce-setup.mil', 'demo.setup.sfcrmproducts.cn']) assert.ok(isSetupHost(h), h);
  for (const h of ['demo.my.salesforce.com', 'demo.lightning.sfcrmapps.cn', 'demo.my.sfcrmproducts.cn']) assert.ok(!isSetupHost(h), h);
  const pairs = [
    ['demo.lightning.force.com', 'demo.my.salesforce.com'],
    ['demo--uat.sandbox.my.salesforce-setup.com', 'demo--uat.sandbox.my.salesforce.com'],
    ['demo.lightning.force.mil', 'demo.my.salesforce.mil'],
    ['demo.lightning.crmforce.mil', 'demo.my.salesforce.mil'],
    ['demo.my.salesforce-setup.mil', 'demo.my.salesforce.mil'],
    ['demo.lightning.sfcrmapps.cn', 'demo.my.sfcrmproducts.cn'],
    ['demo--uat.sandbox.setup.sfcrmproducts.cn', 'demo--uat.sandbox.my.sfcrmproducts.cn'],
    ['demo.my.setup.sfcrmproducts.cn', 'demo.my.sfcrmproducts.cn'],
    ['demo--c.vf.force.com', 'demo--c.vf.force.com'],
  ];
  for (const [page, api] of pairs) assert.equal(myDomainGuess(page), api, page);
});

test('org hosts: Gov Cloud and China hosts are optional permissions only, so current users are not asked again', () => {
  assert.deepEqual([...manifest.optional_host_permissions].sort(), [...OPTIONAL_ORIGINS].sort());
  const covers = (perm, page) => {
    const p = /^https:\/\/\*(\.[^/]+)\/\*$/.exec(perm);
    const q = /^https:\/\/\*(\.[^/]+)\/\*$/.exec(page);
    return Boolean(p && q && q[1].endsWith(p[1]));
  };
  for (const page of OPTIONAL_ORG_PAGES) assert.ok(OPTIONAL_ORIGINS.some((perm) => covers(perm, page)), page);
  for (const domain of ['.salesforce.mil', '.sfcrmproducts.cn']) assert.ok(OPTIONAL_ORIGINS.includes(`https://*${domain}/*`), `sid cookies on ${domain}`);
  const required = [...manifest.host_permissions, ...manifest.content_scripts.flatMap((s) => s.matches)];
  for (const perm of required) assert.ok(!/\.(mil|cn)\/\*$/.test(perm), perm);
  assert.deepEqual(ALL_ORG_PAGES, [...ORG_PAGES, ...OPTIONAL_ORG_PAGES]);
});
