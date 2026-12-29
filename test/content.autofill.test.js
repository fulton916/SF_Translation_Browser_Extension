// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Auto-fill after "Go to translation" outside the Translate page (src/autofill.js): custom labels, Rename Tabs and
// Labels, a bot's Dialog Translations tab and a record's Translations tab. The pages are made up here from the
// element names seen in the dev orgs; what is pending is what the lookup's own code builds (buildGotoUrl).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from './helpers/contentPage.js';
import { buildGotoUrl } from '../src/locator.js';

const ORG = 'https://test.my.salesforce.com';
const pending = (goto, lang = 'fr') => buildGotoUrl(goto, lang, 'en_US').autofill;
const open = (path, html, wait, options = {}) => openPage({ url: ORG + path, html: `<body>${html}</body>`, replies: { 'sftl:pending': wait, ...options.replies }, ...options.page });
const patches = (page) => page.sentOf('sftl:pendingUpdate').filter((m) => m.patch).map((m) => m.patch);
/** The element the "Update this" arrow points at. */
const pointed = (page) => page.document.getElementById('sftl-pointer')?.previousElementSibling || null;

// ---------- custom label ----------

const LABEL = { page: 'label', labelId: '101000000000001', masterLanguage: 'en_US', existing: { de: '01j000000000001' } };
const NEW_LABEL = '<form><select id="Language"><option value="">--None--</option><option value="de">German</option><option value="fr">French</option></select><textarea id="Value"></textarea></form>';

test('a new label translation: the language is picked, the text box has the arrow and the focus', async () => {
  let changed = 0; // counted from before the scripts run
  const before = ({ document }) => document.getElementById('Language').addEventListener('change', () => changed++);
  const page = await open('/01j/e?Parent=101000000000001', NEW_LABEL, pending(LABEL), { page: { before } });
  assert.equal(await page.finished(), 'Language set to fr. Type the translation, then Save.');
  assert.deepEqual([page.document.getElementById('Language').value, changed], ['fr', 1]);
  assert.equal(pointed(page).id, 'Value');
  assert.equal(page.document.activeElement.id, 'Value');
  page.close();
});

test('a new label translation: a language the page does not have, or none picked, is left to the user', async () => {
  for (const [lang, says] of [['ja', 'ja is not an active language here. Pick one, then Save.'], ['', 'Pick the Language, type the translation, then Save.']]) {
    const page = await open('/01j/e?Parent=101000000000001', NEW_LABEL, pending(LABEL, lang));
    assert.equal(await page.finished(), says);
    assert.equal(page.document.getElementById('Language').value, '');
    page.close();
  }
});

test('an existing label translation: its text box is pointed at; without one the message says so', async () => {
  const page = await open('/01j000000000001/e', '<textarea id="Value">Farbe</textarea>', pending(LABEL, 'de'));
  assert.equal(await page.finished(), 'Change the translation, then Save.');
  assert.equal(pointed(page).value, 'Farbe');
  page.close();

  const locked = await open('/01j000000000001/e', '<p>View only</p>', pending(LABEL, 'de'));
  assert.equal(await locked.finished(), 'This page has no Translation Text box, so the translation cannot be changed here.');
  assert.ok(locked.logs().some((l) => l.startsWith('warn: This page has no Translation Text box')));
  locked.close();
});

test('the page never gets its list: auto-fill stops with the reason and does not run again', async () => {
  const page = await open('/01j/e?Parent=101000000000001', '<p>Loading</p>', pending(LABEL));
  assert.equal(await page.finished(), 'Auto-fill stopped: page did not finish loading');
  assert.ok(page.logs().includes('error: Stopped: page did not finish loading'));
  page.close();
});

test('Salesforce refused the page: the message says what access to ask for', async () => {
  const page = await open('/01j/e', '<h1 id="errorTitle">Insufficient Privileges</h1><a href="/help?id=insufficient_privileges.htm">Help</a>', pending(LABEL));
  assert.match(await page.finished(), /^Salesforce does not let your user translate this here\. It says: "Insufficient Privileges"\..*translator access for French/);
  page.close();
});

