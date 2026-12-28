// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Chatbots and messaging (issue #140, scratch org checked live Dec 2026). The fixtures are the scratch org's
// retrieve: a bot (5 dialogs), a messaging component (a title and 2 options) and the French Translations file cut
// to those two. Page hints are what targetCapture.js sends for the real element paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locate, detectAreas, needsOrgWideSearch, botIdsOf, botTranslationsPath, buildGotoUrl, SOURCE } from '../src/locator.js';
import { dialogGridRows, parseBot, parseBotTranslation, buildBot, componentConstants, buildComponents, pickBotVersion, parseBotPart, parseBotPartTranslation, buildBotPart } from '../src/chatApi.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/chat/${name}`, import.meta.url), 'utf8');
const BOT_XML = fixture('SFTL_Helper.bot');
const COMP_XML = fixture('SFTL_Widget_Picker.conversationMessageDefinition');
const FR_XML = fixture('fr.translation');

const BOT_ID = '0Xx000000000001AAA';
const VERSION_ID = '0X9000000000001AAA';
const dialogRows = [
  { Id: '0Xd000000000001AAA', DeveloperName: 'Welcome' },
  { Id: '0Xd000000000002AAA', DeveloperName: 'Main_Menu' },
  { Id: '0Xd000000000003AAA', DeveloperName: 'Track_Widget' },
  { Id: '0Xd000000000004AAA', DeveloperName: 'Transfer_To_Agent' },
  { Id: '0Xd000000000005AAA', DeveloperName: 'Confused' },
];
const botFiles = new Map([
  ['bots/SFTL_Helper.bot', BOT_XML],
  ['translations/fr.translation', FR_XML],
]);
const bot = buildBot({ id: BOT_ID, name: 'SFTL_Helper', versionId: VERSION_ID, versionNumber: 1 }, botFiles, dialogRows);
const components = buildComponents(
  new Map([
    ['conversationMessageDefinitions/SFTL_Widget_Picker.conversationMessageDefinition', COMP_XML],
    ['translations/fr.translation', FR_XML],
  ])
);
const COMP_ID = '1md000000000001AAA';

const baseOrg = {
  userLanguage: 'en_US',
  defaultLanguage: 'en_US',
  labelTranslations: [],
  objects: [{ name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false }],
  tabs: [],
  apps: [],
  validationRules: [],
  customLabels: [{ Id: '101D00000000070', Name: 'Demo_Confused', MasterLabel: 'Demo_Confused', NamespacePrefix: null, Value: 'Confused', Language: 'en_US' }],
};
const org = { ...baseOrg, bot, messagingComponents: components };
const run = (text, hints, o = org) => locate({ text, org: o, describes: [], hints });
const builder = (chatPart, chatDialogId = '0Xd000000000003AAA') => ({ tags: ['lightning-formatted-rich-text', 'builder_service_chatbots-step-preview-message'], chat: 'bot', chatPart, chatDialogId });
const compPage = { tags: ['span', 'div'], chat: 'messagingComponent', chatComponent: 'SFTL Widget Picker', chatComponentId: COMP_ID };
const conversation = (chatSender, chatSenderName = null, chatPart = 'message') => ({ tags: ['span', 'div', 'li'], chat: 'conversation', chatPart, chatSender, chatSenderName });

// ---------- chatApi: the retrieve's files ----------

test('parseBot: the label, its version and 5 dialogs with their messages in builder order', () => {
  const b = parseBot(BOT_XML);
  assert.equal(b.label, 'SFTL Helper');
  assert.deepEqual(b.versions.map((v) => v.name), ['v1']);
  assert.deepEqual(b.versions[0].dialogs.map((d) => d.label), ['Welcome', 'Main Menu', 'Track my widget', 'Talk to a person', 'Confused']);
  const confused = b.versions[0].dialogs.find((d) => d.name === 'Confused');
  assert.deepEqual(confused.messages.map((m) => m.id), ['m4a1b2c3', 'm9a1b2c3']);
  assert.equal(b.versions[0].dialogs.find((d) => d.name === 'Main_Menu').messages.length, 0);
});

test('parseBotTranslation: one bot of the Translations file; another bot gives null', () => {
  const t = parseBotTranslation(FR_XML, 'SFTL_Helper');
  assert.equal(t.versions.v1.Track_Widget.label, 'Suivre mon widget');
  assert.equal(t.versions.v1.Track_Widget.messages.m2a1b2c3, 'Votre widget est en route et arrivera dans trois jours.');
  assert.equal(parseBotTranslation(FR_XML, 'Other_Bot'), null);
});

