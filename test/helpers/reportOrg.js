// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// A made-up org for the report page: custom labels and the fields of one custom object, French and German active.
// It answers the calls the report, a row's Save and the CSV import send, and keeps what they write.

import { openExtensionPage } from './extensionPage.js';

const LABELS = { Demo_Bye: ['101000000000001AAA', 'Bye'], Demo_Hello: ['101000000000002AAA', 'Hello'], Demo_Thanks: ['101000000000003AAA', 'Thanks'] };
const FIELDS = { Demo_Color__c: 'Coat Color', Demo_Size__c: 'Size' };
const OBJECT = 'Demo_Gadget__c';

const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const xml = (body) => ({ ok: true, status: 200, text: async () => body });
const refusal = (status, message, code) => ({ ok: false, status, text: async () => JSON.stringify([{ message, errorCode: code }]) });
const fault = (message, code) => ({ ok: false, status: 500, text: async () => `<faultcode>sf:${code}</faultcode><faultstring>${message}</faultstring>` });

/**
 * labels: { 'Demo_Bye|fr': 'Au revoir' }, fields: { 'Demo_Size__c|fr': 'Taille' }: the translations the org has.
 * Returns { fetch, labels, fields, writes, fail, hold, forgets }. fail: [[pattern, status, message, code]], tried on each call as
 * "<method> <address> <body>"; a call that matches is refused. hold: { test: pattern, until: promise }: a read whose address matches waits for it.
 * forgets: true: a write is accepted and the next read does not show it.
 */
