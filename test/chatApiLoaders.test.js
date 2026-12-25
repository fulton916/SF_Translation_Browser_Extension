// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// The chat loaders of chatApi.js and their 5 minute caches, against a fake org.
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { loadBotPart, loadBotList, isUserName, loadBot, loadMessagingComponents, forgetChatCaches } from '../src/chatApi.js';

// The retrieve waits 2 s between status checks: no waiting here.
const realSetTimeout = globalThis.setTimeout;
beforeEach(() => {
  mock.restoreAll();
  mock.method(globalThis, 'setTimeout', (fn) => realSetTimeout(fn, 0));
});

const FIVE_MINUTES = 5 * 60 * 1000;
const BOT_ID = '0Xx000000000001AAA';
const VERSION_ID = '0X9000000000001AAA';
const TEMPLATE_ID = '0XT000000000001AAA';
const DIALOG_ID = '0Xd000000000001AAA';
const JOB_ID = '09S000000000001AAA';

/** A zip file of { path: text }, every entry stored. */
function zip(files) {
  const locals = [];
  const central = [];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path);
    const data = Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(at, 42);
    locals.push(local, name, data);
    central.push(head, name);
    at += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, dir, end]);
}

const dialog = '<botDialogs><developerName>Demo_Welcome</developerName><label>Welcome</label><botSteps><stepIdentifier>s1</stepIdentifier><type>Message</type><botMessages><message>Hello</message><messageIdentifier>m1</messageIdentifier></botMessages></botSteps></botDialogs>';
const FILES = {
  'bots/Demo_Bot.bot': `<Bot><botVersions><fullName>v1</fullName>${dialog}</botVersions><label>Demo Bot</label></Bot>`,
  'botTemplates/Demo_Template.botTemplate': `<BotTemplate>${dialog}<masterLabel>Demo Template</masterLabel></BotTemplate>`,
  'conversationMessageDefinitions/Demo_Picker.conversationMessageDefinition': '<ConversationMessageDefinition><label>Demo Picker</label><language>en_US</language><constants><constantType>Title</constantType><textValue>Pick one</textValue></constants></ConversationMessageDefinition>',
};

const soap = (body) => ({ ok: true, text: async () => `<soapenv:Envelope><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>` });
const rest = (records) => ({ ok: true, json: async () => ({ records, done: true }) });

let hosts = 0;
/** A fake org on its own host. `seen`: the SOQL run, and how often each SOAP call was made. */
function fakeOrg({ templates = [[TEMPLATE_ID, 'Demo_Template']], bots = true, host = `chat${++hosts}.my.salesforce.com` } = {}) {
  const seen = { queries: [], lists: 0, retrieves: [], fail: false };
  globalThis.fetch = async (u, init = {}) => {
    if (seen.fail) return { ok: false, status: 400, text: async () => JSON.stringify([{ message: 'nope', errorCode: 'X' }]) };
    if (init.method === 'POST') {
      if (/<s:listMetadata>/.test(init.body)) {
        seen.lists++;
        return soap(templates.map(([id, fullName]) => `<result><fullName>${fullName}</fullName><id>${id}</id></result>`).join(''));
      }
      if (/<s:retrieve>/.test(init.body)) {
        seen.retrieves.push(init.body);
        return soap(`<result><id>${JOB_ID}</id></result>`);
      }
      return soap(`<result><done>true</done><status>Succeeded</status><zipFile>${zip(FILES).toString('base64')}</zipFile></result>`);
    }
    const soql = decodeURIComponent(String(u).split('?q=')[1]);
    seen.queries.push(soql);
    if (/FROM BotDefinition/.test(soql)) return rest(bots ? [{ Id: BOT_ID, DeveloperName: 'Demo_Bot', MasterLabel: 'Demo Bot' }] : []);
    if (/FROM BotVersion/.test(soql)) return rest([{ Id: VERSION_ID, VersionNumber: 1, Status: 'Active' }]);
    if (/FROM ConversationDefinitionDialog/.test(soql)) return rest([{ Id: DIALOG_ID, DeveloperName: 'Demo_Welcome' }]);
    return rest([]);
  };
  return { session: { host, sid: 's' }, seen };
}

/** Moves the clock the caches read. */
function clock() {
  let now = 1_000_000;
  mock.method(Date, 'now', () => now);
  return (ms) => (now += ms);
}

test('loadBotList: cached 5 minutes; refresh: true and an older entry read again', async () => {
  const pass = clock();
  const { session, seen } = fakeOrg();
  const first = await loadBotList(session);
  assert.equal(first[0].DeveloperName, 'Demo_Bot');
  assert.equal(await loadBotList(session), first);
  assert.equal(seen.queries.length, 1);
  await loadBotList(session, { refresh: true });
  assert.equal(seen.queries.length, 2);
  pass(FIVE_MINUTES);
  await loadBotList(session);
  assert.equal(seen.queries.length, 3);
});

