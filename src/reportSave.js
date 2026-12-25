// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Translate a missing item from its report row (issue #84). Pure logic, unit tested in Node: which rows can be
// saved and what Save writes (saveTarget), the typed text checked before it is sent, the rows after a save, and
// a queue that saves one row at a time. reportPage.js saves with the panel's own saves (labelEdit.js,
// workbenchEdit.js).

import { ITEM_TYPE, isOwnItem, GLOBAL_ACTION_OBJECT } from './report.js';
import { MAX_VALUE as MAX_LABEL_VALUE } from './labelEdit.js';
import { workbenchLimit } from './workbenchLimits.js';
import { changeKey } from './reportCompare.js';

export const SAVE_KIND = { LABEL: 'label', WORKBENCH: 'workbench' };

const ID = /^[a-zA-Z0-9]{15,18}$/;
const API = /^[A-Za-z][A-Za-z0-9_]*$/;
const CUSTOM_FIELD = /__c$/;

/**
 * The Workbench save target (sfApi.js workbenchEntry) of one report row, or null. The report names a row
 * "<Object>.<API name>" (picklist values "<Object>.<Field>: <value>", layout sections "<Object>.<layout>: <section>").
 * A global value set's value is named "<value set>: <value>" (no object). Standard fields and their values are
 * Salesforce's text. Rename Tabs and Labels rows (issue #32): a custom object's tab (its plural name) and a renamed
 * standard object (its singular) or field (by its Rename Tabs key) save through renameSaveTarget. `own`: see saveTarget.
 */
export function workbenchSaveTarget(item, own = null) {
  const g = item.goto;
  if (g?.page === 'rename') return renameSaveTarget(item, own);
  if (g?.page !== 'workbench') return null;
  const object = item.object;
  const after = object && String(item.name).startsWith(`${object}.`) ? String(item.name).slice(object.length + 1) : null;
  // Package items are not in the report (report.js isOwnItem); one here still keeps Go to translation only.
  const ok = (t) => (Object.entries(t).every(([k, v]) => !['object', 'field', 'name', 'valueSet'].includes(k) || isOwnItem(v, own)) && Object.entries(t).every(([k, v]) => ['kind', 'value', 'layout', 'section', 'part', 'column'].includes(k) ? typeof v === 'string' && v.trim() !== '' : typeof v === 'string' && API.test(v)) ? t : null);
  switch (item.type) {
    case ITEM_TYPE.REPORT_TYPE: {
      // report.js reportTypeItems: `reportType` { name, part, section, column }; a section's or column's master text is the row's.
      const r = item.reportType;
      if (!r || g.componentLabel !== 'Custom Report Type' || object) return null;
      if (r.part === 'label' || r.part === 'description') return item.name === (r.part === 'label' ? r.name : `${r.name}: Description`) ? ok({ kind: 'reportType', name: r.name, part: r.part }) : null;
      if (r.part === 'section') return r.section === item.master ? ok({ kind: 'reportType', name: r.name, part: 'section', section: r.section }) : null;
      if (r.part === 'column') return r.column === item.master ? ok({ kind: 'reportType', name: r.name, part: 'column', section: r.section, column: r.column }) : null;
      return null;
    }
    case ITEM_TYPE.PROMPT: {
      // report.js promptItems: `prompt` { name, version, step, tag }; the row is named after the prompt's API name.
      const p = item.prompt;
      if (!p || object || g.componentLabel !== 'Prompt Version' || !String(item.name).startsWith(`${p.name}: `)) return null;
      if (typeof p.version !== 'string' || !p.version.trim() || (p.step != null && !Number.isInteger(p.step))) return null;
      const t = ok({ kind: 'prompt', name: p.name, tag: p.tag });
      return t && /^[a-zA-Z]+$/.test(p.tag) ? { ...t, version: p.version, step: p.step ?? null } : null;
    }
    case ITEM_TYPE.FIELD_LABEL:
      return after && CUSTOM_FIELD.test(after) ? ok({ kind: 'fieldLabel', object, field: after }) : null;
    case ITEM_TYPE.HELP_TEXT:
      return after && CUSTOM_FIELD.test(after) ? ok({ kind: 'fieldHelp', object, field: after }) : null;
    case ITEM_TYPE.RELATED_LIST_LABEL:
      return after && CUSTOM_FIELD.test(after) ? ok({ kind: 'relationshipLabel', object, field: after }) : null;
    case ITEM_TYPE.PICKLIST_VALUE: {
      if (!object && g.componentLabel === 'Global Value Set') {
        // report.js valueSetItems: "<value set>: <master label>".
        const valueSet = String(item.name).slice(0, Math.max(0, String(item.name).indexOf(': ')));
        return valueSet && item.name === `${valueSet}: ${item.master}` ? ok({ kind: 'globalValueSetValue', valueSet, value: item.master }) : null;
      }
      // A standard value set's value (issue #6, report.js standardValueSetItems): "<set>: <master label>", saved by the
      // label Salesforce shows, which is the set's masterLabel even when the value's API name differs.
      if (item.valueSet && g.componentLabel === 'Picklist Value') {
        return item.name === `${item.valueSet}: ${item.master}` ? ok({ kind: 'standardValueSetValue', valueSet: item.valueSet, value: item.master }) : null;
      }
      if (!after) return null;
      const colon = after.indexOf(': ');
      const field = colon > 0 ? after.slice(0, colon) : '';
      return CUSTOM_FIELD.test(field) ? ok({ kind: 'picklistValue', object, field, value: item.master }) : null;
    }
    case ITEM_TYPE.RECORD_TYPE:
      return after ? ok({ kind: 'recordType', object, name: after }) : null;
    case ITEM_TYPE.VALIDATION_MESSAGE:
      return after ? ok({ kind: 'validationRule', object, name: after }) : null;
    case ITEM_TYPE.LOOKUP_FILTER: {
      // report.js objectItems: "<Object>.<Field>: Error message" or ": Informational message".
      const [, field, what] = /^([^:]+): (Error message|Informational message)$/.exec(after || '') || [];
      return field ? ok({ kind: 'lookupFilter', object, field, tag: what === 'Error message' ? 'errorMessage' : 'informationalMessage' }) : null;
    }
    case ITEM_TYPE.QUICK_ACTION:
      // A global action (report.js globalActionItems, "Global.<name>") is in the Translations record, not an object's.
      if (object === GLOBAL_ACTION_OBJECT) return after && g.object === GLOBAL_ACTION_OBJECT ? ok({ kind: 'globalQuickAction', name: after }) : null;
      return after ? ok({ kind: 'quickAction', object, name: after }) : null;
    case ITEM_TYPE.BUTTON_LINK:
      return after ? ok({ kind: 'webLink', object, name: after }) : null;
    case ITEM_TYPE.FIELD_SET:
      return after ? ok({ kind: 'fieldSet', object, name: after }) : null;
    case ITEM_TYPE.SHARING_REASON:
      return after ? ok({ kind: 'sharingReason', object, name: after }) : null;
    case ITEM_TYPE.WORKFLOW_TASK:
      return after ? ok({ kind: 'workflowTask', object, name: after }) : null;
    case ITEM_TYPE.LAYOUT_SECTION:
      return after && item.layout && after === `${item.layout}: ${item.master}` ? ok({ kind: 'layoutSection', object, layout: item.layout, section: item.master }) : null;
    case ITEM_TYPE.TAB:
      return !object && g.componentLabel === 'Web Tab' ? ok({ kind: 'customTab', name: item.name }) : null;
    case ITEM_TYPE.APP:
      // report.js appItems: the app's API name (sfApi.js customApplication, the Translations file's customApplications).
      return !object && g.componentLabel === 'App' ? ok({ kind: 'customApplication', name: item.name }) : null;
    case ITEM_TYPE.FLOW: {
      const t = flowSaveTarget(item);
      return t && ['flow', 'screen', 'field', 'name'].every((k) => t[k] === undefined || (API.test(t[k]) && isOwnItem(t[k], own))) ? t : null;
    }
    default:
      return null;
  }
}

