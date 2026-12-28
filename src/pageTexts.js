// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// "Check this page" (issue #82): the texts one frame shows. Content script, loaded before content.js (no
// import/export: it runs as a classic script there). Pure DOM walking, unit tested in Node with fake elements.
//
// Kept: labels, headers, buttons, tabs, section names, picklist options and path steps. Skipped: record data
// (field values, record names, table cells, links to records, feed posts, input boxes), screen-reader-only
// text and this extension's own panel and message. A field value is kept as kind 'value' with its field (Account.Industry)
// only inside a record field: background.js keeps it only when that field is a picklist.
globalThis.sftlPageTexts = (() => {
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'svg', 'IFRAME', 'TEXTAREA', 'SELECT', 'CANVAS', 'VIDEO', 'AUDIO']);
  // Record data shown by Lightning: always skipped, whatever field it is in. Rich text is not: flow screens draw
  // their field labels and display text with lightning-formatted-rich-text (seen live), and a rich text field's
  // value is inside the field's value element, which is skipped anyway.
  const DATA_TAGS = /^(lightning-formatted-(email|phone|url|number|date-time|time|address|location|name|lookup)|force-lookup|records-formula-output|lightning-relative-date-time|force-chatter-feed|lightning-input-rich-text|lightning-textarea)$/i;
  const DATA_CLASS = /\b(feedBodyInner|cuf-body|cuf-feedBody|forceChatterFeedBodyText|slds-assistive-text|assistiveText)\b/;
  // A record field's value (seen live: span.test-id__field-value; highlights: p.fieldComponent).
  const VALUE_CLASS = /\b(test-id__field-value|slds-form-element__static|fieldComponent)\b/;
  const KINDS = [
    ['button', (el, tag, cls, role) => tag === 'BUTTON' || role === 'button' || /\bslds-button\b|\bbtn\b/.test(cls) || (tag === 'INPUT' && /^(button|submit|reset)$/i.test(el.getAttribute?.('type') || ''))],
    ['tab', (el, tag, cls, role) => role === 'tab' || /\bslds-tabs_(default|scoped)__link\b/.test(cls)],
    ['picklist value', (el, tag, cls, role) => role === 'option' || /\bslds-path__title\b|\bslds-listbox__option-text\b/.test(cls)],
    ['section', (el, tag, cls) => /\b(slds-section__title|test-id__section-header-title|pbSubheader)\b/.test(cls)],
    ['header', (el, tag, cls, role) => /^H[1-6]$/.test(tag) || role === 'heading' || /\b(slds-card__header-title|slds-page-header__title|pageType|pageDescription|pbTitle)\b/.test(cls)],
    ['label', (el, tag, cls) => tag === 'LABEL' || tag === 'TH' || tag === 'DT' || /\b(test-id__field-label|slds-form-element__label|slds-text-title|labelCol)\b/.test(cls)],
  ];

  const clsOf = (el) => (typeof el.className === 'string' ? el.className : el.getAttribute?.('class') || '');

  /** The element's own text: its direct text nodes, spaces collapsed. Input buttons: their value. */
  function ownText(el) {
    if (el.tagName === 'INPUT') return /^(button|submit|reset)$/i.test(el.getAttribute?.('type') || '') ? String(el.value || el.getAttribute?.('value') || '').trim() : '';
    let t = '';
    for (const n of el.childNodes || []) if (n.nodeType === 3) t += n.nodeValue || n.textContent || '';
    return t.replace(/[\s ]+/g, ' ').trim();
  }

  /** Text that is record data or no words: numbers, dates, e-mail and web addresses, long free text. */
  function isDataText(t) {
    const s = String(t || '').trim();
    if (!s || s.length > 200) return true;
    if (!/\p{L}/u.test(s)) return true;
    if (/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(s) || /^(https?:\/\/|www\.)\S+$/i.test(s)) return true;
    // Dates, times and amounts written with letters: "12 Dec 2026", "10:30 AM", "USD 1,200.00". Not a short
    // label with a number ("Top 10", "Q4"): those have fewer digits than letters.
    const letters = s.replace(/[^\p{L}]/gu, '').length;
    const digits = s.replace(/\D/g, '').length;
    if (digits && letters <= 3 && digits > letters) return true;
    return false;
  }

  /**
   * Lowercase, spaces collapsed, no trailing colon: how texts are de-duplicated. A number in brackets at the end stays:
   * "Tier (1)" and "Tier (2)" can be two labels (issue #188). background.js knows the org's texts, and counts a
   * list's "Contacts (3)" and "Contacts" as one text (pageCheck.js mergeCounted).
   */
  function textKey(t) {
    return String(t || '')
      .normalize('NFKC')
      .replace(/[\s ]+/g, ' ')
      .trim()
      .replace(/^[*\s]+/, '')
      .replace(/[\s:*]+$/, '')
      .toLowerCase();
  }

  /** A link to one record (/lightning/r/Account/001…/view, Classic /001…): its text is a record name. */
  function isRecordLink(el) {
    if (el.tagName !== 'A') return false;
    const href = el.getAttribute?.('href') || '';
    return /\/lightning\/r\/[A-Za-z0-9_]+\/[a-zA-Z0-9]{15,18}(\/|$)/.test(href) || /^\/[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?([/?#]|$)/.test(href);
  }

  function defaultVisible(el) {
    if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    return !!el.getClientRects?.().length;
  }

  /** Any text in the element or below it: an empty corner th heads nothing. */
  const hasText = (el) => !!ownText(el) || [...(el.shadowRoot?.children || []), ...(el.children || [])].some(hasText);

  /**
   * A table of records (issue #145): a grid, an SLDS table, or one with column or row headers. Its td cells are record
   * data, apart from the buttons and form labels in them. Layout tables (Classic detail pages, Visualforce page headers) have none of that, and their cells are read.
   */
  function isDataTable(table) {
    const role = table.getAttribute?.('role');
    const cls = clsOf(table);
    if (role === 'presentation' || role === 'none' || /\bdetailList\b/.test(cls)) return false;
    if (role === 'grid' || role === 'treegrid' || /\bslds-table\b/.test(cls)) return true;
    // Its own rows only, not those of a table inside it. A header over several columns titles a section.
    const stack = [...(table.children || [])];
    while (stack.length) {
      const el = stack.pop();
      if (el.tagName === 'THEAD') return true;
      if (el.tagName === 'TH' && !(Number(el.getAttribute?.('colspan')) > 1) && hasText(el)) return true;
      if (el.tagName === 'TBODY' || el.tagName === 'TR') stack.push(...(el.children || []));
    }
    return false;
  }

  /**
   * Texts of one document (open shadow roots too), in page order, one per text (first wins).
   * Returns [{ text, kind, field, el }]: kind is button, tab, picklist value, section, header, label, text or
   * value; field is 'Object.Field' for a record field's label or value. The list's `cut` is true when the page was
   * too large to read to its end (`max` texts or `maxNodes` elements).
   */
  function collect(doc, { isVisible = defaultVisible, max = 1000, maxNodes = 30000, skipId = 'sftl-panel-host' } = {}) {
    const out = [];
    const seen = new Set();
    const start = doc?.body || doc?.documentElement || doc;
    if (!start) return out;
    // Depth-first, children pushed in reverse so they come out in page order.
    const stack = [{ el: start, ctx: { kind: 'text', field: null, value: false } }];
    let nodes = 0;
    while (stack.length && out.length < max && nodes++ < maxNodes) {
      const { el, ctx: parent } = stack.pop();
      if (!el || el.nodeType !== 1) continue;
      const tag = el.tagName || '';
      if (SKIP_TAGS.has(tag) || el.id === skipId || el.id === 'sftl-toast') continue;
      const cls = clsOf(el);
      const role = el.getAttribute?.('role') || null;
      if (DATA_TAGS.test(tag) || DATA_CLASS.test(cls) || el.getAttribute?.('slot') === 'primaryField' || el.isContentEditable) continue;
      // Table data: Lightning grids (role gridcell / rowheader), Classic lists (tr.dataRow) and detail values (td.dataCol).
      if (role === 'gridcell' || role === 'rowheader' || (tag === 'TH' && el.getAttribute?.('scope') === 'row') || /\b(dataRow|dataCol|dataCell)\b/.test(cls) || isRecordLink(el)) continue;
      if (el.getAttribute?.('aria-hidden') === 'true') continue;
      const ctx = { ...parent };
      if (tag === 'TABLE') ctx.dataTable = isDataTable(el);
      // A td in the table head is a column header.
      if (tag === 'THEAD') ctx.dataTable = false;
      // A plain td of a table of records is record data too; a Classic label cell is not.
      if (tag === 'TD' && parent.dataTable && !/\blabelCol\b/.test(cls)) Object.assign(ctx, { record: true, kind: 'text' });
      const tsn = el.getAttribute?.('data-target-selection-name') || '';
      const fm = /^sfdc:RecordField\.([A-Za-z0-9_]+\.[A-Za-z0-9_]+)$/.exec(tsn);
      if (fm) ctx.field = fm[1];
      // Related list tiles show their rows' values in dd.
      if (VALUE_CLASS.test(cls) || tag === 'DD') ctx.value = true;
      const kind = KINDS.find(([, test]) => test(el, tag, cls, role))?.[0];
      if (kind) ctx.kind = kind;
      if (kind === 'label') ctx.value = false;
      // A button or a form label in a record cell is the page's own text, and so is what is inside it.
      if (ctx.record && (kind === 'button' || tag === 'LABEL' || /\bslds-form-element__label\b/.test(cls))) ctx.record = false;

      const text = ctx.record ? '' : ownText(el);
      if (text && !isDataText(text)) {
        // A field value: only with its field (background.js keeps picklist values); else it is record data.
        const asValue = ctx.value && ctx.kind !== 'button';
        const key = textKey(text);
        if (key && !seen.has(key) && (!asValue || ctx.field) && isVisible(el)) {
          seen.add(key);
          out.push({ text: text.slice(0, 200), kind: asValue ? 'value' : ctx.kind, field: ctx.field, el });
        }
      }
      const kids = [...(el.shadowRoot?.children || []), ...(el.children || [])];
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ el: kids[i], ctx });
    }
    // Only elements that would be read count: scripts left at the end are no missing text.
    out.cut = stack.some(({ el }) => el?.nodeType === 1 && !SKIP_TAGS.has(el.tagName) && el.id !== skipId && el.id !== 'sftl-toast');
    return out;
  }

  return { collect, ownText, isDataText, textKey, isRecordLink };
})();