// ---------- Rename Tabs and Labels: the list ----------

const CUSTOM = { page: 'rename', object: 'Widget__c', custom: true, tabLabel: 'Widgets', plural: true };
const renameHome = (rows, selected = 'fr') =>
  `<select id="l">${[['en_US', 'English'], ['fr', 'French']].map(([v, t]) => `<option value="${v}"${v === selected ? ' selected' : ''}>${t}</option>`).join('')}</select><table><tbody>${rows}</tbody></table>`;
const ACCOUNTS = `<tr><td><a href="/_ui/common/i18n/RenameTabStageManager?id=Account&amp;setupid=RenameTab">Modifier</a></td><td>Accounts</td></tr>`;
const WIDGETS = `<tr><td><a href="javascript:srcUp('%2F_ui%2Fcore%2Fi18n%2Fentity%2FRenameEntityUi%2Fe%3Fid%3D01I000000000001%26Language%3Den_US');">Modifier</a></td><td> Widgets </td></tr>`;

test('Rename Tabs list in another language: picks the language once, and the page reloads', async () => {
  const page = await open('/ui/setup/RenameTabPage', renameHome(ACCOUNTS + WIDGETS, 'en_US'), pending(CUSTOM));
  let changed = 0;
  page.document.getElementById('l').addEventListener('change', () => changed++);
  await page.advance(1000);
  assert.deepEqual([page.document.getElementById('l').value, changed, patches(page), page.went], ['fr', 1, [{ langTried: true }], []]);
  page.close();

  // The page came back in the old language: it is not picked over and over.
  const again = await open('/ui/setup/RenameTabPage', renameHome(ACCOUNTS + WIDGETS, 'en_US'), { ...pending(CUSTOM), langTried: true });
  assert.equal(await again.finished(), 'Language fr is not available on this page. Pick it manually.');
  again.close();
});

test('Rename Tabs list: opens the Edit page of the object, in the language picked', async () => {
  const page = await open('/ui/setup/RenameTabPage?isdtp=p1', renameHome(ACCOUNTS + WIDGETS), pending(CUSTOM));
  await page.until(() => page.went.length);
  assert.deepEqual(page.went, [`${ORG}/_ui/core/i18n/entity/RenameEntityUi/e?id=01I000000000001&Language=fr&isdtp=p1`]);
  assert.deepEqual(patches(page), [{ page: 'renameStage' }], 'the next page goes on from there');
  page.close();

  const standard = await open('/ui/setup/RenameTabPage', renameHome(ACCOUNTS + WIDGETS), pending({ ...CUSTOM, tabLabel: 'Accounts' }));
  await standard.until(() => standard.went.length);
  assert.deepEqual(standard.went, [`${ORG}/_ui/common/i18n/RenameTabStageManager?id=Account&l=fr&setupid=RenameTab&isdtp=p1`]);
  standard.close();
});

test('Rename Tabs list: the object is not there, or no row can be edited', async () => {
  const page = await open('/ui/setup/RenameTabPage', renameHome(ACCOUNTS), pending(CUSTOM));
  assert.equal(await page.finished(), 'Could not find the "Widgets" row. Custom objects only show in a non-default language.');
  assert.deepEqual(page.went, []);
  page.close();

  const locked = await open('/ui/setup/RenameTabPage', renameHome('<tr><td></td><td>Widgets</td></tr>'), pending(CUSTOM));
  assert.match(await locked.finished(), /^Salesforce does not let your user translate this here\..*Manage Translation/);
  locked.close();
});

// ---------- Rename Tabs and Labels: the Edit page ----------

const STAGE = '/_ui/common/i18n/RenameTabStageManager?id=Account';
const input = (id, label, value = '') => `<tr><th><label for="${id}">${label}</label></th><td><input type="text" id="${id}" value="${value}" maxlength="40"></td></tr>`;
const SEARCH = '<input type="text" id="search">';
const stepOne = (rows = input('val___0', 'Singulier', 'Compte') + input('val___1', 'Pluriel', 'Comptes')) =>
  `${SEARCH}<form><input type="hidden" name="currentStage" value="0"><table>${rows}</table><input type="button" name="goNext" value="Suivant"></form>`;