/**
 * The save target (sfApi.js renameEntry) of a Rename Tabs and Labels row, or null. Tab rows (report.js objectItems)
 * are a custom object's tab: its plural. Renamed rows (report.js renamedItems) are a standard object, named by
 * the object (its singular), or a field "<Object>.<Field>" with its Rename Tabs key in goto.renameKey.
 */
export function renameSaveTarget(item, own = null) {
  const g = item.goto;
  const object = item.object;
  if (typeof object !== 'string' || !API.test(object) || !isOwnItem(object, own) || g?.object !== object) return null;
  if (item.type === ITEM_TYPE.TAB) return g.custom && g.plural && item.name === object ? { kind: 'renamedObject', object, form: 'plural' } : null;
  if (item.type !== ITEM_TYPE.RENAMED || g.custom) return null;
  if (!g.renameKey) return item.name === object ? { kind: 'renamedObject', object, form: 'singular' } : null;
  return /^[a-z][a-z0-9_]*$/.test(g.renameKey) && String(item.name).startsWith(`${object}.`) ? { kind: 'renamedField', object, renameKey: g.renameKey } : null;
}

// Flow text: the row's kind (after ": " in its name, reportFlows.js flowTexts) → the element's tag in the
// Translations file, per Workbench Flow Component.
const FLOW_TAGS = {
  'Version Name': { part: 'version', tags: { 'Version Label': 'label' } },
  'Screen Info': {
    part: 'screen',
    tags: { 'Help Text': 'helpText', 'Paused Message': 'pausedText', 'Next or Finish Button Label': 'nextOrFinishButtonLabel', 'Back Button Label': 'backButtonLabel', 'Pause Button Label': 'pauseButtonLabel' },
  },
  'Screen Component': { part: 'screenField', tags: { 'Field Label': 'fieldText', 'Display Text': 'fieldText', 'Help Text': 'helpText', 'Error Message': 'errorMessage' } },
  Choice: { part: 'choice', tags: { 'Choice Label': 'choiceText', 'Input Label': 'promptText', 'Error Message': 'errorMessage' } },
  Stage: { part: 'stage', tags: { 'Stage Label': 'label' } },
  'Custom Error Message': { part: 'customError', tags: { 'Error Message': 'errorMessage' } },
};

