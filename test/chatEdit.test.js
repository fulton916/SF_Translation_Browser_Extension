// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Panel Edit on bot, bot template, bot block and messaging component cards (issue #16): the save target of each
// card, the Translations entry it sends, its read-back, and the save's read-first rules (seen live in a scratch
// org, Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locate } from '../src/locator.js';
import { buildBot, buildBotPart, buildComponents, messagePath } from '../src/chatApi.js';
import { workbenchTarget, loadWorkbenchEditor } from '../src/workbenchEdit.js';
import { workbenchEntry, readsFirst, saveWorkbenchTranslation, botDialogLabel, messagingComponentLabel, BOT_DIALOG_NAME_FIRST } from '../src/sfApi.js';
import { workbenchLimit } from '../src/workbenchLimits.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/chat/${name}`, import.meta.url), 'utf8');
const FR_XML = fixture('fr.translation');
const FR_PARTS_XML = fixture('fr-parts.translation');
const bot = buildBot(
  { id: '0Xx000000000001AAA', name: 'SFTL_Helper', versionId: '0X9000000000001AAA', versionNumber: 1 },
  new Map([
    ['bots/SFTL_Helper.bot', fixture('SFTL_Helper.bot')],
    ['translations/fr.translation', FR_XML],
  ]),
  [
    { Id: '0Xd000000000001AAA', DeveloperName: 'Welcome' },
    { Id: '0Xd000000000003AAA', DeveloperName: 'Track_Widget' },
    { Id: '0Xd000000000005AAA', DeveloperName: 'Confused' },
  ]
);
const template = buildBotPart(
  { kind: 'template', id: '1qocf0000001KO5AAM', name: 'SFTL_Order_Template' },
  new Map([
    ['botTemplates/SFTL_Order_Template.botTemplate', fixture('SFTL_Order_Template.botTemplate')],
    ['translations/fr.translation', FR_PARTS_XML],
  ]),
  [{ Id: '0Xdcf0000008BZNCA2', DeveloperName: 'Order_Welcome' }]
);
const block = buildBotPart(
  { kind: 'block', id: '0w0cf000000006TAAQ', name: 'SFTL_Returns_Block', versionId: '0xRcf0000000H2TEAU' },
  new Map([
    ['botBlocks/SFTL_Returns_Block.botBlock', fixture('SFTL_Returns_Block.botBlock')],
    ['translations/fr.translation', FR_PARTS_XML],
  ]),
  [{ Id: '0Xdcf0000008BZPCA2', DeveloperName: 'Return_Policy' }]
);
const components = buildComponents(
  new Map([
    ['conversationMessageDefinitions/SFTL_Widget_Picker.conversationMessageDefinition', fixture('SFTL_Widget_Picker.conversationMessageDefinition')],
    ['translations/fr.translation', FR_XML],
  ])
);
const org = { userLanguage: 'en_US', defaultLanguage: 'en_US', labelTranslations: [], objects: [], tabs: [], apps: [], validationRules: [], customLabels: [], messagingComponents: components };
const builder = (chatPart, chatDialogId) => ({ tags: ['lightning-formatted-rich-text'], chat: 'bot', chatPart, chatDialogId });
const card = (text, chatPart, o, dialogId = null) => locate({ text, org: { ...org, ...o }, describes: [], hints: builder(chatPart, dialogId) }).results[0];
const compCard = (text) => locate({ text, org, describes: [], hints: { tags: ['span'], chat: 'messagingComponent', chatComponent: 'SFTL Widget Picker', chatComponentId: '1md000000000001AAA' } }).results.find((r) => r.key.startsWith('msgcomp:'));

// A dialog as saved in the scratch org (Pick a color), with its step and question identifiers.
const PICK_COLOR = `<botDialogs>
  <botSteps><botMessages><message>Let us pick a widget color.</message><messageIdentifier>q1</messageIdentifier></botMessages><stepIdentifier>st1</stepIdentifier><type>Message</type></botSteps>
  <botSteps><botVariableOperation>
    <botMessages><message>Which color do you want?</message><messageIdentifier>q2</messageIdentifier></botMessages>
    <botQuickReplyOptions><literalValue>Blue</literalValue><quickReplyOptionIdentifier>o1</quickReplyOptionIdentifier></botQuickReplyOptions>
    <retryMessages><message>Please pick Blue or Green.</message><messageIdentifier>q3</messageIdentifier></retryMessages>
    <type>Collect</type><variableOperationIdentifier>vo1</variableOperationIdentifier></botVariableOperation><stepIdentifier>st2</stepIdentifier><type>VariableOperation</type></botSteps>
  <botSteps><botStepConditions><leftOperandName>Color</leftOperandName></botStepConditions>
    <botSteps><botMessages><message>Blue is a fine pick.</message><messageIdentifier>q4</messageIdentifier></botMessages><stepIdentifier>st4</stepIdentifier><type>Message</type></botSteps>
    <stepIdentifier>st3</stepIdentifier><type>Group</type></botSteps>
  <developerName>Pick_Color</developerName><label>Pick a color</label>
</botDialogs>`;

