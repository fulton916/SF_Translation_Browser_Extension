// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Flow text for the missing-translations report (issue #75): pure logic, no chrome.* or network calls, so it is
// unit tested in Node. reportApi.js reads the org.
//
// What the dev org showed (Dec 2026):
// - The Translations file of a language lists each flow's translatable elements by name (screens and their
//   fields, choices, stages, custom error messages), with the translated text when there is one. An untranslated
//   text is not in the file at all, and the file never holds the master text.
// - It holds the flow's NEWEST version: with a newer inactive version, it lists that version's elements and
//   translations, and the active version's translations cannot be read from it (sf retrieve gives the same).
// - readMetadata Flow "<ApiName>-<version>" reads one version's own text (the master text).
// - Translation Workbench → Translate → Flow lists: Flow Type, Flow (its label), Flow Component, Flow Version
//   (starts at version 1), then Screen and Screen Component, and Aspect. Text templates are not offered there,
//   and Salesforce refuses their translation in screen flows; the Definition Name grid shows no row.

import { ITEM_TYPE, slot, isOwnItem, decodeXml } from './report.js';
import { workbench } from './locator.js';

/** The top-level <tag> elements of `xml` (their inner XML), nested elements of the same tag kept whole. */
function children(xml, tag) {
  const s = String(xml || '');
  const re = new RegExp(`<(/?)(?:[\\w-]+:)?${tag}(?:\\s[^>]*?)?(/?)>`, 'g');
  const out = [];
  let depth = 0;
  let start = 0;
  for (const m of s.matchAll(re)) {
    if (m[2]) {
      if (depth === 0) out.push(''); // <tag/>: an element with nothing inside
      continue;
    }
    if (!m[1]) {
      if (depth++ === 0) start = m.index + m[0].length;
    } else if (depth > 0 && --depth === 0) out.push(s.slice(start, m.index));
  }
  return out;
}

/**
 * `xml` with only its own values: each top-level element that holds other elements is removed, so a tag of a
 * child (a screen's field's <name>) is never taken for the element's own. Comments (an untranslated text's
 * master, in other Translations parts) stay.
 */
function own(xml) {
  const s = String(xml || '');
  const re = /<(\/?)([A-Za-z_][\w:.-]*)(?:\s[^>]*?)?(\/?)>/g;
  let depth = 0;
  let open = null;
  let out = '';
  let at = 0;
  for (const m of s.matchAll(re)) {
    if (m[3]) continue; // <tag/>
    if (!m[1]) {
      if (depth++ === 0) open = m;
    } else if (depth > 0 && --depth === 0) {
      const inner = s.slice(open.index + open[0].length, m.index).replace(/<!--[\s\S]*?-->/g, '');
      if (/<[A-Za-z_/]/.test(inner)) {
        out += s.slice(at, open.index);
        at = m.index + m[0].length;
      }
    }
  }
  return out + s.slice(at);
}

