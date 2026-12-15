// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Classic home page custom links (issue #23): Setup → Home → Custom Links, WebLink rows of the page CustomPageItem,
// translated in the Translations file ("customPageWebLinks"). Shapes as the dev org gave them (Dec 2026):
// SFTL_Home_Docs "SFTL Home Docs", French "Docs d’accueil SFTL".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_TYPE, ITEM_TYPES, parseTranslations, homeLinkItems, appItems } from '../src/report.js';
import { homeLinkTranslations } from '../src/orgIndex.js';
import { locate } from '../src/locator.js';
import { workbenchTarget } from '../src/workbenchEdit.js';
import { workbenchSaveTarget } from '../src/reportSave.js';
import { itemScope } from '../src/accessScope.js';

const link = (name, label) => `<customPageWebLinks><label>${label}</label><name>${name}</name></customPageWebLinks>`;
const FR =
  '<fullName>fr</fullName>' +
  '<customApplications><label><!-- Field Ops --></label><name>Demo_Ops</name></customApplications>' +
  link('SFTL_Home_Docs', 'Docs d’accueil SFTL') +
  link('SFTL_Home_Help', '<!-- SFTL Home Help -->') +
  link('acme__Pkg_Link', '<!-- Package Link -->');
const EN = '<fullName>en_US</fullName>' + link('SFTL_Home_Docs', '<!-- SFTL Home Docs -->') + link('SFTL_Home_Help', '<!-- SFTL Home Help -->');

test('parseTranslations: each home page custom link with its label slot, apart from the apps', () => {
  const t = parseTranslations(FR);
  assert.deepEqual(
    t.customPageWebLinks.map((l) => [l.name, l.label.translation, l.label.master]),
    [
      ['SFTL_Home_Docs', 'Docs d’accueil SFTL', null],
      ['SFTL_Home_Help', null, 'SFTL Home Help'],
      ['acme__Pkg_Link', null, 'Package Link'],
    ]
  );
  assert.deepEqual(t.customApplications.map((a) => a.name), ['Demo_Ops']);
  assert.deepEqual(appItems({ language: 'fr', translation: t, master: null }).map((a) => a.type), [ITEM_TYPE.APP]);
});

test('report: one row per home page custom link and language; a package link is left out', () => {
  assert.ok(ITEM_TYPES.includes(ITEM_TYPE.HOME_LINK));
  const rows = homeLinkItems({ language: 'fr', translation: parseTranslations(FR), master: parseTranslations(EN) });
  assert.deepEqual(
    rows.map((r) => [r.language, r.type, r.name, r.master, r.translated, r.translation, r.object]),
    [
      ['fr', ITEM_TYPE.HOME_LINK, 'SFTL_Home_Docs', 'SFTL Home Docs', true, 'Docs d’accueil SFTL', null],
      ['fr', ITEM_TYPE.HOME_LINK, 'SFTL_Home_Help', 'SFTL Home Help', false, null, null],
    ]
  );
  // Translate → Button and Link Label → Object "Home" (value CustomPageItem), the row found by its API name.
  const g = rows[0].goto;
  assert.deepEqual([g.componentLabel, g.object, g.objectLabel, g.rows], ['Button and Link Label', 'CustomPageItem', 'Home', ['SFTL_Home_Docs', 'SFTL Home Docs']]);
  // Without the org default's file, the master label is the comment in this language's file; else the API name.
  assert.equal(homeLinkItems({ language: 'fr', translation: parseTranslations(FR), master: null })[0].master, 'SFTL_Home_Docs');
  assert.equal(homeLinkItems({ language: 'fr', translation: parseTranslations(FR), master: null })[1].master, 'SFTL Home Help');
  assert.deepEqual(homeLinkItems({ language: 'fr', translation: null, master: null }), []);
});

test('report: a home page link row has Go to translation only, no Save', () => {
  const row = homeLinkItems({ language: 'fr', translation: parseTranslations(FR), master: parseTranslations(EN) })[0];
  assert.equal(workbenchSaveTarget(row), null);
});

test('report "Only what users can see": home page layouts decide, so the row is kept', () => {
  const row = homeLinkItems({ language: 'fr', translation: parseTranslations(FR), master: parseTranslations(EN) })[1];
  const v = itemScope(row, {}, {});
  assert.deepEqual([v.keep, v.scoped], [true, false]);
  assert.match(v.why, /home page/i);
});

test('homeLinkTranslations: the translated links only', () => {
  assert.deepEqual(homeLinkTranslations(FR), [{ name: 'SFTL_Home_Docs', label: 'Docs d’accueil SFTL' }]);
  assert.deepEqual(homeLinkTranslations(null), []);
  assert.deepEqual(homeLinkTranslations('<fullName>de</fullName>'), []);
});

// ---------- lookup: the org-wide search of buttons and links ----------

const orgIndex = {
  at: Date.now(),
  warnings: [],
  layouts: [],
  flows: [],
  buttons: [
    { name: 'SFTL_Home_Docs', label: 'SFTL Home Docs', object: 'CustomPageItem', namespace: null },
    { name: 'Ship_It', label: 'Ship It', object: 'Account', namespace: null },
  ],
};
const org = { userLanguage: 'en_US', defaultLanguage: 'en_US', customLabels: [], labelTranslations: [], objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }], orgIndex };
const classicHome = (text, o = org) => locate({ text, hints: { tags: ['a'] }, org: o, describes: [], pageUrls: ['https://x.my.salesforce.com/home/home.jsp'] });

test('lookup (English): the link on the Classic Home tab gets a home page custom link card', () => {
  const r = classicHome('SFTL Home Docs').results.find((x) => x.key === 'btn:CustomPageItem.SFTL_Home_Docs');
  assert.ok(r);
  assert.equal(r.title, 'Home page custom link: SFTL Home Docs');
  assert.equal(r.subtitle, 'A custom link on the Classic Home tab (SFTL_Home_Docs)');
  assert.ok(r.steps.includes('Setup Component: Button and Link Label'));
  assert.ok(r.steps.includes('Object: Home'));
  assert.deepEqual([r.goto.object, r.goto.rows], ['CustomPageItem', ['SFTL_Home_Docs', 'SFTL Home Docs']]);
  assert.ok(r.notes.some((n) => /Setup → Home → Custom Links/.test(n)));
  // Not saved from the panel: Go to translation only.
  assert.equal(workbenchTarget(r), null);
  // A button of an object keeps its own card.
  assert.equal(classicHome('Ship It').results.find((x) => x.key === 'btn:Account.Ship_It').title, 'Custom button/link Account.Ship_It');
});

test('lookup (French): the translated link finds its card by its translation', () => {
  const fr = { ...org, userLanguage: 'fr', orgIndex: { ...orgIndex, homeLinkTranslations: homeLinkTranslations(FR) } };
  const r = classicHome('Docs d’accueil SFTL', fr).results.find((x) => x.key === 'btn:CustomPageItem.SFTL_Home_Docs');
  assert.ok(r);
  assert.equal(r.title, 'Home page custom link: SFTL Home Docs');
  assert.equal(r.notes[0], '"Docs d’accueil SFTL" is the French translation of this link\'s label "SFTL Home Docs".');
  // Without the translations read, the French text finds no link card.
  assert.equal(classicHome('Docs d’accueil SFTL', { ...fr, orgIndex }).results.some((x) => x.key.startsWith('btn:')), false);
});
