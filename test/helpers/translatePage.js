// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// A stand-in Translation Workbench "Translate" page: the saved markup (test/fixtures/translatePage.html) and what the
// page does with it, as seen in the dev orgs (issues #18 and #56): each list change is sent on its own, the answer comes
// back a moment later, replaces the ViewState, the lists after the changed one and the grid. A tree node loads its
// children on the first click.
import { readFileSync } from 'node:fs';
import { openPage } from './contentPage.js';
import { workbench } from '../../src/locator.js';

const html = readFileSync(new URL('../fixtures/translatePage.html', import.meta.url), 'utf8');
const ID = 'twb:theForm:filterBlock:filterPageBlock';
const LISTS = { lang: `${ID}:langPbsItem:langSelect`, component: `${ID}:setEntPbsItem:setupEntSelect`, object: `${ID}:assocEntPbsItem:assocEntSelect`, aspect: `${ID}:aspPbsItem:aspectSelect` };

const LANGUAGES = [['fr', 'French'], ['de', 'German']];
export const ORG = { userLanguage: 'en_US', orgDefaultLanguage: 'en_US', languages: ['fr', 'de'] };

/** What background.js keeps for the new tab: the goto the lookup's own code builds, and the language picked. */
export const target = (item, extra = {}) => ({ ...workbench(ORG, item).goto, lang: 'fr', ...extra });

/**
 * components: { <list value>: { label, objects: { <value>: { label, pages: [[row, …], …] } or { label, tree: [[node, [child, …]], …] } }, aspects: [[value, label]] } }
 * A component with its own lists in place of Object and Aspect (Flow): { label, lists: (picked) => [[<end of the list's id>, [[value, label], …]], …],
 * rows: (picked) => [row, …] }. `picked`: { <end of the list's id>: value }, what each of these lists shows now.
 * A row is its master text, or [master text, third column]. pending: what "sftl:pending" answers. answerMs: how long
 * the page takes to answer a list change; childMs: a tree node to load.
 */
export async function openTranslatePage({ components, pending, replies = {}, answerMs = 300, childMs = 400 }) {
  const state = { lang: 'de', component: 'QuickActionDefinition', object: null, aspect: null, page: 0, picked: {} };
  const all = { QuickActionDefinition: { label: 'Action', objects: { Global: { label: 'Global', pages: [['New Task']] } } }, ...components };
  const changes = [];

  const page = await openPage({
    url: 'https://test.my.salesforce.com/i18n/TranslationWorkbench.apexp',
    html,
    replies: { 'sftl:pending': pending, 'sftl:gridRowIndex': undefined, ...replies },
    before(window) {
      const { document } = window;
      const el = (id) => document.getElementById(id);
      const list = (name, options) => {
        const s = document.createElement('select');
        s.id = LISTS[name];
        for (const [value, text] of options) s.append(new window.Option(text, value));
        if (options.some(([v]) => v === state[name])) s.value = state[name];
        else state[name] = s.value;
        return s;
      };
      // A list keeps its value while the lists before it still offer it, else it shows its first option.
      const ownLists = (c) => {
        const { picked } = state;
        state.picked = {};
        const out = [];
        for (let i = 0; i < c.lists(state.picked).length; i++) {
          const [end, options] = c.lists(state.picked)[i];
          const s = document.createElement('select');
          s.id = `${ID}:flowPbsItem:${end}`;
          for (const [value, text] of options) s.append(new window.Option(text, value));
          if (options.some(([v]) => v === picked[end])) s.value = picked[end];
          state.picked[end] = s.value;
          out.push(s);
        }
        return out;
      };
      const drawLists = () => {
        const c = all[state.component];
        if (c.lists) {
          const own = ownLists(c);
          return el('lists').replaceChildren(list('lang', LANGUAGES), list('component', Object.entries(all).map(([v, x]) => [v, x.label])), ...own);
        }
        el('lists').replaceChildren(
          list('lang', LANGUAGES),
          list('component', Object.entries(all).map(([v, x]) => [v, x.label])),
          list('object', Object.entries(c.objects).map(([v, x]) => [v, x.label])),
          ...(c.aspects ? [list('aspect', c.aspects)] : [])
        );
      };
      const node = (text, kids) => {
        const li = el('tree-node').content.firstElementChild.cloneNode(true);
        const line = li.firstElementChild;
        li.querySelector('.x-tree-node-anchor span').textContent = text;
        if (!kids) line.classList.replace('x-tree-node-collapsed', 'x-tree-node-leaf');
        else
          li.querySelector('.x-tree-ec-icon').addEventListener('click', () => {
            const ul = li.lastElementChild;
            if (!line.classList.contains('x-tree-node-collapsed')) {
              line.classList.replace('x-tree-node-expanded', 'x-tree-node-collapsed');
              ul.style.display = 'none';
              return;
            }
            line.classList.add('x-tree-node-loading');
            window.setTimeout(() => {
              ul.replaceChildren(...kids.map((k) => node(k)));
              ul.style.display = '';
              line.classList.remove('x-tree-node-loading');
              line.classList.replace('x-tree-node-collapsed', 'x-tree-node-expanded');
            }, childMs);
          });
        return li;
      };
      const drawRows = () => {
        const c = all[state.component];
        const o = c.lists ? { pages: [c.rows(state.picked)] } : c.objects[state.object];
        const rows = (o.pages?.[state.page] || []).map((r) => {
          const [master, third = ''] = [r].flat();
          const row = el('grid-row').content.firstElementChild.cloneNode(true);
          row.querySelector('.x-grid3-col-masterLabel').textContent = master;
          row.querySelector('.x-grid3-col-2').textContent = third;
          return row;
        });
        el('rows').replaceChildren(...rows, ...(o.tree || []).map(([text, kids]) => node(text, kids)));
        el('nextBtn').classList.toggle('x-item-disabled', !(o.pages?.length > state.page + 1));
      };
      el('lists').addEventListener('change', (e) => {
        const name = Object.keys(LISTS).find((k) => LISTS[k] === e.target.id);
        const end = e.target.id.split(':').pop();
        const value = e.target.value;
        changes.push(`${name || end}=${value}`);
        window.setTimeout(() => {
          if (name) state[name] = value;
          else state.picked[end] = value;
          state.page = 0;
          drawLists();
          drawRows();
          const vs = el('com.salesforce.visualforce.ViewState');
          vs.value = String(Number(vs.value) + 1);
        }, answerMs);
      });
      el('nextBtn').addEventListener('click', () => {
        if (el('nextBtn').classList.contains('x-item-disabled')) return;
        window.setTimeout(() => {
          state.page++;
          drawRows();
        }, answerMs);
      });
      drawLists();
      drawRows();
    },
  });

  return Object.assign(page, {
    /** The list changes the page was sent, in order: 'lang=fr'. */
    changes,
    state,
    /** The rows and tree nodes with the orange box, by their text. */
    marked: () => [...page.document.querySelectorAll('.x-grid3-row, .x-tree-node-el')].filter((e) => e.style.outline).map((e) => e.querySelector('.x-grid3-col-masterLabel, .x-tree-node-anchor').textContent),
  });
}
