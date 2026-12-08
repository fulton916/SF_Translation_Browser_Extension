// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Translate a missing item from its report row (issue #84). Pure logic, unit tested in Node: which rows can be
// saved and what Save writes (saveTarget), the typed text checked before it is sent, the rows after a save, and
// a queue that saves one row at a time. reportPage.js saves with the panel's own saves (labelEdit.js).

import { ITEM_TYPE } from './report.js';
import { MAX_VALUE as MAX_LABEL_VALUE } from './labelEdit.js';
import { changeKey } from './reportCompare.js';

export const SAVE_KIND = { LABEL: 'label' };

const ID = /^[a-zA-Z0-9]{15,18}$/;

/**
 * What Save on a report row writes, or null when the row keeps Go to translation only (a translated row, the org
 * default's master rows, package items, Salesforce's own text, and types the report cannot save).
 * Custom label: { kind: 'label', labelId, language, max }.
 */
export function saveTarget(item) {
  if (!item || item.translated !== false || !item.language || !item.goto) return null;
  const g = item.goto;
  if (item.type === ITEM_TYPE.CUSTOM_LABEL && g.page === 'label') {
    // The label's own language holds its master text: there is nothing to translate into it.
    if (!ID.test(g.labelId || '') || g.namespace || g.masterLanguage === item.language) return null;
    return { kind: SAVE_KIND.LABEL, labelId: g.labelId, language: item.language, max: MAX_LABEL_VALUE };
  }
  return null;
}

/** The text typed in a row, checked before it is sent: the message to show, or null when it can be saved. */
export function checkValue(target, value) {
  const text = String(value ?? '');
  if (!text.trim()) return 'Type a translation before saving.';
  if (target?.max && text.length > target.max) return `A translation holds at most ${target.max} characters.`;
  return null;
}

/** The key of a report row: the same in report.items and in the copies "Only what … users can see" shows. */
export const rowKey = changeKey;

/**
 * `items` with the row of `key` translated as `value` (the text Salesforce has now, read back after the save).
 * `existing`: { language: record Id } of a new custom label translation, so Open translation opens it to edit.
 * Other rows stay the same objects; the saved row is a new object marked `saved`.
 */
export function withSaved(items, key, value, existing = null) {
  return (items || []).map((i) => {
    if (rowKey(i) !== key) return i;
    const goto = existing && i.goto ? { ...i.goto, existing: { ...(i.goto.existing || {}), ...existing } } : i.goto;
    return { ...i, translated: true, translation: value, saved: true, goto };
  });
}

/** The language cards' counts again, from the rows (report.js summarize keeps the same shape). */
export function recount(languages, items) {
  return (languages || []).map((l) => {
    const mine = (items || []).filter((i) => i.language === l.code);
    const byType = Object.fromEntries(Object.keys(l.byType || {}).map((t) => [t, 0]));
    for (const i of mine) if (!i.translated) byType[i.type] = (byType[i.type] || 0) + 1;
    return { ...l, checked: mine.length, missing: mine.filter((i) => !i.translated).length, byType };
  });
}

/**
 * Runs tasks one at a time, in the order they were added. `add(task)` returns the task's own promise: a task that
 * fails rejects only that promise, and the next task still runs. `size`: tasks added and not finished.
 */
export function saveQueue() {
  let tail = Promise.resolve();
  let size = 0;
  return {
    add(task) {
      size++;
      const run = tail.then(() => task());
      tail = run.then(
        () => void size--,
        () => void size--
      );
      return run;
    },
    get size() {
      return size;
    },
  };
}
