// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// The report's chatbot and messaging rows (issue #10). Fixtures: the scratch org's retrieve (test/fixtures/chat):
// a bot in English and French, a template and a block in English and French, a messaging component with a title
// and 2 options.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBot, parseBotPart, blockVersionId, buildReportChat } from '../src/chatApi.js';
import { ITEM_TYPE, botItems, componentItems, summarize, masterItems } from '../src/report.js';
import { buildGotoUrl } from '../src/locator.js';
import { itemScope } from '../src/accessScope.js';
import { saveTarget } from '../src/reportSave.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/chat/${name}`, import.meta.url), 'utf8');
const BOT_XML = fixture('SFTL_Helper.bot');
const TEMPLATE_XML = fixture('SFTL_Order_Template.botTemplate');
const BLOCK_XML = fixture('SFTL_Returns_Block.botBlock');
const COMP_XML = fixture('SFTL_Widget_Picker.conversationMessageDefinition');
// The bot's French file and the template's and block's: one file per language in a real retrieve.
const FR_XML = fixture('fr.translation').replace('</Translations>', `${fixture('fr-parts.translation').replace(/^[\s\S]*?<Translations[^>]*>/, '')}`);

const BOT_ID = '0Xxcf000000CLn3CAG';
const TEMPLATE_ID = '1qocf0000001KO5AAM';
const BLOCK_ID = '0w0cf000000006TAAQ';
const BLOCK_VERSION_ID = '0xRcf0000000H2TEAU';
const files = new Map([
  ['bots/SFTL_Helper.bot', BOT_XML],
  ['botTemplates/SFTL_Order_Template.botTemplate', TEMPLATE_XML],
  ['botBlocks/SFTL_Returns_Block.botBlock', BLOCK_XML],
  ['conversationMessageDefinitions/SFTL_Widget_Picker.conversationMessageDefinition', COMP_XML],
  ['translations/fr.translation', FR_XML],
]);
// ConversationDefinitionDialog rows as the scratch org has them (Dec 2026): ParentId is the bot version, the
// template, or the block's version.
const dialogRows = [
  ['0Xdcf0000008BSvCAM', 'Welcome', '0X9cf0000006CzNCAU'],
  ['0Xdcf0000008BSwCAM', 'Main_Menu', '0X9cf0000006CzNCAU'],
  ['0Xdcf0000008BSxCAM', 'Track_Widget', '0X9cf0000006CzNCAU'],
  ['0Xdcf0000008BSyCAM', 'Transfer_To_Agent', '0X9cf0000006CzNCAU'],
  ['0Xdcf0000008BSzCAM', 'Confused', '0X9cf0000006CzNCAU'],
  ['0Xdcf0000008BZNCA2', 'Order_Welcome', TEMPLATE_ID],
  ['0Xdcf0000008BZOCA2', 'Order_Status', TEMPLATE_ID],
  ['0Xdcf0000008BZPCA2', 'Return_Policy', BLOCK_VERSION_ID],
].map(([Id, DeveloperName, ParentId]) => ({ Id, DeveloperName, ParentId }));
const chat = buildReportChat({
  files,
  bots: [{ fullName: 'SFTL_Helper', id: BOT_ID }],
  versions: [{ Id: '0X9cf0000006CzNCAU', VersionNumber: 1, Status: 'Inactive', BotDefinitionId: BOT_ID }],
  templates: [{ fullName: 'SFTL_Order_Template', id: TEMPLATE_ID }],
  blocks: [{ fullName: 'SFTL_Returns_Block', id: BLOCK_ID }],
  dialogRows,
});
const comp = { ...chat.components[0], id: '1mdcf000000PrcDAAS' };
const brief = (rows) => rows.map((r) => [r.objectLabel, r.name, r.master, r.translation]);

test('parse: a bot version talks in its nlpProviders languages; a template or block in its conversationLanguages', () => {
  assert.deepEqual(parseBot(BOT_XML).versions.map((v) => v.languages), [['en_US', 'fr']]);
  assert.deepEqual(parseBotPart('template', TEMPLATE_XML).versions[0].languages, ['en_US', 'fr']);
  assert.deepEqual(parseBotPart('block', BLOCK_XML).versions[0].languages, ['en_US', 'fr']);
  assert.deepEqual(parseBotPart('template', '<BotTemplate><masterLabel>X</masterLabel></BotTemplate>').versions[0].languages, []);
});

