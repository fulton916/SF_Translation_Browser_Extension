// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "Only what … users can see" when a read fails (issue #80): what failed is listed as unchecked and hides
// nothing; an expired session stops it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadLanguageAccess, itemScope } from '../src/accessScope.js';
import { ITEM_TYPE } from '../src/report.js';

const session = { host: 'scope-errors.my.salesforce.com', sid: 's' };
const USER = '005000000000001AAA';
const PROFILE = '00e000000000001AAA';
const PROFILE_SET = '0PS000000000001AAA';
const WIDGET = '01I000000000001';
const TARGETS = { objects: ['SFTL_Widget__c'], tabs: [], layouts: ['SFTL_Widget__c'], layoutContents: ['SFTL_Widget__c'] };
const DENIED = 'insufficient access rights on cross-reference id';

const reply = (records) => ({ ok: true, json: async () => ({ records, done: true }) });
const restFail = (status) => ({ ok: false, status, text: async () => JSON.stringify([{ message: DENIED, errorCode: 'X' }]) });
const soap = (body) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>` });
const soapFail = (status) => ({ ok: false, status, text: async () => '<faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>INSUFFICIENT_ACCESS: no</faultstring>' });

// The org's own Widget Layout, and a managed package's layout that readMetadata returns empty.
const LAYOUTS = {
  'SFTL_Widget__c-Widget Layout': '<records><fullName>SFTL_Widget__c-Widget Layout</fullName><customButtons>SFTL_Open_Docs</customButtons></records>',
  'SFTL_Widget__c-pkg__Widget Layout': '',
};
const QUERIES = [
  [/FROM User /, [{ Id: USER, LanguageLocaleKey: 'fr', ProfileId: PROFILE }]],
  [/FROM PermissionSetAssignment/, [{ AssigneeId: USER, PermissionSetId: PROFILE_SET, PermissionSetGroupId: null }]],
  [/GROUP BY SobjectType/, [{ SobjectType: 'SFTL_Widget__c' }]],
  [/FROM ObjectPermissions/, [{ ParentId: PROFILE_SET, SobjectType: 'SFTL_Widget__c', PermissionsRead: true }]],
  [/FROM FieldPermissions/, []],
  [/FROM EntityParticle/, []],
  [/FROM EntityDefinition/, [{ DurableId: WIDGET, QualifiedApiName: 'SFTL_Widget__c' }]],
  [/FROM ProfileLayout/, [
    { ProfileId: PROFILE, Layout: { Name: 'Widget Layout', NamespacePrefix: null }, TableEnumOrId: WIDGET },
    { ProfileId: PROFILE, Layout: { Name: 'Widget Layout', NamespacePrefix: 'pkg' }, TableEnumOrId: WIDGET },
  ]],
  [/FROM WebLink/, [{ Name: 'SFTL_Bulk_Tag', PageOrSobjectType: 'SFTL_Widget__c' }]],
  [/FROM FlexiPage/, [{ DeveloperName: 'SFTL_Widget_Page', EntityDefinitionId: WIDGET }]],
];

/** A fake org with one French user. `failQuery` / `failSoap`: a URL / metadata type pattern that gets `failure`. */
function org({ failQuery = null, failSoap = null, failure = null } = {}) {
  const calls = [];
  globalThis.fetch = async (u, opts = {}) => {
    // The org's own namespace (issue #116): none.
    if (/NamespacePrefix FROM Organization$/.test(decodeURIComponent(u))) return { ok: true, json: async () => ({ done: true, records: [{ NamespacePrefix: null }] }) };
    if (opts.method === 'POST') {
      const type = /<s:type>(\w+)<\/s:type>/.exec(opts.body)[1];
      const list = /listMetadata/.test(opts.body);
      calls.push(`${list ? 'list' : 'read'} ${type}`);
      if (failSoap?.test(type)) return failure || soapFail(500);
      if (list) return soap(Object.keys(LAYOUTS).map((n) => `<result><fullName>${n}</fullName><id>00h</id></result>`).join(''));
      const names = [...opts.body.matchAll(/<s:fullNames>([^<]+)<\/s:fullNames>/g)].map((m) => m[1]);
      if (type === 'FlexiPage') return soap('<records><fullName>SFTL_Widget_Page</fullName><valueList><valueListItems><value>SFTL_Widget__c.SFTL_Flag</value></valueListItems></valueList></records>');
      return soap(names.map((n) => LAYOUTS[n] ?? '').join(''));
    }
    const q = decodeURIComponent(u);
    calls.push(q);
    if (failQuery?.test(q)) return failure || restFail(403);
    const rows = QUERIES.find(([re]) => re.test(q));
    if (!rows) throw new Error(`unexpected query ${q}`);
    return reply(rows[1]);
  };
  return calls;
}
const fr = async (options) => {
  const calls = org(options);
  const out = (await loadLanguageAccess(session, ['fr', 'de'], TARGETS)).get('fr');
  return { ...out, calls };
};
const button = (name) => ({ language: 'fr', type: ITEM_TYPE.BUTTON_LINK, object: 'SFTL_Widget__c', name: `SFTL_Widget__c.${name}` });
const action = (name) => ({ language: 'fr', type: ITEM_TYPE.QUICK_ACTION, object: 'SFTL_Widget__c', name: `SFTL_Widget__c.${name}` });

test('every read succeeds: nothing unchecked', async () => {
  const out = await fr();
  assert.deepEqual(out.unchecked, []);
  assert.deepEqual([...out.access.layouts.get('SFTL_Widget__c')].sort(), ['Widget Layout', 'pkg__Widget Layout']);
  assert.ok(out.scope.listButtons.has('SFTL_Widget__c.SFTL_Bulk_Tag'));
  assert.ok(out.scope.recordPageActions.get('SFTL_Widget__c').has('SFTL_Widget__c.SFTL_Flag'));
});

test('permission set assignments not read: every language is unchecked, no access is guessed, nothing more is read', async () => {
  const calls = org({ failQuery: /FROM PermissionSetAssignment/ });
  const out = await loadLanguageAccess(session, ['fr', 'de'], TARGETS);
  for (const c of ['fr', 'de']) {
    assert.deepEqual(out.get(c).unchecked, [`Permission set assignments: ${DENIED}`], c);
    assert.equal(out.get(c).access, null, c);
    assert.equal(out.get(c).scope, null, c);
  }
  assert.equal(out.get('fr').users, 1, 'the user count is still known');
  assert.ok(!calls.some((q) => /ObjectPermissions|EntityDefinition|ProfileLayout|WebLink|FlexiPage|^(list|read) /.test(q)));
});

test('objects of the layouts not read: layout assignments unchecked, and no layout or button read follows', async () => {
  const out = await fr({ failQuery: /FROM EntityDefinition/ });
  assert.deepEqual(out.unchecked, [`Page layout assignments: ${DENIED}`]);
  assert.equal(out.access.layouts, null);
  assert.equal(out.scope.layoutContents, null);
  assert.ok(!out.calls.some((q) => /ProfileLayout|WebLink|FlexiPage|^(list|read) /.test(q)));
  assert.equal(itemScope(button('SFTL_Other'), out.access, out.scope).keep, true);
});

test('a managed layout that comes back empty: its contents stay unknown, so a button not on the org\'s own layout is kept', async () => {
  const out = await fr();
  assert.deepEqual([...out.scope.layoutContents.keys()], ['SFTL_Widget__c.Widget Layout']);
  assert.deepEqual(out.unchecked, [], 'an empty managed layout is not an error');
  const s = itemScope(button('SFTL_Pkg_Docs'), out.access, out.scope);
  assert.equal(s.keep, true);
  assert.match(s.why, /contents could not be read/);
});

test('button types not read: unchecked; layout contents and record pages are still read', async () => {
  const out = await fr({ failQuery: /FROM WebLink/ });
  assert.deepEqual(out.unchecked, [`Button types: ${DENIED}`]);
  assert.equal(out.scope.listButtons, null);
  assert.ok(out.scope.layoutContents.has('SFTL_Widget__c.Widget Layout'));
  assert.ok(out.scope.recordPageActions.has('SFTL_Widget__c'));
  assert.match(itemScope(button('SFTL_Other'), out.access, out.scope).why, /Button types/);
});

test('Lightning record pages not read (the query or their metadata): unchecked, and quick actions are kept', async () => {
  const query = await fr({ failQuery: /FROM FlexiPage/ });
  const metadata = await fr({ failSoap: /^FlexiPage$/ });
  for (const [what, out, message] of [['query', query, DENIED], ['metadata', metadata, 'your Salesforce user has no access to it']]) {
    assert.deepEqual(out.unchecked, [`Lightning record pages: ${message}`], what);
    assert.equal(out.scope.recordPageActions, null, what);
    assert.ok(out.scope.listButtons, what);
    const s = itemScope(action('SFTL_Archive'), out.access, out.scope);
    assert.equal(s.keep, true, what);
    assert.match(s.why, /record pages could not be read/, what);
  }
});

test('an expired session (401) in any of these reads is thrown, not listed as unchecked', async () => {
  for (const failQuery of [/FROM PermissionSetAssignment/, /FROM EntityDefinition/, /FROM WebLink/, /FROM FlexiPage/]) {
    org({ failQuery, failure: restFail(401) });
    await assert.rejects(loadLanguageAccess(session, ['fr'], TARGETS), (e) => e.status === 401, String(failQuery));
  }
  for (const failSoap of [/^Layout$/, /^FlexiPage$/]) {
    org({ failSoap, failure: soapFail(401) });
    await assert.rejects(loadLanguageAccess(session, ['fr'], TARGETS), (e) => e.status === 401, String(failSoap));
  }
});
