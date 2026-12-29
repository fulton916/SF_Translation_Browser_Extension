// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// What a lookup gets from the element right-clicked (src/targetCapture.js describeTarget): its text and the page markers that
// say which field, list, dialog, report or bot it belongs to. The markup is cut down from the pages named in targetCapture.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPage } from './helpers/contentPage.js';

const RECORD = 'https://test.lightning.force.com/lightning/r/Widget__c/a00000000000001AAA/view';
const FIELD = `
  <div data-target-selection-name="flexipage_fieldSection6">
    <div class="slds-form-element" data-target-selection-name="sfdc:RecordField.Widget__c.Color__c">
      <span class="test-id__field-label" id="label">Paint Color</span>
      <lightning-helptext aria-label="Aide sur Paint Color"><button id="help" aria-description="The color of the finished widget."><span class="slds-assistive-text">Aide sur Paint Color</span></button></lightning-helptext>
      <span class="test-id__field-value slds-form-element__static"><span id="value">Red</span></span>
    </div>
  </div>`;
const $ = (page, id) => page.document.getElementById(id);

test('a record field: label and value, with the field and the page component', async () => {
  const page = await openPage({ url: RECORD, html: FIELD });
  const label = page.rightClick($(page, 'label'));
  assert.equal(label.text, 'Paint Color');
  assert.equal(label.url, RECORD);
  assert.equal(label.hints.fieldPart, 'label');
  assert.deepEqual(label.hints.selectionNames, ['sfdc:RecordField.Widget__c.Color__c']);
  assert.deepEqual(label.hints.componentIds, ['flexipage_fieldSection6']);
  const value = page.rightClick($(page, 'value'));
  assert.equal(value.text, 'Red');
  assert.equal(value.hints.fieldPart, 'value');
  page.close();
});

test('the (i) icon gives the help text and the field label, whatever the language', async () => {
  const page = await openPage({ url: RECORD, html: FIELD });
  const { text, hints } = page.rightClick($(page, 'help'));
  assert.equal(text, 'The color of the finished widget.');
  assert.equal(hints.helpIcon, true);
  assert.equal(hints.helpLabel, 'Paint Color');
  assert.equal(hints.fieldPart, null);
  page.close();
});

test('a text inside two shadow roots still knows the field around them', async () => {
  const page = await openPage({ url: RECORD, html: '<div data-target-selection-name="sfdc:RecordField.Widget__c.Size__c"><records-item id="outer"></records-item></div>' });
  const nest = (host, html) => {
    host.attachShadow({ mode: 'open' }).innerHTML = html;
    return host.shadowRoot;
  };
  const inner = nest(nest($(page, 'outer'), '<lightning-item></lightning-item>').querySelector('lightning-item'), '<span class="slds-form-element__label">Size</span>');
  const { text, hints } = page.rightClick(inner.querySelector('span'));
  assert.equal(text, 'Size');
  assert.deepEqual(hints.selectionNames, ['sfdc:RecordField.Widget__c.Size__c']);
  assert.deepEqual(hints.tags.slice(0, 4), ['span', 'lightning-item', 'records-item', 'div']);
  page.close();
});

test("a field's error message is the text, not the label read out before it", async () => {
  const page = await openPage({
    url: RECORD,
    html: `<div class="slds-has-error" data-target-selection-name="sfdc:RecordField.Widget__c.Color__c"><label class="slds-form-element__label">Paint Color</label>
      <div class="slds-form-element__help" role="alert"><span class="slds-assistive-text">Paint Color</span><span id="msg">Shipped widgets need a paint color.</span></div></div>`,
  });
  const { text, hints } = page.rightClick($(page, 'msg'));
  assert.equal(text, 'Shipped widgets need a paint color.');
  assert.equal(hints.fieldPart, 'error');
  page.close();
});

test('a related list: its title bar and its rows name the relationship', async () => {
  const page = await openPage({
    url: RECORD,
    html: `<lst-related-list-single-container><header class="slds-card__header"><h2><a class="slds-card__header-link" href="/lightning/r/Widget__c/a00000000000001AAA/related/Parts__r/view"><span id="title">Parts</span></a></h2></header>
      <dl><dt id="tile">Stage:</dt></dl></lst-related-list-single-container>`,
  });
  const title = page.rightClick($(page, 'title')).hints;
  assert.deepEqual([title.relatedListApi, title.listHeader], ['Parts__r', true]);
  const tile = page.rightClick($(page, 'tile')).hints;
  assert.deepEqual([tile.relatedListApi, tile.listHeader], ['Parts__r', false]);
  page.close();
});