test('buildBot: dialog Ids from ConversationDefinitionDialog, French per dialog, the bot languages', () => {
  assert.equal(bot.label, 'SFTL Helper');
  assert.equal(bot.version, 'v1');
  assert.deepEqual(bot.languages, ['fr']);
  const track = bot.dialogs.find((d) => d.name === 'Track_Widget');
  assert.equal(track.id, '0Xd000000000003AAA');
  assert.equal(track.translations.fr.label, 'Suivre mon widget');
  assert.deepEqual(bot.dialogs.find((d) => d.name === 'Transfer_To_Agent').translations, {});
  assert.equal(buildBot({ id: BOT_ID, name: 'Missing', versionId: VERSION_ID, versionNumber: 1 }, botFiles), null);
});

test('componentConstants: the title and each option by its Translations name', () => {
  assert.deepEqual(componentConstants(COMP_XML), [
    { name: 'Constants.Options.ListItem.1.Title', text: 'Blue Widget' },
    { name: 'Constants.Options.ListItem.2.Title', text: 'Red Widget' },
    { name: 'Constants.Title', text: 'Which widget do you need help with?' },
  ]);
});

test('buildComponents: an untranslated constant (returned with its primary text) is not a translation', () => {
  assert.equal(components.length, 1);
  const c = components[0];
  assert.equal(c.label, 'SFTL Widget Picker');
  assert.equal(c.language, 'en_US');
  assert.equal(c.translations.fr.label, 'Sélecteur de widget SFTL');
  assert.deepEqual(c.translations.fr.constants, {
    'Constants.Options.ListItem.1.Title': 'Widget bleu',
    'Constants.Title': "Pour quel widget avez-vous besoin d'aide ?",
  });
});

// ---------- the bot builder ----------

test('botIdsOf: the bot, version and dialog from the builder address; other pages give null', () => {
  const url = `https://x.my.salesforce-setup.com/chatbots/botBuilder.app?SetupDomainProbePassed=true#/bot/dialogs/detail?botId=${BOT_ID}&versionId=${VERSION_ID}&dialogId=0Xd000000000003AAA`;
  assert.deepEqual(botIdsOf(['https://x.lightning.force.com/lightning/page/home', url]), { kind: 'bot', botId: BOT_ID, templateId: null, blockId: null, versionId: VERSION_ID, dialogId: '0Xd000000000003AAA' });
  assert.equal(botIdsOf(['https://x.lightning.force.com/lightning/page/home']), null);
  assert.equal(botTranslationsPath({ botId: BOT_ID, versionId: VERSION_ID, dialogId: 'D1' }), `/chatbots/botBuilder.app#/bot/dialogs/translations?botId=${BOT_ID}&versionId=${VERSION_ID}&dialogId=D1`);
  assert.equal(botTranslationsPath({ botId: BOT_ID, versionId: VERSION_ID }), `/chatbots/botBuilder.app#/bot/dialogs/detail?botId=${BOT_ID}&versionId=${VERSION_ID}`);
});

test('detectAreas: the chat hints; chat pages need no org-wide search', () => {
  assert.ok(detectAreas(builder('message')).has('chatbot'));
  assert.ok(detectAreas(compPage).has('messagingComponent'));
  assert.ok(detectAreas(conversation('person')).has('conversation'));
  assert.ok(!detectAreas({ tags: ['span'] }).has('chatbot'));
  assert.equal(needsOrgWideSearch(run('Your widget is on its way and will arrive in three days.', builder('message')), 'Your widget is on its way and will arrive in three days.'), false);
});

test('bot message on the canvas: its Dialog Translations row, translated into French', () => {
  const r = run('Your widget is on its way and will arrive in three days.', builder('message')).results[0];
  assert.equal(r.key, 'bot:SFTL_Helper.Track_Widget.m2a1b2c3');
  assert.equal(r.source, SOURCE.BOT_BUILDER);
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.title, 'Bot SFTL Helper: dialog Track my widget');
  assert.equal(r.subtitle, 'A message of this dialog');
  assert.deepEqual(r.steps, [
    'Setup → Einstein Bots → SFTL Helper → Open in builder (Version 1)',
    'Dialog: Track my widget',
    'Language list at the top of the builder: the language you translate into',
    'Dialog Translations tab',
    'Find the row: Message | Bot Says, "Your widget is on its way and will arrive in three days."',
  ]);
  assert.deepEqual(r.goto, {
    page: 'botTranslations',
    kind: 'bot',
    botId: BOT_ID,
    versionId: VERSION_ID,
    dialogId: '0Xd000000000003AAA',
    rowIndex: 1,
    rowCount: 2,
    rowType: 'Message',
    text: 'Your widget is on its way and will arrive in three days.',
    translations: { fr: 'Votre widget est en route et arrivera dans trois jours.' },
  });
  assert.ok(r.notes.includes('Translated into: French.'));
});