test('messagePath: a message, a question prompt and a message in a Group step, by their steps', () => {
  assert.deepEqual(messagePath(PICK_COLOR, 'q1'), { steps: [{ stepIdentifier: 'st1', type: 'Message' }], operation: null });
  assert.deepEqual(messagePath(PICK_COLOR, 'q2'), { steps: [{ stepIdentifier: 'st2', type: 'VariableOperation' }], operation: { type: 'Collect', variableOperationIdentifier: 'vo1' } });
  assert.deepEqual(messagePath(PICK_COLOR, 'q4'), { steps: [{ stepIdentifier: 'st3', type: 'Group' }, { stepIdentifier: 'st4', type: 'Message' }], operation: null });
  assert.equal(messagePath(PICK_COLOR, 'q3'), null, 'a retry message is not a <botMessages>');
  assert.equal(messagePath(PICK_COLOR, 'nope'), null);
  assert.equal(messagePath('<botDialogs><botSteps><botMessages><message>Hi</message><messageIdentifier>m1</messageIdentifier></botMessages><type>Message</type></botSteps></botDialogs>', 'm1'), null, 'a step without its identifier');
});

test('bot cards: Edit saves the dialog name or the message in the bot version, only in the languages the bot talks in', () => {
  const name = card('Track my widget', 'dialog', { bot }, '0Xd000000000003AAA');
  assert.deepEqual(workbenchTarget(name), { kind: 'botText', botKind: 'bot', name: 'SFTL_Helper', version: 'v1', dialog: 'Track_Widget', languages: ['fr'], part: 'label' });
  const msg = card('Sorry, I did not get that. Please pick an option.', 'message', { bot }, '0Xd000000000005AAA');
  assert.deepEqual(workbenchTarget(msg), {
    kind: 'botText',
    botKind: 'bot',
    name: 'SFTL_Helper',
    version: 'v1',
    dialog: 'Confused',
    languages: ['fr'],
    part: 'message',
    messageId: 'm4a1b2c3',
    steps: [{ stepIdentifier: 's18a1b2c3', type: 'Message' }],
    operation: null,
  });
  // A bot that talks in one language has nothing to translate; a package's bot keeps Go to translation.
  assert.equal(workbenchTarget({ ...name, chat: { ...name.chat, languages: ['en_US'] } }), null);
  assert.equal(workbenchTarget({ ...name, chat: { ...name.chat, name: 'acme__Helper' } }), null);
  assert.equal(workbenchTarget({ ...msg, chat: { ...msg.chat, path: null } }), null, 'a message whose place is unknown');
  // The languages are those of the file; none named: every language.
  assert.deepEqual(workbenchTarget({ ...name, chat: { ...name.chat, languages: [] } }).languages, []);
});

test('bot template and bot block cards: a template has no version, a block saves in its version', () => {
  const t = card('Welcome to the order desk. What can I do for you?', 'message', { bot: template }, '0Xdcf0000008BZNCA2');
  const tt = workbenchTarget(t);
  assert.equal(tt.botKind, 'template');
  assert.equal(tt.version, null);
  assert.equal(tt.messageId, 't1a1b2c3');
  const b = card('Return policy', 'dialog', { bot: block }, '0Xdcf0000008BZPCA2');
  assert.deepEqual(workbenchTarget(b), { kind: 'botText', botKind: 'block', name: 'SFTL_Returns_Block', version: 'Published', dialog: 'Return_Policy', languages: ['fr'], part: 'label' });
});