test('a picklist option opens outside its dialog: the open dialog is named, a hidden one is not', async () => {
  const page = await openPage({
    url: RECORD,
    html: `<div role="dialog"><h2>New Widget</h2></div><div role="dialog" style="display:none"><h2>Old Dialog</h2></div>
      <div role="listbox"><a role="option" id="option">Red</a></div><p id="plain">Text</p>`,
  });
  assert.equal(page.rightClick($(page, 'option')).hints.dialogTitle, 'New Widget');
  assert.equal(page.rightClick($(page, 'plain')).hints.dialogTitle, null);
  page.close();
});

test('a report column and a dashboard component carry their Ids', async () => {
  const report = await openPage({ url: 'https://test.lightning.force.com/reports/lightningReportApp.app?reportId=00O000000000001', html: '<table><tr><th scope="col" data-column-name="BucketField_1"><span id="th">Size Group</span></th></tr></table>' });
  assert.deepEqual(report.rightClick($(report, 'th')).hints.analytics, { part: 'column', reportId: '00O000000000001', column: 'BucketField_1' });
  report.close();
  const dashboard = await openPage({
    url: 'https://test.lightning.force.com/desktopDashboards/dashboardApp.app?dashboardId=01Z000000000001',
    html: '<article data-component-id="01a000000000001"><div class="gridHeader" id="head">Won Deals</div><div class="salesforce-chart"><h2 id="c_title">Deals by Stage</h2><div id="canvas"></div></div></article>',
  });
  assert.deepEqual(dashboard.rightClick($(dashboard, 'head')).hints.analytics, { part: 'componentHeader', dashboardId: '01Z000000000001', componentId: '01a000000000001' });
  const chart = dashboard.rightClick($(dashboard, 'canvas'));
  assert.equal(chart.text, 'Deals by Stage', 'a drawn chart has no text: its title is looked up');
  dashboard.close();
});

test('In-App Guidance and bot texts say which part was clicked', async () => {
  const prompt = await openPage({ html: '<one-floating-panel-content><section class="slds-popover_prompt"><h2 class="slds-popover_prompt__heading">Welcome</h2><a class="footerAction" id="next">Next</a></section></one-floating-panel-content>' });
  const p = prompt.rightClick($(prompt, 'next')).hints;
  assert.deepEqual([p.prompt, p.promptPart, p.promptTitle], ['floating', 'action', 'Welcome']);
  prompt.close();
  const chat = await openPage({
    html: '<ul class="slds-chat-list"><li class="slds-chat-listitem slds-chat-listitem_outbound"><span id="msg">How can I help?</span><div class="slds-chat-message__meta">Helper Bot • 10:02</div></li></ul>',
  });
  const c = chat.rightClick($(chat, 'msg')).hints;
  assert.deepEqual([c.chat, c.chatPart, c.chatSender, c.chatSenderName], ['conversation', 'message', 'outbound', 'Helper Bot']);
  chat.close();
});

test('a site page: the field name written on the form and the page language', async () => {
  const url = 'https://test.my.site.com/help/s/widget';
  const html = '<html lang="fr"><body><div data-sftl-field="Widget__c.Color__c"><span class="slds-form-element__label" id="label">Couleur</span></div></body></html>';
  const page = await openPage({ url, html });
  const { hints } = page.rightClick($(page, 'label'));
  assert.deepEqual([hints.siteLang, hints.selectionNames], ['fr', ['sfdc:RecordField.Widget__c.Color__c']]);
  page.close();
});

test('nothing right-clicked, or over a minute ago: no text', async () => {
  const page = await openPage({ url: RECORD, html: FIELD });
  assert.equal(page.receive({ type: 'sftl:getTarget' }).text, '');
  page.rightClick($(page, 'label'));
  await page.advance(59000);
  assert.equal(page.receive({ type: 'sftl:getTarget' }).text, 'Paint Color');
  await page.advance(2000);
  assert.equal(page.receive({ type: 'sftl:getTarget' }).text, '');
  page.close();
});

test('Alt+Shift+T looks up the element under the pointer, but not the panel itself', async () => {
  const page = await openPage({ url: RECORD, html: FIELD });
  const { window } = page;
  const over = (el) => el.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, composed: true }));
  const press = () => window.document.body.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyT', altKey: true, shiftKey: true, bubbles: true }));
  over($(page, 'label'));
  press();
  assert.deepEqual(page.sentOf('sftl:shortcut'), [{ type: 'sftl:shortcut', selectionText: '' }]);
  assert.equal(page.receive({ type: 'sftl:getTarget' }).text, 'Paint Color');
  page.showPanel({ state: 'loading', text: 'Paint Color' });
  over(page.panel().querySelector('.title'));
  press();
  assert.equal(page.sentOf('sftl:shortcut').length, 1);
  page.close();
});