/**
 * The flow text save target (sfApi.js flowTextEntry) of a Flow text row, or null. The row is named
 * "<flow>.<element path>: <kind>" and its goto names the flow, the Workbench Flow Component and, for a screen
 * component, the screen and the component.
 */
export function flowSaveTarget(item) {
  const f = item.goto?.flow;
  const map = FLOW_TAGS[f?.component];
  if (!f?.name || !map) return null;
  const name = String(item.name);
  const colon = name.lastIndexOf(': ');
  if (colon < 0 || !name.startsWith(f.name)) return null;
  const tag = map.tags[name.slice(colon + 2)];
  const path = name.slice(f.name.length, colon).split('.').slice(1); // "" → []; ".A.B" → ["A", "B"]
  if (!tag) return null;
  const t = { kind: 'flowText', flow: f.name, part: map.part, tag };
  switch (map.part) {
    case 'version':
      return path.length === 0 ? t : null;
    case 'screen':
      return path.length === 1 ? { ...t, screen: path[0] } : null;
    case 'screenField':
      return f.screenName && f.screenComponent ? { ...t, screen: f.screenName, field: f.screenComponent } : null;
    case 'choice':
    case 'stage':
      return path.length === 1 ? { ...t, name: path[0] } : null;
    case 'customError':
      return path.length === 1 || path.length === 2 ? { ...t, name: path[0], ...(path[1] ? { field: path[1] } : {}) } : null;
  }
  return null;
}

/**
 * What Save on a report row writes, or null when the row keeps Go to translation only (a translated row, the org
 * default's master rows, package items, Salesforce's own text, and types the report cannot save).
 * Custom label: { kind: 'label', labelId, language, max }. Workbench: { kind: 'workbench', target, language, max,
 * tooLong }, `own`: the org's own namespace (report.namespace), or null: its items are no package items (issue #116).
 * `target` as workbenchSaveTarget gives it, `max` and `tooLong` (the message) its kind's limit.
 */
export function saveTarget(item, own = null) {
  // A row that says why it has no Save (report.js NO_SAVE: Pipeline Inspection metric names, Forecast Category, issue #8).
  if (!item || item.translated !== false || !item.language || !item.goto || item.noSave) return null;
  const g = item.goto;
  if (item.type === ITEM_TYPE.CUSTOM_LABEL && g.page === 'label') {
    // The label's own language holds its master text: there is nothing to translate into it.
    if (!ID.test(g.labelId || '') || g.namespace || g.masterLanguage === item.language) return null;
    return { kind: SAVE_KIND.LABEL, labelId: g.labelId, language: item.language, max: MAX_LABEL_VALUE };
  }
  const target = workbenchSaveTarget(item, own);
  const limit = target && workbenchLimit(target);
  return limit ? { kind: SAVE_KIND.WORKBENCH, target, language: item.language, max: limit.max, tooLong: limit.message } : null;
}

/** The message when the typed text is longer than the row's limit: it names the limit. */
/**
 * What a saved row adds under "Saved", or null. A standard picklist value (issue #6) saved through the Metadata API is
 * stored, but users see it only after a translation is changed and saved on the Translation Workbench page: then
 * the values of that set saved before show at once (dev org, Dec 2026: Lead Source in French, twice; saving unchanged text there does
 * not count). Forecast Category in the panel: issue #137.
 */
export function savedNote(item) {
  if (!item?.valueSet || item.goto?.componentLabel !== 'Picklist Value') return null;
  return 'Users see standard picklist values saved here after the next translation changed and saved on the Translation Workbench page. Save the last one on that page instead: click its Go to translation, double-click its translation there, type it, and click Save. The values of that picklist saved here show then too.';
}

export const tooLongMessage = (target) => target?.tooLong || `A translation holds at most ${target?.max} characters.`;

/** The typed text's length, as the box counts it, and whether it is over the row's limit. */
export function typedLength(target, value) {
  const count = String(value ?? '').length;
  return { count, over: Boolean(target?.max) && count > target.max };
}

/** The text typed in a row, checked before it is sent: the message to show, or null when it can be saved. */
export function checkValue(target, value) {
  const text = String(value ?? '');
  if (!text.trim()) return 'Type a translation before saving.';
  if (typedLength(target, text).over) return tooLongMessage(target);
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

/**
 * True when `drafts` (rowKey → typed text) holds text that leaving the page would lose (issue #110). Spaces only and
 * rows that `items` shows as translated (no text box any more) don't count; `items` is missing while a run reads.
 */
export function hasTypedText(drafts, items = []) {
  const done = new Set(items.filter((i) => i.translated).map(rowKey));
  return [...drafts].some(([key, text]) => text.trim() && !done.has(key));
}
