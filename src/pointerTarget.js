// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Which element the Alt+Shift+T shortcut describes. Content script, loaded before content.js
// (no import/export: it runs as a classic script there). Pure DOM walking, unit tested in Node with fakes.
globalThis.sftlPointer = (() => {
  /** Elements from node up to the document, through slots and shadow roots, like event.composedPath(). */
  function composedAncestors(node) {
    const out = [];
    for (let n = node; n && out.length < 200; ) {
      if (n.nodeType === 1) out.push(n);
      n = n.assignedSlot || n.parentNode || null;
      if (n && n.nodeType === 11) n = n.host || null; // ShadowRoot → its host
    }
    return out;
  }

  /** The element at a point, inside open shadow roots too. Unlike mouse events, it finds disabled buttons. */
  function deepElementAt(doc, x, y) {
    let el = doc?.elementFromPoint?.(x, y) || null;
    for (let i = 0; el?.shadowRoot && i < 50; i++) {
      const inner = el.shadowRoot.elementFromPoint?.(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  /**
   * The innermost child of el (shadow children too) whose box holds the point. elementFromPoint skips
   * elements with pointer-events: none, such as Lightning's disabled buttons (seen live: the disabled calendar
   * "Today" gave its container, whose first label is "Previous Week").
   */
  function innermostAt(el, x, y) {
    let cur = el;
    for (let depth = 0; cur && depth < 60; depth++) {
      const kids = [...(cur.shadowRoot?.children || []), ...(cur.children || [])];
      const hit = kids.findLast((k) => {
        const r = k.getBoundingClientRect?.();
        return r && r.width > 0 && r.height > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
      });
      if (!hit) break;
      cur = hit;
    }
    return cur;
  }

  /**
   * Path for the shortcut: the highlighted text's element when text is selected (R-06: a selection made
   * away from the mouse got the hovered element's page area), else the element under the pointer, looked
   * up again at the last pointer position (C-02: a disabled "Today" button gets no mousemove, so the path
   * was the neighbouring button's).
   */
  function shortcutPath({ doc, selection, pointerPath, pointerXY }) {
    let path = (pointerPath || []).filter((n) => n && n.nodeType === 1);
    if (pointerXY) {
      const at = deepElementAt(doc, pointerXY[0], pointerXY[1]);
      const el = at && innermostAt(at, pointerXY[0], pointerXY[1]);
      if (el && el !== path[0]) path = composedAncestors(el);
    }
    if (selection && selection.rangeCount && String(selection).trim()) {
      const sel = composedAncestors(selection.getRangeAt(0).commonAncestorContainer);
      // The pointer is on the selected text (or deeper inside it): its path is the more precise one.
      if (sel.length && !path.includes(sel[0])) path = sel;
    }
    return path;
  }

  const FIELD_ROLE = /^(textbox|searchbox|combobox|listbox|checkbox|radio|switch|spinbutton|slider)$/;
  const BUTTON_TYPE = /^(button|submit|reset|image)$/i;

  /** True for a field to fill in or choose from, not for a button (Lightning's picklists are button[role=combobox]). */
  function isField(el) {
    if (el.tagName === 'INPUT') return !BUTTON_TYPE.test(el.type || '');
    return /^(SELECT|TEXTAREA)$/.test(el.tagName) || FIELD_ROLE.test(el.getAttribute?.('role') || '') || el.isContentEditable === true;
  }

  /**
   * What the shortcut describes for the element with the keyboard focus (#207): { path, name }. A field's own text is
   * what someone typed or chose, so its label is looked up, like pointing at the label. name: the text to use
   * (a field: its label, else its aria-label, title or placeholder), '' when the path gives it.
   */
  function focusTarget(el) {
    // "Skip to Main Content": screen-reader-only text that shows while it has the focus.
    const skipLink = /\b(slds-assistive-text|assistiveText)\b/.test(el.getAttribute('class') || '');
    if (!isField(el)) return { path: composedAncestors(el), name: skipLink ? String(el.innerText || '').trim() : '' };
    const attr = (a) => (el.getAttribute(a) || '').trim();
    const root = el.getRootNode();
    const byId = attr('aria-labelledby').split(/\s+/).filter(Boolean).map((id) => root.getElementById?.(id));
    const label = [...(el.labels || []), ...byId].find((l) => l && visibleText(l));
    // Its text as the name too: a label for screen readers only is skipped when the path is read.
    if (label) return { path: composedAncestors(label), name: visibleText(label).split('\n')[0] };
    return { path: composedAncestors(el), name: attr('aria-label') || attr('title') || attr('placeholder') };
  }

  /** The highlighted part of a text field's value, '' for another element. Some types (email, number) only tell the value. */
  function fieldHighlight(el) {
    if (!/^(INPUT|TEXTAREA)$/.test(el?.tagName || '')) return '';
    const value = String(el.value || '');
    return (el.selectionStart == null ? value : value.slice(el.selectionStart, el.selectionEnd)).trim();
  }

  /**
   * True when the path is inside the element with this id (the extension's own panel host): the
   * shortcut over the panel looked up the panel's own text (C-09: "No match found").
   */
  function insideId(path, id) {
    return Boolean(id) && (path || []).some((n) => n && n.nodeType === 1 && n.id === id);
  }

  /**
   * The element's text without its screen-reader-only parts (.slds-assistive-text), one line per row.
   * A field's error message starts with the field label for screen readers (dev org:
   * <div class="slds-form-element__help"><span class="slds-assistive-text">Paint Color</span>Shipped
   * widgets need a paint color.</div>), and innerText puts that label on its own first line.
   * Only assistive text in the element: kept (the (i) icon's "Help <label>").
   */
  function visibleText(el) {
    const lines = String(el?.innerText || '')
      .split('\n')
      .map((l) => l.replace(/[\s ]+/g, ' ').trim())
      .filter(Boolean);
    const hidden = [...(el?.querySelectorAll?.('.slds-assistive-text, .assistiveText') || [])]
      .map((a) => String(a.innerText || a.textContent || '').replace(/[\s ]+/g, ' ').trim())
      .filter(Boolean);
    if (!hidden.length) return lines.join('\n');
    const shown = [];
    for (let line of lines) {
      for (const h of hidden) {
        if (line === h) line = '';
        else if (line.startsWith(h + ' ')) line = line.slice(h.length + 1).trim();
      }
      if (line) shown.push(line);
    }
    return (shown.length ? shown : lines).join('\n');
  }

  // A related list's own element (one list each): Related Lists component (lst-related-list-view-manager,
  // lst-related-list-single-container) and Dynamic Related Lists (lst-dynamic-related-list…).
  const LIST_TAG = /^(lst-related-list|force-related-list|lst-dynamic-related-list)/;
  // The list's title and View All link name its relationship (dev org: .../related/Opportunities/view).
  const LIST_HREF = /\/related\/([A-Za-z0-9_]+)\/view\b/;

  /**
   * Relationship names in the links under el, shadow roots too. Stops at the second name; capped: true when it
   * stopped at limit elements first (the names are then only part of the answer).
   */
  function listNamesUnder(el, limit = 5000) {
    const names = new Set();
    const stack = [el];
    let seen = 0;
    for (; stack.length && seen < limit && names.size < 2; seen++) {
      const n = stack.pop();
      if (n.tagName === 'A') {
        const m = LIST_HREF.exec(n.getAttribute?.('href') || '');
        if (m) names.add(m[1]);
      }
      stack.push(...(n.children || []), ...(n.shadowRoot?.children || []));
    }
    return { names, capped: stack.length > 0 && seen >= limit && names.size < 2 };
  }

  // Found names by list element: Check this page asks once per row text, and a list keeps its title link.
  const listNameCache = new WeakMap();

  /**
   * The relationship name of the related list a row text is in (#98). A tile label ("Stage:") is not on the path
   * of the title link, so the nearest related list element on the path is searched for its link. An element
   * holding links to two lists is the whole Related Lists component: no answer then. A search cut short by the
   * element limit gives no answer either, so a larger element never answers with another list's name.
   */
  function relatedListApiNear(path) {
    for (const el of path || []) {
      if (!LIST_TAG.test(String(el?.tagName || '').toLowerCase())) continue;
      const known = listNameCache.get(el);
      if (known) return known;
      const { names, capped } = listNamesUnder(el);
      if (capped || names.size > 1) return null;
      if (names.size === 1) {
        const name = [...names][0];
        listNameCache.set(el, name);
        return name;
      }
    }
    return null;
  }

  return { composedAncestors, deepElementAt, innermostAt, shortcutPath, focusTarget, fieldHighlight, insideId, visibleText, relatedListApiNear };
})();
