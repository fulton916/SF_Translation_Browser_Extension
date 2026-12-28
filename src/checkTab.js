// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "Check this page" results in their own tab (issue #116), opened from the panel with ?id=<kept check>. It shows the
// check background.js kept and reads nothing from the org. "Go to translation" runs in background.js, as the panel's does.
import './panelText.js';
import './gotoAccess.js';
import { bindSeparator } from './csvSeparator.js';
import { checkCsv, filterRows, kindText, loadCheck, placeText, rowPage, sortRows } from './checkView.js';
import { orgOrigin } from './hosts.js';

const { NO_ENTRY, NOT_ALL_READ, PAGE_CUT, langName, statusText, statusChoices, languageOptions } = globalThis.sftlPanelText;
const { gotoBlock, linkBlock, requestText } = globalThis.sftlGotoAccess;
const $ = (id) => document.getElementById(id);

const check = await loadCheck(chrome.storage.session, new URLSearchParams(location.search).get('id'));
const origin = orgOrigin(check?.page.url);
const viewing = check?.language?.user || null;
const orgDefault = check?.language?.orgDefault || null;
const access = check?.language?.access || null; // what the user may do on the translation screens (issue #181)
let status = '';
let sort = { key: null, dir: 'asc' }; // column header clicks: A to Z, Z to A, then the check's order
const open = new Set(); // rows whose details are shown

const log = (level, message, details) => chrome.runtime.sendMessage({ type: 'sftl:log', level, where: 'check-page', message, details }).catch(() => {});

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text; // never innerHTML: org data may contain markup
  return e;
}

function button(text, title, onClick) {
  const b = el('button', null, text);
  b.title = title;
  b.addEventListener('click', () => onClick(b));
  return b;
}

const notice = (text, cls = '') => $('notices').append(el('div', `notice ${cls}`, text));

const shownRows = () => sortRows(filterRows(check.rows, { status, search: $('search').value }), sort.key, sort.dir);

function drawCounts() {
  const choices = [{ status: '', name: 'All', count: check.rows.length }, ...statusChoices(check.rows, viewing)];
  $('counts').replaceChildren(
    ...choices.map(({ status: s, name, count }) => {
      const b = button(name, s ? `Show only: ${name}` : 'Show every text', () => {
        status = s;
        for (const x of $('counts').children) x.setAttribute('aria-pressed', String(x === b));
        drawRows();
      });
      b.append(' ', el('b', null, count));
      b.setAttribute('aria-pressed', String(s === status));
      return b;
    })
  );
}

function drawRows() {
  const rows = shownRows();
  const all = check.rows.length;
  $('rows').replaceChildren(...rows.flatMap((r) => (open.has(r) ? [rowLine(r), detailLine(r)] : [rowLine(r)])));
  $('empty').hidden = !!rows.length;
  $('shown').textContent = `${rows.length === all ? '' : `${rows.length} of `}${all} ${all === 1 ? 'text' : 'texts'}`;
  for (const b of document.querySelectorAll('th button.sort')) {
    const on = b.dataset.key === sort.key;
    b.parentElement.setAttribute('aria-sort', on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    b.dataset.arrow = on ? (sort.dir === 'asc' ? '▲' : '▼') : '';
  }
}

function rowLine(r) {
  const tr = el('tr');
  const state = el('td', 'state');
  state.append(el('span', `status s-${r.status}`, statusText(r)));
  const place = el('td', null, r.card ? placeText(r) : r.status === 'error' ? r.note : NO_ENTRY);
  if (r.card) place.append(el('div', 'muted', r.card.title));
  const go = el('td', 'go');
  const actions = el('div', 'actions');
  go.append(actions);
  if (r.card) {
    // No match: the card is another text that shares words, so its buttons stay in Details, as in the panel.
    if (r.status !== 'nomatch') actions.append(...placeActions(r.card, go, r.text));
    const b = button(open.has(r) ? 'Hide details' : 'Details', 'Show the steps and notes for this text', () => {
      const shown = open.delete(r);
      if (shown) tr.nextElementSibling.remove();
      else {
        open.add(r);
        tr.after(detailLine(r));
      }
      b.textContent = shown ? 'Details' : 'Hide details';
      b.setAttribute('aria-expanded', String(!shown));
    });
    b.setAttribute('aria-expanded', String(open.has(r)));
    actions.append(b);
  }
  tr.append(el('td', 'text', r.text), el('td', 'kind', kindText(r)), state, place, go);
  return tr;
}

function detailLine(r) {
  const tr = el('tr', 'more');
  const td = el('td');
  td.colSpan = 5;
  const list = (tag, items) => {
    const l = el(tag);
    l.append(...items.map((t) => el('li', null, t)));
    return l;
  };
  if (r.card.subtitle) td.append(el('div', 'muted', r.card.subtitle));
  if (r.card.steps?.length) td.append(list('ol', r.card.steps));
  if (r.card.notes?.length) td.append(list('ul', r.card.notes));
  const actions = el('div', 'actions');
  if (r.status === 'nomatch') actions.append(...placeActions(r.card, td, r.text));
  if (r.card.copy) {
    actions.append(button(`Copy ${r.card.copy}`, 'Copy this name', (b) => navigator.clipboard.writeText(r.card.copy).then(() => (b.textContent = 'Copied'))));
  }
  td.append(actions);
  tr.append(td);
  return tr;
}

/** The card's "Go to translation" button and page link. A note or an error shows at the end of `box`. */
function placeActions(card, box, text) {
  const out = [];
  const lang = $('lang').value;
  const block = gotoBlock(card.goto, lang, orgDefault, access);
  const noLink = card.linkText ? linkBlock(card.url, access) : null;
  const why = block || (card.goto ? null : noLink);
  if (why) {
    const box = el('span', 'no-access');
    box.append(
      el('span', 'muted', 'No access'),
      button('Copy request', `${why.text} Copies a message to send to your admin.`, (b) =>
        navigator.clipboard.writeText(requestText({ text, where: `${card.source}: ${card.title}` }, lang, why)).then(() => (b.textContent = 'Copied'), () => (b.textContent = 'Could not copy'))
      )
    );
    out.push(box);
  }
  if (card.goto && !block) out.push(button('Go to translation', 'Open the exact translation screen and fill in the choices', (b) => goTo(card, b, box)));
  if (card.linkText && !noLink) {
    const a = el('a', null, card.linkText);
    a.href = new URL(card.url, origin).href;
    a.target = '_blank';
    a.rel = 'noopener';
    out.push(a);
  }
  return out;
}

/** Says once, above the list, why its rows have no Go to translation in the language picked (issue #181). */
function drawAccess() {
  const texts = new Set(check.rows.map((r) => r.card && (gotoBlock(r.card.goto, $('lang').value, orgDefault, access) || (r.card.goto ? null : linkBlock(r.card.url, access)))?.text).filter(Boolean));
  $('access').replaceChildren(...[...texts].map((t) => el('div', 'notice warn', t)));
}

async function goTo(card, b, box) {
  box.querySelector('.msg')?.remove();
  b.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'sftl:goto', page: check.page.url, goto: card.goto, lang: $('lang').value, orgDefault });
    if (res?.error) throw new Error(res.error);
    if (res?.note) box.append(el('div', 'msg', res.note));
  } catch (e) {
    box.append(el('div', 'msg error', e.message));
    log('error', `Go to translation failed: ${e.message}`, { title: card.title, goto: card.goto });
  } finally {
    b.disabled = false;
  }
}