const stepTwo = `${SEARCH}<form><input type="hidden" name="currentStage" value="1"><table>${input('fbilling_address0', 'Billing Address')}${input('fphone0', 'Phone', 'Téléphone')}</table></form>`;
const ACCOUNT = { page: 'rename', object: 'Account', tabLabel: 'Accounts' };

test('an object name on Step 1: the Singular or Plural box, by its id, by its German case id or by its label', async () => {
  const cases = [
    [stepOne(), false, 'val___0'],
    [stepOne(), true, 'val___1'],
    [stepOne(input('val___0-n', 'Nominativ') + input('val___1-n', 'Nominativ')), true, 'val___1-n'],
    [stepOne(input('a', 'Singular') + input('b', 'Plural')), true, 'b'],
  ];
  for (const [html, plural, id] of cases) {
    const page = await open(STAGE, html, pending({ ...ACCOUNT, plural }));
    assert.equal(await page.finished(), `Change the ${plural ? 'Plural' : 'Singular'} name (marked), then Save.`);
    assert.equal(pointed(page).id, id);
    page.close();
  }
  const none = await open(STAGE, stepOne(''), pending(ACCOUNT));
  assert.equal(await none.finished(), 'Change the Singular name, then Save.');
  assert.equal(pointed(none), null, 'never the search box of the page');
  none.close();
});

test('text typed in the panel or the report is filled in, cut to the box; nothing is saved', async () => {
  let typed = 0; // counted from before the scripts run
  const before = ({ document }) => document.getElementById('val___0').addEventListener('input', () => typed++);
  const page = await open(STAGE, stepOne(), { ...pending(ACCOUNT), value: ` ${'Client '.repeat(9)}` }, { page: { before } });
  assert.match(await page.finished(), /^Your text is in the Singular name \(marked\)\. Fill in the other name/);
  assert.deepEqual([page.document.getElementById('val___0').value, typed], ['Client '.repeat(9).slice(0, 40), 1]);
  assert.deepEqual(page.went, []);
  page.close();
});

test('a field: goes on to Step 2 once, then marks its row there', async () => {
  const phone = pending({ ...ACCOUNT, fieldLabel: 'Phone', fieldName: 'Phone' });
  const first = await open(STAGE, stepOne(), phone);
  let next = 0;
  first.document.querySelector('[name=goNext]').addEventListener('click', () => next++);
  await first.advance(1000);
  assert.deepEqual([next, patches(first), first.toast()], [1, [{ nextClicked: true }], null]);
  first.close();

  const stuck = await open(STAGE, stepOne(), { ...phone, nextClicked: true });
  assert.equal(await stuck.finished(), 'Could not open Step 2. Click Next yourself.');
  stuck.close();

  const page = await open(STAGE, stepTwo, phone);
  assert.equal(await page.finished(), 'Found "Phone" (marked). Change it, then Save.');
  assert.equal(pointed(page).id, 'fphone0');
  page.close();

  const typed = await open(STAGE, stepTwo, { ...pending({ ...ACCOUNT, fieldLabel: 'Billing Address/Main Address', fieldName: 'BillingAddress' }), value: 'Adresse' });
  assert.equal(await typed.finished(), 'Your text is in "Billing Address" (marked). Check its gender and other choices, then Save.');
  assert.equal(typed.document.getElementById('fbilling_address0').value, 'Adresse');
  typed.close();

  // The page showed the field as "Account Phone": that row, not the one named "Phone".
  const both = await open(STAGE, stepTwo.replace('</table>', `${input('faccount_phone0', 'Account Phone')}</table>`), pending({ ...ACCOUNT, fieldLabel: 'Phone', fieldName: 'Phone', shownLabels: ['Account Phone'] }));
  assert.equal(await both.finished(), 'Found "Account Phone" (marked). Change it, then Save.');
  assert.equal(pointed(both).id, 'faccount_phone0');
  both.close();

  const gone = await open(STAGE, stepTwo, pending({ ...ACCOUNT, fieldLabel: 'Shoe Size', fieldName: 'ShoeSize' }));
  assert.equal(await gone.finished(), 'Could not find the "Shoe Size" field on Step 2. Look for it in the list.');
  assert.equal(pointed(gone), null);
  gone.close();
});

