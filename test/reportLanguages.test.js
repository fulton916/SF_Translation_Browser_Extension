// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The report reads only the chosen languages, and only the org's own custom label translations (issue #119).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMissingTranslations } from '../src/reportApi.js';
import { notCheckedParts } from '../src/reportCompare.js';

let n = 0;
/** A fake org in en_US with French, German and Spanish active, one custom label, one custom object and a web tab. */
async function run(options) {
  const queries = [];
  const files = [];
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      files.push(...[...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]));
      return { ok: true, text: async () => '<result></result>' };
    }
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [{ name: 'Demo_Gadget__c', label: 'Gadget', custom: true }] }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    queries.push(url.split('?q=')[1]);
    let records = [];
    if (/FROM Organization/.test(url)) records = [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }];
    else if (/FROM Translation$/.test(url)) records = ['fr', 'de', 'es'].map((Language) => ({ Language, IsActive: true }));
    else if (/FROM ExternalString$/.test(url)) records = [{ Id: '101000000000001AAA', Name: 'Demo_Bye', NamespacePrefix: null, Value: 'Bye', Language: 'en_US' }];
    else if (/FROM TabDefinition/.test(url)) records = [{ Name: 'Demo_Help', Label: 'Help Desk', IsCustom: true, SobjectName: '000000000000000' }];
    else if (/FROM CustomTab /.test(url)) records = [{ DeveloperName: 'Demo_Help', NamespacePrefix: null }];
    return { ok: true, json: async () => ({ records, done: true }) };
  };
  const out = await loadMissingTranslations({ host: `languages${++n}.my.salesforce.com`, sid: 's' }, options);
  return { out, files, labels: queries.find((q) => /FROM ExternalStringLocalization/.test(q)) };
}
const languagesOf = (files) => [...new Set(files.map((f) => f.split('-').pop()))].sort();

test('only the chosen languages are read and reported', async () => {
  const { out, files, labels } = await run({ only: ['fr', 'es'] });
  assert.deepEqual(out.languages.map((l) => l.code).sort(), ['es', 'fr']);
  assert.deepEqual([...new Set(out.items.map((i) => i.language))].sort(), ['es', 'fr']);
  assert.deepEqual(languagesOf(files), ['en_US', 'es', 'fr']);
  assert.match(labels, /Language IN \('(fr','es|es','fr)'\)$/);
});

test('a chosen language that is no longer active is named when others are still read', async () => {
  const { out } = await run({ only: ['fr', 'it'] });
  assert.deepEqual(out.languages.map((l) => l.code), ['fr']);
  assert.deepEqual(notCheckedParts(out.warnings), [], 'French is still compared with its earlier run');
  assert.deepEqual(out.warnings, ['Languages no longer active, left out: it.']);
});

test('no choice checks every active language', async () => {
  const { out, files } = await run();
  assert.deepEqual(out.languages.map((l) => l.code).sort(), ['de', 'es', 'fr']);
  assert.deepEqual(languagesOf(files), ['de', 'en_US', 'es', 'fr']);
});

test('a chosen language that is no longer active is left out; with none left nothing more is read', async () => {
  const { out, files, labels } = await run({ only: ['it'] });
  assert.deepEqual([out.languages, out.items, files, labels], [[], [], [], undefined]);
  assert.deepEqual(out.warnings, ['Languages no longer active, left out: it.']);
  assert.deepEqual(out.active.map((l) => l.code).sort(), ['de', 'es', 'fr'], 'the page lists the languages active now');
});

test("custom label translations: the org's own labels only, not a package's", async () => {
  const { labels } = await run({ only: ['fr'] });
  assert.match(labels, /WHERE ExternalString\.NamespacePrefix = null AND Language IN \('fr'\)$/);
});