/** The rows that match the filter, as a CSV file (saved by the browser; nothing is sent anywhere). */
function exportCsv() {
  const rows = shownRows();
  const csv = checkCsv(rows, { pageOf: (r) => rowPage(r, origin, $('lang').value, orgDefault), separator: $('csv-sep').value });
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = el('a');
  a.href = url;
  // sv writes dates as 2026-12-09, in local time.
  a.download = `page-texts-${new URL(origin).hostname.split('.')[0]}-${new Date(check.at).toLocaleDateString('sv')}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  log('info', `Exported ${rows.length} rows as CSV`);
}

/** The tab the check ran in, or its page in a new tab when that one is closed. */
async function backToPage() {
  try {
    const tab = await chrome.tabs.update(check.page.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } catch {
    await chrome.tabs.create({ url: check.page.url });
  }
}

if (!check || !origin) {
  notice('This list is no longer kept. Click Check this page on the Salesforce page, then Open in new tab.', 'error');
} else {
  const n = check.rows.length;
  $('page').textContent = `${check.page.title || check.page.url} · ${n} ${n === 1 ? 'text' : 'texts'} checked ${new Date(check.at).toLocaleString()} in ${check.seconds} s`;
  if (check.page.title) document.title = `Texts: ${check.page.title}`;
  if (check.cancelled) notice(`Stopped: ${n} of ${check.total} texts were checked.`);
  if (check.overLimit) notice(`The page shows ${check.found} texts: the first ${check.total} were checked.`);
  if (check.cut) notice(PAGE_CUT);
  // What the lookups could not read (issue #188).
  if (check.warnings?.length) {
    const box = el('div', 'notice', NOT_ALL_READ);
    const list = el('ul');
    list.append(...check.warnings.map((w) => el('li', null, w)));
    box.append(list);
    $('notices').append(box);
  }
  if (viewing && viewing === orgDefault) {
    $('notices').append(el('p', 'sub', `You viewed the org default language (${langName(viewing)}). Switch to the language you test and check again to see which texts have no translation in it.`));
  }
  for (const [text, code] of languageOptions(orgDefault, viewing)) $('lang').append(new Option(text, code));
  // Starts on the panel's pick (issue #124), and a pick here is the panel's next one.
  const { translateInto } = await chrome.storage.session.get('translateInto');
  const offered = [...$('lang').options].some((o) => o.value === translateInto);
  $('lang').value = offered ? translateInto : viewing || orgDefault || '';
  $('lang').addEventListener('change', () => {
    chrome.storage.session.set({ translateInto: $('lang').value });
    drawAccess();
    drawRows();
  });
  drawAccess();
  // The table scrolls sideways in a narrow window (issue #191). Chrome does not scroll a control that the keyboard
  // reaches fully into view there, so the page does. A mouse click scrolls nothing.
  $('table-wrap').addEventListener('focusin', (e) => {
    if (e.target !== e.currentTarget && e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  $('search').addEventListener('input', drawRows);
  $('csv').addEventListener('click', exportCsv);
  bindSeparator($('csv-sep'));
  $('back').addEventListener('click', backToPage);
  for (const b of document.querySelectorAll('th button.sort')) {
    b.addEventListener('click', () => {
      const key = b.dataset.key;
      sort = sort.key !== key ? { key, dir: 'asc' } : sort.dir === 'asc' ? { key, dir: 'desc' } : { key: null, dir: 'asc' };
      drawRows();
    });
  }
  drawCounts();
  drawRows();
  $('view').hidden = false;
}