/** The plain text of a direct child element of `xml` that holds no other element, or null. */
function value(xml, tag) {
  const m = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?${tag}>`).exec(own(xml));
  return m ? decodeXml(m[1]) : null;
}

// ---------- readMetadata Flow "<ApiName>-<version>": the master text of one version ----------

/** Screen fields, those inside sections (fields of fields) included: [{ name, fieldType, fieldText, helpText, errorMessage }]. */
function screenFields(xml) {
  return children(xml, 'fields').flatMap((b) => [
    {
      name: value(b, 'name'),
      fieldType: value(b, 'fieldType'),
      fieldText: value(b, 'fieldText'),
      helpText: value(b, 'helpText'),
      errorMessage: value(children(b, 'validationRule')[0], 'errorMessage'),
    },
    ...screenFields(b),
  ]);
}

/**
 * One Flow version (readMetadata record) → the texts Translation Workbench translates:
 * { name, label, processType, screens: [{ name, label, helpText, pausedText, backButtonLabel, nextOrFinishButtonLabel,
 * pauseButtonLabel, fields }], choices: [{ name, choiceText, promptText, errorMessage }], stages: [{ name, label }],
 * customErrors: [{ name, messages: [{ errorMessage, field }] }] }. `name`: the record's fullName ("Name-2").
 */
export function parseFlowVersion(body) {
  if (!body) return null;
  return {
    name: value(body, 'fullName'),
    label: value(body, 'label'),
    processType: value(body, 'processType'),
    screens: children(body, 'screens').map((s) => ({
      name: value(s, 'name'),
      label: value(s, 'label'),
      helpText: value(s, 'helpText'),
      pausedText: value(s, 'pausedText'),
      backButtonLabel: value(s, 'backButtonLabel'),
      nextOrFinishButtonLabel: value(s, 'nextOrFinishButtonLabel'),
      pauseButtonLabel: value(s, 'pauseButtonLabel'),
      fields: screenFields(s).filter((f) => f.name),
    })),
    choices: children(body, 'choices').map((c) => {
      const input = children(c, 'userInput')[0];
      return { name: value(c, 'name'), choiceText: value(c, 'choiceText'), promptText: value(input, 'promptText'), errorMessage: value(children(input, 'validationRule')[0], 'errorMessage') };
    }),
    stages: children(body, 'stages').map((s) => ({ name: value(s, 'name'), label: value(s, 'label') })),
    customErrors: children(body, 'customErrors').map((e) => ({
      name: value(e, 'name'),
      messages: children(e, 'customErrorMessages').map((m) => ({ errorMessage: value(m, 'errorMessage'), field: value(m, 'fieldSelection') })),
    })),
  };
}

/**
 * Tooling API Flow.Metadata (JSON, one version) → the parseFlowVersion shape, so the side panel names the texts of
 * the flow on the page as the report does. `fullName`: the version's name, for `name`.
 */
export function flowVersionFromMetadata(m, fullName = null) {
  if (!m || typeof m !== 'object') return null;
  const str = (v) => (typeof v === 'string' ? v : null);
  const fields = (list) =>
    (list || []).flatMap((f) => [
      { name: str(f.name), fieldType: str(f.fieldType), fieldText: str(f.fieldText), helpText: str(f.helpText), errorMessage: str(f.validationRule?.errorMessage) },
      ...fields(f.fields),
    ]);
  return {
    name: fullName,
    label: str(m.label),
    processType: str(m.processType),
    screens: (m.screens || []).map((s) => ({
      name: str(s.name),
      label: str(s.label),
      helpText: str(s.helpText),
      pausedText: str(s.pausedText),
      backButtonLabel: str(s.backButtonLabel),
      nextOrFinishButtonLabel: str(s.nextOrFinishButtonLabel),
      pauseButtonLabel: str(s.pauseButtonLabel),
      fields: fields(s.fields).filter((f) => f.name),
    })),
    choices: (m.choices || []).map((c) => ({ name: str(c.name), choiceText: str(c.choiceText), promptText: str(c.userInput?.promptText), errorMessage: str(c.userInput?.validationRule?.errorMessage) })),
    stages: (m.stages || []).map((s) => ({ name: str(s.name), label: str(s.label) })),
    customErrors: (m.customErrors || []).map((e) => ({ name: str(e.name), messages: (e.customErrorMessages || []).map((x) => ({ errorMessage: str(x.errorMessage), field: str(x.fieldSelection) })) })),
  };
}

// ---------- Translations: each flow's elements and translated texts in one language ----------

/** A translated text of `xml`'s own element `tag`: the slot ({ translation }) or null when the element is not there. */
const own_slot = (xml, tag) => slot(own(xml), tag);

/**
 * One Translations record (one language) → Map flow API name → { versionLabel, screens: Map name → { helpText,
 * pausedText, backButtonLabel, nextOrFinishButtonLabel, pauseButtonLabel, fields: Map name → { fieldText, helpText,
 * errorMessage } }, choices: Map name → { choiceText, promptText, errorMessage }, stages: Map name → label,
 * customErrors: Map "<element>|<field>" → errorMessage }. Each text is a slot ({ translation }) or null.
 * A flow whose file entry lists no element (<flows/>) is left out: it has no text to translate.
 */
export function parseFlowTranslations(body) {
  const out = new Map();
  for (const def of children(body, 'flowDefinitions')) {
    const name = value(def, 'fullName');
    const flows = children(def, 'flows').filter((f) => f.trim());
    if (!name || !flows.length) continue;
    const entry = { versionLabel: null, screens: new Map(), choices: new Map(), stages: new Map(), customErrors: new Map() };
    for (const f of flows) {
      entry.versionLabel ||= own_slot(f, 'label');
      for (const s of children(f, 'screens')) {
        const fields = new Map();
        for (const x of children(s, 'fields')) {
          fields.set(value(x, 'name'), { fieldText: own_slot(x, 'fieldText'), helpText: own_slot(x, 'helpText'), errorMessage: own_slot(children(x, 'validationRule')[0], 'errorMessage') });
        }
        const texts = Object.fromEntries(['helpText', 'pausedText', 'backButtonLabel', 'nextOrFinishButtonLabel', 'pauseButtonLabel'].map((t) => [t, own_slot(s, t)]));
        entry.screens.set(value(s, 'name'), { ...texts, fields });
      }
      for (const c of children(f, 'choices')) {
        const input = children(c, 'userInput')[0];
        entry.choices.set(value(c, 'name'), { choiceText: own_slot(c, 'choiceText'), promptText: own_slot(input, 'promptText'), errorMessage: own_slot(children(input, 'validationRule')[0], 'errorMessage') });
      }
      for (const s of children(f, 'stages')) entry.stages.set(value(s, 'name'), own_slot(s, 'label'));
      for (const e of children(f, 'customErrorMessages')) entry.customErrors.set(`${value(e, 'developerName')}|${value(e, 'field') || ''}`, own_slot(e, 'errorMessage'));
    }
    out.set(name, entry);
  }
  return out;
}

// ---------- which flows the report checks ----------

/**
 * The active flows of the org's own (`definitions`: FlowDefinitionView rows { ApiName, Label, ActiveVersionId,
 * LatestVersionId, ProcessType, VersionNumber, DurableId }, VersionNumber being the active version's, DurableId its
 * FlowDefinition Id) whose Translations entry lists text (`listed`: Set of API names). Returns { check: [{ name, id,
 * label, version, processType }], newer:
 * [API name] }: `newer` are flows with a version newer than the active one, whose active text the Translations
 * file does not hold. `own`: the org's own namespace, or null.
 */
export function flowsToCheck(definitions, listed, own = null) {
  const check = [];
  const newer = [];
  for (const d of definitions || []) {
    const name = d?.ApiName;
    if (!name || !/^[A-Za-z0-9_]+$/.test(name) || !isOwnItem(name, own) || !d.ActiveVersionId || !Number.isInteger(d.VersionNumber) || !listed.has(name)) continue;
    if (d.LatestVersionId && d.LatestVersionId !== d.ActiveVersionId) newer.push(name);
    else check.push({ name, id: d.DurableId || null, label: d.Label || name, version: d.VersionNumber, processType: d.ProcessType || null });
  }
  const byName = (a, b) => a.localeCompare(b);
  return { check: check.sort((a, b) => byName(a.name, b.name)), newer: newer.sort(byName) };
}

// ---------- rows ----------

// Translation Workbench → Flow → Flow Type, by the flow's ProcessType (dev org, Dec 2026). Record-triggered and
// scheduled flows are Autolaunched Flow there. Other types: the list is left for the user to pick.
const FLOW_TYPE = { Flow: 'Screen Flow', AutoLaunchedFlow: 'Autolaunched Flow' };

// A text that is only a custom label reference ({!$Label.Name}, maybe in a paragraph) is translated in Custom Labels.
const LABEL_ONLY = /^\s*(<p>)?\s*\{!\$Label\.[\w]+\}\s*(<\/p>)?\s*$/i;

/**
 * Every text of one flow version that Translation Workbench → Flow translates, named as the report names it, with
 * its Go to translation target. The side panel's flow cards (locator.js) and the report's rows use it, so both
 * name a text alike and open the same Workbench list and row. `flow`: { name, label, id, version, processType }
 * (flowsToCheck), `master`: parseFlowVersion of the version (its active one), `translation`: its
 * parseFlowTranslations entry in one language, or null. Text that is only a custom label reference is left out
 * (translated in Custom Labels).
 * Returns [{ name, kind, text, listed, translation, goto }]: `name` "<flow API name>.<element>: <kind>", for example
 * "Intake.Pick_Screen.Serial_Number: Help Text"; `kind` the part after the colon; `listed` whether the Translations
 * entry lists the element (Salesforce lists the ones it translates); `translation` the translated text or null.
 */
export function flowTexts({ flow, master, translation = null }) {
  if (!master || !flow?.name) return [];
  const typeLabel = FLOW_TYPE[flow.processType] || null;
  const out = [];
  // `found`: the element's slot in the Translations entry: undefined when not listed, null when listed and untranslated.
  // `rowWith`: the grid's other column for this row (Screen, Choice or the error element), told apart from rows of the same text.
  const add = (path, kind, text, found, wbArgs, rowWith = null) => {
    if (!text || !String(text).trim() || LABEL_ONLY.test(text)) return;
    const base = workbench({}, { component: 'Flow', row: text, rows: [text] }).goto;
    out.push({
      name: `${flow.name}${path}: ${kind}`,
      kind,
      text,
      listed: found !== undefined,
      translation: found?.translation || null,
      // Version Name has no Flow Version list: its grid lists every version, the newest (here the active one) first.
      // Rich text (<p>…</p>): the grid row is found as stored, and the message names it without its tags.
      goto: {
        ...base,
        flow: { label: flow.label, name: flow.name, id: flow.id || null, type: typeLabel, version: wbArgs.component === 'Version Name' ? null : flow.version, ...wbArgs },
        rowMatch: /</.test(text) ? 'richText' : null,
        rowLabel: plain(text),
        rowWith,
      },
    });
  };
  // A listed element's text: its slot, or null (listed, untranslated); undefined when the element is not listed.
  const slotOf = (entry, key) => (entry ? (entry[key] ?? null) : undefined);
  add('', 'Version Label', master.label, translation ? (translation.versionLabel ?? null) : undefined, { component: 'Version Name' });
  for (const s of master.screens || []) {
    if (!s.name) continue;
    const tr = translation?.screens.get(s.name);
    const info = (key, aspect) => add(`.${s.name}`, aspect, s[key], slotOf(tr, key), { component: 'Screen Info', aspect }, s.label || s.name);
    info('helpText', 'Help Text');
    info('pausedText', 'Paused Message');
    info('nextOrFinishButtonLabel', 'Next or Finish Button Label');
    info('backButtonLabel', 'Back Button Label');
    info('pauseButtonLabel', 'Pause Button Label');
    for (const f of s.fields || []) {
      const ft = tr ? tr.fields.get(f.name) : undefined;
      const where = { component: 'Screen Component', screen: s.label || s.name, screenName: s.name, screenComponent: f.name };
      const at = `.${s.name}.${f.name}`;
      // Display text is the Aspect "Description" there; an input's label is "Field Label".
      if (f.fieldType === 'DisplayText') add(at, 'Display Text', f.fieldText, slotOf(ft, 'fieldText'), { ...where, aspect: 'Description' });
      else add(at, 'Field Label', f.fieldText, slotOf(ft, 'fieldText'), { ...where, aspect: 'Field Label' });
      add(at, 'Help Text', f.helpText, slotOf(ft, 'helpText'), { ...where, aspect: 'Help Text' });
      add(at, 'Error Message', f.errorMessage, slotOf(ft, 'errorMessage'), { ...where, aspect: 'Error Message' });
    }
  }
  for (const c of master.choices || []) {
    if (!c.name) continue;
    const tr = translation?.choices.get(c.name);
    add(`.${c.name}`, 'Choice Label', c.choiceText, slotOf(tr, 'choiceText'), { component: 'Choice', aspect: 'Field Label' });
    add(`.${c.name}`, 'Input Label', c.promptText, slotOf(tr, 'promptText'), { component: 'Choice', aspect: 'Input Label' }, c.choiceText);
    add(`.${c.name}`, 'Error Message', c.errorMessage, slotOf(tr, 'errorMessage'), { component: 'Choice', aspect: 'Error Message' }, c.choiceText);
  }
  for (const s of master.stages || []) {
    if (!s.name) continue;
    add(`.${s.name}`, 'Stage Label', s.label, translation?.stages.has(s.name) ? translation.stages.get(s.name) : undefined, { component: 'Stage' });
  }
  for (const e of master.customErrors || []) {
    if (!e.name) continue;
    for (const m of e.messages || []) {
      const key = `${e.name}|${m.field || ''}`;
      const found = translation?.customErrors.has(key) ? translation.customErrors.get(key) : undefined;
      add(`.${e.name}${m.field ? `.${m.field}` : ''}`, 'Error Message', m.errorMessage, found, { component: 'Custom Error Message' }, e.name);
    }
  }
  return out;
}

/**
 * The report rows of one flow in one language: its texts (flowTexts) that the Translations file lists, with the
 * active version's text.
 */
export function flowItems({ language, flow, master, translation }) {
  if (!master || !translation || !flow?.name) return [];
  const objectLabel = `Flow ${flow.label || flow.name}`;
  return flowTexts({ flow, master, translation })
    .filter((t) => t.listed)
    .map((t) => ({ language, type: ITEM_TYPE.FLOW, object: null, objectLabel, name: t.name, master: t.text, translated: !!t.translation, translation: t.translation, goto: t.goto }));
}

/** Text without HTML tags, for the "Found …" message. */
const plain = (s) => decodeXml(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 80);
