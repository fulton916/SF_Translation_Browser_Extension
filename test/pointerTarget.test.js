// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/pointerTarget.js';

const { composedAncestors, deepElementAt, innermostAt, shortcutPath, fieldHighlight, insideId, visibleText } = globalThis.sftlPointer;

const el = (props = {}) => ({ nodeType: 1, parentNode: null, ...props });
const child = (parent, props = {}) => el({ parentNode: parent, ...props });

test('composedAncestors walks up, crossing shadow roots and slots, and skips non-elements', () => {
  const host = el({ id: 'host' });
  const root = { nodeType: 11, host };
  const inner = child(root, { id: 'inner' });
  // inner's parentNode is the shadow root; the root maps to its host.
  assert.deepEqual(composedAncestors(inner).map((n) => n.id), ['inner', 'host']);

  const slotted = child(el({ id: 'light' }), { id: 'slotted', assignedSlot: el({ id: 'slot' }) });
  assert.equal(composedAncestors(slotted)[1].id, 'slot');

  assert.deepEqual(composedAncestors(null), []);
  const text = { nodeType: 3, parentNode: el({ id: 'p' }) };
  assert.deepEqual(composedAncestors(text).map((n) => n.id), ['p']);
});

test('deepElementAt descends into open shadow roots and stops when nothing changes', () => {
  const innerEl = el({ id: 'in' });
  const outer = el({ id: 'out', shadowRoot: { elementFromPoint: () => innerEl } });
  const doc = { elementFromPoint: () => outer };
  assert.equal(deepElementAt(doc, 1, 1).id, 'in');

  const same = el({ id: 's' });
  same.shadowRoot = { elementFromPoint: () => same };
  assert.equal(deepElementAt({ elementFromPoint: () => same }, 1, 1), same);

  assert.equal(deepElementAt(null, 1, 1), null);
});

test('innermostAt picks the deepest child whose box holds the point', () => {
  const box = (l, t, r, b) => ({ getBoundingClientRect: () => ({ left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }) });
  const grand = { id: 'grand', ...box(10, 10, 20, 20), children: [] };
  const kid = { id: 'kid', ...box(0, 0, 50, 50), children: [grand] };
  const other = { id: 'other', ...box(60, 60, 90, 90), children: [] };
  const top = { id: 'top', children: [kid, other] };
  assert.equal(innermostAt(top, 15, 15).id, 'grand');
  assert.equal(innermostAt(top, 40, 40).id, 'kid');
  assert.equal(innermostAt(top, 100, 100).id, 'top');
});

test('insideId finds an ancestor with the id', () => {
  const path = [el({ id: 'a' }), el({ id: 'panel' })];
  assert.equal(insideId(path, 'panel'), true);
  assert.equal(insideId(path, 'nope'), false);
  assert.equal(insideId(path, ''), false);
  assert.equal(insideId(null, 'panel'), false);
});

test('shortcutPath keeps the pointer path when nothing else applies', () => {
  const a = el({ id: 'a' });
  const text = { nodeType: 3 };
  assert.deepEqual(shortcutPath({ pointerPath: [a, text, null] }).map((n) => n.id), ['a']);
  assert.deepEqual(shortcutPath({}), []);
});

test('shortcutPath prefers the selected text element when the pointer is elsewhere', () => {
  const pointed = el({ id: 'pointed' });
  const selected = el({ id: 'selected' });
  const selection = { rangeCount: 1, getRangeAt: () => ({ commonAncestorContainer: selected }), toString: () => 'some text' };
  assert.equal(shortcutPath({ pointerPath: [pointed], selection })[0].id, 'selected');

  // The pointer is already on the selection: keep its (deeper) path.
  const deeper = child(selected, { id: 'deeper' });
  const path = [deeper, selected];
  assert.deepEqual(shortcutPath({ pointerPath: path, selection }).map((n) => n.id), ['deeper', 'selected']);

  // Blank selection is ignored.
  const blank = { ...selection, toString: () => '   ' };
  assert.equal(shortcutPath({ pointerPath: [pointed], selection: blank })[0].id, 'pointed');
});

test('fieldHighlight: the highlighted part of a text field, its value when the type does not tell', () => {
  const field = el({ tagName: 'INPUT', value: 'Large size', selectionStart: 0, selectionEnd: 5 });
  assert.equal(fieldHighlight(field), 'Large');
  assert.equal(fieldHighlight(el({ tagName: 'INPUT', value: 'a@b.example', selectionStart: null })), 'a@b.example');
  assert.equal(fieldHighlight(el({ tagName: 'BUTTON', value: 'Large' })), '');
  assert.equal(fieldHighlight(null), '');
});

test('visibleText drops screen-reader-only labels', () => {
  const assistive = { innerText: 'Paint Color', textContent: 'Paint Color' };
  const e = {
    innerText: 'Paint Color\nShipped widgets need a paint color.',
    querySelectorAll: () => [assistive],
  };
  assert.equal(visibleText(e), 'Shipped widgets need a paint color.');

  const joined = { innerText: 'Paint Color Shipped widgets', querySelectorAll: () => [assistive] };
  assert.equal(visibleText(joined), 'Shipped widgets');

  // Only assistive text: keep it.
  const only = { innerText: 'Help Name', querySelectorAll: () => [{ innerText: 'Help Name' }] };
  assert.equal(visibleText(only), 'Help Name');

  assert.equal(visibleText({ innerText: ' a  b \n\n c ', querySelectorAll: () => [] }), 'a b\nc');
  assert.equal(visibleText(null), '');
});
