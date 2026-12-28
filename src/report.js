// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify,
// or distribute this software without written permission.

// Missing-translations report (README Roadmap Phase 4, issue #14): pure logic, no chrome.* or network
// calls, so it is unit tested in Node. src/reportApi.js reads the org; src/reportPage.js shows the report.

import { DATA_CONNECTOR_TEXTS, HOME_PAGE_OBJECT, PIPELINE_METRICS, botTextGoto, dataConnectorWorkbench, htmlToText, languageName, namespaceOf, pathStepGoto, workbench } from './locator.js';
import { orgOrigin } from './hosts.js';
import { plainName } from './ownNamespace.js';
import { TextList, placeByRank } from './textRanks.js';

// Salesforce codes that differ from the language tags a browser knows.
const LANG_TAGS = { iw: 'he', in: 'id', ji: 'yi' };
const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur', 'yi', 'ps', 'dv', 'sd', 'ug']);

/** The `lang` and `dir` of text in a Salesforce language, for spellcheck, screen readers and right-to-left layout. */
export function textLanguage(code) {
  const [base, ...rest] = String(code || '').split('_');
  const tag = LANG_TAGS[base] || base;
  return { lang: [tag, ...rest].join('-'), dir: RTL_LANGUAGES.has(tag) ? 'rtl' : 'ltr' };
}

/**
 * Translation Workbench languages that are active, without the org default (its text is the master, not a
 * translation). `rows`: Translation records { Language, IsActive } (dev org: fr, de active; en_US default).
 * Returns [{ code, name }] sorted by name.
 */
export function activeLanguages(rows, orgDefault) {
  const seen = new Set();
  const out = [];
  for (const r of rows || []) {
    const code = r?.Language;
    if (!code || r.IsActive !== true || code === orgDefault || seen.has(code)) continue;
    seen.add(code);
    out.push({ code, name: languageName(code) || code });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- item types ----------

export const ITEM_TYPE = {
  CUSTOM_LABEL: 'Custom label',
  FIELD_LABEL: 'Field label',
  HELP_TEXT: 'Help text',
  PICKLIST_VALUE: 'Picklist value',
  RELATED_LIST_LABEL: 'Related list label',
  RECORD_TYPE: 'Record type',
  VALIDATION_MESSAGE: 'Validation message',
  LOOKUP_FILTER: 'Lookup filter message', // a lookup field's filter: error and informational message (issue #17)
  LAYOUT_SECTION: 'Layout section',
  QUICK_ACTION: 'Quick action',
  BUTTON_LINK: 'Button or link',
  FIELD_SET: 'Field set label', // a field set's label (issue #18): custom pages and components show it
  SHARING_REASON: 'Apex sharing reason', // a custom object's sharing reason (issue #19): a record's sharing details show it
  WORKFLOW_TASK: 'Workflow task subject', // a workflow task's subject (issue #20): the tasks it creates get it, in their assignee's language
  TAB: 'Tab',
  APP: 'App', // a Lightning or Classic app's name (Translations "customApplications", issue #4)
  HOME_LINK: 'Home page custom link', // a Classic Home tab custom link (Translations "customPageWebLinks", issue #23)
  RENAMED: 'Rename Tabs and Labels', // a renamed standard object or field (issue #83)
  FLOW: 'Flow text', // reportFlows.js
  TIMELINE: 'Timeline name', // Industries Timeline setups (issue #31)
  PIPELINE_METRIC: 'Pipeline Inspection metric name', // a metric name an admin set in Pipeline Inspection Setup (issue #8)
  SPEC_TYPE: 'Product specification type', // Product Catalog Management (issue #27)
  EXPLANATION: 'Explanation message', // Decision Explainer message templates (issue #25)
  ALERT_CATEGORY: 'Record alert category', // a record alert category's label and description (issue #28)
  ALERT_TEMPLATE: 'Record alert template', // a record alert template's label, subject and description (issue #28)
  DATA_CONNECTOR: 'Data connector text', // a Data Cloud data connector's, attribute's, option's or error's text (issue #24)
  VERIFICATION: 'Identity verification field', // Custom Field Labels of identity verification fields (issue #26)
  REPORT_TYPE: 'Report type text', // a custom report type's name, description, section names and renamed columns (issue #7)
  PROMPT: 'In-App Guidance text', // an In-App Guidance prompt's or walkthrough step's title, header, body and buttons (issue #9)
  PATH_GUIDANCE: 'Path guidance', // a path step's Guidance for Success (issue #146)
  BOT: 'Bot text', // a bot's, bot template's or bot block's dialog names and messages (issue #10)
  MESSAGING: 'Messaging component text', // a messaging component's name and texts (issue #10)
};
export const ITEM_TYPES = Object.values(ITEM_TYPE);
export { HOME_PAGE_OBJECT };
// The object of global quick action rows: QuickActionDefinition's SobjectType and Translation Workbench's Object list name.
export const GLOBAL_ACTION_OBJECT = 'Global';

// ---------- readMetadata XML (Translations, CustomObjectTranslation, GlobalValueSetTranslation) ----------

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const decodeXml = (s) =>
  String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return XML_ENT[e.toLowerCase()] ?? m;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });
const tagRe = (tag, flags) => new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, flags);
const blocks = (xml, tag) => [...String(xml || '').matchAll(tagRe(tag, 'g'))].map((m) => m[1]);
const dropBlocks = (xml, tags) => tags.reduce((x, t) => x.replace(tagRe(t, 'g'), ''), String(xml || ''));
const COMMENT_ONLY = /^\s*<!--([\s\S]*?)-->\s*$/;

/** Plain text of a child element (no markup inside), or null. */
function text(xml, tag) {
  const m = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?${tag}>`).exec(String(xml || ''));
  return m ? decodeXml(m[1]).trim() : null;
}

/**
 * A translatable element of a readMetadata answer. Absent: null (nothing to translate). Untranslated, the
 * element holds only a comment with the master text (dev org, checked live: `<label><!-- Paint Color --></label>`),
 * or nothing at all. Returns { translation, master }: translation is null when there is none.
 */
export function slot(xml, tag) {
  const s = String(xml || '');
  if (new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?/>`).test(s)) return { translation: null, master: null };
  const m = tagRe(tag).exec(s);
  if (!m) return null;
  const c = COMMENT_ONLY.exec(m[1]);
  if (c) return { translation: null, master: decodeXml(c[1].trim()) || null };
  const t = decodeXml(m[1].replace(/<!--[\s\S]*?-->/g, '')).trim();
  return { translation: t || null, master: null };
}

/** readMetadata response → { fullName → record XML }. */
export function metadataRecords(xml) {
  const out = {};
  for (const body of blocks(xml, 'records')) {
    const name = text(body, 'fullName'); // the record's own fullName is its first element
    if (name) out[name] = body;
  }
  return out;
}

/** Name forms (`<caseValues>`): [{ plural, caseType, value }], value a slot. */
const caseValues = (xml) => blocks(xml, 'caseValues').map((b) => ({ plural: text(b, 'plural') === 'true', caseType: text(b, 'caseType'), value: slot(b, 'value') }));