test('bot entries: the dialog name alone; a message in its steps, with the dialog name sent again', () => {
  const label = workbenchEntry({ kind: 'botText', botKind: 'bot', name: 'SFTL_Helper', version: 'v1', dialog: 'Welcome', part: 'label' }, 'fr', 'Bienvenue & salut');
  assert.equal(label.type, 'Translations');
  assert.equal(label.fullName, 'fr');
  assert.equal(
    label.xml,
    '<s:bots><s:botVersions><s:botDialogs><s:developerName>Welcome</s:developerName><s:label>Bienvenue &amp; salut</s:label></s:botDialogs><s:fullName>v1</s:fullName></s:botVersions><s:fullName>SFTL_Helper</s:fullName></s:bots>'
  );
  const q = { kind: 'botText', botKind: 'template', name: 'Colors', version: null, dialog: 'Pick_Color', part: 'message', messageId: 'q2', steps: [{ stepIdentifier: 'st2', type: 'VariableOperation' }], operation: { type: 'Collect', variableOperationIdentifier: 'vo1' }, label: 'Choisir' };
  assert.equal(
    workbenchEntry(q, 'fr', 'Quelle couleur ?').xml,
    '<s:botTemplates><s:botDialogs><s:botSteps><s:botVariableOperation><s:botMessages><s:message>Quelle couleur ?</s:message><s:messageIdentifier>q2</s:messageIdentifier></s:botMessages>' +
      '<s:type>Collect</s:type><s:variableOperationIdentifier>vo1</s:variableOperationIdentifier></s:botVariableOperation><s:stepIdentifier>st2</s:stepIdentifier><s:type>VariableOperation</s:type></s:botSteps>' +
      '<s:developerName>Pick_Color</s:developerName><s:label>Choisir</s:label></s:botDialogs><s:fullName>Colors</s:fullName></s:botTemplates>'
  );
  const grouped = { kind: 'botText', botKind: 'block', name: 'SFTL_Returns_Block', version: 'Published', dialog: 'Return_Policy', part: 'message', messageId: 'q4', steps: [{ stepIdentifier: 'st3', type: 'Group' }, { stepIdentifier: 'st4', type: 'Message' }], operation: null };
  assert.equal(
    workbenchEntry(grouped, 'fr', 'Bleu').xml,
    '<s:botBlocks><s:botBlockVersions><s:botDialogs><s:botSteps><s:botSteps><s:botMessages><s:message>Bleu</s:message><s:messageIdentifier>q4</s:messageIdentifier></s:botMessages><s:stepIdentifier>st4</s:stepIdentifier><s:type>Message</s:type></s:botSteps>' +
      '<s:stepIdentifier>st3</s:stepIdentifier><s:type>Group</s:type></s:botSteps><s:developerName>Return_Policy</s:developerName></s:botDialogs><s:fullName>Published</s:fullName></s:botBlockVersions><s:fullName>SFTL_Returns_Block</s:fullName></s:botBlocks>'
  );
  assert.throws(() => workbenchEntry({ ...grouped, steps: [{ stepIdentifier: '<x>', type: 'Message' }] }, 'fr', 'x'), /Unexpected step/);
  assert.throws(() => workbenchEntry({ ...grouped, botKind: 'agent' }, 'fr', 'x'), /cannot be saved/);
  assert.ok(readsFirst(grouped));
  assert.ok(!readsFirst({ ...grouped, part: 'label' }));
});

test('bot read-back: the dialog name and message of the bot, template or block named; none in the file is undefined', () => {
  const t = { kind: 'botText', botKind: 'bot', name: 'SFTL_Helper', version: 'v1', dialog: 'Track_Widget', part: 'label' };
  const read = (x, rec) => workbenchEntry(x, 'fr').read(rec);
  assert.equal(read(t, FR_XML), 'Suivre mon widget');
  assert.equal(read({ ...t, part: 'message', messageId: 'm2a1b2c3', steps: [{ stepIdentifier: 's14a1b2c3', type: 'Message' }] }, FR_XML), 'Votre widget est en route et arrivera dans trois jours.');
  assert.equal(read({ ...t, dialog: 'Confused' }, FR_XML), undefined, 'a dialog not translated is not in the file');
  assert.equal(read({ ...t, version: 'v2' }, FR_XML), undefined);
  assert.equal(botDialogLabel(FR_XML, t), 'Suivre mon widget');
  assert.equal(botDialogLabel(FR_XML, { ...t, dialog: 'Confused' }), null);
  assert.equal(read({ kind: 'botText', botKind: 'template', name: 'SFTL_Order_Template', dialog: 'Order_Welcome', part: 'label' }, FR_PARTS_XML), 'Accueil commande');
  assert.equal(read({ kind: 'botText', botKind: 'block', name: 'SFTL_Returns_Block', version: 'Published', dialog: 'Return_Policy', part: 'label' }, FR_PARTS_XML), 'Politique de retour');
});