// The shortcut by keyboard (#207). Chrome sends a first mousemove when a page loads under a resting pointer.
const KEYS = `${FIELD}<button id="save">Save</button><a id="link" href="#x">All Widgets</a><a id="skip" class="slds-assistive-text" href="#y">Skip to Main Content</a>
  <div data-target-selection-name="sfdc:RecordField.Widget__c.Size__c"><label class="slds-form-element__label" for="size">Size</label>
    <div class="slds-form-element__control"><input id="size" value="Large"></div></div>
  <div class="slds-form-element__control"><button id="stage" role="combobox" aria-label="Stage">Closed</button></div>
  <div class="slds-form-element"><label for="state" class="slds-form-element__label slds-assistive-text">Status</label><div><button id="state" role="combobox">New</button></div></div>
  <span id="by">Owner</span><div id="rich" role="textbox" tabindex="0" aria-labelledby="by">Some notes</div>
  <table><tr><td>Other <input id="classic" type="submit" value="Go"></td></tr></table>`;
const keys = async () => {
  const page = await openPage({ url: RECORD, html: KEYS });
  const { window } = page;
  const key = (init) => (window.document.activeElement || window.document.body).dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, composed: true, ...init }));
  return Object.assign(page, {
    move: (id, x) => $(page, id).dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, composed: true, screenX: x, screenY: 5 })),
    point: (id, type) => $(page, id).dispatchEvent(new window.MouseEvent(type, { bubbles: true, composed: true })),
    tab: (id) => (key({ key: 'Tab' }), $(page, id).focus()),
    look() {
      key({ code: 'KeyT', altKey: true, shiftKey: true });
      return page.receive({ type: 'sftl:getTarget' });
    },
  });
};

test('Alt+Shift+T with the pointer never moved: the focused button, link or field', async () => {
  const page = await keys();
  const texts = { save: 'Save', link: 'All Widgets', skip: 'Skip to Main Content', size: 'Size', stage: 'Stage', state: 'Status', rich: 'Owner', classic: 'Go', help: 'The color of the finished widget.' };
  for (const [id, text] of Object.entries(texts)) {
    page.tab(id);
    assert.equal(page.look().text, text, id);
  }
  page.tab('size');
  const { hints } = page.look();
  assert.deepEqual([hints.fieldPart, hints.selectionNames], ['label', ['sfdc:RecordField.Widget__c.Size__c']]);
  page.tab('stage');
  assert.equal(page.look().hints.fieldPart, 'label');
  page.close();
});

test('Alt+Shift+T: the focus and the pointer, whichever the user moved last', async () => {
  const page = await keys();
  page.move('label', 10); // the page loaded under the pointer
  page.tab('save');
  assert.equal(page.look().text, 'Save');
  page.move('value', 10); // the page scrolled under it
  assert.equal(page.look().text, 'Save');
  page.move('label', 11);
  assert.equal(page.look().text, 'Paint Color', 'moved after the focus');
  page.tab('link');
  assert.equal(page.look().text, 'All Widgets', 'focus moved after the pointer');
  page.move('label', 12);
  page.tab('save');
  page.tab('link');
  assert.equal(page.look().text, 'All Widgets', 'away and back to the same link');
  page.move('label', 13);
  page.point('label', 'pointerdown');
  $(page, 'save').focus(); // what a click on a text in a focusable box does
  page.point('label', 'pointerup');
  assert.equal(page.look().text, 'Paint Color', 'a click is the pointer');
  page.close();
});