// ---------- Rename Tabs and Labels grammar (issue #21) ----------
// A name on Rename Tabs and Labels has, in some languages, a gender (le/la, der/die/das) and a starts-with sound
// (French le/l', Italian il/l'/lo, English a/an). Salesforce builds the articles of its own sentences from them.
// The page shows a Gender box or a Starts with box only for the languages below (dev org, Dec 2026: the edit page
// opened for Account in 62 language codes). A regional code (fr_CA, de_AT, es_MX, ro_MD, ar_EG) follows its base.
const GENDER_LANGUAGES = new Set(['ar', 'bg', 'bs', 'ca', 'cs', 'cy', 'da', 'de', 'el', 'es', 'fr', 'ga', 'hi', 'hr', 'is', 'it', 'iw', 'lb', 'lt', 'lv', 'mk', 'mt', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sh', 'sk', 'sl', 'sq', 'sr', 'sv', 'ta', 'uk', 'ur']);
const STARTS_WITH_LANGUAGES = new Set(['ca', 'en', 'fr', 'hu', 'it']);
const baseLanguage = (code) => String(code || '').split('_')[0].toLowerCase();

/** What Rename Tabs and Labels asks with a name in language `code`: { gender, startsWith } (booleans). Pure. */
export const grammarAsked = (code) => ({ gender: GENDER_LANGUAGES.has(baseLanguage(code)), startsWith: STARTS_WITH_LANGUAGES.has(baseLanguage(code)) });

// Metadata API values (Gender, StartsWith) → words. Others (ClassI…) are shown split into words.
const STARTS_WITH_WORDS = { Consonant: 'starts with a consonant', Vowel: 'starts with a vowel', Special: 'starts with a special sound' };
const words = (v) => String(v).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

/**
 * The grammar line of a Rename Tabs name in language `code`: `grammar` { gender, startsWith } as saved (null when
 * none is). Returns { text, missing }: text "Gender: feminine · starts with a vowel" (null when the language asks
 * for neither and none is saved); missing: the names of what the language asks for and has none saved
 * (['gender', 'starts-with']). Pure, unit tested.
 */
export function grammarLine(code, grammar) {
  const asked = grammarAsked(code);
  const gender = grammar?.gender || null;
  const startsWith = grammar?.startsWith || null;
  const missing = [asked.gender && !gender && 'gender', asked.startsWith && !startsWith && 'starts-with'].filter(Boolean);
  const parts = [];
  if (gender || asked.gender) parts.push(`Gender: ${gender ? words(gender) : 'none saved'}`);
  if (startsWith || asked.startsWith) parts.push(startsWith ? STARTS_WITH_WORDS[startsWith] || `starts with: ${words(startsWith)}` : 'starts-with: none saved');
  return { text: parts.length ? parts.join(' · ') : null, missing };
}

/**
 * What Salesforce needs before it takes a Rename Tabs and Labels name in `language` (issue #3, sfApi.js
 * saveWorkbenchTranslation): { other: the other number of an object's name (`otherPlural`: true for the plural)
 * has text in `forms`, always true for a field (otherPlural null); missing: grammarLine's missing }. Pure.
 */
export function nameCheck(language, forms, grammar, otherPlural = null) {
  const other = otherPlural == null || (forms || []).some((c) => c.plural === otherPlural && (!c.caseType || c.caseType === 'Nominative') && !!c.value?.translation?.trim());
  return { other, missing: grammarLine(language, grammar).missing };
}

/** One CustomObjectTranslation record → the parts the report checks. */
export function parseObjectTranslation(body) {
  if (!body) return null;
  const top = dropBlocks(body, ['fields', 'layouts', 'recordTypes', 'validationRules', 'webLinks', 'quickActions', 'fieldSets', 'sharingReasons', 'standardFields', 'workflowTasks', 'caseValues']);
  return {
    caseValues: caseValues(dropBlocks(body, ['fields'])),
    // The object's name grammar (issue #21): null when none is saved.
    grammar: { gender: text(top, 'gender'), startsWith: text(top, 'startsWith') },
    // A custom object's Name field label ("Record Name" on Rename Tabs and Labels, issue #11). Untranslated it
    // holds only a comment with the master text (dev org: `<nameFieldLabel><!-- Widget Name --></nameFieldLabel>`).
    nameFieldLabel: slot(top, 'nameFieldLabel'),
    fields: blocks(body, 'fields').map((b) => {
      const own = dropBlocks(b, ['picklistValues', 'caseValues', 'lookupFilter']);
      return {
        name: text(own, 'name'),
        grammar: { gender: text(own, 'gender'), startsWith: text(own, 'startsWith') },
        // A standard field renamed in Rename Tabs and Labels: name forms instead of a label (dev org, Dec 2026).
        caseValues: caseValues(b),
        label: slot(own, 'label'),
        help: slot(own, 'help'),
        relationshipLabel: slot(own, 'relationshipLabel'),
        // Issue #17: <lookupFilter><errorMessage/><informationalMessage/></lookupFilter>, each a slot (null: none).
        lookupFilter: blocks(b, 'lookupFilter').map((lf) => ({ errorMessage: slot(lf, 'errorMessage'), infoMessage: slot(lf, 'informationalMessage') }))[0] || null,
        picklistValues: blocks(b, 'picklistValues').map((p) => ({ masterLabel: text(p, 'masterLabel'), translation: slot(p, 'translation') })),
      };
    }),
    recordTypes: blocks(body, 'recordTypes').map((b) => ({ name: text(b, 'name'), label: slot(b, 'label') })),
    validationRules: blocks(body, 'validationRules').map((b) => ({ name: text(b, 'name'), errorMessage: slot(b, 'errorMessage') })),
    // Only section names an admin typed: Salesforce's own ("Account Information") are not in the file.
    // "Custom Links" is: the links area Salesforce puts on page layouts, marked as a typed name.
    sections: blocks(body, 'layouts').flatMap((b) => {
      const layout = text(dropBlocks(b, ['sections']), 'layout');
      return blocks(b, 'sections').map((s) => ({ layout, section: text(s, 'section'), label: slot(s, 'label') })).filter((s) => s.section !== 'Custom Links');
    }),
    // A translated action names its aspect; "Master" is the label. The others are left out: untranslated, they are not in the file.
    quickActions: blocks(body, 'quickActions')
      .filter((b) => /^(master)?$/i.test(text(b, 'aspect') || ''))
      .map((b) => ({ name: text(b, 'name'), label: slot(b, 'label') })),
    webLinks: blocks(body, 'webLinks').map((b) => ({ name: text(b, 'name'), label: slot(b, 'label') })),
    // Untranslated, the label holds the master label as a comment (dev org: `<label><!-- SFTL Contact Info --></label>`).
    fieldSets: blocks(body, 'fieldSets').map((b) => ({ name: text(b, 'name'), label: slot(b, 'label') })),
    // Apex sharing reasons (issue #19), named without "__c" (dev org: <name>SFTL_Partner_Access</name>); untranslated,
    // the label holds the master label as a comment, as for field sets.
    sharingReasons: blocks(body, 'sharingReasons').map((b) => ({ name: text(b, 'name'), label: slot(b, 'label') })),
    // Workflow tasks (issue #20, dev org: <workflowTasks><description/><name>SFTL_Review_Widget</name><subject/>);
    // untranslated, the subject holds the master subject as a comment.
    workflowTasks: blocks(body, 'workflowTasks').map((b) => ({ name: text(b, 'name'), subject: slot(b, 'subject') })),
  };
}

/**
 * One Translations record (one language) → its custom tabs, apps, home page custom links, metric names and global quick
 * actions, each [{ name, label }], and its custom report types (parseReportTypeTranslations).
 */
export function parseTranslations(body) {
  if (!body) return null;
  const named = (tag) => blocks(body, tag).map((b) => ({ name: text(b, 'name'), label: slot(b, 'label') }));
  // Untranslated, an app's label holds its master label as a comment, as a tab's does (dev org, Dec 2026).
  // So does a home page custom link's (issue #23, dev org: <customPageWebLinks><label><!-- SFTL Home Docs --></label><name>).
  // A renamed Pipeline Inspection metric with no translation has no <label> at all (scratch org, Dec 2026, issue #8).
  // Global quick actions (issue #5, dev org: <quickActions><label><!-- Log Widget Visit --></label><name>SFTL_Log_Visit</name>).
  // As in an object's file, a translated action can name its aspect; "Master" is the label. An action with only
  // another aspect's block (its success message translated) still has a row: its label is not translated.
  const qaBlocks = blocks(body, 'quickActions');
  const isLabel = (b) => /^(master)?$/i.test(text(b, 'aspect') || '');
  const quickActions = [...new Set(qaBlocks.map((b) => text(b, 'name')))].map((name) => {
    const b = qaBlocks.find((x) => text(x, 'name') === name && isLabel(x));
    return { name, label: b ? slot(b, 'label') : { master: null, translation: null } };
  });
  return { customTabs: named('customTabs'), customApplications: named('customApplications'), customPageWebLinks: named('customPageWebLinks'), pipelineInspMetricConfigs: named('pipelineInspMetricConfigs'), quickActions, reportTypes: parseReportTypeTranslations(body), prompts: parsePromptTranslations(body) };
}

// The texts of an In-App Guidance prompt version in a Translations record (issue #9), as PROMPT_TEXTS lists them.
const PROMPT_TAGS = ['title', 'header', 'body', 'actionButtonLabel', 'dismissButtonLabel'];

/**
 * The In-App Guidance prompts of a Translations record (issue #9): [{ name, versions: [{ name, step, texts: { tag →
 * translation or null } }] }]. A walkthrough has one promptVersions entry per step (<stepNumber>); a single prompt's
 * has none (step null). Untranslated texts are left out of the entry, not kept as a comment (dev org, Dec 2026, German:
 * <prompts><name>SFTL_Gadget_Tour</name><promptVersions><name>SFTL Gadget Tour</name><stepNumber>2</stepNumber>
 * </promptVersions>…). The file lists prompts only when the retrieve names them (Prompt) too.
 */
export function parsePromptTranslations(body) {
  return blocks(body, 'prompts').map((b) => ({
    name: text(dropBlocks(b, ['promptVersions']), 'name'),
    versions: blocks(b, 'promptVersions').map((v) => {
      const step = text(v, 'stepNumber');
      return { name: text(v, 'name'), step: step ? Number(step) : null, texts: Object.fromEntries(PROMPT_TAGS.map((t) => [t, slot(v, t)?.translation || null])) };
    }),
  }));
}

/**
 * The custom report types of a Translations record (issue #7): [{ name, label, description, sections: [{ name, label,
 * columns: [{ name, label }] }] }], each text a slot. A section and a column are named by their master text: the
 * section's name, the column's renamed label (displayNameOverride). Only renamed columns are listed: another column
 * shows its field's label. Dev org, Dec 2026, untranslated:
 * <reportTypes><description><!-- SFTL Widgets Paint --></description><label><!-- SFTL Widgets Paint --></label>
 * <name>SFTL_Widgets_Accounts</name><sections><columns><label><!-- Widget Paint Shade --></label><name>Widget Paint
 * Shade</name></columns><label><!-- Widget Basics --></label><name>Widget Basics</name></sections></reportTypes>.
 * The description's comment holds the label, not the description: its master text is only in the ReportType file.
 */
export function parseReportTypeTranslations(body) {
  return blocks(body, 'reportTypes').map((b) => {
    const own = dropBlocks(b, ['sections']);
    return {
      name: text(own, 'name'),
      label: slot(own, 'label'),
      description: slot(own, 'description'),
      sections: blocks(b, 'sections').map((sec) => {
        const head = dropBlocks(sec, ['columns']);
        return { name: text(head, 'name'), label: slot(head, 'label'), columns: blocks(sec, 'columns').map((c) => ({ name: text(c, 'name'), label: slot(c, 'label') })) };
      }),
    };
  });
}

/**
 * A ReportType file (retrieve, issue #7) → its master texts: { label, description, sections: [{ name, columns: [name] }] }.
 * A section is named by its masterLabel; its columns here are the renamed ones (displayNameOverride), as the
 * Translations file lists them. Null without a body.
 */
export function parseReportType(body) {
  if (!body) return null;
  const own = dropBlocks(body, ['sections']);
  return {
    label: text(own, 'label'),
    description: text(own, 'description'),
    sections: blocks(body, 'sections').map((sec) => ({
      name: text(dropBlocks(sec, ['columns']), 'masterLabel'),
      columns: blocks(sec, 'columns').map((c) => text(c, 'displayNameOverride')).filter(Boolean),
    })),
  };
}

/** One GlobalValueSetTranslation record → [{ masterLabel, translation }]. */
export function parseValueSetTranslation(body) {
  if (!body) return null;
  return blocks(body, 'valueTranslation').map((b) => ({ masterLabel: text(b, 'masterLabel'), translation: slot(b, 'translation') }));
}

// ---------- items per language ----------
// Each check returns every item it looked at, translated or not, so the report can show coverage.
// Item: { language, type, object, objectLabel, name, master, translated, translation, goto }; translation is the
// translated text, or null when missing.

const labelAndApi = (label, api) => (label && label !== api ? `${label} (${api})` : api);
const NO_ORG = {}; // workbench() only needs the org for its click-path text, which the report does not show
const wb = (args) => workbench(NO_ORG, args).goto;

/**
 * Custom labels: one ExternalStringLocalization row per translated label and language. Labels whose own
 * language is `language` are the master text there; package labels are left out (see isOwnItem).
 * `labels`: ExternalString rows { Id, Name, NamespacePrefix, Value, Language }; `localizations`: { Id, ExternalStringId, Language, Value }.
 */
export function labelItems(labels, localizations, language) {
  const done = new Map((localizations || []).filter((l) => l.Language === language).map((l) => [l.ExternalStringId, l]));
  return (labels || [])
    .filter((l) => l?.Id && !l.NamespacePrefix && l.Language !== language)
    .map((l) => ({
      language,
      type: ITEM_TYPE.CUSTOM_LABEL,
      object: null,
      objectLabel: null,
      name: l.Name,
      master: l.Value ?? '',
      translated: done.has(l.Id),
      translation: done.has(l.Id) ? done.get(l.Id).Value ?? '' : null,
      // A translated label opens its translation to edit (buildGotoUrl), an untranslated one the New screen.
      goto: { page: 'label', labelId: l.Id, masterLanguage: l.Language, existing: done.get(l.Id)?.Id ? { [language]: done.get(l.Id).Id } : {}, namespace: null },
    }));
}

/**
 * An org's own item, not a managed package's (packages ship their own translations, which the org does not hold).
 * `own`: the org's own namespace, or null (issue #116): an item with that prefix is the org's own.
 */
export const isOwnItem = (apiName, own = null) => !namespaceOf(apiName, own);

// German lists every grammatical case: the Nominative plural is the tab's text.
const pluralForm = (cv) => cv.find((c) => c.plural && (!c.caseType || c.caseType === 'Nominative'))?.value || cv.find((c) => c.plural)?.value;

/** The text a custom object's tab row shows: its plural name, else any name form with text, or null. */
export const tabName = (forms) => pluralForm(forms || [])?.translation || (forms || []).find((c) => c.value?.translation)?.value.translation || null;

/**
 * Field labels and help texts, related list labels, picklist values, record types, validation messages, layout
 * sections, quick actions, buttons and links, field sets, Apex sharing reasons, workflow task subjects of one object, and its tab (custom objects with a tab). `translation`/`master`: parseObjectTranslation of "<object>-<language>" and of
 * "<object>-<org default>" (the master texts, as comments). `objectLabel`: the object's label for display.
 * `actions`: Map of "Object.Name" → label, the quick actions with a label of their own; others show a Salesforce
 * standard label (Case.LogACall), which Translation Workbench does not list. `buttonLabels`: Map of "Object.Name" →
 * label (the file's comment holds the button's API name, not its label). `activeRules`: Set of "Object.Name" (null: not
 * known, every rule counts); the message of an inactive rule never shows. `inactiveFilters`: Set of "Object.Field" whose lookup filter is turned off. `ownLayouts`: Set of names of the org's own layouts.
 * `own`: the org's own namespace, or null; its items keep the prefix in their names, as the file names them.
 */
export function objectItems({ object, objectLabel = null, language, translation, master, hasTab = false, actions = new Map(), buttonLabels = new Map(), activeRules = null, inactiveFilters = new Set(), ownLayouts = new Set(), nameLabel = null, labelPlural = null, own = null }) {
  if (!translation) return [];
  const label = objectLabel || object;
  const masterField = (name) => master?.fields?.find((f) => f.name === name) || null;
  // `found`: the slot ({ translation }) or the translated text itself.
  const item = (type, name, masterText, found, goto) => {
    const t = (typeof found === 'string' ? found : found?.translation) || null;
    return { language, type, object, objectLabel: label, name, master: masterText ?? '', translated: !!t, translation: t, goto };
  };
  const plural = pluralForm;
  const out = [];
  for (const f of translation.fields || []) {
    if (!f.name || !isOwnItem(f.name, own)) continue;
    // A person account's Contact field (Color__pc) is listed once, under Contact as Color__c (#136). The Account
    // file of a person account org held no __pc field (scratch org, Dec 2026); this keeps it so.
    if (/__pc$/.test(f.name)) continue;
    // Activity's own fields, also in the files of both objects: Translation Workbench lists them under Activity only.
    if (/^(Event|Task)$/.test(object) && /__c$/i.test(f.name)) continue;
    const m = masterField(f.name);
    const fieldMaster = m?.label?.master || f.label?.master || f.name;
    if (f.label) {
      out.push(
        item(ITEM_TYPE.FIELD_LABEL, `${object}.${f.name}`, fieldMaster, f.label,
          wb({ component: 'Custom Field', object, objectLabel: label, aspect: 'Field Label', row: labelAndApi(fieldMaster, f.name), rows: [fieldMaster, f.name] }))
      );
    }
    // Custom fields only: an untranslated help text of a standard field is not in the file.
    if (f.help && /__c$/i.test(f.name)) {
      out.push(
        item(ITEM_TYPE.HELP_TEXT, `${object}.${f.name}`, m?.help?.master || f.help.master, f.help,
          wb({ component: 'Custom Field', object, objectLabel: label, aspect: 'Help Text', row: labelAndApi(fieldMaster, f.name), rows: [fieldMaster, f.name] }))
      );
    }
    if (f.relationshipLabel) {
      const relMaster = m?.relationshipLabel?.master || f.relationshipLabel.master || fieldMaster;
      out.push(
        item(ITEM_TYPE.RELATED_LIST_LABEL, `${object}.${f.name}`, relMaster, f.relationshipLabel,
          wb({ component: 'Custom Field', object, objectLabel: label, aspect: 'Related List Label', row: labelAndApi(fieldMaster, f.name), rows: [fieldMaster, relMaster, f.name] }))
      );
    }
    // A lookup filter's messages (issue #17): Translate → Lookup Filter, one row per filter, an aspect per message.
    // The row: the master message and the "Lookup Filter Name", the field's API name without __c (dev org).
    // A filter that is turned off never shows its messages (`inactiveFilters`: Set of "Object.Field").
    for (const [prop, aspect, what] of inactiveFilters.has(`${object}.${f.name}`) ? [] : [['errorMessage', 'Error Message', 'Error message'], ['infoMessage', 'Informational Message', 'Informational message']]) {
      // A language with one message translated holds only that one: the other is not in its file at all, not even
      // as a comment (dev org, German, Dec 2026). The org default file still names it, so it is untranslated.
      const s = f.lookupFilter?.[prop] || (m?.lookupFilter?.[prop] ? { translation: null, master: null } : null);
      const lfMaster = m?.lookupFilter?.[prop]?.master || s?.master || null;
      if (!s || !lfMaster) continue;
      out.push(
        item(ITEM_TYPE.LOOKUP_FILTER, `${object}.${f.name}: ${what}`, lfMaster, s,
          wb({ component: 'Lookup Filter', object, objectLabel: label, aspect, row: lfMaster, rows: [lfMaster, f.name.replace(/__c$/, '')] }))
      );
    }
    // Activity is not listed for Picklist Value; its values are under Task and under Event.
    const valuesOn = object === 'Activity' ? { object: 'Task', objectLabel: 'Task' } : { object, objectLabel: label };
    for (const pv of f.picklistValues || []) {
      if (!pv.masterLabel || !pv.translation) continue;
      out.push(
        item(ITEM_TYPE.PICKLIST_VALUE, `${object}.${f.name}: ${pv.masterLabel}`, pv.masterLabel, pv.translation,
          wb({ component: 'Picklist Value', ...valuesOn, row: `${pv.masterLabel} (field: ${fieldMaster})`, rows: [pv.masterLabel], parent: fieldMaster }))
      );
    }
  }
  for (const rt of translation.recordTypes || []) {
    if (!rt.name || !rt.label || !isOwnItem(rt.name, own)) continue;
    const rtMaster = master?.recordTypes?.find((x) => x.name === rt.name)?.label?.master || rt.label.master || rt.name;
    out.push(
      item(ITEM_TYPE.RECORD_TYPE, `${object}.${rt.name}`, rtMaster, rt.label,
        wb({ component: 'Record Type', object, objectLabel: label, aspect: 'Field Label', row: labelAndApi(rtMaster, rt.name), rows: [rtMaster, rt.name] }))
    );
  }
  for (const vr of translation.validationRules || []) {
    if (!vr.name || !vr.errorMessage || !isOwnItem(vr.name, own) || (activeRules && !activeRules.has(`${object}.${vr.name}`))) continue;
    const vrMaster = master?.validationRules?.find((x) => x.name === vr.name)?.errorMessage?.master || vr.errorMessage.master;
    // Row by API name only: several rules of an object can show the same message.
    out.push(
      item(ITEM_TYPE.VALIDATION_MESSAGE, `${object}.${vr.name}`, vrMaster, vr.errorMessage,
        wb({ component: 'Validation Error Message', object, objectLabel: label, row: vr.name }))
    );
  }
  for (const s of translation.sections || []) {
    // A layout name is free text ("My_Object__c Layout"): what looks like a package prefix may not be one.
    if (!s.layout || !s.section || !s.label || !(isOwnItem(s.layout, own) || ownLayouts.has(s.layout) || ownLayouts.has(plainName(s.layout, own)))) continue;
    // Each layout has its own copy of a section name; the layout is the section's node in the Workbench tree.
    // `layout`: the page layout's name, which the "Only what … users can see" option checks.
    out.push({
      ...item(ITEM_TYPE.LAYOUT_SECTION, `${object}.${s.layout}: ${s.section}`, s.section, s.label,
        wb({ component: 'Layout Section', object, objectLabel: label, row: s.section, parent: s.layout })),
      layout: s.layout,
    });
  }
  for (const qa of translation.quickActions || []) {
    const key = `${object}.${qa.name}`;
    if (!qa.name || !qa.label || !actions.has(key)) continue;
    const qaMaster = master?.quickActions?.find((x) => x.name === qa.name)?.label?.master || qa.label.master || actions.get(key) || qa.name;
    out.push(
      item(ITEM_TYPE.QUICK_ACTION, key, qaMaster, qa.label,
        wb({ component: 'Action', object, objectLabel: label, aspect: 'Field Label', row: labelAndApi(qaMaster, qa.name), rows: [qaMaster, qa.name] }))
    );
  }
  for (const b of translation.webLinks || []) {
    const key = `${object}.${b.name}`;
    if (!b.name || !b.label || !isOwnItem(b.name, own)) continue;
    // Row by API name only: two buttons of an object can have the same label.
    out.push(
      item(ITEM_TYPE.BUTTON_LINK, key, buttonLabels.get(key) || b.name, b.label,
        wb({ component: 'Button and Link Label', object, objectLabel: label, row: b.name }))
    );
  }
  // Field set labels (issue #18): Translate → Field Set lists one row per field set, its master label only (dev org).
  for (const fs of translation.fieldSets || []) {
    if (!fs.name || !fs.label || !isOwnItem(fs.name, own)) continue;
    const fsMaster = master?.fieldSets?.find((x) => x.name === fs.name)?.label?.master || fs.label.master || fs.name;
    out.push(item(ITEM_TYPE.FIELD_SET, `${object}.${fs.name}`, fsMaster, fs.label, wb({ component: 'Field Set', object, objectLabel: label, row: fsMaster, rows: [fsMaster] })));
  }
  // Apex sharing reasons (issue #19): Translate → Apex Sharing Reason lists one row per reason, its master label
  // only (dev org, Dec 2026). The Object list names the object by its label (its values are key prefixes: a00).
  for (const sr of translation.sharingReasons || []) {
    if (!sr.name || !sr.label || !isOwnItem(sr.name, own)) continue;
    const srMaster = master?.sharingReasons?.find((x) => x.name === sr.name)?.label?.master || sr.label.master || sr.name;
    out.push(item(ITEM_TYPE.SHARING_REASON, `${object}.${sr.name}`, srMaster, sr.label, wb({ component: 'Apex Sharing Reason', object, objectLabel: label, row: srMaster, rows: [srMaster] })));
  }
  // Workflow task subjects (issue #20): Translate → Workflow Task → the object → Aspect Subject lists one row per
  // task, its master subject (dev org, Dec 2026). The task's Comment (the other aspect) is not listed here.
  for (const wt of translation.workflowTasks || []) {
    if (!wt.name || !wt.subject || !isOwnItem(wt.name, own)) continue;
    const wtMaster = master?.workflowTasks?.find((x) => x.name === wt.name)?.subject?.master || wt.subject.master || wt.name;
    out.push(item(ITEM_TYPE.WORKFLOW_TASK, `${object}.${wt.name}`, wtMaster, wt.subject, wb({ component: 'Workflow Task', object, objectLabel: label, aspect: 'Subject', row: wtMaster, rows: [wtMaster] })));
  }
  // A custom object's Name field label (issue #11): Rename Tabs and Labels → Custom Tabs → Edit shows it as
  // "Record Name" on the object's own page, as the lookup card does (locator.js fieldLabelResult). Objects without
  // a tab are listed there too, by their plural (dev org, Dec 2026: "ZZ Regions" under Custom Tabs). The org
  // default file has none (dev org, SFTL_Widget__c-en_US): the master text is the comment in this language's file,
  // else `nameLabel` (recordNameMaster: the comment in another language's file), else the API name.
  if (/__c$/.test(object) && translation.nameFieldLabel) {
    const nameMaster = master?.nameFieldLabel?.translation || translation.nameFieldLabel.master || master?.nameFieldLabel?.master || nameLabel || 'Name';
    const tabLabel = plural(master?.caseValues || [])?.translation || plural(master?.caseValues || [])?.master || labelPlural || label;
    out.push(item(ITEM_TYPE.FIELD_LABEL, `${object}.Name`, nameMaster, translation.nameFieldLabel, { page: 'rename', object, custom: true, tabLabel, recordName: true, recordNameLabel: nameMaster }));
  }
  // A custom object's tab shows its plural name: translated when any of its name forms is (Rename Tabs and Labels).
  if (hasTab && (translation.caseValues || []).length) {
    const tabMaster = plural(master?.caseValues || [])?.translation || plural(master?.caseValues || [])?.master || label;
    const tabText = tabName(translation.caseValues);
    const tab = { ...item(ITEM_TYPE.TAB, object, tabMaster, tabText, { page: 'rename', object, custom: true, tabLabel: tabMaster, plural: true }), nameCheck: nameCheck(language, translation.caseValues, translation.grammar, false) };
    out.push(tabText ? { ...tab, grammar: grammarLine(language, translation.grammar) } : tab);
  }
  return out;
}

/**
 * A custom object's Record Name master text (issue #11), from its parsed language files: the first comment, which
 * an untranslated `<nameFieldLabel>` holds. Null when every language has it translated. Pure.
 */
export const recordNameMaster = (translations) => (translations || []).map((t) => t?.nameFieldLabel?.master).find(Boolean) || null;

// ---------- renamed standard objects and fields (issue #83) ----------
// Rename Tabs and Labels keeps a standard object's or field's new name in the object's CustomObjectTranslation
// of the org default language, as name forms (`<caseValues>`): at the top for the object, in a `<fields>` entry
// without a label for a field. Salesforce's own names are not in that file (dev org, Dec 2026: of 206 standard
// objects with a tab, only the renamed field was). A field entry is named by Rename Tabs and Labels' own key
// (account_number), not the API name (AccountNumber). Another language has the new name translated when its own
// file has a name form with text for it.

const nameWords = (s) => String(s || '').replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim().toLowerCase();

/** The name a set of name forms shows: the singular (German: Nominative) with text, else any with text, or null. */
export function shownName(forms) {
  const t = (c) => c.value?.translation || null;
  const pick = (forms || []).find((c) => !c.plural && (!c.caseType || c.caseType === 'Nominative') && t(c)) || (forms || []).find(t);
  return pick ? t(pick) : null;
}

/**
 * A Rename Tabs and Labels field key (account_number) → the field's API name among `fieldNames` (its describe):
 * the same letters without "_", or with "Id" at the end (owner → OwnerId). Null when none fits.
 */
export function renameKeyField(key, fieldNames) {
  const k = String(key || '').replace(/_/g, '').toLowerCase();
  if (!k) return null;
  const byLower = new Map((fieldNames || []).map((n) => [String(n).toLowerCase(), n]));
  return byLower.get(k) || byLower.get(`${k}id`) || null;
}

/** The Rename Tabs and Labels keys of the standard fields a parsed org default file renames. */
export function renamedFieldKeys(master) {
  return (master?.fields || []).filter((f) => f.name && !/__/.test(f.name) && shownName(f.caseValues)).map((f) => f.name);
}

/**
 * A standard object's renamed name and fields, for one language. `master`/`translation`: parseObjectTranslation
 * of "<object>-<org default>" and "<object>-<language>". A name equal to the API name in words ("Account") is
 * Salesforce's own, saved unchanged: left out. `fieldNames`: Map key → field API name (renameKeyField); a key
 * without one keeps the key as its name.
 */
export function renamedItems({ object, objectLabel = null, language, translation, master, fieldNames = new Map() }) {
  if (!translation || !master || !object || /__/.test(object)) return [];
  const label = objectLabel || object;
  // Each row carries its grammar line (issue #21): gender and starts-with as saved for this language. Salesforce
  // takes no name without them (dev org: "Gender is required for language FRENCH"), so a missing one goes with a
  // missing name: the language then shows Salesforce's own name, with its own gender.
  const row = (name, masterText, found, goto, grammar, check) => ({ language, type: ITEM_TYPE.RENAMED, object, objectLabel: label, name, master: masterText, translated: !!found, translation: found || null, goto, grammar: grammarLine(language, grammar), nameCheck: check });
  const out = [];
  const objectName = shownName(master.caseValues);
  if (objectName && nameWords(objectName) !== nameWords(object)) {
    out.push(row(object, objectName, shownName(translation.caseValues), { page: 'rename', object, custom: false, tabLabel: label, plural: false }, translation.grammar, nameCheck(language, translation.caseValues, translation.grammar, true)));
  }
  for (const key of renamedFieldKeys(master)) {
    const fieldName = shownName(master.fields.find((f) => f.name === key).caseValues);
    if (nameWords(fieldName) === nameWords(key)) continue;
    const api = fieldNames.get(key) || null;
    const entry = (translation.fields || []).find((f) => f.name === key);
    const found = shownName(entry?.caseValues);
    out.push(row(`${object}.${api || key}`, fieldName, found, { page: 'rename', object, custom: false, tabLabel: label, fieldLabel: fieldName, fieldName: api, renameKey: key }, entry?.grammar, nameCheck(language, null, entry?.grammar)));
  }
  return out;
}

/**
 * Web, Visualforce and Lightning page tabs (Translations "customTabs"). Custom object tabs are in
 * objectItems. `translation`/`master`: parseTranslations of the language and of the org default.
 */
export function tabItems({ language, translation, master, own = null }) {
  return (translation?.customTabs || [])
    .filter((t) => t.name && t.label && isOwnItem(t.name, own))
    .map((t) => {
      const tabMaster = master?.customTabs?.find((x) => x.name === t.name)?.label?.master || t.label.master || t.name;
      return {
        language,
        type: ITEM_TYPE.TAB,
        object: null,
        objectLabel: null,
        name: t.name,
        master: tabMaster,
        translated: !!t.label.translation,
        translation: t.label.translation || null,
        goto: wb({ component: 'Web Tab', row: tabMaster, rows: [tabMaster, t.name] }),
      };
    });
}

/**
 * Lightning and Classic app names (Translations "customApplications", issue #4). Salesforce's standard apps
 * (standard__…) and package apps are left out: Salesforce or the package translates them.
 * `translation`/`master`: parseTranslations of the language and of the org default.
 */
export function appItems({ language, translation, master, own = null }) {
  return (translation?.customApplications || [])
    .filter((a) => a.name && a.label && isOwnItem(a.name, own))
    .map((a) => {
      const appMaster = master?.customApplications?.find((x) => x.name === a.name)?.label?.master || a.label.master || a.name;
      return {
        language,
        type: ITEM_TYPE.APP,
        object: null,
        objectLabel: null,
        name: a.name,
        master: appMaster,
        translated: !!a.label.translation,
        translation: a.label.translation || null,
        goto: wb({ component: 'App', aspect: 'Field Label', row: appMaster, rows: [appMaster, a.name] }),
      };
    });
}

/**
 * Classic home page custom links (Setup → Home → Custom Links; Translations "customPageWebLinks", issue #23). The
 * Home tab shows them in a Links component of its home page layout. Package links are left out.
 * Translate lists them under Button and Link Label, Object "Home" (value CustomPageItem), by API name (dev org, Dec 2026).
 * `translation`/`master`: parseTranslations of the language and of the org default.
 */
export function homeLinkItems({ language, translation, master, own = null }) {
  return (translation?.customPageWebLinks || [])
    .filter((l) => l.name && l.label && isOwnItem(l.name, own))
    .map((l) => {
      const linkMaster = master?.customPageWebLinks?.find((x) => x.name === l.name)?.label?.master || l.label.master || l.name;
      return {
        language,
        type: ITEM_TYPE.HOME_LINK,
        object: null,
        objectLabel: null,
        name: l.name,
        master: linkMaster,
        translated: !!l.label.translation,
        translation: l.label.translation || null,
        goto: wb({ component: 'Button and Link Label', object: HOME_PAGE_OBJECT, objectLabel: 'Home', row: l.name, rows: [l.name, linkMaster] }),
      };
    });
}

/**
 * Global quick action labels (Translations "quickActions", issue #5). Object actions are in objectItems; these rows
 * are under the object "Global", as Translation Workbench → Action lists them (Object: Global).
 * `actions`: Map API name → master label of the org's own global actions (QuickActionDefinition, SobjectType Global);
 * an action the file lists that the org no longer has gets no row. `translation`/`master`: parseTranslations.
 */
export function globalActionItems({ language, translation, master, actions = new Map(), own = null }) {
  return (translation?.quickActions || [])
    .filter((a) => a.name && a.label && actions.has(a.name) && isOwnItem(a.name, own))
    .map((a) => {
      const qaMaster = actions.get(a.name) || master?.quickActions?.find((x) => x.name === a.name)?.label?.master || a.label.master || a.name;
      return {
        language,
        type: ITEM_TYPE.QUICK_ACTION,
        object: GLOBAL_ACTION_OBJECT,
        objectLabel: GLOBAL_ACTION_OBJECT,
        name: `${GLOBAL_ACTION_OBJECT}.${a.name}`,
        master: qaMaster,
        translated: !!a.label.translation,
        translation: a.label.translation || null,
        goto: wb({ component: 'Action', object: GLOBAL_ACTION_OBJECT, objectLabel: GLOBAL_ACTION_OBJECT, aspect: 'Field Label', row: labelAndApi(qaMaster, a.name), rows: [qaMaster, a.name] }),
      };
    });
}

/**
 * Custom report type texts (issue #7): per report type and language, its name (label), its description, each section's
 * name and each renamed column's label. Translation Workbench → Custom Report Type lists them in its second list:
 * Custom Report Type (name and, under Aspect, description), Custom Report Type Layout Section and Custom Report Type
 * Column; the description's, a section's and a column's rows also show the report type's API name (dev org, Dec 2026).
 * `names`: the org's own report types (API names); `translation`: parseTranslations of the language (null: not read,
 * no rows); `masters`: Map API name → parseReportType (the retrieved ReportType files). Without its file, a report
 * type's texts are taken from the Translations file (its comments and names hold them) and its description is left
 * out (that comment holds the label). A report type the file does not list has no rows. Each row carries
 * `reportType` { name, part, section, column } for Save.
 */
export function reportTypeItems({ language, translation, names = [], masters = new Map(), own = null }) {
  if (!translation) return [];
  const byName = new Map((translation.reportTypes || []).filter((t) => t.name).map((t) => [t.name, t]));
  const rows = [];
  for (const api of names) {
    const tr = byName.get(api);
    if (!tr || !isOwnItem(api, own)) continue;
    const m = masters.get(api) || { label: tr.label?.master || null, description: null, sections: tr.sections.map((s) => ({ name: s.name, columns: s.columns.map((c) => c.name) })) };
    const label = m.label || api;
    const add = (part, name, master, found, goto, where = {}) => {
      const translationText = found?.translation || null;
      rows.push({
        language,
        type: ITEM_TYPE.REPORT_TYPE,
        object: null,
        objectLabel: `Report type: ${label}`,
        name,
        master,
        translated: !!translationText,
        translation: translationText,
        reportType: { name: api, part, ...where },
        goto,
      });
    };
    // The second list's option values and names on the Translate page (dev org, Dec 2026).
    const goto = (entity, entityLabel, args, rowWith = null) => ({ ...wb({ component: 'Custom Report Type', ...args }), crtEntity: entity, crtEntityLabel: entityLabel, ...(rowWith ? { rowWith } : {}) });
    add('label', api, label, tr.label, goto('CustomReportType', 'Custom Report Type', { aspect: 'Field Label', row: label }));
    if (m.description) add('description', `${api}: Description`, m.description, tr.description, goto('CustomReportType', 'Custom Report Type', { aspect: 'Description', row: m.description }, api));
    for (const sec of m.sections || []) {
      const trSec = sec.name && tr.sections.find((s) => s.name === sec.name);
      if (!trSec) continue;
      add('section', `${api}: Section ${sec.name}`, sec.name, trSec.label, goto('CrtLayoutSection', 'Custom Report Type Layout Section', { row: sec.name }, api), { section: sec.name });
      for (const col of sec.columns || []) {
        const trCol = trSec.columns.find((c) => c.name === col);
        if (trCol) add('column', `${api}: Column ${col} (${sec.name})`, col, trCol.label, goto('CrtColumn', 'Custom Report Type Column', { row: col }, api), { section: sec.name, column: col });
      }
    }
  }
  return rows;
}

// Each text of a prompt version: its Translations tag, its PromptVersion field (sfApi loadPrompts), its Aspect on
// Translation Workbench → Prompt Version (locator.js PROMPT_PARTS) and the row name's word for it.
export const PROMPT_TEXTS = [
  { tag: 'title', field: 'Title', aspect: 'Title', what: 'Title' },
  { tag: 'header', field: 'Header', aspect: 'Header', what: 'Header' },
  { tag: 'body', field: 'Body', aspect: 'Body', what: 'Body' },
  { tag: 'actionButtonLabel', field: 'ActionButtonLabel', aspect: 'Action Button Label', what: 'Action button' },
  { tag: 'dismissButtonLabel', field: 'DismissButtonLabel', aspect: 'Dismiss Button Label', what: 'Dismiss button' },
];

const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * In-App Guidance prompt and walkthrough texts (issue #9): per prompt version (the newest of each step), its title,
 * header, body, action button and dismiss button, one row per text with a master text and language. `prompts`: sfApi
 * loadPrompts (master texts, newest versions); `translation`: parseTranslations of the language (null: not read, no
 * rows). A prompt or step the file does not list has no rows: only the file says which text a translation is
 * (PromptVersionLocalization names no field). Row names: "<API name>: Title", a walkthrough's "<API name>: Step 2
 * Title". Each row carries `prompt` { name, version, step, tag } for Save. Package prompts are left out.
 */
export function promptItems({ language, translation, prompts, own = null }) {
  if (!translation) return [];
  const byName = new Map((translation.prompts || []).filter((p) => p.name).map((p) => [p.name, p]));
  const rows = [];
  for (const p of prompts || []) {
    const tr = byName.get(p?.DeveloperName);
    if (!tr || p.NamespacePrefix || !isOwnItem(p.DeveloperName, own)) continue;
    const label = p.MasterLabel || p.DeveloperName;
    for (const v of [...(p.versions || [])].sort((a, b) => (a.StepNumber ?? 0) - (b.StepNumber ?? 0))) {
      const step = v.StepNumber ?? null;
      // One entry per step: Salesforce refuses a prompt with two versions of one step (deploy, dev org, Dec 2026:
      // "StepNumber fields in a walkthrough must range from 1 to the number of steps").
      const trv = tr.versions.find((x) => x.step === step);
      if (!trv) continue;
      for (const t of PROMPT_TEXTS) {
        const master = v[t.field];
        if (!master) continue;
        // Only the body is rich text: a title or button label such as "x < y" stays as it is.
        const rich = t.tag === 'body';
        const shown = rich ? htmlToText(master) : master;
        const translationText = trv.texts[t.tag] || null;
        const goto = { ...wb({ component: 'Prompt Version', aspect: t.aspect, row: cut(shown, 80), rows: [shown, master] }), ...(v.Id ? { rowId: v.Id } : {}) };
        // Rows are named by their text, which can repeat ("Got it"): Go to translation finds the row by its Id.
        if (rich) Object.assign(goto, { rowMatch: 'richText', rowLabel: cut(shown, 80) });
        rows.push({
          language,
          type: ITEM_TYPE.PROMPT,
          object: null,
          objectLabel: step != null ? `Walkthrough: ${label}` : `In-App Guidance: ${label}`,
          name: `${p.DeveloperName}: ${step != null ? `Step ${step} ` : ''}${t.what}`,
          master: shown,
          translated: !!translationText,
          translation: translationText && rich ? htmlToText(translationText) : translationText,
          // `raw`: the rich body as the org holds it; the import compares it, so a change of formatting only is seen (#142).
          prompt: { name: p.DeveloperName, version: trv.name || label, step, tag: t.tag, ...(rich && translationText ? { raw: translationText } : {}) },
          goto,
        });
      }
    }
  }
  return rows;
}

// Why a row keeps Go to translation only (issue #8): a Metadata API save of these texts is stored, but users see it
// only after a translation is saved on the Translation Workbench page (scratch org, Dec 2026, issue #137).
export const NO_SAVE = {
  pipelineMetric: 'No Save here: users would not see a metric name saved from the report until a translation is saved on the Translation Workbench page. Use Go to translation.',
  pathGuidance: 'No Save here: Salesforce lets only the Translation Workbench page save path guidance. Use Go to translation.',
  forecastCategory: 'No Save here: users would not see a Forecast Category value saved from the report until a translation is saved on the Translation Workbench page. Use Go to translation.',
};

/**
 * Pipeline Inspection metric names an admin set (Pipeline Inspection Setup → Define How Metrics Are Grouped, issue #8):
 * one row per renamed metric and language, from Translations.pipelineInspMetricConfigs by DeveloperName.
 * `metrics`: sfApi loadPipelineMetrics rows { DeveloperName, MasterLabel, Language, Metric }; `translation`:
 * parseTranslations of the language (null: not read, no rows). A metric whose own language is `language` holds its
 * name there (MasterLabel): no row. No Save (NO_SAVE.pipelineMetric).
 */
export function pipelineMetricItems({ language, translation, metrics }) {
  if (!translation) return [];
  const byName = new Map((translation.pipelineInspMetricConfigs || []).map((t) => [t.name, t.label]));
  return (metrics || [])
    .filter((m) => m?.DeveloperName && m.MasterLabel && m.Language !== language)
    .map((m) => {
      const tr = byName.get(m.DeveloperName)?.translation || null;
      const tile = PIPELINE_METRICS[m.Metric] || m.Metric;
      return {
        language,
        type: ITEM_TYPE.PIPELINE_METRIC,
        object: null,
        objectLabel: tile ? `Pipeline Inspection: ${tile} metric` : 'Pipeline Inspection',
        name: m.DeveloperName,
        master: m.MasterLabel,
        translated: !!tr,
        translation: tr,
        noSave: NO_SAVE.pipelineMetric,
        goto: wb({ component: 'Pipeline Inspection Metric Configuration', row: m.MasterLabel, rows: [m.MasterLabel, m.DeveloperName] }),
      };
    });
}

/**
 * Industries Timeline setup names (issue #31): one TimelineObjectDefinitionLocalization row per translated name and
 * language. `timelines`: sfApi groupTimelines rows { Id, DeveloperName, MasterLabel, NamespacePrefix, translations }.
 * Package setups and inactive ones are left out.
 */
export function timelineItems(timelines, language) {
  return (timelines || [])
    // Inactive setups show on no Timeline, as inactive flows show nowhere.
    .filter((t) => t?.Id && t.MasterLabel && !t.NamespacePrefix && t.IsActive !== false)
    .map((t) => {
      const tr = (t.translations || []).find((x) => x.Language === language && x.Value);
      return {
        language,
        type: ITEM_TYPE.TIMELINE,
        object: null,
        objectLabel: t.BaseObject ? `Timeline on ${t.BaseObject}` : null,
        name: t.DeveloperName,
        master: t.MasterLabel,
        translated: !!tr,
        translation: tr ? tr.Value : null,
        goto: wb({ component: 'Timeline Object Definition', row: t.MasterLabel, rows: [t.MasterLabel, t.DeveloperName] }),
      };
    });
}

/**
 * Identity verification field labels (issue #26): one row per field with a Custom Field Label and language.
 * `fields`: sfApi groupVerificationFields rows. A field without a Custom Field Label has no Translation Workbench row;
 * package fields and inactive ones are left out.
 */
export function verificationItems(fields, language) {
  return (fields || [])
    .filter((f) => f?.Id && f.CustomFieldLabel && !f.NamespacePrefix && f.IsActive !== false)
    .map((f) => {
      const tr = (f.translations || []).find((x) => x.Language === language && x.Value);
      return {
        language,
        type: ITEM_TYPE.VERIFICATION,
        object: null,
        objectLabel: f.process ? `Verification: ${f.process}` : null,
        name: f.DeveloperName,
        master: f.CustomFieldLabel,
        translated: !!tr,
        translation: tr ? tr.Value : null,
        goto: wb({ component: 'Identity Verification Process Custom Field Label', row: f.CustomFieldLabel }),
      };
    });
}

/**
 * Product specification type names (issue #27): one row per type and language, translated when a
 * ProductSpecificationTypeLocalization row holds that language. `specTypes`: sfApi groupSpecTypes rows { Id,
 * DeveloperName, MasterLabel, NamespacePrefix, translations }. Package types are left out.
 */
export function specTypeItems(specTypes, language) {
  return (specTypes || [])
    .filter((t) => t?.Id && t.MasterLabel && !t.NamespacePrefix)
    .map((t) => {
      const tr = (t.translations || []).find((x) => x.Language === language && x.Value);
      return {
        language,
        type: ITEM_TYPE.SPEC_TYPE,
        object: null,
        objectLabel: 'Product Catalog Management',
        name: t.DeveloperName,
        master: t.MasterLabel,
        translated: !!tr,
        translation: tr ? tr.Value : null,
        goto: wb({ component: 'Product Specification Type', row: t.MasterLabel, rows: [t.MasterLabel, t.DeveloperName] }),
      };
    });
}

/**
 * Decision Explainer message templates (issue #25): one row per template and language, the row text is the message
 * (Translation Workbench → Explainability Message Template). `templates`: sfApi groupExplanationTemplates rows.
 * Package templates are left out.
 */
export function explanationItems(templates, language) {
  return (templates || [])
    .filter((t) => t?.Id && t.Message && !t.NamespacePrefix)
    .map((t) => {
      const tr = (t.translations || []).find((x) => x.Language === language && x.Value);
      return {
        language,
        type: ITEM_TYPE.EXPLANATION,
        object: null,
        objectLabel: 'Decision Explainer',
        name: t.DeveloperName,
        master: t.Message,
        translated: !!tr,
        translation: tr ? tr.Value : null,
        goto: wb({ component: 'Explainability Message Template', row: t.Message }),
      };
    });
}

/**
 * Record alert categories and templates (issue #28): one row per text and language, a category's label and
 * description, a template's label, subject and description (an empty description has no row). `setup`: recordAlerts.js
 * groupRecordAlerts; `parsed`: that language's parseRecordAlertTranslations, null when its file was not read (no rows
 * then: a row needs its aspect, which only the file names). The label's row is named by the API name, the others
 * "<API name>: Subject" and "<API name>: Description". Package items are left out.
 */
export function recordAlertItems(setup, parsed, language) {
  if (!setup || !parsed) return [];
  const TEXTS = {
    category: [['label', 'MasterLabel', 'Field Label', null], ['description', 'Description', 'Description', 'Description']],
    template: [['label', 'MasterLabel', 'Field Label', null], ['subject', 'Subject', 'Body', 'Subject'], ['description', 'Description', 'Description', 'Description']],
  };
  const rows = [];
  for (const [kind, list, file] of [['category', setup.categories, parsed.categories], ['template', setup.templates, parsed.templates]]) {
    const component = kind === 'category' ? 'Record Alert Category' : 'Record Alert Template';
    for (const it of list || []) {
      if (!it?.Id || !it.DeveloperName || it.NamespacePrefix) continue;
      const tr = file?.[it.DeveloperName] || {};
      for (const [field, masterField, aspect, suffix] of TEXTS[kind]) {
        const master = it[masterField];
        if (!master) continue;
        rows.push({
          language,
          type: kind === 'category' ? ITEM_TYPE.ALERT_CATEGORY : ITEM_TYPE.ALERT_TEMPLATE,
          object: null,
          objectLabel: 'Record Alerts',
          name: suffix ? `${it.DeveloperName}: ${suffix}` : it.DeveloperName,
          master,
          translated: !!tr[field],
          translation: tr[field] || null,
          goto: wb({ component, aspect, row: master, rows: [master, it.DeveloperName] }),
        });
      }
    }
  }
  return rows;
}

/**
 * Data Cloud data connectors (issue #24): one row per text and language. A connector's name, description and support
 * message; an attribute's label, placeholder, tooltip and error message; an option's label; an error's message (an
 * empty text has no row). `setup`: dataConnectors.js groupDataConnectors after withDataConnectorTranslations; a part
 * whose connector file was not read (`tr` null) has no rows, since only the file says which text a translation is.
 * Row names: the part's API name (an attribute's starts with its connector's), then which text unless it is the label
 * ("SFTL_Feed: Description", "SFTL_Feed_region: Input Label"). Package connectors are left out.
 */
export function dataConnectorItems(setup, language) {
  const rows = [];
  for (const it of setup?.items || []) {
    if (!it?.Id || !it.DeveloperName || !it.tr || it.connector?.NamespacePrefix) continue;
    for (const t of DATA_CONNECTOR_TEXTS[it.kind] || []) {
      const master = it.texts?.[t.field];
      if (!master) continue;
      const translation = it.tr[t.field]?.[language] || null;
      rows.push({
        language,
        type: ITEM_TYPE.DATA_CONNECTOR,
        object: null,
        objectLabel: 'Data Cloud',
        name: t.field === 'label' ? it.DeveloperName : `${it.DeveloperName}: ${t.aspect}`,
        master,
        translated: !!translation,
        translation,
        goto: wb(dataConnectorWorkbench(it, t, master)),
      });
    }
  }
  return rows;
}

// ---------- path guidance (issue #146) ----------

const sameLines = (html) => String(html ?? '').replace(/\r\n?/g, '\n').trim();

/** The steps of a PathAssistant record (readMetadata) with guidance: [{ stage: the picklist value, info: HTML }]. Pure. */
export function parsePathStages(xml) {
  return blocks(xml, 'pathAssistantSteps')
    .map((b) => ({ stage: text(b, 'picklistValueName'), info: sameLines(text(b, 'info')) }))
    .filter((s) => s.stage && s.info);
}

/**
 * Path guidance ("Guidance for Success"): one row per step with text and language. `steps`: PathAssistantStepInfo rows
 * { Id, Language, Info }; `paths`: PathAssistant rows; `links`: PathAssistantStepItem rows { PathAssistantId, ItemId },
 * which say whose step it is; `stages`: Map path DeveloperName → parsePathStages; `translations`: LocalizedValue
 * rows { ParentId, Language, Value }. Rows are named "<path>: <stage>". A step does not name its stage, only the path's
 * metadata does, by the same guidance: two stages of one path with the same guidance are both named, with the step's Id.
 * Left out: package paths, inactive ones (they show nowhere), and guidance written in `language` (its master text).
 */
export function pathGuidanceItems({ language, steps, paths, links, stages, translations, objectLabels = new Map() }) {
  const active = new Map((paths || []).filter((p) => p?.Id && p.DeveloperName && !p.NamespacePrefix && p.IsActive !== false).map((p) => [p.Id, p]));
  const pathOf = new Map((links || []).filter((l) => active.has(l.PathAssistantId)).map((l) => [l.ItemId, active.get(l.PathAssistantId)]));
  const done = new Map((translations || []).filter((t) => t.Language === language).map((t) => [t.ParentId, t.Value]));
  return (steps || []).flatMap((s) => {
    const path = pathOf.get(s?.Id);
    const master = htmlToText(s?.Info);
    if (!path || !master || s.Language === language) return [];
    const same = (stages?.get(path.DeveloperName) || []).filter((x) => x.info === sameLines(s.Info)).map((x) => x.stage);
    const stage = same.length === 1 ? same[0] : `${same.sort().join(' or ') || 'step'} (${s.Id})`;
    const translation = htmlToText(done.get(s.Id)) || null;
    return [
      {
        language,
        type: ITEM_TYPE.PATH_GUIDANCE,
        object: path.SobjectType || null,
        objectLabel: objectLabels.get(path.SobjectType) || path.SobjectType || null,
        name: `${path.DeveloperName}: ${stage}`,
        master,
        translated: !!translation,
        translation,
        noSave: NO_SAVE.pathGuidance,
        // By its Id: two steps can have the same guidance.
        goto: { ...pathStepGoto(NO_ORG, s), rowId: s.Id },
      },
    ];
  });
}

// ---------- chatbots and messaging components (issue #10) ----------

const BOT_KIND_NAME = { bot: 'Bot', template: 'Bot template', block: 'Bot block' };
const BOT_METADATA = { bot: 'Bot', template: 'BotTemplate', block: 'BotBlock' };

/**
 * A bot's, bot template's or bot block's texts in one language (chatApi buildBot / buildBotPart, issue #10): each
 * dialog's name, then its messages. Bot text is translated in the bot builder (Dialog Translations tab), and only
 * into the languages the bot talks in (`conversationLanguages`, the primary one first): no rows for another language
 * or for the primary one. A bot that names no
 * languages gets rows in every language. `object`: the Metadata type, so a bot and a template of the same API name
 * stay apart.
 */
export function botItems(bot, language) {
  const langs = bot?.conversationLanguages || [];
  // The first language is the primary one, the language the text is written in: nothing to translate into it.
  if (!bot || (langs.length && (!langs.includes(language) || langs[0] === language))) return [];
  const kind = bot.kind || 'bot';
  const row = (d, part, master, translation, name, goto) => ({
    language,
    type: ITEM_TYPE.BOT,
    object: BOT_METADATA[kind],
    objectLabel: `${BOT_KIND_NAME[kind]} ${bot.label}: dialog ${d.label}`,
    name,
    master,
    translated: !!translation,
    translation: translation || null,
    goto,
  });
  const out = [];
  for (const d of bot.dialogs || []) {
    const t = d.translations?.[language];
    if (d.label) out.push(row(d, 'name', d.label, t?.label, `${bot.name}.${d.name}`, botTextGoto(bot, d, 'name', null, 0)));
    (d.messages || []).forEach((m, i) => {
      const tr = t?.messages?.[m.id];
      out.push(row(d, 'message', htmlToText(m.text), tr ? htmlToText(tr) : null, `${bot.name}.${d.name}: message ${i + 1}`, botTextGoto(bot, d, 'message', m, i + 1)));
    });
  }
  return out;
}

/** What a messaging component constant is, from its Translations name: "Title", "Option 2 Title". */
function constantName(name) {
  const opt = /^Constants\.\w+\.ListItem\.(\d+)\.(\w+)$/.exec(name);
  return opt ? `Option ${opt[1]} ${opt[2]}` : name.replace(/^Constants\./, '');
}

/**
 * A messaging component's texts in one language (chatApi buildComponents, issue #10): its name, then each constant
 * (title, options). Translation Workbench → Messaging Component translates them: the name under "Messaging
 * Component Name", the constants under "Constant Values". No rows in the component's own language.
 */
export function componentItems(comp, language) {
  if (!comp || comp.language === language) return [];
  const t = comp.translations?.[language];
  const goto = (row, part) => {
    const g = wb({ component: 'Messaging Component', row: row.slice(0, 80), rows: [row] });
    return { ...g, messageDef: comp.id || null, messageDefLabel: comp.label, messageDefPart: part };
  };
  const row = (name, master, translation, part) => ({
    language,
    type: ITEM_TYPE.MESSAGING,
    object: 'ConversationMessageDefinition',
    objectLabel: `Messaging component ${comp.label}`,
    name,
    master,
    translated: !!translation,
    translation: translation || null,
    goto: goto(master, part),
  });
  return [
    row(comp.name, comp.label, t?.label, 'MessageDefinitionLabel'),
    ...(comp.constants || []).map((c) => row(`${comp.name}: ${constantName(c.name)}`, c.text, t?.constants?.[c.name], 'ConstantValues')),
  ];
}

/** Values of one Global Value Set (`valueSet`: { name, label }; `values`: parseValueSetTranslation). */
export function valueSetItems({ language, valueSet, values }) {
  const vsLabel = valueSet.label || valueSet.name;
  return (values || [])
    .filter((v) => v.masterLabel && v.translation)
    .map((v) => ({
      language,
      type: ITEM_TYPE.PICKLIST_VALUE,
      object: null,
      objectLabel: `Global value set ${vsLabel}`,
      name: `${valueSet.name}: ${v.masterLabel}`,
      master: v.masterLabel,
      translated: !!v.translation.translation,
      translation: v.translation.translation || null,
      goto: wb({ component: 'Global Value Set', row: `${v.masterLabel} (value set: ${vsLabel})`, rows: [v.masterLabel], parent: vsLabel }),
    }));
}

// ---------- standard value sets (issue #6) ----------
// A standard picklist's values (Lead Source, Opportunity Stage…) live in a StandardValueSet, translated in
// StandardValueSetTranslation "<set>-<language>". Salesforce does not translate them itself: a French user sees an
// untranslated value in the master language (dev org, Dec 2026: Account Industry "Other", Rating "Hot"). Each record
// lists every value of the set, untranslated ones as a comment, by the label Salesforce shows: a value whose label
// was changed is listed by its label (dev org: API name "Purchased List", label "Bought List" → masterLabel
// "Bought List"). The names: Salesforce CLI's list (source-deploy-retrieve stdValueSetRegistry.json, v62). Every
// org has all of them (dev org: the Tooling API found 142 of 142), so a set is checked only when its object is in
// the org, or it already holds a translation. ForecastCategoryName is not in that list, but it is a set of its own
// (StandardValueSetTranslation "ForecastCategoryName-fr", scratch org, Dec 2026, issue #8).
export const STANDARD_VALUE_SETS = [
  'AccountContactMultiRoles', 'AccountContactRole', 'AccountOwnership', 'AccountRating', 'AccountType', 'ACSizeTypeCreativeType', 'ACSizeTypeMediaType',
  'ACSizeTypeUnitOfMeasure', 'ACSTypeAppearanceOrder', 'AdOpportunityDealType', 'AdQuoteLineSkippable', 'AOIAdBleedAmountUom', 'AOIAPPriorityType',
  'AOICustomerDayPart', 'AOIMaxFreqInterval', 'AOIMaxUserFreqInterval', 'AOIMediaType', 'AOISponsorshipType', 'AOIUEGoalType', 'AOIUEGoalUnitType',
  'AOLConditionRequirements', 'APTCMediaType', 'AQLAdBleedAmountUom', 'AQLAPPriorityType', 'AQLASPLineStatus', 'AQLConditionRequirements',
  'AQLCustomerDayPart', 'AQLMediaType', 'AQLMFrequencyInterval', 'AQLMUFInterval', 'AQLSponsorshipType', 'AQLUEGoalType', 'AQLUEGoalUnitType', 'ASAType',
  'ASSAdSpaceType', 'ASSCreativeFormatType', 'ASSPage', 'ASSPosition', 'ASSProgramRunType', 'ASSPublisherDayPart', 'ASUType', 'ATCSDataType',
  'ATCSDisplayType', 'AssetStatus', 'CampaignMemberStatus', 'CampaignStatus', 'CampaignType', 'CareItemStatus', 'CaseContactRole', 'CaseOrigin',
  'CasePriority', 'CaseReason', 'CaseStatus', 'CaseType', 'ContactRole', 'ContractContactRole', 'ContractStatus', 'EntitlementType', 'EventSubject',
  'EventType', 'FiscalYearPeriodName', 'FiscalYearPeriodPrefix', 'FiscalYearQuarterName', 'FiscalYearQuarterPrefix', 'ForecastCategoryName', 'FulfillmentStatus',
  'FulfillmentType', 'IdeaCategory', 'IdeaMultiCategory', 'IdeaStatus', 'IdeaThemeStatus', 'Industry', 'IPCancelationReasonType',
  'IPCBenefitPaymentFrequency', 'IPCCategory', 'IPolicyAuditTerm', 'IPolicyChangeSubType', 'IPolicyChangeType', 'IPolicyChannel', 'IPolicyPlanTier',
  'IPolicyPlanType', 'IPolicyPolicyType', 'IPolicyPremiumCalcMethod', 'IPolicyPremiumFrequency', 'IPolicyPremiumPaymentType', 'IPolicyStatus',
  'IPolicySubStatusCode', 'IPolicyTerm', 'IPParticipantRole', 'IPPRelationshipToInsured', 'LeadSource', 'LeadStatus', 'MCGeographicalCoverage',
  'MChannelPricingCategory', 'MCPeriodicalType', 'MCPublicationFrequency', 'MediaChannelMediaType', 'OpportunityCompetitor', 'OpportunityStage',
  'OpportunityType', 'OrderItemSummaryChgRsn', 'OrderStatus', 'OrderSummaryRoutingSchdRsn', 'OrderSummaryStatus', 'OrderType', 'PartnerRole',
  'Product2Family', 'QuantityUnitOfMeasure', 'ProcessExceptionCategory', 'ProcessExceptionPriority', 'ProcessExceptionSeverity', 'ProcessExceptionStatus',
  'QuestionOrigin', 'QuickTextCategory', 'QuickTextChannel', 'QuoteStatus', 'RoleInTerritory2', 'ResourceAbsenceType', 'ReturnOrderLineItemProcessPlan',
  'ReturnOrderLineItemReasonForRejection', 'ReturnOrderLineItemReasonForReturn', 'ReturnOrderLineItemRepaymentMethod', 'ReturnOrderShipmentType',
  'ReturnOrderStatus', 'SalesAgreementStatus', 'SalesTeamRole', 'Salutation', 'ServiceAppointmentStatus', 'ServiceContractApprovalStatus',
  'ServTerrMemRoleType', 'SocialPostClassification', 'SocialPostEngagementLevel', 'SocialPostReviewedStatus', 'SolutionStatus', 'TaskPriority',
  'TaskStatus', 'TaskSubject', 'TaskType', 'WorkOrderLineItemStatus', 'WorkOrderPriority', 'WorkOrderStatus', 'WorkTypeDefApptType', 'WorkTypeGroupAddInfo',
];

// Sets whose picklist is not "<Object><Field>". A set shared by several fields (Lead Source is also Account Source,
// Contact and Opportunity Lead Source; Industry is on Account and Lead) names the first one.
const STANDARD_VALUE_SET_FIELDS = {
  AccountContactMultiRoles: ['AccountContactRelation', 'Roles'],
  AccountContactRole: ['AccountContactRole', 'Role'],
  CaseContactRole: ['CaseContactRole', 'Role'],
  ContactRole: ['OpportunityContactRole', 'Role'],
  ContractContactRole: ['ContractContactRole', 'Role'],
  FulfillmentStatus: ['FulfillmentOrder', 'Status'],
  FulfillmentType: ['FulfillmentOrder', 'Type'],
  IdeaCategory: ['Idea', 'Categories'],
  IdeaMultiCategory: ['Idea', 'Categories'],
  // Forecast Category (issue #8): Pipeline Inspection's forecast category tiles show its values (single category rollups).
  ForecastCategoryName: ['Opportunity', 'ForecastCategoryName'],
  Industry: ['Account', 'Industry'],
  LeadSource: ['Lead', 'LeadSource'],
  OpportunityCompetitor: ['OpportunityCompetitor', 'CompetitorName'],
  OpportunityStage: ['Opportunity', 'StageName'],
  OrderItemSummaryChgRsn: ['OrderItemSummaryChange', 'Reason'],
  OrderSummaryRoutingSchdRsn: ['OrderSummaryRoutingSchedule', 'Reason'],
  PartnerRole: ['Partner', 'Role'],
  QuantityUnitOfMeasure: ['Product2', 'QuantityUnitOfMeasure'],
  RoleInTerritory2: ['UserTerritory2Association', 'RoleInTerritory2'],
  SalesTeamRole: ['OpportunityTeamMember', 'TeamMemberRole'],
  Salutation: ['Contact', 'Salutation'],
  ServTerrMemRoleType: ['ServiceTerritoryMember', 'TerritoryType'],
  WorkTypeGroupAddInfo: ['WorkTypeGroup', 'AdditionalInformation'],
};

// Sets used by more than one field (Metadata API guide, "StandardValueSet Names and Standard Picklist Fields"), person
// accounts' Lead Source (their Salutation needs no entry: who views a person account can read Contact), and fields the guide leaves out that show the same values (describes of
// two dev orgs): Individual.Salutation, EntitlementTemplate.Type, WorkOrderLineItem.Priority. The report's "Only what users can see" hides such a set's values
// only when none of these is visible (issue #141). Left out: CampaignMember, AccountCleanInfo and LeadCleanInfo
// fields, which repeat the Lead's, Contact's or Account's value.
const SHARED_VALUE_SET_FIELDS = {
  AccountRating: ['Account.Rating', 'Lead.Rating'],
  EntitlementType: ['Entitlement.Type', 'EntitlementTemplate.Type'],
  Industry: ['Account.Industry', 'Lead.Industry'],
  LeadSource: ['Lead.LeadSource', 'Account.AccountSource', 'Account.PersonLeadSource', 'Contact.LeadSource', 'Opportunity.LeadSource'],
  PartnerRole: ['Partner.Role', 'PartnerRole.ReverseRole'],
  QuantityUnitOfMeasure: ['Product2', 'ProductConsumed', 'ProductItem', 'ProductRequestLineItem', 'ProductRequired', 'ProductTransfer', 'ReturnOrderLineItem'].map((o) => `${o}.QuantityUnitOfMeasure`),
  SalesTeamRole: ['OpportunityTeamMember', 'UserAccountTeamMember', 'UserTeamMember', 'AccountTeamMember'].map((o) => `${o}.TeamMemberRole`),
  Salutation: ['Contact.Salutation', 'Lead.Salutation', 'Individual.Salutation'],
  ServTerrMemRoleType: ['ServiceTerritoryMember.TerritoryType', 'ServiceTerritoryMember.Role'],
  WorkOrderPriority: ['WorkOrder.Priority', 'WorkOrderLineItem.Priority'],
};

/**
 * Every field that may use a standard value set, as 'Object.Field'. Whether the org has each field is for the caller
 * to check, by FieldDefinition: `objects` (the global describe) leaves out what the running user cannot read, so a
 * shared set's list is not cut by it. A set with one field is split by name from `objects`, and empty without it. Pure.
 */
export function standardValueSetUses(name, objects) {
  if (SHARED_VALUE_SET_FIELDS[name]) return [...SHARED_VALUE_SET_FIELDS[name]];
  const one = standardValueSetField(name, objects);
  return one ? [`${one.object}.${one.field}`] : [];
}

/**
 * The picklist field of a standard value set: { object, field }, or null when its object is not in `objects` (the
 * org's object API names). "<Object><Field>" names are split at the longest object name that starts them
 * (CampaignMemberStatus → CampaignMember.Status). Pure.
 */
export function standardValueSetField(name, objects) {
  const have = new Set(objects || []);
  const known = STANDARD_VALUE_SET_FIELDS[name];
  if (known) return have.has(known[0]) ? { object: known[0], field: known[1] } : null;
  const object = [...have].filter((o) => o.length < String(name).length && String(name).startsWith(o) && /^[A-Z]/.test(name.slice(o.length))).sort((a, b) => b.length - a.length)[0];
  return object ? { object, field: name.slice(object.length) } : null;
}

/**
 * Values of one standard value set (`valueSet`: { name, object, objectLabel, fieldLabels, usedBy }, object null when the set
 * is checked only for its translations; usedBy: the org's fields that use the set, 'Object.Field'; fieldLabels: the field's label in the org default language, then in the
 * user's, since the Workbench tree names a standard field in the language Setup is shown in (issue #137); `values`: parseValueSetTranslation of its StandardValueSetTranslation).
 * Rows are named "<set>: <master label>" and carry `valueSet` for Save (reportSave.js). Workbench lists the values
 * under Picklist Value → the object → the field.
 */
export function standardValueSetItems({ language, valueSet, values }) {
  // The tree can name a standard field by its full label: Lead.Status is "Status" in the describe and "Lead Status"
  // in the tree (dev org, Dec 2026). Also tried: "<object> <field>" and the set's name in words.
  const own = (valueSet.fieldLabels || []).filter(Boolean);
  const spaced = String(valueSet.name).replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  const labels = [...new Set([...own, ...(own.length && valueSet.objectLabel && !own[0].startsWith(`${valueSet.objectLabel} `) ? [`${valueSet.objectLabel} ${own[0]}`] : []), ...(own.length ? [spaced] : [])])];
  const where = labels[0] || valueSet.name;
  return (values || [])
    .filter((v) => v.masterLabel && v.translation)
    .map((v) => ({
      language,
      type: ITEM_TYPE.PICKLIST_VALUE,
      object: valueSet.object || null,
      objectLabel: valueSet.object ? valueSet.objectLabel || valueSet.object : `Standard value set ${valueSet.name}`,
      name: `${valueSet.name}: ${v.masterLabel}`,
      valueSet: valueSet.name,
      ...(valueSet.usedBy?.length ? { usedBy: valueSet.usedBy } : {}),
      ...(valueSet.name === 'ForecastCategoryName' ? { noSave: NO_SAVE.forecastCategory } : {}),
      master: v.masterLabel,
      translated: !!v.translation.translation,
      translation: v.translation.translation || null,
      goto: wb({
        component: 'Picklist Value',
        ...(valueSet.object ? { object: valueSet.object, objectLabel: valueSet.objectLabel || valueSet.object } : {}),
        row: `${v.masterLabel} (field: ${where})`,
        rows: [v.masterLabel],
        parent: labels[0] || null,
      }),
    }))
    .map((i) => (labels.length > 1 ? { ...i, goto: { ...i.goto, parents: labels } } : i));
}

/**
 * A language card's headline: "All translated" only when items were checked, none is missing and `partial` is false
 * (`partial`: a part of the org was not checked, so the count holds for the other parts only).
 */
export function cardHeadline({ checked, missing }, partial = false) {
  if (!checked) return { text: 'Nothing checked', done: false };
  if (partial) return { text: `${missing} missing in the parts checked`, done: false };
  return missing ? { text: `${missing} missing`, done: false } : { text: 'All translated', done: true };
}

/**
 * The report: per language, how many items were checked and which have no translation.
 * Returns { languages: [{ code, name, checked, missing, byType: { type → missing count } }], items, missing }:
 * every checked item and the missing ones, sorted by language, type (ITEM_TYPES order), object and name.
 */
export function summarize(languages, items) {
  const byLanguage = new Map((languages || []).map((l) => [l.code, { ...l, checked: 0, missing: 0, byType: Object.fromEntries(ITEM_TYPES.map((t) => [t, 0])) }]));
  const codes = [...byLanguage.keys()];
  const mine = (items || []).filter((i) => byLanguage.has(i.language));
  const missing = [];
  const all = reportOrder(mine, codes);
  for (const i of all) {
    const l = byLanguage.get(i.language);
    l.checked++;
    if (i.translated) continue;
    l.missing++;
    l.byType[i.type] = (l.byType[i.type] || 0) + 1;
    missing.push(i);
  }
  return { languages: [...byLanguage.values()], items: all, missing };
}

const byText = new Intl.Collator().compare;

/** Rows sorted by language (the order of `codes`), type (ITEM_TYPES order), object and name; an empty object goes first. */
function reportOrder(items, codes) {
  const n = items.length;
  const textRank = (get) => {
    const list = new TextList(byText);
    const ids = Uint32Array.from(items, (i) => list.add(get(i)));
    const { ranks, size } = list.ranking;
    return { size, rankOf: (row) => (ranks[ids[row]] + 1) % (size + 1) }; // the empty text's rank is `size`: first here
  };
  const listRank = (list, get) => {
    const ranks = new Map(list.map((v, r) => [v, r + 1]));
    return { size: list.length, rankOf: (row) => ranks.get(get(items[row])) || 0 };
  };
  // The last column first: each pass keeps the order of the one before for rows it ranks the same.
  const passes = [textRank((i) => i.name), textRank((i) => i.objectLabel), listRank(ITEM_TYPES, (i) => i.type), listRank(codes, (i) => i.language)];
  const order = passes.reduce((o, { rankOf, size }) => placeByRank(n, o, rankOf, size), null);
  return Array.from(order, (row) => items[row]);
}

/**
 * The org default language's rows: every checked item once, with its master text (the org default text is the
 * master, so nothing is missing there). Custom labels written in another language are left out: their master
 * text is not in the org default language. No goto: Translation Workbench does not translate into the org default.
 */
export function masterItems(items, orgDefault) {
  const seen = new Map();
  for (const i of items || []) {
    if (i.goto?.page === 'label' && i.goto.masterLanguage && i.goto.masterLanguage !== orgDefault) continue;
    const key = `${i.type}|${i.object || ''}|${i.name}`; // the object keeps a bot and a template of one name apart
    if (!seen.has(key)) seen.set(key, { ...i, language: orgDefault, translated: true, translation: i.master, goto: null, grammar: null }); // a row's grammar is its own language's (issue #21)
  }
  return reportOrder([...seen.values()], [orgDefault]);
}

// ---------- CSV export ----------

export const CSV_COLUMNS = ['Language code', 'Language', 'Type', 'Object', 'API name', 'Master text', 'Translation', 'Translation page', 'Change', 'Grammar'];

/**
 * Where a formula could start inside a text: after a , ; or line break, an Excel that splits at the other separator
 * (a shared file, issue #143) starts a new cell there, quoted or not. = always; + - @ only when a call follows.
 */
export const MID_FORMULA = String.raw`(?==|[+\-@][^\s,;]*[(|!])`;

/** One CSV cell: quoted when needed, and text a spreadsheet would run as a formula (=, +, -, @) has a ' before it. */
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  s = s.replace(new RegExp(`([,;\r\n][\t ]*)${MID_FORMULA}`, 'g'), "$1'");
  return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Items as CSV (RFC 4180, CRLF line ends, UTF-8 BOM so Excel reads accents). `separator`: , or ; (csvSeparator.js).
 * `pageOf(item)`: the item's translation page URL, or '' (reportPage.js passes buildGotoUrl with the org origin).
 * Change: what changed since the last run (reportCompare.js CHANGE), or '' when nothing did or no run was compared.
 * Grammar: a Rename Tabs and Labels name's gender and starts-with (grammarLine, issue #21), or ''.
 */
export function toCsv(items, { languageNames = {}, pageOf = () => '', separator = ',' } = {}) {
  const lines = [CSV_COLUMNS, ...(items || []).map((i) => [i.language, languageNames[i.language] || languageName(i.language) || i.language, i.type, i.objectLabel || '', i.name, i.master, i.translation ?? '', pageOf(i) || '', i.change || '', i.grammar?.text || ''])];
  return '\uFEFF' + lines.map((cells) => cells.map(csvCell).join(separator)).join('\r\n') + '\r\n';
}

/**
 * The report page for the Salesforce tab at `tabUrl` (the toolbar popup and the panel link open the same page),
 * or null when the tab is no Salesforce org page (hosts.js).
 */
export function reportPath(tabUrl) {
  const origin = orgOrigin(tabUrl);
  return origin ? `src/report.html?org=${encodeURIComponent(origin)}` : null;
}