test('second message of a dialog: row 3 (after the dialog name and message 1), no translations yet', () => {
  const r = run('You can also type Help at any time.', builder('message', '0Xd000000000005AAA')).results[0];
  assert.equal(r.subtitle, 'A message of this dialog (message 2 of 2)');
  assert.match(r.steps[4], /^Find the row: Message \| Bot Says \(row 3 of 3\)/);
  assert.equal(r.goto.rowIndex, 2);
  assert.ok(r.notes.includes('No translations yet: the bot shows this text in every language.'));
});

test('the French text of a message (the builder in French): the same row, named as its French translation', () => {
  const r = run('Votre widget est en route et arrivera dans trois jours.', builder('translation')).results[0];
  assert.equal(r.key, 'bot:SFTL_Helper.Track_Widget.m2a1b2c3');
  assert.ok(r.notes.includes("The text is this row's French translation."));
  const fr = run('Votre widget est en route et arrivera dans trois jours.', builder('message'), { ...org, userLanguage: 'fr' }).results[0];
  assert.ok(fr.notes.includes("You view Salesforce in French: the bot shows this row's French translation."));
});

test('dialog name in the dialog list: the Dialog Name row (row 1); a custom label with the same words is demoted', () => {
  const res = run('Confused', builder('dialog', null)).results;
  const r = res[0];
  assert.equal(r.key, 'bot:SFTL_Helper.Confused.name');
  assert.equal(r.subtitle, 'The name of this dialog');
  assert.equal(r.goto.rowIndex, 0);
  assert.equal(r.goto.rowType, 'Dialog');
  assert.equal(r.goto.dialogId, '0Xd000000000005AAA');
  const label = res.find((x) => x.source === SOURCE.CUSTOM_LABEL);
  assert.ok(!label || label.confidence === 'partial');
});

test("the builder's own text (Next Step, a column name of Dialog Translations) is Salesforce text", () => {
  const r = run('Wait for customer input', builder('builder')).results[0];
  assert.equal(r.key, 'sfdctext:botBuilder');
  assert.equal(r.source, SOURCE.SALESFORCE);
  assert.equal(run('Dialog Step Type', builder('translation')).results[0].key, 'sfdctext:botBuilder');
});

test('a text that is not in the saved bot, or a bot not read: where bot text is translated, as context', () => {
  const r = run('A message typed but not saved yet', builder('message')).results[0];
  assert.equal(r.key, 'area:chatbot');
  assert.equal(r.confidence, 'context');
  assert.match(r.notes[0], /Save the bot, then click Refresh/);
  const unread = run('Your widget is on its way and will arrive in three days.', builder('message'), { ...org, bot: null, botUnread: 'INSUFFICIENT_ACCESS' }).results[0];
  assert.equal(unread.key, 'area:chatbot');
  assert.equal(unread.notes[0], 'The bot was not read: INSUFFICIENT_ACCESS');
});

test('Go to translation: the Dialog Translations tab, with the language and the row to mark', () => {
  const r = run('Your widget is on its way and will arrive in three days.', builder('message')).results[0];
  const g = buildGotoUrl(r.goto, 'fr', 'en_US');
  assert.equal(g.path, `/chatbots/botBuilder.app#/bot/dialogs/translations?botId=${BOT_ID}&versionId=${VERSION_ID}&dialogId=0Xd000000000003AAA`);
  assert.deepEqual(g.autofill, { page: 'botTranslations', kind: 'bot', lang: 'fr', rowIndex: 1, rowCount: 2, rowType: 'Message', text: 'Your widget is on its way and will arrive in three days.', translation: 'Votre widget est en route et arrivera dans trois jours.', dialogId: '0Xd000000000003AAA' });
  // No translation in that language: the row is found by its place.
  assert.equal(buildGotoUrl(r.goto, 'de', 'en_US').autofill.translation, null);
});

// ---------- the messaging component page ----------

test('messaging component title: Translation Workbench → Messaging Component → the component → Constant Values', () => {
  const r = run('Which widget do you need help with?', compPage).results[0];
  assert.equal(r.key, 'msgcomp:SFTL_Widget_Picker.Constants.Title');
  assert.equal(r.source, SOURCE.WORKBENCH);
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.title, 'Messaging component SFTL Widget Picker');
  assert.equal(r.subtitle, 'The title of this messaging component');
  assert.ok(r.steps.includes('Setup Component: Messaging Component'));
  assert.ok(r.steps.includes('Messaging Component: SFTL Widget Picker'));
  assert.ok(r.steps.includes('Object: Constant Values'));
  assert.equal(r.goto.messageDef, COMP_ID);
  assert.equal(r.goto.messageDefPart, 'ConstantValues');
  assert.equal(r.goto.component, 'ConversationMessageDefinition');
  assert.ok(r.notes.includes('Translated into: French.'));
});