test('messaging component cards: the name or a constant, with its primary text', () => {
  const title = compCard('Which widget do you need help with?');
  assert.deepEqual(workbenchTarget(title), { kind: 'messagingComponent', name: 'SFTL_Widget_Picker', master: 'Which widget do you need help with?', masterLabel: 'SFTL Widget Picker', part: 'constant', constant: 'Constants.Title' });
  const name = compCard('SFTL Widget Picker');
  assert.deepEqual(workbenchTarget(name), { kind: 'messagingComponent', name: 'SFTL_Widget_Picker', master: 'SFTL Widget Picker', masterLabel: 'SFTL Widget Picker', part: 'label' });
  assert.equal(workbenchTarget({ ...title, messaging: { ...title.messaging, name: 'acme__Picker' } }), null);
});

test('messaging entries: a constant goes with the name, which Salesforce requires; the primary text is no translation', () => {
  const t = { kind: 'messagingComponent', name: 'SFTL_Widget_Picker', part: 'constant', constant: 'Constants.Options.ListItem.2.Title', master: 'Red Widget', masterLabel: 'SFTL Widget Picker' };
  assert.equal(
    workbenchEntry({ ...t, label: 'Sélecteur' }, 'fr', 'Widget rouge').xml,
    '<s:conversationMessageDefinitions><s:constantValueTranslations><s:name>Constants.Options.ListItem.2.Title</s:name><s:value>Widget rouge</s:value></s:constantValueTranslations><s:label>Sélecteur</s:label><s:name>SFTL_Widget_Picker</s:name></s:conversationMessageDefinitions>'
  );
  assert.match(workbenchEntry(t, 'fr', 'x').xml, /<s:label>SFTL Widget Picker<\/s:label>/, 'no translated name: the primary one');
  assert.equal(workbenchEntry({ ...t, part: 'label', master: 'SFTL Widget Picker' }, 'fr', 'Sélecteur').xml, '<s:conversationMessageDefinitions><s:label>Sélecteur</s:label><s:name>SFTL_Widget_Picker</s:name></s:conversationMessageDefinitions>');
  const read = (x) => workbenchEntry(x, 'fr').read(FR_XML);
  assert.equal(read(t), null, 'Red Widget comes back with its primary text');
  assert.equal(read({ ...t, constant: 'Constants.Title', master: 'Which widget do you need help with?' }), "Pour quel widget avez-vous besoin d'aide ?");
  assert.equal(read({ ...t, constant: 'Constants.Options.ListItem.3.Title' }), undefined);
  assert.equal(read({ ...t, part: 'label', master: 'SFTL Widget Picker' }), 'Sélecteur de widget SFTL');
  assert.equal(messagingComponentLabel(FR_XML, 'SFTL_Widget_Picker'), 'Sélecteur de widget SFTL');
  assert.throws(() => workbenchEntry({ ...t, constant: 'Title</s:name>' }, 'fr', 'x'), /Unexpected constant/);
  assert.ok(readsFirst(t));
  assert.ok(!readsFirst({ ...t, part: 'label' }));
});

test('limits: 3000 characters, as the Translations record keeps', () => {
  assert.equal(workbenchLimit({ kind: 'botText', part: 'message' }).max, 3000);
  assert.equal(workbenchLimit({ kind: 'messagingComponent', part: 'label' }).max, 3000);
});

// ---------- saves, with Salesforce mocked ----------