test("blockVersionId: the block version whose dialog rows hold every dialog of the block; none or two give null", () => {
  assert.equal(blockVersionId(['Return_Policy'], dialogRows), BLOCK_VERSION_ID);
  // A bot or a template with a dialog of the same name is no block version.
  assert.equal(blockVersionId(['Welcome'], dialogRows), null);
  assert.equal(blockVersionId([], dialogRows), null);
  const two = [...dialogRows, { Id: '0Xd9', DeveloperName: 'Return_Policy', ParentId: '0xR000000000002AAA' }];
  assert.equal(blockVersionId(['Return_Policy'], two), null);
});

test('buildReportChat: the bot, the template and the block with their Ids, and the messaging component', () => {
  assert.deepEqual(
    chat.bots.map((b) => [b.kind, b.name, b.id, b.versionId, b.conversationLanguages, b.dialogs.every((d) => d.id)]),
    [
      [null, 'SFTL_Helper', BOT_ID, '0X9cf0000006CzNCAU', ['en_US', 'fr'], true],
      ['template', 'SFTL_Order_Template', TEMPLATE_ID, null, ['en_US', 'fr'], true],
      ['block', 'SFTL_Returns_Block', BLOCK_ID, BLOCK_VERSION_ID, ['en_US', 'fr'], true],
    ]
  );
  assert.deepEqual(chat.components.map((c) => c.name), ['SFTL_Widget_Picker']);
  // A bot with no version, or whose file the retrieve left out, gives no entry.
  const none = buildReportChat({ files: new Map(), bots: [{ fullName: 'SFTL_Helper', id: BOT_ID }], versions: [], templates: [{ fullName: 'X', id: '1qo' }] });
  assert.deepEqual(none, { bots: [], components: [] });
});

test('botItems: each dialog name and message in French, translated or missing, with the bot builder as the Object', () => {
  const rows = botItems(chat.bots[0], 'fr');
  assert.ok(rows.every((r) => r.type === ITEM_TYPE.BOT && r.object === 'Bot' && r.language === 'fr'));
  assert.deepEqual(brief(rows).slice(0, 4), [
    ['Bot SFTL Helper: dialog Welcome', 'SFTL_Helper.Welcome', 'Welcome', 'Bienvenue'],
    ['Bot SFTL Helper: dialog Welcome', 'SFTL_Helper.Welcome: message 1', 'Hi, I am the Widget Helper. How can I help you today?', "Bonjour, je suis l'assistant Widget. Comment puis-je vous aider ?"],
    ['Bot SFTL Helper: dialog Main Menu', 'SFTL_Helper.Main_Menu', 'Main Menu', null],
    ['Bot SFTL Helper: dialog Track my widget', 'SFTL_Helper.Track_Widget', 'Track my widget', 'Suivre mon widget'],
  ]);
  const confused = rows.filter((r) => r.name.startsWith('SFTL_Helper.Confused'));
  assert.deepEqual(confused.map((r) => [r.name, r.translated]), [
    ['SFTL_Helper.Confused', false],
    ['SFTL_Helper.Confused: message 1', false],
    ['SFTL_Helper.Confused: message 2', false],
  ]);
});

test('botItems: no rows in a language the bot does not talk in; a bot naming no languages gets every language', () => {
  assert.deepEqual(botItems(chat.bots[0], 'es'), []);
  assert.equal(botItems({ ...chat.bots[0], conversationLanguages: [] }, 'es').length, botItems(chat.bots[0], 'fr').length);
  assert.deepEqual(botItems(null, 'fr'), []);
});

test("botItems Go to translation: the dialog's Dialog Translations tab and its row, for a bot, a template and a block", () => {
  const msg = botItems(chat.bots[0], 'fr').find((r) => r.name === 'SFTL_Helper.Track_Widget: message 1');
  const built = buildGotoUrl(msg.goto, 'fr', 'en_US');
  assert.equal(built.path, `/chatbots/botBuilder.app#/bot/dialogs/translations?botId=${BOT_ID}&versionId=0X9cf0000006CzNCAU&dialogId=0Xdcf0000008BSxCAM`);
  assert.deepEqual([built.autofill.page, built.autofill.lang, built.autofill.rowType, built.autofill.rowIndex, built.autofill.translation], ['botTranslations', 'fr', 'Message', 1, 'Votre widget est en route et arrivera dans trois jours.']);
  const [tName, tMsg] = botItems(chat.bots[1], 'fr');
  assert.deepEqual(brief([tName]), [['Bot template SFTL Order Template: dialog Order welcome', 'SFTL_Order_Template.Order_Welcome', 'Order welcome', 'Accueil commande']]);
  assert.deepEqual([tMsg.name, tMsg.translation], ['SFTL_Order_Template.Order_Welcome: message 1', 'Bienvenue au service des commandes. Que puis-je faire pour vous ?']);
  assert.equal(tName.object, 'BotTemplate');
  assert.equal(buildGotoUrl(tName.goto, 'fr').path, `/chatbots/botBuilder.app#/template/dialogs/translations?dialogId=0Xdcf0000008BZNCA2&templateId=${TEMPLATE_ID}`);
  assert.equal(tName.goto.rowType, 'Dialog');
  const [bName] = botItems(chat.bots[2], 'fr');
  assert.deepEqual([bName.objectLabel, bName.object, bName.translation], ['Bot block SFTL Returns Block: dialog Return policy', 'BotBlock', 'Politique de retour']);
  assert.equal(buildGotoUrl(bName.goto, 'fr').path, `/chatbots/botBuilder.app#/block/dialogs/translations?versionId=${BLOCK_VERSION_ID}&dialogId=0Xdcf0000008BZPCA2&blockId=${BLOCK_ID}`);
  // A block whose version is not known has no dialog Ids: its rows are listed without Go to translation.
  const unknown = buildReportChat({ files, blocks: [{ fullName: 'SFTL_Returns_Block', id: BLOCK_ID }], dialogRows: [] }).bots[0];
  assert.ok(botItems(unknown, 'fr').every((r) => r.goto === null));
});