test('messaging component option: "Option 1 of this messaging component"; option 2 has no translation', () => {
  const r = run('Blue Widget', compPage).results[0];
  assert.equal(r.subtitle, 'Option 1 of this messaging component');
  assert.ok(r.notes.includes('Option 1 of the component (constant Constants.Options.ListItem.Title).'));
  const red = run('Red Widget', compPage).results[0];
  assert.ok(red.notes.includes('No translations yet: the component sends this text in every language.'));
});

test('messaging component name and its French translation: Object Messaging Component Name', () => {
  const r = run('SFTL Widget Picker', compPage).results[0];
  assert.equal(r.key, 'msgcomp:SFTL_Widget_Picker.name');
  assert.ok(r.steps.includes('Object: Messaging Component Name'));
  assert.equal(r.goto.messageDefPart, 'MessageDefinitionLabel');
  const fr = run('Sélecteur de widget SFTL', compPage).results[0];
  assert.equal(fr.key, 'msgcomp:SFTL_Widget_Picker.name');
  assert.ok(fr.notes.includes("The text is this row's French translation."));
});

test('messaging component page: its own text is Salesforce text; components not read give the Workbench as context', () => {
  assert.equal(run('API Name', compPage).results[0].key, 'sfdctext:messagingComponentPage');
  const r = run('Blue Widget', compPage, { ...org, messagingComponents: null, messagingUnread: 'Retrieve failed' }).results[0];
  assert.equal(r.key, 'area:messagingComponent');
  assert.equal(r.confidence, 'context');
  assert.equal(r.notes[0], 'The messaging components were not read: Retrieve failed');
});

// ---------- the agent's conversation ----------

const chatBots = [{ Id: BOT_ID, DeveloperName: 'SFTL_Helper', MasterLabel: 'SFTL Helper' }];

test('conversation: a message the customer typed is record data', () => {
  const r = run('Where is my blue widget?', conversation('person', 'SFTL Test Customer')).results[0];
  assert.equal(r.key, 'chat:personMessage');
  assert.equal(r.source, SOURCE.NOT_TRANSLATABLE);
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.title, 'Record data: a message the customer typed');
});

test('conversation: a message the agent typed is record data (its sender is no bot)', () => {
  const r = run('Hello, I can help you with your widget.', conversation('outbound', 'Ana Agent'), { ...org, chatBots, chatSenderIsUser: true }).results[0];
  assert.equal(r.key, 'chat:personMessage');
  assert.equal(r.title, 'Record data: a message the agent typed');
});

test('conversation: an automatic message (its sender is no user and no bot) is not called typed by an agent', () => {
  const r = run('Thanks for reaching out, we will be right with you.', conversation('outbound', 'Support Channel'), { ...org, chatBots, chatSenderIsUser: false }).results[0];
  assert.equal(r.key, 'area:conversation');
  assert.equal(r.confidence, 'context');
  assert.match(r.notes[0], /Support Channel is not a bot or a user of this org/);
});

test("conversation: the bot's message, in English or French, names its Dialog Translations row", () => {
  const o = { ...org, chatBots };
  assert.equal(run('Your widget is on its way and will arrive in three days.', conversation('outbound', 'SFTL Helper'), o).results[0].key, 'bot:SFTL_Helper.Track_Widget.m2a1b2c3');
  const fr = run('Votre widget est en route et arrivera dans trois jours.', conversation('outbound', 'SFTL Helper'), o).results[0];
  assert.equal(fr.key, 'bot:SFTL_Helper.Track_Widget.m2a1b2c3');
  assert.equal(fr.goto.page, 'botTranslations');
});

test('conversation: a messaging component sent by the bot names its Workbench row (no component Id there)', () => {
  const r = run("Pour quel widget avez-vous besoin d'aide ?", conversation('outbound', 'SFTL Helper'), { ...org, chatBots }).results[0];
  assert.equal(r.key, 'msgcomp:SFTL_Widget_Picker.Constants.Title');
  assert.equal(r.goto.messageDef, null);
  assert.equal(r.goto.messageDefLabel, 'SFTL Widget Picker');
});

test("conversation: a bot text not in its dialogs, Salesforce's notices, and the sender line", () => {
  const ctx = run('Your order 00012 ships today.', conversation('outbound', 'SFTL Helper'), { ...org, chatBots }).results[0];
  assert.equal(ctx.key, 'area:conversation');
  assert.equal(ctx.title, 'A message the bot SFTL Helper sent');
  assert.equal(run('Chat started', conversation('system', null)).results[0].key, 'sfdctext:conversation');
  const meta = run('SFTL Helper • 6:44 AM', conversation('outbound', 'SFTL Helper', 'meta')).results[0];
  assert.equal(meta.key, 'chat:meta');
  assert.equal(meta.source, SOURCE.NOT_TRANSLATABLE);
});

// ---------- review fixes ----------