const session = { host: 'demo.my.salesforce.com', sid: 'sid' };
const readReply = (record) => `<soapenv:Envelope><soapenv:Body><readMetadataResponse><result><records xsi:type="Translations"><fullName>fr</fullName>${record}</records></result></readMetadataResponse></soapenv:Body></soapenv:Envelope>`;
const upsertOk = '<soapenv:Envelope><soapenv:Body><upsertMetadataResponse><result><fullName>fr</fullName><success>true</success></result></upsertMetadataResponse></soapenv:Body></soapenv:Envelope>';
function mockFetch(replies) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: init?.body || '' });
    const r = replies[calls.length - 1] ?? replies[replies.length - 1];
    const [status, text] = typeof r === 'string' ? [200, r] : r;
    return { ok: status < 400, status, text: async () => text };
  };
  return calls;
}
const dialogEntry = (inner) => `<bots><botVersions><botDialogs>${inner}<developerName>Confused</developerName></botDialogs><fullName>v1</fullName></botVersions><fullName>SFTL_Helper</fullName></bots>`;
const confusedMsg = { kind: 'botText', botKind: 'bot', name: 'SFTL_Helper', version: 'v1', dialog: 'Confused', part: 'message', messageId: 'm4a1b2c3', steps: [{ stepIdentifier: 's18a1b2c3', type: 'Message' }], operation: null };

test('bot message save: refused in plain words while its dialog name has no translation, nothing sent', async () => {
  const calls = mockFetch([readReply('')]);
  await assert.rejects(saveWorkbenchTranslation(session, confusedMsg, 'fr', 'Désolé'), (e) => e.message === BOT_DIALOG_NAME_FIRST);
  assert.equal(calls.length, 1);
  assert.match(calls[0].body, /readMetadata/);
});

test('bot message save: sends the dialog name read just before, then reads the message back', async () => {
  const msg = '<botSteps><botMessages><message>Désolé</message><messageIdentifier>m4a1b2c3</messageIdentifier></botMessages><stepIdentifier>s18a1b2c3</stepIdentifier><type>Message</type></botSteps>';
  const calls = mockFetch([readReply(dialogEntry('<label>Perdu</label>')), upsertOk, readReply(dialogEntry(`${msg}<label>Perdu</label>`))]);
  const res = await saveWorkbenchTranslation(session, confusedMsg, 'fr', 'Désolé');
  assert.deepEqual(res, { language: 'fr', saved: 'Désolé', readBack: true });
  assert.match(calls[1].body, /<s:developerName>Confused<\/s:developerName><s:label>Perdu<\/s:label>/);
});

test('messaging constant save: sends the translated name (read first), or the primary name when there is none', async () => {
  const t = { kind: 'messagingComponent', name: 'SFTL_Widget_Picker', part: 'constant', constant: 'Constants.Options.ListItem.2.Title', master: 'Red Widget', masterLabel: 'SFTL Widget Picker' };
  const after = '<conversationMessageDefinitions><constantValueTranslations><name>Constants.Options.ListItem.2.Title</name><value>Widget rouge</value></constantValueTranslations><label>Sélecteur</label><name>SFTL_Widget_Picker</name></conversationMessageDefinitions>';
  let calls = mockFetch([readReply(after.replace('Widget rouge', 'Red Widget')), upsertOk, readReply(after)]);
  assert.equal((await saveWorkbenchTranslation(session, t, 'fr', 'Widget rouge')).saved, 'Widget rouge');
  assert.match(calls[1].body, /<s:label>Sélecteur<\/s:label>/);
  calls = mockFetch([readReply(''), upsertOk, readReply(after)]);
  await saveWorkbenchTranslation(session, t, 'fr', 'Widget rouge');
  assert.match(calls[1].body, /<s:label>SFTL Widget Picker<\/s:label>/);
});

test("editor: a bot's text lists only the languages the bot talks in", async () => {
  const query = (records) => JSON.stringify({ totalSize: records.length, done: true, records });
  globalThis.fetch = async (url) => {
    const u = String(url);
    const text = u.includes('FROM+Organization') || u.includes('FROM%20Organization')
      ? query([{ LanguageLocaleKey: 'en_US' }])
      : u.includes('/query')
        ? query([{ Language: 'fr', IsActive: true }, { Language: 'de', IsActive: true }])
        : readReply(dialogEntry('<label>Perdu</label>'));
    return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
  };
  const ed = await loadWorkbenchEditor(session, { kind: 'botText', botKind: 'bot', name: 'SFTL_Helper', version: 'v1', dialog: 'Confused', part: 'label', languages: ['fr'] });
  assert.deepEqual(ed.languages.map((l) => l.code), ['fr']);
  assert.equal(ed.items[0].values.fr, 'Perdu');
  await assert.rejects(loadWorkbenchEditor(session, { kind: 'botText', botKind: 'bot', name: 'SFTL_Helper', version: 'v1', dialog: 'Confused', part: 'label', languages: ['es'] }), /talks in es/);
});