test("a custom object's Record Name: by its id, its label or its text now; not there says so", async () => {
  const goto = { ...CUSTOM, recordName: true, recordNameLabel: 'Widget Name' };
  const wait = { ...pending(goto), page: 'renameStage' };
  const path = '/_ui/core/i18n/entity/RenameEntityUi/e?id=01I000000000001';
  for (const [html, id] of [[input('x', 'Singular') + input('y', 'Record Name'), 'y'], [input('x', 'Singulier') + input('y', "Nom de l'enregistrement", 'Widget Name'), 'y'], [input('x', 'Singulier') + input('entity_namefield', "Nom de l'enregistrement", 'Gadget'), 'entity_namefield']]) {
    const page = await open(path, `<table>${html}</table>`, wait);
    assert.equal(await page.finished(), 'Change the Record Name (marked), then Save.');
    assert.equal(pointed(page).id, id);
    page.close();
  }
  const page = await open(path, `<table>${input('x', 'Singulier')}</table>`, wait);
  assert.equal(await page.finished(), 'Change the Record Name field on this page, then Save.');
  page.close();
});

// ---------- a bot's Dialog Translations tab ----------

const BOT = { page: 'botTranslations', botId: '0Xx000000000001', versionId: '0X9000000000001', dialogId: '0Xy000000000001', rowIndex: 1, rowCount: 3, rowType: 'Message', text: 'How can I help?', translations: {} };

/**
 * The bot builder, its lists and grid in shadow roots. languages: the language list, the primary one first. rows: per
 * language, [type, primary text, translation] a row. onTab: the Dialog Translations tab is open.
 */
async function openBot(goto, { lang = 'fr', languages = ['English', 'French', 'German'], rows, tab = true, onTab = true } = {}) {
  const clicks = [];
  const page = await openPage({
    url: ORG + buildGotoUrl(goto, lang, 'en_US').path.replace('/translations', onTab ? '/translations' : '/detail'),
    html: '<body><table class="slds-tree"><tbody><tr class="row-is-dialog"><td data-label="Dialog">Greeting</td></tr></tbody></table><div id="tabs"></div><div id="app"></div></body>',
    replies: { 'sftl:pending': pending(goto, lang) },
    before(window) {
      const { document } = window;
      const add = (parent, tag, props = {}, attrs = {}) => {
        const e = Object.assign(document.createElement(tag), props);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        parent.append(e);
        return e;
      };
      const app = document.getElementById('app').attachShadow({ mode: 'open' });
      const combobox = (shown, options, onPick) => {
        const root = add(app, 'lightning-combobox').attachShadow({ mode: 'open' });
        const b = add(root, 'button', { textContent: shown }, { role: 'combobox' });
        const list = add(root, 'div', { hidden: true });
        b.addEventListener('click', () => (list.hidden = !list.hidden));
        for (const text of options) {
          add(list, 'div', { textContent: text }, { role: 'option' }).addEventListener('click', () => {
            list.hidden = true;
            b.textContent = text;
            onPick(text);
          });
        }
      };
      let current = languages[0];
      let open = onTab;
      const grid = add(app, 'table').createTBody();
      const draw = () =>
        grid.replaceChildren(
          ...(open ? rows(current) : []).map(([type, text, translation]) => {
            const tr = document.createElement('tr');
            for (const [name, value] of [['Dialog Step Type', type], ['English', text], [current, translation]]) {
              // The text is in the shadow root of the cell, before its Edit button and that button's hidden text.
              const cell = add(add(tr, 'td', {}, { 'data-label': name }), 'lightning-primitive-cell-factory');
              cell.innerHTML = `<span>${value}</span><button><span class="slds-assistive-text">Edit ${name}</span></button>`;
            }
            return tr;
          })
        );
      combobox('Dialogs', ['Dialogs', 'Rules'], () => clicks.push('menu'));
      combobox('Detail', ['Detail', 'Map'], () => clicks.push('view'));
      if (languages.length > 1) {
        combobox(languages[0], languages, (text) => {
          clicks.push(text);
          window.setTimeout(() => ((current = text), draw()), 300);
        });
      }
      if (tab) {
        add(document.getElementById('tabs'), 'a', { textContent: 'Dialog Translations' }, { role: 'tab', 'data-tab-value': 'translations' }).addEventListener('click', () => {
          clicks.push('tab');
          open = true;
          window.setTimeout(draw, 300);
        });
      }
      draw();
      app.append(grid.parentElement);
    },
  });
  const app = () => page.document.getElementById('app').shadowRoot;
  /** The marked rows, by number. */
  const marked = () => [...app().querySelectorAll('tbody tr')].flatMap((r, i) => (r.style.outline ? [i] : []));
  return Object.assign(page, { clicks, marked, arrow: () => app().getElementById('sftl-pointer') });
}
const GREETING = (french) => (lang) => [['Dialog', 'Greeting', lang === 'French' ? 'Accueil' : ''], ['Message', 'How can I help?', lang === 'French' ? french : ''], ['Message', 'Bye', '']];