test("parseBot: the bot's own label, not a context variable's that comes before it", () => {
  const xml = BOT_XML.replace('<botMlDomain>', '<contextVariables><contextVariableMappings><fieldName>MessagingSession.Id</fieldName></contextVariableMappings><dataType>Id</dataType><developerName>RoutableId</developerName><label>Routable Id</label></contextVariables>\n    <botMlDomain>');
  assert.ok(xml.indexOf('Routable Id') < xml.lastIndexOf('<label>SFTL Helper</label>'));
  assert.equal(parseBot(xml).label, 'SFTL Helper');
});

test('pickBotVersion: the address version; else the active one; else the newest', () => {
  const versions = [
    { Id: '0X9000000000001AAA', VersionNumber: 1, Status: 'Active' },
    { Id: '0X9000000000002AAA', VersionNumber: 2, Status: 'Inactive' },
  ];
  assert.equal(pickBotVersion(versions, '0X9000000000002').Id, '0X9000000000002AAA');
  assert.equal(pickBotVersion(versions, null).Id, '0X9000000000001AAA');
  assert.equal(pickBotVersion(versions.map((v) => ({ ...v, Status: 'Inactive' })), null).Id, '0X9000000000002AAA');
  assert.equal(pickBotVersion([], null), null);
});

test("messaging component page: a text of another component gets no page Id (it is found by that component's name)", () => {
  const other = { ...components[0], name: 'Other_Picker', label: 'Other Picker', constants: [{ name: 'Constants.Title', text: 'Pick a gadget' }], translations: {} };
  const o = { ...org, messagingComponents: [...components, other] };
  const r = run('Pick a gadget', compPage, o).results[0];
  assert.equal(r.title, 'Messaging component Other Picker');
  assert.equal(r.goto.messageDef, null);
  assert.equal(r.goto.messageDefLabel, 'Other Picker');
  assert.equal(run('Blue Widget', compPage, o).results[0].goto.messageDef, COMP_ID);
});

// ---------- bot templates and bot blocks (issue #145) ----------
// Fixtures: the scratch org's retrieve of a template (2 dialogs), a block (1 dialog, version "Published") and the
// French Translations file cut to them, after French was added in each one's Overview → Conversation Languages.

const TEMPLATE_XML = fixture('SFTL_Order_Template.botTemplate');
const BLOCK_XML = fixture('SFTL_Returns_Block.botBlock');
const FR_PARTS_XML = fixture('fr-parts.translation');
const TEMPLATE_ID = '1qocf0000001KO5AAM';
const BLOCK_ID = '0w0cf000000006TAAQ';
const BLOCK_VERSION_ID = '0xRcf0000000H2TEAU';
const template = buildBotPart(
  { kind: 'template', id: TEMPLATE_ID, name: 'SFTL_Order_Template' },
  new Map([
    ['botTemplates/SFTL_Order_Template.botTemplate', TEMPLATE_XML],
    ['translations/fr.translation', FR_PARTS_XML],
  ]),
  [
    { Id: '0Xdcf0000008BZNCA2', DeveloperName: 'Order_Welcome' },
    { Id: '0Xdcf0000008BZOCA2', DeveloperName: 'Order_Status' },
  ]
);
const block = buildBotPart(
  { kind: 'block', id: BLOCK_ID, name: 'SFTL_Returns_Block', versionId: BLOCK_VERSION_ID },
  new Map([
    ['botBlocks/SFTL_Returns_Block.botBlock', BLOCK_XML],
    ['translations/fr.translation', FR_PARTS_XML],
  ]),
  [{ Id: '0Xdcf0000008BZPCA2', DeveloperName: 'Return_Policy' }]
);
const tplBuilder = (chatPart, chatDialogId = '0Xdcf0000008BZNCA2') => ({ ...builder(chatPart, chatDialogId) });

test('parseBotPart: a template holds its dialogs; a block holds them in its version "Published"', () => {
  const t = parseBotPart('template', TEMPLATE_XML);
  assert.equal(t.label, 'SFTL Order Template');
  assert.deepEqual(t.versions[0].dialogs.map((d) => [d.name, d.label, d.messages.map((m) => m.id)]), [
    ['Order_Welcome', 'Order welcome', ['t1a1b2c3']],
    ['Order_Status', 'Order status', ['t2a1b2c3']],
  ]);
  const b = parseBotPart('block', BLOCK_XML);
  assert.equal(b.label, 'SFTL Returns Block');
  assert.deepEqual(b.versions.map((v) => [v.name, v.dialogs.map((d) => d.label)]), [['Published', ['Return policy']]]);
});

test("parseBotPartTranslation: one template's or block's French; another name or kind gives null", () => {
  assert.equal(parseBotPartTranslation('template', FR_PARTS_XML, 'SFTL_Order_Template').versions[''].Order_Welcome.label, 'Accueil commande');
  assert.equal(parseBotPartTranslation('block', FR_PARTS_XML, 'SFTL_Returns_Block').versions.Published.Return_Policy.messages.b1a1b2c3, 'Vous pouvez retourner un widget sous trente jours.');
  assert.equal(parseBotPartTranslation('template', FR_PARTS_XML, 'SFTL_Returns_Block'), null);
  // The bots' Translations file has no template or block.
  assert.equal(parseBotPartTranslation('block', FR_XML, 'SFTL_Returns_Block'), null);
});