test('componentItems: the name, the title and each option in French; option 2 is missing', () => {
  const rows = componentItems(comp, 'fr');
  assert.ok(rows.every((r) => r.type === ITEM_TYPE.MESSAGING && r.objectLabel === 'Messaging component SFTL Widget Picker'));
  assert.deepEqual(
    rows.map((r) => [r.name, r.master, r.translation]),
    [
      ['SFTL_Widget_Picker', 'SFTL Widget Picker', 'Sélecteur de widget SFTL'],
      ['SFTL_Widget_Picker: Option 1 Title', 'Blue Widget', 'Widget bleu'],
      ['SFTL_Widget_Picker: Option 2 Title', 'Red Widget', null],
      ['SFTL_Widget_Picker: Title', 'Which widget do you need help with?', "Pour quel widget avez-vous besoin d'aide ?"],
    ]
  );
  // No rows in the component's own language; Spanish has no translations: every row missing.
  assert.deepEqual(componentItems(comp, 'en_US'), []);
  assert.ok(componentItems(comp, 'es').every((r) => !r.translated));
});

test('componentItems Go to translation: Translation Workbench → Messaging Component → the component → its part', () => {
  const [name, , , title] = componentItems(comp, 'fr');
  const built = buildGotoUrl(title.goto, 'fr', 'en_US');
  assert.equal(built.autofill.page, 'workbench');
  assert.deepEqual(
    [built.autofill.componentLabel, built.autofill.messageDef, built.autofill.messageDefLabel, built.autofill.messageDefPart, built.autofill.rows, built.autofill.lang],
    ['Messaging Component', '1mdcf000000PrcDAAS', 'SFTL Widget Picker', 'ConstantValues', ['Which widget do you need help with?'], 'fr']
  );
  assert.equal(name.goto.messageDefPart, 'MessageDefinitionLabel');
});

test('chat rows: counted per type, listed once in the org default language, not scoped by user access, no Save', () => {
  const items = [...chat.bots.flatMap((b) => botItems(b, 'fr')), ...componentItems(comp, 'fr')];
  const sum = summarize([{ code: 'fr', name: 'French' }], items);
  assert.equal(sum.languages[0].byType[ITEM_TYPE.BOT], items.filter((i) => i.type === ITEM_TYPE.BOT && !i.translated).length);
  assert.equal(sum.languages[0].byType[ITEM_TYPE.MESSAGING], 1);
  // A bot and a template of the same API name stay apart (the object is the Metadata type).
  assert.equal(new Set(masterItems(items, 'en_US').map((i) => `${i.object}|${i.name}`)).size, items.length);
  for (const i of [items[0], items.at(-1)]) {
    assert.equal(itemScope(i, {}, {}).scoped, false);
    assert.equal(saveTarget({ ...i, translated: false }), null);
  }
});

test('review: no rows in the primary language of a bot written in French', () => {
  const frBot = { ...chat.bots[0], conversationLanguages: ['fr', 'en_US'] };
  assert.deepEqual(botItems(frBot, 'fr'), []);
  assert.ok(botItems(frBot, 'en_US').length > 0);
});

test('review: a bot and a template of the same API name and dialog stay two rows in the org default view', () => {
  const tpl = { ...chat.bots[1], name: 'SFTL_Helper', dialogs: chat.bots[0].dialogs };
  const items = [...botItems(chat.bots[0], 'fr'), ...botItems(tpl, 'fr')];
  assert.equal(masterItems(items, 'en_US').length, items.length);
});
