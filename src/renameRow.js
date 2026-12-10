// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Finds a field's row on Rename Tabs and Labels, Step 2. Content script, loaded before content.js (a classic
// script there, no import/export). Pure: rows are { id, cell, value }, so it is unit tested in Node.
globalThis.sftlRenameRow = (() => {
  const norm = (s) => String(s ?? '').replace(/[\s ]+/g, ' ').trim().replace(/^\*\s*/, '').toLowerCase();

  /**
   * The input's id as words, the same in every language (dev org, Dec 2026): faccount_record_type0 (singular),
   * faccount_record_type1 (plural), faccount_record_type0-n (a German case) → "account record type".
   */
  const idWords = (id) => String(id ?? '').replace(/^f/, '').replace(/\d*(-[a-z]+)?$/, '').replace(/_/g, ' ').toLowerCase();

  /**
   * Index of the row for `candidates` (best first, from renameFieldCandidates in locator.js), or -1. Each one is
   * compared with the first column, then the current translation, then the input's id. Last resort: a row whose
   * name starts `fieldLabel` at a word break ("billing address" in "billing address/main address"), longest first.
   */
  function find(rows, candidates, fieldLabel) {
    for (const want of new Set((candidates || []).map(norm).filter(Boolean))) {
      for (const read of [(r) => norm(r.cell), (r) => norm(r.value), (r) => idWords(r.id)]) {
        const i = rows.findIndex((r) => read(r) === want);
        if (i >= 0) return i;
      }
    }
    const label = norm(fieldLabel);
    let best = -1;
    let length = 3;
    rows.forEach((r, i) => {
      const c = norm(r.cell);
      if (c.length > length && label.startsWith(c) && !/[\p{L}\p{N}]/u.test(label[c.length] || ' ')) [best, length] = [i, c.length];
    });
    return best;
  }

  return { find };
})();