test('buildBotPart: dialog Ids, French per dialog, the languages; a missing file gives null', () => {
  assert.equal(template.kind, 'template');
  assert.deepEqual(template.languages, ['fr']);
  assert.equal(template.dialogs[0].id, '0Xdcf0000008BZNCA2');
  assert.equal(template.dialogs[0].translations.fr.label, 'Accueil commande');
  assert.deepEqual(template.dialogs[1].translations, {});
  assert.equal(block.version, 'Published');
  assert.equal(block.versionId, BLOCK_VERSION_ID);
  assert.equal(block.dialogs[0].translations.fr.label, 'Politique de retour');
  assert.equal(buildBotPart({ kind: 'block', id: BLOCK_ID, name: 'Other' }, new Map()), null);
});

test('botIdsOf: a bot template and a bot block from the builder address', () => {
  const host = 'https://x.my.salesforce-setup.com/chatbots/botBuilder.app';
  assert.deepEqual(botIdsOf([`${host}#/template/dialogs/detail?dialogId=0Xdcf0000008BZNCA2&templateId=${TEMPLATE_ID}`]), {
    kind: 'template',
    botId: null,
    templateId: TEMPLATE_ID,
    blockId: null,
    versionId: null,
    dialogId: '0Xdcf0000008BZNCA2',
  });
  assert.deepEqual(botIdsOf([`${host}#/block/overview?versionId=${BLOCK_VERSION_ID}&blockId=${BLOCK_ID}`]), {
    kind: 'block',
    botId: null,
    templateId: null,
    blockId: BLOCK_ID,
    versionId: BLOCK_VERSION_ID,
    dialogId: null,
  });
  assert.equal(
    botTranslationsPath({ kind: 'template', templateId: TEMPLATE_ID, dialogId: 'D1' }),
    `/chatbots/botBuilder.app#/template/dialogs/translations?dialogId=D1&templateId=${TEMPLATE_ID}`
  );
  assert.equal(
    botTranslationsPath({ kind: 'block', blockId: BLOCK_ID, versionId: BLOCK_VERSION_ID, dialogId: 'D1' }),
    `/chatbots/botBuilder.app#/block/dialogs/translations?versionId=${BLOCK_VERSION_ID}&dialogId=D1&blockId=${BLOCK_ID}`
  );
});

test('bot template message: its Dialog Translations row in the template, translated into French', () => {
  const r = run('Welcome to the order desk. What can I do for you?', tplBuilder('message'), { ...org, bot: template }).results[0];
  assert.equal(r.key, 'template:SFTL_Order_Template.Order_Welcome.t1a1b2c3');
  assert.equal(r.source, SOURCE.BOT_BUILDER);
  assert.equal(r.confidence, 'confirmed');
  assert.equal(r.title, 'Bot template SFTL Order Template: dialog Order welcome');
  assert.deepEqual(r.steps, [
    'Setup → Einstein Bots → Bot Templates tab → SFTL Order Template (opens the bot builder)',
    'Dialog: Order welcome',
    'Language list at the top of the builder: the language you translate into',
    'Dialog Translations tab',
    'Find the row: Message | Bot Says, "Welcome to the order desk. What can I do for you?"',
  ]);
  assert.equal(r.url, `/chatbots/botBuilder.app#/template/dialogs/translations?dialogId=0Xdcf0000008BZNCA2&templateId=${TEMPLATE_ID}`);
  assert.ok(r.notes.includes('Translated into: French.'));
  assert.ok(r.notes.some((n) => /Overview → Conversation Languages/.test(n)));
  const g = buildGotoUrl(r.goto, 'fr', 'en_US');
  assert.equal(g.path, r.url);
  assert.deepEqual(g.autofill, {
    page: 'botTranslations',
    kind: 'template',
    lang: 'fr',
    rowIndex: 1,
    rowCount: 2,
    rowType: 'Message',
    text: 'Welcome to the order desk. What can I do for you?',
    translation: 'Bienvenue au service des commandes. Que puis-je faire pour vous ?',
    dialogId: '0Xdcf0000008BZNCA2',
  });
});

test('bot template dialog name in French (the builder in French): the Dialog Name row; an untranslated one too', () => {
  const r = run('Accueil commande', tplBuilder('dialog', null), { ...org, bot: template, userLanguage: 'fr' }).results[0];
  assert.equal(r.key, 'template:SFTL_Order_Template.Order_Welcome.name');
  assert.ok(r.steps.includes('Find the row: Dialog | Dialog Name, "Order welcome"'));
  assert.ok(r.notes.some((n) => /French translation/.test(n)));
  const s = run('Order status', tplBuilder('dialog', null), { ...org, bot: template }).results[0];
  assert.equal(s.key, 'template:SFTL_Order_Template.Order_Status.name');
  assert.ok(s.notes.includes('No translations yet: this text is the same in every language.'));
});