test('a bot text: picks the language, marks the row and points at its translation cell', async () => {
  const page = await openBot(BOT, { rows: GREETING('') });
  assert.equal(await page.finished(), 'Found the message "How can I help?" (marked). Double-click its translation cell, type the translation, then Save.');
  assert.deepEqual([page.clicks, page.marked()], [['French'], [1]]);
  assert.equal(page.arrow().previousElementSibling.dataset.label, 'French');
  page.close();
});

test('a bot text: the row is found by its translation, then by its own text, else by its place with a warning', async () => {
  const twice = (lang) => [['Dialog', 'Greeting', ''], ['Message', 'How can I help?', ''], ['Message', 'How can I help?', lang === 'French' ? 'Que puis-je faire ?' : ''], ['Message', 'Bye', '']];
  const byTranslation = await openBot({ ...BOT, translations: { fr: 'Que puis-je faire ?' } }, { rows: twice });
  await byTranslation.finished();
  assert.deepEqual(byTranslation.marked(), [2]);
  byTranslation.close();

  // Another row number than the saved dialog has, but only one row with the text.
  const byText = await openBot({ ...BOT, rowIndex: 0 }, { rows: GREETING('') });
  await byText.finished();
  assert.deepEqual(byText.marked(), [1]);
  byText.close();

  const byPlace = await openBot(BOT, { rows: twice });
  assert.match(await byPlace.finished(), /This tab shows 4 rows and the saved dialog has 3: the row is marked by its place/);
  assert.deepEqual(byPlace.marked(), [1]);
  byPlace.close();

  const gone = await openBot({ ...BOT, rowIndex: 7, text: 'Old text' }, { rows: GREETING('') });
  assert.match(await gone.finished(), /^The Dialog Translations tab is open, but row 8 is not there\. Find "Old text" yourself\./);
  assert.deepEqual(gone.marked(), []);
  gone.close();
});