export function reportOrg({ languages = ['fr', 'de'], labels = {}, fields = {}, access = {} } = {}) {
  const org = { labels, fields, writes: [], fail: [], forgets: false, languages };
  const nameOf = (id) => Object.keys(LABELS).find((n) => LABELS[n][0] === id);
  // A translation's Id holds its label and language: 01j, the label's number, the language's.
  const codes = ['fr', 'de'];
  const idOf = (name, lang) => `01j00000000${LABELS[name][0].slice(14, 15)}00${codes.indexOf(lang)}AAA`;
  const translations = () => Object.entries(org.labels).map(([k, Value]) => {
    const [name, Language] = k.split('|');
    return { Id: idOf(name, Language), ExternalStringId: LABELS[name][0], Language, Value };
  });
  const labelRow = (n) => ({ Id: LABELS[n][0], Name: n, NamespacePrefix: null, Value: LABELS[n][1], Language: 'en_US' });
  const rowsOf = (q) => {
    if (/FROM Organization/.test(q)) return [{ Id: '00D000000000001AAA', LanguageLocaleKey: 'en_US' }];
    if (/FROM Translation$/.test(q)) return org.languages.map((Language) => ({ Language, IsActive: true, CanManage: true, ...access.languages?.[Language] }));
    if (/FROM UserPermissionAccess/.test(q)) return [{ PermissionsViewSetup: true, PermissionsCustomizeApplication: true, PermissionsManageTranslation: true, PermissionsModifyAllData: true, ...access.user }];
    // One French user, who can see the Gadget object and its Coat Color, not its Size.
    if (/FROM User WHERE/.test(q)) return [{ Id: '005000000000001AAA', LanguageLocaleKey: 'fr', ProfileId: '00e000000000001AAA' }];
    if (/FROM PermissionSetAssignment/.test(q)) return [{ AssigneeId: '005000000000001AAA', PermissionSetId: '0PS000000000001AAA' }];
    if (/FROM ObjectPermissions/.test(q)) return [{ ParentId: '0PS000000000001AAA', SobjectType: OBJECT, PermissionsRead: true, PermissionsCreate: true, PermissionsEdit: true }];
    if (/FROM FieldPermissions/.test(q)) return [{ ParentId: '0PS000000000001AAA', Field: `${OBJECT}.Demo_Color__c` }];
    if (/FROM EntityParticle/.test(q)) return Object.keys(FIELDS).map((QualifiedApiName) => ({ EntityDefinition: { QualifiedApiName: OBJECT }, QualifiedApiName }));
    if (/FROM ExternalString$/.test(q)) return Object.keys(LABELS).map(labelRow);
    const one = /FROM ExternalString WHERE Id = '(\w+)'/.exec(q)?.[1];
    if (one) return [labelRow(nameOf(one))];
    const its = /FROM ExternalStringLocalization WHERE ExternalStringId = '(\w+)'/.exec(q)?.[1];
    if (/FROM ExternalStringLocalization/.test(q)) return translations().filter((t) => !its || t.ExternalStringId === its);
    return [];
  };
  const record = (fullName) => {
    const [object, lang] = fullName.split('-');
    if (object !== OBJECT) return '';
    const label = (f) => (org.fields[`${f}|${lang}`] ? `<label>${org.fields[`${f}|${lang}`]}</label>` : `<label><!-- ${FIELDS[f]} --></label>`);
    return `<records xsi:type="CustomObjectTranslation"><fullName>${fullName}</fullName>${Object.keys(FIELDS).map((f) => `<fields>${label(f)}<name>${f}</name></fields>`).join('')}</records>`;
  };
  const soap = (body) => {
    if (/<s:describeMetadata>/.test(body)) return xml('<result><metadataObjects><xmlName>CustomLabels</xmlName></metadataObjects></result>');
    if (/<s:upsertMetadata>/.test(body)) {
      const results = [...body.matchAll(/<s:metadata [^>]*><s:fullName>([^<]+)<\/s:fullName>(.*?)<\/s:metadata>/gs)].map(([, fullName, entries]) => {
        const lang = fullName.split('-')[1];
        for (const [, entry] of entries.matchAll(/<s:fields>(.*?)<\/s:fields>/gs)) {
          const field = /<s:name>([^<]+)</.exec(entry)[1];
          const text = /<s:label>([^<]*)</.exec(entry)[1];
          if (!org.forgets) org.fields[`${field}|${lang}`] = text;
          org.writes.push(`${field} ${lang}: ${text}`);
        }
        return `<result><created>false</created><fullName>${fullName}</fullName><success>true</success></result>`;
      });
      return xml(results.join(''));
    }
    const names = [...body.matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
    return xml(`<result>${names.map(record).join('')}</result>`);
  };
  org.fetch = async (address, init = {}) => {
    const url = decodeURIComponent(String(address));
    const method = init.method || 'GET';
    init.signal?.throwIfAborted();
    if (org.hold?.test.test(url)) await Promise.race([org.hold.until, new Promise((_, no) => init.signal?.addEventListener('abort', () => no(init.signal.reason)))]);
    const isSoap = /\/services\/Soap\//.test(url);
    const refused = org.fail.find(([re]) => re.test(`${method} ${url} ${init.body || ''}`));
    if (refused) return isSoap ? fault(refused[2], refused[3]) : refusal(...refused.slice(1));
    if (isSoap) return soap(init.body);
    if (method !== 'GET') {
      const body = init.body ? JSON.parse(init.body) : {};
      const known = translations().find((t) => url.endsWith(`/${t.Id}`));
      const name = nameOf(known?.ExternalStringId || body.ExternalStringId);
      const lang = known?.Language || body.Language;
      if (!org.forgets) org.labels[`${name}|${lang}`] = body.Value;
      org.writes.push(`${name} ${lang}: ${body.Value}`);
      return known ? { ok: true, status: 204, text: async () => '' } : json({ id: idOf(name, lang), success: true });
    }
    if (/\/sobjects$/.test(url)) return json({ sobjects: [{ name: OBJECT, label: 'Gadget', custom: true }] });
    if (/userinfo/.test(url)) return json({ language: 'en_US' });
    return json({ records: rowsOf(url), done: true });
  };
  return org;
}

let hosts = 0;
/**
 * Opens the report page on a reportOrg and waits for its languages. `run`: the languages to tick, then the report runs.
 * Returns the page (extensionPage.js) with its `org` and the steps the tests share.
 */
export async function openReport(org, { run = null, ...options } = {}) {
  const host = `report${++hosts}.my.salesforce.com`; // its own: what was read is kept by host
  const page = await openExtensionPage('report.html', { search: `?org=${encodeURIComponent(`https://${host}`)}`, cookies: { [host]: 'sid' }, fetch: org.fetch, ...options });
  const { $ } = page;
  Object.assign(page, {
    org,
    host,
    /** Ticks these languages and runs the report, to its end. */
    async run(codes) {
      for (const box of $('pick-list').querySelectorAll('input')) if (box.checked !== codes.includes(box.value)) box.click();
      $('run').click();
      await page.idle();
    },
    /** Waits until no read or save is going on. */
    idle: () => page.until(() => $('cancel').hidden && !$('pick').disabled && !$('run').disabled, 'the page to finish'),
    notices: (level = '') => page.texts(`#notices .notice${level && `.${level}`}`),
    /** The row of one API name (and language), and all rows as "language name". */
    row: (name, language = 'French') => [...$('rows').children].find((tr) => tr.children[0].textContent === language && tr.children[3].textContent === name),
    rows: () => [...$('rows').children].map((tr) => `${tr.children[0].textContent} ${tr.children[3].textContent}`),
    /** Types in a row's box and clicks its Save. */
    save(name, text, language) {
      const tr = page.row(name, language);
      page.set(tr.querySelector('textarea'), text);
      page.button('Save', tr).click();
    },
    message: (name, language) => page.row(name, language).querySelector('.row-msg'),
    logged: () => page.sentOf('sftl:log').map((m) => `${m.level} ${m.message}`),
    /** Picks a CSV file for Import CSV. */
    async importCsv(text, name = 'filled-in.csv') {
      const file = { name, arrayBuffer: async () => (typeof text === 'string' ? new TextEncoder().encode(text) : text).buffer };
      Object.defineProperty($('csv-file'), 'files', { value: [file], configurable: true });
      const before = page.sent.length + $('notices').children.length;
      $('csv-file').dispatchEvent(new page.window.Event('change'));
      await page.until(() => page.sent.length + $('notices').children.length > before, 'the file to be read');
    },
    /** The import list: "status, language, API name, result" of each row. */
    imported: () => [...$('import-rows').children].map((tr) => [1, 2, 4, 6].map((i) => tr.children[i]?.textContent).join(', ')),
  });
  await page.until(() => !$('pick').hidden || $('notices').children.length, 'the languages');
  if (run) await page.run(run);
  return page;
}