test('bot block message and dialog name: its Dialog Translations row in the block', () => {
  const r = run('You can return a widget within thirty days.', tplBuilder('message', '0Xdcf0000008BZPCA2'), { ...org, bot: block }).results[0];
  assert.equal(r.key, 'block:SFTL_Returns_Block.Return_Policy.b1a1b2c3');
  assert.equal(r.title, 'Bot block SFTL Returns Block: dialog Return policy');
  assert.equal(r.steps[0], 'Setup → Einstein Bots → Bot Blocks tab → SFTL Returns Block (opens the bot builder)');
  assert.equal(r.url, `/chatbots/botBuilder.app#/block/dialogs/translations?versionId=${BLOCK_VERSION_ID}&dialogId=0Xdcf0000008BZPCA2&blockId=${BLOCK_ID}`);
  assert.equal(buildGotoUrl(r.goto, 'fr', 'en_US').autofill.translation, 'Vous pouvez retourner un widget sous trente jours.');
  assert.equal(buildGotoUrl(r.goto, 'fr', 'en_US').autofill.kind, 'block');
  const n = run('Politique de retour', tplBuilder('dialog', null), { ...org, bot: block }).results[0];
  assert.equal(n.key, 'block:SFTL_Returns_Block.Return_Policy.name');
  assert.equal(n.goto.rowIndex, 0);
});

test('bot template or block not read, or a text not in it: context named for the template or block', () => {
  const c = run('Some new text', tplBuilder('message'), { ...org, bot: template }).results.find((x) => x.key === 'area:chatbot');
  assert.equal(c.title, 'Bot template SFTL Order Template');
  assert.match(c.notes[0], /not a dialog name or message of the bot template as saved/);
  assert.equal(c.url, `/chatbots/botBuilder.app#/template/dialogs/detail?templateId=${TEMPLATE_ID}`);
  const u = run('Some new text', tplBuilder('message'), { ...org, bot: null, botKind: 'block', botUnread: 'this org has no bot block with the Id in the page address.' }).results.find((x) => x.key === 'area:chatbot');
  assert.equal(u.title, 'Einstein bot block');
  assert.equal(u.notes[0], 'The bot block was not read: this org has no bot block with the Id in the page address.');
});

// Issue #2: a question's retry messages and static choices are rows on the Dialog Translations tab, after its prompt.
// Dialog as saved in the scratch org (Pick a color): the tab shows Dialog, Message, Question Bot Asks, Retry #1,
// Choice #1, Choice #2, Message.
const PICK_COLOR = `<botDialogs>
  <botSteps><botMessages><message>Let us pick a widget color.</message><messageIdentifier>q1</messageIdentifier></botMessages><type>Message</type></botSteps>
  <botSteps><botVariableOperation>
    <botMessages><message>Which color do you want?</message><messageIdentifier>q2</messageIdentifier></botMessages>
    <botQuickReplyOptions><literalValue>Blue</literalValue><quickReplyOptionIdentifier>o1</quickReplyOptionIdentifier></botQuickReplyOptions>
    <botQuickReplyOptions><literalValue>Green</literalValue><quickReplyOptionIdentifier>o2</quickReplyOptionIdentifier></botQuickReplyOptions>
    <retryMessages><message>Please pick Blue or Green.</message><messageIdentifier>q3</messageIdentifier></retryMessages>
    <type>Collect</type></botVariableOperation><type>VariableOperation</type></botSteps>
  <botSteps><botMessages><message>Thanks, your color is saved.</message><messageIdentifier>q4</messageIdentifier></botMessages><type>Message</type></botSteps>
  <developerName>Pick_Color</developerName><label>Pick a color</label>
</botDialogs>`;

test('issue #2: dialog rows in the tab order: prompt, retries, then choices', () => {
  assert.deepEqual(dialogGridRows(PICK_COLOR), ['q1', 'q2', 'q3', 'choice:o1', 'choice:o2', 'q4']);
  assert.deepEqual(dialogGridRows('<botDialogs><botSteps><botMessages><message>Hi</message><messageIdentifier>m1</messageIdentifier></botMessages></botSteps></botDialogs>'), ['m1']);
});