test('Alt+Shift+T: the highlight Tab puts on a field is left out, one the user made is not', async () => {
  const page = await keys();
  // jsdom's Selection does not hold a field's highlight, as Chrome's does.
  let highlight = '';
  const real = page.window.getSelection.bind(page.window);
  page.window.getSelection = () => (highlight ? { rangeCount: 1, getRangeAt: () => ({ commonAncestorContainer: $(page, 'size').parentNode }), toString: () => highlight } : real());
  const size = $(page, 'size');
  const keyup = () => page.document.activeElement.dispatchEvent(new page.window.KeyboardEvent('keyup', { key: 'Tab', bubbles: true, composed: true }));
  const sent = () => page.sentOf('sftl:shortcut').at(-1).selectionText;
  page.tab('size');
  size.select();
  highlight = 'Large';
  keyup();
  assert.deepEqual([page.look().text, sent()], ['Size', '']);
  page.tab('save');
  keyup();
  assert.deepEqual([page.look().text, sent()], ['Save', ''], 'the focus moved on');
  page.move('label', 10);
  page.move('label', 11);
  assert.deepEqual([page.look().text, sent()], ['Paint Color', ''], 'the pointer moved on');
  size.focus();
  page.point('size', 'pointerdown');
  page.look();
  assert.equal(sent(), 'Large', 'highlighted by the user');
  assert.equal(page.receive({ type: 'sftl:getTarget' }).hints.fieldPart, 'value', 'the value, not the label');
  page.tab('size');
  keyup();
  page.tab('save');
  page.document.activeElement.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, composed: true }));
  assert.deepEqual([page.look().text, sent()], ['Save', ''], 'an arrow key in another element');
  page.tab('stage');
  highlight = 'Red';
  page.look();
  assert.equal(page.receive({ type: 'sftl:getTarget' }).text !== 'Stage', true, 'highlighted text does not get the name of the focused field');
  page.close();
});

test('Alt+Shift+T after the panel closes: the pointer moved while it was open still decides', async () => {
  const page = await keys();
  page.move('label', 10);
  page.tab('save');
  page.move('label', 11);
  assert.equal(page.look().text, 'Paint Color');
  page.showPanel({ state: 'loading', text: 'Paint Color', focus: true });
  page.move('value', 12);
  page.panel().activeElement.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true }));
  assert.equal(page.document.activeElement.id, 'save', 'the focus is back');
  assert.equal(page.look().text, 'Red');
  page.tab('link');
  assert.equal(page.look().text, 'All Widgets');
  page.close();
});

test('Alt+Shift+T: one move after the page loaded is the user\'s, even the first', async () => {
  const page = await keys();
  $(page, 'size').focus();
  await page.advance(3000);
  page.move('label', 10);
  assert.equal(page.look().text, 'Paint Color');
  page.close();
});

test('Alt+Shift+T in the open panel: again the pointed text after a pointer lookup, nothing after a focus lookup', async () => {
  const page = await keys();
  page.move('label', 10);
  page.move('label', 11);
  page.look();
  page.showPanel({ state: 'loading', text: 'Paint Color', focus: true });
  page.look();
  assert.equal(page.sentOf('sftl:shortcut').length, 2);
  page.tab('save');
  page.look();
  page.showPanel({ state: 'loading', text: 'Save', focus: true });
  page.panel().querySelector('.panel').focus();
  page.look();
  assert.equal(page.sentOf('sftl:shortcut').length, 3);
  page.close();
});

test('the scripts loaded again into a page that has them: one shortcut message, and the right-click is kept', async () => {
  const page = await openPage({ url: RECORD, html: FIELD });
  const { window } = page;
  assert.equal(page.rightClick($(page, 'label')).text, 'Paint Color');
  page.inject();
  assert.equal(page.receive({ type: 'sftl:getTarget' }).text, 'Paint Color');
  $(page, 'label').dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, composed: true }));
  window.document.body.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'KeyT', altKey: true, shiftKey: true, bubbles: true }));
  assert.equal(page.sentOf('sftl:shortcut').length, 1);
  page.close();
});

test('a page that got an older list of files works once every file is loaded', async () => {
  const page = await openPage({ url: RECORD, html: FIELD, missing: ['src/pageTools.js', 'src/targetCapture.js', 'src/autofill.js'] });
  assert.equal(page.receive({ type: 'sftl:getTarget' }), undefined);
  page.inject();
  assert.equal(page.rightClick($(page, 'label')).text, 'Paint Color');
  page.close();
});

test('Check this page collects each visible text with the hints a right-click gives', async () => {
  const page = await openPage({ url: RECORD, html: `${FIELD}<button>Save</button><button style="display:none">Hidden</button>` });
  const { url, texts } = structuredClone(page.window.__sftlCollectPage());
  assert.equal(url, RECORD);
  assert.deepEqual(texts.map((t) => t.text).filter((t) => ['Paint Color', 'Save', 'Hidden'].includes(t)), ['Paint Color', 'Save']);
  const label = texts.find((t) => t.text === 'Paint Color');
  assert.equal(label.field, 'Widget__c.Color__c');
  assert.deepEqual(label.hints, page.rightClick($(page, 'label')).hints);
  page.close();
});
