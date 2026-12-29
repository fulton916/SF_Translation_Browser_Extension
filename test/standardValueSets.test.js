// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Report rows for standard picklist values (issue #6): StandardValueSetTranslation "<set>-<language>".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, STANDARD_VALUE_SETS, metadataRecords, parseValueSetTranslation, standardValueSetField, standardValueSetItems, standardValueSetUses, summarize } from '../src/report.js';
import { saveTarget, savedNote } from '../src/reportSave.js';
import { workbenchEntry } from '../src/sfApi.js';

// A readMetadata answer shaped like the dev org's (Dec 2026): Lead Source in French, one value relabeled
// (API name "Purchased List", label "Bought List"), listed by its label.
const LEAD_SOURCE_FR = `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><readMetadataResponse><result>
<records xsi:type="StandardValueSetTranslation" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><fullName>LeadSource-fr</fullName>
<valueTranslation><masterLabel>Bought List</masterLabel><translation><!-- Bought List --></translation></valueTranslation>
<valueTranslation><masterLabel>Other</masterLabel><translation>Autre</translation></valueTranslation>
<valueTranslation><masterLabel>Web</masterLabel><translation>Site web</translation></valueTranslation>
<valueTranslation><masterLabel>Trade &amp; Show</masterLabel><translation>Salon &amp; expo</translation></valueTranslation>
</records></result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;

const OBJECTS = ['Account', 'Campaign', 'CampaignMember', 'Case', 'Contact', 'Lead', 'Opportunity', 'Task', 'Event', 'Product2'];

test('a standard value set names its picklist field', () => {
  assert.deepEqual(standardValueSetField('LeadSource', OBJECTS), { object: 'Lead', field: 'LeadSource' }, 'not Lead.Source');
  assert.deepEqual(standardValueSetField('LeadStatus', OBJECTS), { object: 'Lead', field: 'Status' });
  assert.deepEqual(standardValueSetField('OpportunityStage', OBJECTS), { object: 'Opportunity', field: 'StageName' });
  assert.deepEqual(standardValueSetField('CampaignMemberStatus', OBJECTS), { object: 'CampaignMember', field: 'Status' }, 'the longest object name');
  assert.deepEqual(standardValueSetField('Industry', OBJECTS), { object: 'Account', field: 'Industry' });
  assert.deepEqual(standardValueSetField('Salutation', OBJECTS), { object: 'Contact', field: 'Salutation' });
  assert.deepEqual(standardValueSetField('Product2Family', OBJECTS), { object: 'Product2', field: 'Family' });
  assert.deepEqual(standardValueSetField('TaskPriority', OBJECTS), { object: 'Task', field: 'Priority' });
  assert.deepEqual(standardValueSetField('ServTerrMemRoleType', ['ServiceTerritory', 'ServiceTerritoryMember']), { object: 'ServiceTerritoryMember', field: 'Role' }, 'not Territory Type (issue #216)');
  assert.equal(standardValueSetField('AOIMediaType', OBJECTS), null, 'a feature the org does not have');
  assert.equal(standardValueSetField('SalesTeamRole', OBJECTS), null, 'its object (OpportunityTeamMember) is not in the org');
  assert.equal(standardValueSetField('FiscalYearPeriodName', OBJECTS), null);
  assert.equal(standardValueSetField('Case', OBJECTS), null, 'an object name alone is not a set of it');
  assert.equal(STANDARD_VALUE_SETS.length, 143, '142 from the CLI list, and ForecastCategoryName (issue #8)');
  assert.equal(new Set(STANDARD_VALUE_SETS).size, 143);
});

test('the fields that use a standard value set (issue #141)', () => {
  assert.deepEqual(standardValueSetUses('LeadSource', OBJECTS), ['Lead.LeadSource', 'Account.AccountSource', 'Account.PersonLeadSource', 'Contact.LeadSource', 'Opportunity.LeadSource']);
  assert.deepEqual(standardValueSetUses('LeadSource', []).length, 5, 'not cut by the objects the running user can read');
  assert.deepEqual(standardValueSetUses('WorkOrderPriority', []), ['WorkOrder.Priority', 'WorkOrderLineItem.Priority']);
  assert.deepEqual(standardValueSetUses('Industry', OBJECTS), ['Account.Industry', 'Lead.Industry']);
  assert.deepEqual(standardValueSetUses('CaseStatus', OBJECTS), ['Case.Status'], 'one field: the one the set names');
  assert.deepEqual(standardValueSetUses('ServTerrMemRoleType', ['ServiceTerritoryMember']), ['ServiceTerritoryMember.Role']);
  assert.deepEqual(standardValueSetUses('AOIMediaType', OBJECTS), []);
});

test('standard value set rows: one per value, matched by the label Salesforce shows', () => {
  const values = parseValueSetTranslation(metadataRecords(LEAD_SOURCE_FR)['LeadSource-fr']);
  const rows = standardValueSetItems({ language: 'fr', valueSet: { name: 'LeadSource', object: 'Lead', objectLabel: 'Lead', fieldLabels: ['Lead Source', 'Origine'] }, values });
  assert.equal(rows.length, 4);
  const bought = rows.find((r) => r.master === 'Bought List');
  assert.equal(bought.type, ITEM_TYPE.PICKLIST_VALUE);
  assert.equal(bought.name, 'LeadSource: Bought List');
  assert.equal(bought.object, 'Lead');
  assert.equal(bought.translated, false);
  assert.equal(bought.translation, null);
  assert.equal(bought.goto.componentLabel, 'Picklist Value');
  assert.equal(bought.goto.object, 'Lead');
  assert.deepEqual(bought.goto.rows, ['Bought List']);
  assert.equal(bought.goto.parent, 'Lead Source');
  assert.deepEqual(bought.goto.parents, ['Lead Source', 'Origine'], 'both field labels (the Workbench tree uses the Setup language); not "Lead Lead Source"');
  const web = rows.find((r) => r.master === 'Web');
  assert.equal(web.translated, true);
  assert.equal(web.translation, 'Site web');
  assert.equal(rows.find((r) => r.master === 'Trade & Show').translation, 'Salon & expo', 'XML entities decoded');
  const sum = summarize([{ code: 'fr', name: 'French' }], rows);
  assert.equal(sum.languages[0].checked, 4);
  assert.equal(sum.languages[0].missing, 1);
});

test('the tree may name the field "<object> <field>" (Lead Status); a set without an object is named by its set', () => {
  const values = [{ masterLabel: 'Hot', translation: { translation: null, master: 'Hot' } }];
  const [one] = standardValueSetItems({ language: 'de', valueSet: { name: 'AccountRating', object: 'Account', objectLabel: 'Account', fieldLabels: ['Rating', 'Rating'] }, values });
  assert.equal(one.goto.parent, 'Rating');
  assert.deepEqual(one.goto.parents, ['Rating', 'Account Rating']);
  const [status] = standardValueSetItems({ language: 'fr', valueSet: { name: 'LeadStatus', object: 'Lead', objectLabel: 'Lead', fieldLabels: ['Status'] }, values });
  assert.deepEqual(status.goto.parents, ['Status', 'Lead Status'], 'dev org: the tree shows "Lead Status"');
  const [stage] = standardValueSetItems({ language: 'fr', valueSet: { name: 'OpportunityStage', object: 'Opportunity', objectLabel: 'Opportunity', fieldLabels: ['Stage'] }, values });
  assert.deepEqual(stage.goto.parents, ['Stage', 'Opportunity Stage']);
  const [loose] = standardValueSetItems({ language: 'de', valueSet: { name: 'CareItemStatus', object: null, fieldLabels: [] }, values });
  assert.equal(loose.object, null);
  assert.equal(loose.objectLabel, 'Standard value set CareItemStatus');
  assert.equal(loose.goto.object, null);
  assert.equal(loose.goto.parent, null);
  assert.deepEqual(standardValueSetItems({ language: 'de', valueSet: { name: 'X', object: null }, values: null }), []);
});

test('a standard value set row saves to its StandardValueSetTranslation by the master label', () => {
  const values = [{ masterLabel: 'Bought List', translation: { translation: null, master: 'Bought List' } }];
  const [row] = standardValueSetItems({ language: 'fr', valueSet: { name: 'LeadSource', object: 'Lead', objectLabel: 'Lead', fieldLabels: ['Lead Source'] }, values });
  const save = saveTarget(row);
  assert.equal(save.kind, 'workbench');
  assert.equal(save.language, 'fr');
  assert.deepEqual(save.target, { kind: 'standardValueSetValue', valueSet: 'LeadSource', value: 'Bought List' });
  const e = workbenchEntry(save.target, 'fr', 'Liste achetée');
  assert.equal(e.type, 'StandardValueSetTranslation');
  assert.equal(e.fullName, 'LeadSource-fr');
  assert.match(e.xml, /<s:masterLabel>Bought List<\/s:masterLabel><s:translation>Liste achetée<\/s:translation>/);
  // Read back after a save: the record's entry for that master label.
  assert.equal(e.read('<valueTranslation><masterLabel>Bought List</masterLabel><translation>Liste achetée</translation></valueTranslation>'), 'Liste achetée');
  // A row whose name no longer matches its master label keeps Go to translation only.
  assert.equal(saveTarget({ ...row, name: 'LeadSource: Other' }), null);
});

test('a saved standard picklist value says users see it after a save on the Workbench page', () => {
  const values = [{ masterLabel: 'Web', translation: { translation: null, master: 'Web' } }];
  const [row] = standardValueSetItems({ language: 'fr', valueSet: { name: 'LeadSource', object: 'Lead', objectLabel: 'Lead', fieldLabels: ['Lead Source'] }, values });
  assert.match(savedNote(row), /after the next translation changed and saved on the Translation Workbench page/);
  assert.equal(savedNote({ ...row, valueSet: undefined }), null, 'other picklist values show to users at once');
  assert.equal(savedNote({ type: ITEM_TYPE.PICKLIST_VALUE, valueSet: 'Colors', goto: { componentLabel: 'Global Value Set' } }), null);
  assert.equal(savedNote(null), null);
});

test('the report reads the standard value sets of the org\'s objects, names each field as the Workbench tree does, and logs a wrong split', async () => {
  const { loadMissingTranslations } = await import('../src/reportApi.js');
  const envelope = (records) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="http://soap.sforce.com/2006/04/metadata" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
  const sets = { 'Salutation-fr': '<valueTranslation><masterLabel>Dr.</masterLabel><translation>Dr</translation></valueTranslation>', 'LeadSource-fr': '<valueTranslation><masterLabel>Web</masterLabel><translation>Site web</translation></valueTranslation>', 'LeadStatus-fr': '<valueTranslation><masterLabel>Working - Contacted</masterLabel><translation>En cours - Contacté</translation></valueTranslation><valueTranslation><masterLabel>Closed - Converted</masterLabel><translation><!-- Closed - Converted --></translation></valueTranslation>', 'CareItemStatus-fr': '<valueTranslation><masterLabel>Open</masterLabel><translation>Ouvert</translation></valueTranslation>' };
  const read = [];
  let fieldQuery = '';
  globalThis.fetch = async (u, init = {}) => {
    const url = decodeURIComponent(String(u));
    if (init.method === 'POST') {
      const standard = /StandardValueSetTranslation/.test(init.body);
      // listMetadata: CareItemStatus has a translation (no object for it in this org); address codes are left out.
      if (/<s:listMetadata>/.test(init.body)) return { ok: true, text: async () => `<listMetadataResponse>${(standard ? ['CareItemStatus-fr', 'AddressCountryCode-fr', 'Salutation-fr'] : []).map((n) => `<result><fullName>${n}</fullName></result>`).join('')}</listMetadataResponse>` };
      const names = [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]);
      if (standard) read.push(...names);
      return { ok: true, text: async () => envelope(names.filter((n) => sets[n]).map((n) => `<records xsi:type="StandardValueSetTranslation"><fullName>${n}</fullName>${sets[n]}</records>`)) };
    }
    if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: ['Lead', 'Idea'].map((n) => ({ name: n, label: n, custom: false })) }) };
    if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
    let rows = [];
    if (/FROM Organization/.test(url)) rows = [{ Id: '00D000000000006AAA', LanguageLocaleKey: 'en_US' }];
    else if (/FROM Translation$/.test(url)) rows = [{ Language: 'fr', IsActive: true }];
    else if (/FROM FieldDefinition/.test(url)) {
      fieldQuery = url;
      rows = [{ EntityDefinition: { QualifiedApiName: 'Lead' }, QualifiedApiName: 'Status', Label: 'Lead Status' }, { EntityDefinition: { QualifiedApiName: 'Lead' }, QualifiedApiName: 'LeadSource', Label: 'Lead Source' }, { EntityDefinition: { QualifiedApiName: 'Idea' }, QualifiedApiName: 'Status', Label: 'Status' }, { EntityDefinition: { QualifiedApiName: 'Contact' }, QualifiedApiName: 'LeadSource', Label: 'Lead Source' }, { EntityDefinition: { QualifiedApiName: 'Contact' }, QualifiedApiName: 'Name', Label: 'Full Name' }];
    }
    return { ok: true, json: async () => ({ records: rows, done: true }) };
  };
  const out = await loadMissingTranslations({ host: 'svs6.my.salesforce.com', sid: 's' });
  assert.match(fieldQuery, /EntityDefinition\.QualifiedApiName IN \([^)]*'Contact'[^)]*\)/, 'asked, though the object list has only Lead and Idea');
  assert.deepEqual(read.sort(), ['CareItemStatus-fr', 'IdeaStatus-fr', 'LeadSource-fr', 'LeadStatus-fr', 'Salutation-fr'], 'IdeaThemeStatus (no Idea.ThemeStatus field) and the address codes are not read');
  assert.ok(out.notes.some((n) => /Standard value sets not checked, their field was not found: .*IdeaThemeStatus/.test(n)), out.notes.join(' | '));
  const rows = out.items.filter((i) => i.valueSet);
  assert.deepEqual(rows.find((i) => i.valueSet === 'LeadSource').usedBy, ['Lead.LeadSource', 'Contact.LeadSource'], 'only fields the org has, whoever runs the report');
  assert.deepEqual(rows.map((i) => [i.name, i.object, i.translation]), [
    ['LeadSource: Web', 'Lead', 'Site web'],
    ['LeadStatus: Closed - Converted', 'Lead', null],
    ['LeadStatus: Working - Contacted', 'Lead', 'En cours - Contacté'],
    ['CareItemStatus: Open', null, 'Ouvert'],
    ['Salutation: Dr.', null, 'Dr'], // no Contact in this org's object list
  ]);
  assert.deepEqual(rows.find((i) => i.valueSet === 'Salutation').usedBy, ['Contact.Salutation'], 'a name part is not in FieldDefinition: the Name field stands for it');
  const closed = rows.find((i) => i.master === 'Closed - Converted');
  assert.equal(closed.goto.parent, 'Lead Status', "the tree's label, not the describe's \"Status\"");
  assert.deepEqual(closed.usedBy, ['Lead.Status'], 'only fields the org has');
  assert.equal(rows.find((i) => i.valueSet === 'CareItemStatus').usedBy, undefined);
  assert.deepEqual(out.missing.filter((i) => i.valueSet).map((i) => i.name), ['LeadStatus: Closed - Converted']);
});

test('untranslated Salutation values are listed, under the Name field of the Workbench tree (issue #218)', async () => {
  const { loadMissingTranslations } = await import('../src/reportApi.js');
  const read = [];
  const run = async (nameField) => {
    read.length = 0;
    globalThis.fetch = async (u, init = {}) => {
      const url = decodeURIComponent(String(u));
      if (init.method === 'POST') {
        // No set holds a translation yet.
        if (/<s:listMetadata>/.test(init.body)) return { ok: true, text: async () => '<listMetadataResponse></listMetadataResponse>' };
        const names = /StandardValueSetTranslation/.test(init.body) ? [...String(init.body).matchAll(/<s:fullNames>([^<]+)</g)].map((m) => m[1]) : [];
        read.push(...names);
        const records = names.filter((n) => n === 'Salutation-fr').map((n) => `<records xsi:type="StandardValueSetTranslation"><fullName>${n}</fullName><valueTranslation><masterLabel>Mr.</masterLabel><translation><!-- Mr. --></translation></valueTranslation></records>`);
        return { ok: true, text: async () => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body><readMetadataResponse><result>${records.join('')}</result></readMetadataResponse></soapenv:Body></soapenv:Envelope>` };
      }
      if (/\/sobjects$/.test(url)) return { ok: true, json: async () => ({ sobjects: [{ name: 'Contact', label: 'Contact', custom: false }] }) };
      if (/userinfo/.test(url)) return { ok: true, json: async () => ({ language: 'en_US' }) };
      let rows = [];
      if (/FROM Organization/.test(url)) rows = [{ Id: '00D000000000006AAA', LanguageLocaleKey: 'en_US' }];
      else if (/FROM Translation$/.test(url)) rows = [{ Language: 'fr', IsActive: true }];
      else if (/FROM FieldDefinition/.test(url)) rows = nameField ? [{ EntityDefinition: { QualifiedApiName: 'Contact' }, QualifiedApiName: 'Name', Label: 'Name' }] : [];
      return { ok: true, json: async () => ({ records: rows, done: true }) };
    };
    return loadMissingTranslations({ host: `svs218${nameField ? 'a' : 'b'}.my.salesforce.com`, sid: 's' });
  };
  const out = await run(true);
  const [row, ...more] = out.missing.filter((i) => i.valueSet);
  assert.equal(more.length, 0);
  assert.deepEqual([row.name, row.object, row.translated], ['Salutation: Mr.', 'Contact', false]);
  assert.equal(row.goto.object, 'Contact');
  assert.equal(row.goto.parent, 'Name', 'the tree files the values under Name, not Salutation');
  assert.deepEqual(row.goto.rows, ['Mr.']);
  assert.ok(!out.notes.some((n) => /field was not found: .*Salutation/.test(n)), out.notes.join(' | '));
  const none = await run(false);
  assert.ok(!read.includes('Salutation-fr'), 'no Name field: not checked');
  assert.ok(none.notes.some((n) => /field was not found: .*Salutation/.test(n)));
});