test('issue #2: the message after a question goes to its real row, and the row count matches the tab', async () => {
  const xml = `<Bot><label>Colors</label><botVersions><fullName>v1</fullName>${PICK_COLOR}</botVersions></Bot>`;
  const bot = buildBot({ id: '0Xx000000000001AAA', name: 'Colors', versionId: '0X9000000000001AAA', versionNumber: 1 }, new Map([['bots/Colors.bot', xml]]), [{ DeveloperName: 'Pick_Color', Id: '0Xd000000000009AAA' }]);
  const d = bot.dialogs[0];
  assert.equal(d.rows.length, 6);
  assert.equal(1 + d.rows.indexOf('q4'), 6);
  const r = run('Thanks, your color is saved.', builder('message', '0Xd000000000009AAA'), { ...org, bot }).results[0];
  assert.equal(r.goto.rowIndex, 6);
  assert.equal(r.goto.rowCount, 7);
  assert.match(r.steps[4], /\(row 7 of 7\)/);
});;

// ---------- a conversation whose sources were not read (issue #119) ----------

const NO_BOTS = 'this needs the View Setup and Configuration permission, or this org does not have the feature.';
const NO_METADATA = 'this needs the Modify Metadata Through Metadata API Functions permission (or Modify All Data).';
const card = (sender, o) => run('Your order 00012 ships today.', conversation('outbound', sender), { ...org, ...o }).results[0];
const said = (r) => [r.title, r.subtitle, ...r.notes].join('\n');

test('#119: bot list not read: the card names it and the permission, and says nothing about the bots', () => {
  const r = card('SFTL Helper', { bot: null, chatBots: null, botListUnread: NO_BOTS, chatSenderIsUser: false });
  assert.equal(r.key, 'area:conversation');
  assert.equal(r.title, 'A message sent to the customer');
  assert.equal(r.subtitle, 'Not a messaging component');
  assert.equal(r.notes[0], `The bots were not read: ${NO_BOTS}`);
  assert.match(said(r), /SFTL Helper is not a user of this org\./);
  assert.doesNotMatch(said(r), /dialog name or message of the bot|not a bot|Messaging Settings/);
});

test("#119: the sender's bot not read: nothing is said about its dialogs", () => {
  const r = card('SFTL Helper', { bot: null, chatBots, botUnread: NO_METADATA });
  assert.equal(r.title, 'A message the bot SFTL Helper sent');
  assert.equal(r.subtitle, 'Not a messaging component');
  assert.deepEqual(r.notes, [`The bot SFTL Helper was not read: ${NO_METADATA}`]);
});

test('#119: components not read: the card names them, and says nothing about them', () => {
  const o = { chatBots, messagingComponents: null, messagingUnread: NO_METADATA };
  const fromBot = card('SFTL Helper', o);
  assert.equal(fromBot.subtitle, 'Not a dialog name or message of the bot as saved');
  assert.equal(fromBot.notes[0], `The messaging components were not read: ${NO_METADATA}`);
  const auto = card('Support Channel', { ...o, bot: null, chatSenderIsUser: false });
  assert.equal(auto.subtitle, 'This text could not be checked against the org');
  assert.equal(auto.notes[0], `The messaging components were not read: ${NO_METADATA}`);
  assert.match(auto.notes[1], /Support Channel is not a bot or a user of this org/);
  assert.doesNotMatch(said(auto), /not a messaging component/i);
});

test('#119: a user is not said to have typed the text when the components were not read', () => {
  for (const bots of [chatBots, null]) {
    const r = card('Ana Agent', { bot: null, chatBots: bots, chatSenderIsUser: true, messagingComponents: null });
    assert.equal(r.key, 'area:conversation');
    assert.equal(r.confidence, 'context');
    assert.match(said(r), /The messaging components were not read\./);
    assert.match(said(r), /Ana Agent is a user of this org\. Translation tools/);
    assert.doesNotMatch(said(r), /may have|the agent typed/);
  }
});

test('#119: bot list not read, components read: the agent still typed it, and the card names the bots as not read', () => {
  const r = card('Ana Agent', { bot: null, chatBots: null, botListUnread: NO_BOTS, chatSenderIsUser: true });
  assert.equal(r.title, 'Record data: a message the agent typed');
  assert.deepEqual(r.notes, [`The bots were not read: ${NO_BOTS}`]);
});

test('#119: user lookup failed: the card says so, and not that the sender is no user', () => {
  const r = card('Ana Agent', { bot: null, chatBots, chatSenderIsUser: null, usersUnread: 'your Salesforce user has no access to it.' });
  assert.equal(r.key, 'area:conversation');
  assert.equal(r.notes[0], 'The users were not read: your Salesforce user has no access to it.');
  assert.match(said(r), /Ana Agent is not a bot of this org\./);
  assert.doesNotMatch(said(r), /a user of this org/);
});

test('#119: a message with no sender name says nothing about the sender', () => {
  const r = card(null, { bot: null, chatBots, chatSenderIsUser: null });
  assert.equal(r.subtitle, 'Not a messaging component');
  assert.deepEqual(r.notes, ['An automatic message of the channel is set up in Setup → Messaging Settings → the channel.']);
});