test("a bot text: the language is the bot's primary one, not one of its languages, or only a near one", async () => {
  const primary = await openBot(BOT, { lang: 'fr', languages: ['French', 'German'], rows: GREETING('') });
  assert.equal(await primary.finished(), 'French is the primary language of this bot: change the text itself on the Dialog Details tab.');
  assert.deepEqual([primary.clicks, primary.marked()], [[], []]);
  primary.close();

  const missing = await openBot(BOT, { lang: 'ja', rows: GREETING('') });
  assert.match(await missing.finished(), /Japanese is not a language of this bot: add it in the builder's Overview → Languages/);
  assert.deepEqual([missing.clicks, missing.marked()], [[], [1]]);
  missing.close();

  const near = await openBot(BOT, { lang: 'es_MX', languages: ['English', 'German', 'Spanish'], rows: GREETING('') });
  assert.match(await near.finished(), /Spanish \(Mexico\) is not a language of this bot: "Spanish" is picked, check that it is the one you want\./);
  assert.deepEqual(near.clicks, ['Spanish']);
  near.close();
});

test('a bot text: the builder went back to Dialog Details: the translations tab is opened again', async () => {
  const page = await openBot(BOT, { rows: GREETING(''), onTab: false });
  assert.match(await page.finished(), /^Found the message "How can I help\?"/);
  assert.deepEqual([page.clicks, page.marked()], [['French', 'tab'], [1]]);
  page.close();
});

test('a bot template with one language has no translations tab: the message says what to add first', async () => {
  const page = await openBot({ ...BOT, kind: 'template', templateId: '0Xz000000000001' }, { languages: ['English'], rows: GREETING(''), tab: false });
  assert.match(await page.finished(), /^This bot template has one language, so it has no Dialog Translations tab yet\. Add the language/);
  assert.deepEqual(page.marked(), []);
  page.close();
});

// ---------- a record's Translations tab ----------

const DATA = pending({ page: 'dataTranslation', object: 'Product2', recordId: '01t000000000001' });
const FLEXIPAGE = 'forcegenerated-flexipage_product_record_page_product2__view_js';
/** A record page whose tabs are in shadow roots; the tab titles are in the language viewed. */
async function openRecord(replies, { loaded = true } = {}) {
  const clicked = [];
  const page = await open('/lightning/r/Product2/01t000000000001/view', '<main></main>', DATA, {
    replies,
    page: {
      before({ document }) {
        if (!loaded) return;
        const flexipage = document.createElement(FLEXIPAGE);
        document.querySelector('main').append(flexipage);
        const tabs = flexipage.attachShadow({ mode: 'open' });
        for (const [value, title] of [['detailTab', 'Détails'], ['tab7', 'Traductions']]) {
          const a = Object.assign(document.createElement('a'), { textContent: title });
          a.setAttribute('role', 'tab');
          a.setAttribute('data-tab-value', value);
          a.addEventListener('click', () => clicked.push(value));
          tabs.append(a);
        }
      },
    },
  });
  return Object.assign(page, { clicked });
}

test('record data: clicks the Translations tab the page metadata names', async () => {
  const page = await openRecord({ 'sftl:translationsTab': { ids: ['tab7'] } });
  assert.equal(await page.finished(), 'Opened the Translations tab. Add or edit the row for your language, then Save.');
  assert.deepEqual(page.clicked, ['tab7']);
  assert.deepEqual(page.sentOf('sftl:translationsTab'), [{ type: 'sftl:translationsTab', flexipage: FLEXIPAGE, object: 'Product2' }]);
  page.close();
});

test('record data without View Setup: the tab is on the page, so the message says to click it (#198)', async () => {
  const page = await openRecord({ 'sftl:translationsTab': { error: "sObject type 'FlexiPage' is not supported." } });
  assert.match(await page.finished(), /^Click the Translations tab on this page, .* needs the View Setup and Configuration permission\.$/);
  assert.deepEqual(page.clicked, []);
  page.close();
});

test('record data: no such tab, tabs that could not be read, or a page that did not load: says so and clicks nothing', async () => {
  const cases = [
    [{ ids: [] }, {}, /^No "Translations" tab on this record page\. An admin adds it in Lightning App Builder\./],
    [{ ids: ['tab9'] }, {}, /^No "Translations" tab on this record page\./],
    [{ error: 'Salesforce did not answer.' }, {}, /^Could not read the tabs of this record page: Salesforce did not answer\.$/],
    [new Error('The extension was closed.'), {}, /^Could not read the tabs of this record page: The extension was closed\.$/],
    [{ ids: ['tab7'] }, { loaded: false }, /^This record page did not finish loading/],
  ];
  for (const [reply, options, says] of cases) {
    const page = await openRecord({ 'sftl:translationsTab': reply }, options);
    assert.match(await page.finished(), says);
    assert.deepEqual(page.clicked, []);
    assert.ok(page.logs().some((l) => l.startsWith('warn: ')), 'logged as a warning');
    page.close();
  }
});