test('loadBotList: a failed read is not cached', async () => {
  const { session, seen } = fakeOrg();
  seen.fail = true;
  await assert.rejects(loadBotList(session), /nope/);
  seen.fail = false;
  assert.equal((await loadBotList(session)).length, 1);
});

test('isUserName: quotes and backslashes are escaped; a blank name asks nothing', async () => {
  const { session, seen } = fakeOrg();
  assert.equal(await isUserName(session, String.raw`  Pat O'Demo \' OR Name != '  `), false);
  assert.deepEqual(seen.queries, [String.raw`SELECT Id FROM User WHERE Name = 'Pat O\'Demo \\\' OR Name != \'' LIMIT 1`]);
  for (const name of ['', '   ', null, undefined]) assert.equal(await isUserName(session, name), false);
  assert.equal(seen.queries.length, 1);
  globalThis.fetch = async () => rest([{ Id: '005000000000001AAA' }]);
  assert.equal(await isUserName(session, 'Demo User'), true);
});

test('loadBot: the bot with its dialog Ids, cached; refresh: true retrieves again', async () => {
  const { session, seen } = fakeOrg();
  const bot = await loadBot(session, BOT_ID, VERSION_ID);
  assert.equal(bot.label, 'Demo Bot');
  assert.equal(bot.versionId, VERSION_ID);
  assert.equal(bot.dialogs[0].id, DIALOG_ID);
  assert.equal(await loadBot(session, BOT_ID, VERSION_ID), bot);
  assert.equal(seen.retrieves.length, 1);
  assert.equal(seen.queries.length, 3);
  assert.notEqual(await loadBot(session, BOT_ID, VERSION_ID, { refresh: true }), bot);
  assert.equal(seen.retrieves.length, 2);
});

test('loadBot: null without that bot; other characters in the Id never reach the query', async () => {
  const { session, seen } = fakeOrg({ bots: false });
  assert.equal(await loadBot(session, "0Xx' OR Id != '", null), null);
  assert.deepEqual(seen.queries, ["SELECT Id, DeveloperName FROM BotDefinition WHERE Id = '0XxORId'"]);
  assert.deepEqual(seen.retrieves, []);
});

test('loadBotPart: the template of the address, cached; refresh: true lists and retrieves again', async () => {
  const { session, seen } = fakeOrg();
  const part = await loadBotPart(session, 'template', TEMPLATE_ID.slice(0, 15), null);
  assert.equal(part.label, 'Demo Template');
  assert.equal(part.id, TEMPLATE_ID);
  assert.equal(part.dialogs[0].id, DIALOG_ID);
  assert.equal(await loadBotPart(session, 'template', TEMPLATE_ID.slice(0, 15), null), part);
  assert.deepEqual([seen.lists, seen.retrieves.length], [1, 1]);
  await loadBotPart(session, 'template', TEMPLATE_ID.slice(0, 15), null, { refresh: true });
  assert.deepEqual([seen.lists, seen.retrieves.length], [2, 2]);
});

test('loadBotPart: an Id not in the list is listed once more before it is called missing', async () => {
  const templates = [];
  const { session, seen } = fakeOrg({ templates });
  assert.equal(await loadBotPart(session, 'template', TEMPLATE_ID, null), null);
  assert.equal(seen.lists, 2);
  assert.deepEqual(seen.retrieves, []);
  assert.equal(await loadBotPart(session, 'template', TEMPLATE_ID, null, { refresh: true }), null);
  assert.equal(seen.lists, 3);
  // Made after the list was cached: found by the second listing.
  templates.push([TEMPLATE_ID, 'Demo_Template']);
  const other = await loadBotPart(session, 'template', TEMPLATE_ID, 'x');
  assert.equal(other.name, 'Demo_Template');
  assert.equal(seen.lists, 4);
});

test('loadMessagingComponents: cached; refresh: true retrieves again', async () => {
  const { session, seen } = fakeOrg();
  const components = await loadMessagingComponents(session);
  assert.equal(components[0].label, 'Demo Picker');
  assert.equal(await loadMessagingComponents(session), components);
  assert.equal(seen.retrieves.length, 1);
  await loadMessagingComponents(session, { refresh: true });
  assert.equal(seen.retrieves.length, 2);
});

test('forgetChatCaches: bots, templates and components of that host are read again, another host keeps its own', async () => {
  const load = (session) => Promise.all([loadBot(session, BOT_ID, VERSION_ID), loadBotPart(session, 'template', TEMPLATE_ID, null), loadMessagingComponents(session)]);
  const a = fakeOrg({ host: 'forget.my.salesforce.com' });
  const before = await load(a.session);
  const b = fakeOrg({ host: 'sub.forget.my.salesforce.com' });
  const kept = await load(b.session);
  forgetChatCaches(a.session.host);
  const again = fakeOrg({ host: a.session.host });
  const after = await load(again.session);
  after.forEach((value, i) => assert.notEqual(value, before[i]));
  assert.equal(again.seen.retrieves.length, 3);
  const still = await load(b.session);
  still.forEach((value, i) => assert.equal(value, kept[i]));
});
